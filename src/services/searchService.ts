import { Decimal } from "decimal.js";
import type { SearchRepository } from "../repositories/searchRepository";
import type {
	QueryKind,
	SearchRow,
	SearchFilterNode,
	ApplyRule,
	TransformationPlan,
	OrderPlan,
} from "../models/search";

const RESULT_LIMIT = 5000;

// ── Field definitions per kind ─────────────────────────────────────

function getKindFields(kind: QueryKind) {
	if (kind === "course_offerings") {
		const mFields = new Set(["avg", "pass", "fail", "audit", "year"]);
		const sFields = new Set(["title", "dept", "code", "instructor"]);
		return { mFields, sFields, allFields: new Set([...mFields, ...sFields]) };
	}
	const mFields = new Set(["lat", "lon", "seats"]);
	const sFields = new Set(["name", "building", "address", "number", "type", "furniture", "href"]);
	return { mFields, sFields, allFields: new Set([...mFields, ...sFields]) };
}

// ── Helpers ─────────────────────────────────────────────────────────

function isPlainObject(x: unknown): x is Record<string, any> {
	return typeof x === "object" && x !== null && !Array.isArray(x);
}

function hasExactlyOneKey(obj: Record<string, any>): boolean {
	return Object.keys(obj).length === 1;
}

function validateIsPattern(s: string): boolean {
	const starPositions = [...s].map((ch, i) => (ch === "*" ? i : -1)).filter((i) => i !== -1);
	if (starPositions.length === 0) return true;
	const last = s.length - 1;
	for (const p of starPositions) {
		if (p !== 0 && p !== last) return false;
	}
	if (starPositions.length > 2) return false;
	if (starPositions.length === 2 && !(starPositions[0] === 0 && starPositions[1] === last)) return false;
	return true;
}

function matchIS(value: string, pattern: string): boolean {
	const startsStar = pattern.startsWith("*");
	const endsStar = pattern.endsWith("*");
	const core = pattern.replace(/^\*/, "").replace(/\*$/, "");
	if (!startsStar && !endsStar) return value === core;
	if (startsStar && !endsStar) return value.endsWith(core);
	if (!startsStar && endsStar) return value.startsWith(core);
	return value.includes(core);
}

function compareValues(a: string | number, b: string | number): number {
	if (a < b) return -1;
	if (a > b) return 1;
	return 0;
}

// ── Query validation ────────────────────────────────────────────────

function validateFilterObjectForKind(f: any, kind: QueryKind): SearchFilterNode | null | { errorMessage: string } {
	const { mFields, sFields } = getKindFields(kind);

	if (f === undefined || f === null) return null;
	if (!isPlainObject(f)) return { errorMessage: "WHERE must be an object with at most one FILTER" };
	if (Object.keys(f).length > 1) return { errorMessage: "WHERE must be an object with at most one FILTER" };
	if (Object.keys(f).length === 0) return null;

	const op = Object.keys(f)[0];
	const val = f[op];

	if (op === "AND" || op === "OR") {
		if (!Array.isArray(val) || val.length === 0) {
			return {
				errorMessage:
					op === "AND"
						? "AND must be a non-empty array of FILTER objects"
						: "OR must be a non-empty array of FILTER objects",
			};
		}
		for (const item of val) {
			if (!isPlainObject(item) || !hasExactlyOneKey(item)) {
				return {
					errorMessage:
						op === "AND"
							? "AND must be a non-empty array of FILTER objects"
							: "OR must be a non-empty array of FILTER objects",
				};
			}
			const nested = validateFilterObjectForKind(item, kind);
			if (nested && "errorMessage" in (nested as any)) return nested as any;
		}
		return f as SearchFilterNode;
	}

	if (op === "NOT") {
		if (!isPlainObject(val) || !hasExactlyOneKey(val)) return { errorMessage: "NOT must be a FILTER object" };
		const nested = validateFilterObjectForKind(val, kind);
		if (nested && "errorMessage" in (nested as any)) return nested as any;
		return f as SearchFilterNode;
	}

	if (op === "LT" || op === "GT" || op === "EQ") {
		if (!isPlainObject(val) || !hasExactlyOneKey(val)) {
			return { errorMessage: `${op} must be an object with one mfield of type number` };
		}
		const key = Object.keys(val)[0];
		const num = val[key];
		if (!mFields.has(key) || typeof num !== "number" || !Number.isFinite(num)) {
			return { errorMessage: `${op} must be an object with one mfield of type number` };
		}
		return f as SearchFilterNode;
	}

	if (op === "IS") {
		if (!isPlainObject(val) || !hasExactlyOneKey(val)) {
			return { errorMessage: "IS must be an object with one sfield of type string" };
		}
		const key = Object.keys(val)[0];
		const str = val[key];
		if (!sFields.has(key) || typeof str !== "string") {
			return { errorMessage: "IS must be an object with one sfield of type string" };
		}
		if (!validateIsPattern(str)) return { errorMessage: "IS asterisks can only be first or last character" };
		return f as SearchFilterNode;
	}

	return { errorMessage: "WHERE must be an object with at most one FILTER" };
}

function validateTransformations(
	kind: QueryKind,
	transformationsRaw: any,
	columnsRaw: string[],
): TransformationPlan | null | { errorMessage: string } {
	const { allFields, mFields } = getKindFields(kind);

	if (transformationsRaw === undefined) {
		for (const c of columnsRaw) {
			if (!allFields.has(c)) return { errorMessage: "Unknown key in COLUMNS" };
		}
		return null;
	}

	if (!isPlainObject(transformationsRaw)) {
		return { errorMessage: "TRANSFORMATIONS must be an object with GROUP and APPLY" };
	}

	const groupRaw = transformationsRaw.GROUP;
	const applyRaw = transformationsRaw.APPLY;

	if (!Array.isArray(groupRaw) || groupRaw.length === 0 || groupRaw.some((g) => typeof g !== "string")) {
		return { errorMessage: "GROUP must be a non-empty array of keys" };
	}

	for (const g of groupRaw) {
		if (!allFields.has(g)) return { errorMessage: "GROUP contains an unknown key" };
	}

	if (!Array.isArray(applyRaw)) return { errorMessage: "APPLY must be an array" };

	const applyKeySet = new Set<string>();
	const applyRules: ApplyRule[] = [];

	for (const item of applyRaw) {
		if (!isPlainObject(item) || !hasExactlyOneKey(item)) {
			return { errorMessage: "Each APPLY rule must have exactly one APPLY key" };
		}
		const applyKey = Object.keys(item)[0];
		if (applyKey.length === 0 || applyKey.includes("_")) {
			return { errorMessage: "applykey cannot be empty or contain underscore" };
		}
		if (applyKeySet.has(applyKey)) return { errorMessage: "APPLY keys must be unique" };
		applyKeySet.add(applyKey);

		const body = item[applyKey];
		if (!isPlainObject(body) || !hasExactlyOneKey(body)) {
			return { errorMessage: "Each APPLY rule must contain exactly one token" };
		}

		const token = Object.keys(body)[0] as ApplyRule["token"];
		const field = body[token];

		if (!["MAX", "MIN", "AVG", "SUM", "COUNT"].includes(token)) return { errorMessage: "Unknown APPLY token" };
		if (typeof field !== "string" || !allFields.has(field))
			return { errorMessage: "APPLY token must reference a valid key" };
		if (token !== "COUNT" && !mFields.has(field)) return { errorMessage: `${token} must use an mfield` };

		applyRules.push({ applyKey, token, field });
	}

	const allowedColumns = new Set<string>([...groupRaw, ...applyRules.map((r) => r.applyKey)]);

	for (const c of columnsRaw) {
		if (!allowedColumns.has(c)) return { errorMessage: "COLUMNS must contain only GROUP keys or APPLY keys" };
	}

	for (const g of groupRaw) {
		if (!columnsRaw.includes(g)) return { errorMessage: "All GROUP keys must appear in COLUMNS" };
	}

	return { group: groupRaw, apply: applyRules };
}

function validateOrder(orderRaw: any, columnsRaw: string[]): OrderPlan | null | { errorMessage: string } {
	if (orderRaw === undefined) return null;

	if (typeof orderRaw === "string") {
		if (!columnsRaw.includes(orderRaw)) return { errorMessage: "ORDER must be a key in COLUMNS" };
		return { dir: "UP", keys: [orderRaw] };
	}

	if (!isPlainObject(orderRaw)) {
		return { errorMessage: "ORDER must be a key in COLUMNS or an object with dir and keys" };
	}

	const dir = orderRaw.dir;
	const keys = orderRaw.keys;

	if ((dir !== "UP" && dir !== "DOWN") || !Array.isArray(keys) || keys.length === 0) {
		return { errorMessage: "ORDER must contain dir and a non-empty keys array" };
	}

	if (keys.some((k) => typeof k !== "string" || !columnsRaw.includes(k))) {
		return { errorMessage: "Each ORDER key must be in COLUMNS" };
	}

	return { dir, keys };
}

// ── Row evaluation ──────────────────────────────────────────────────

function evalFilterForRow(record: SearchRow, f: SearchFilterNode | null): boolean {
	if (!f) return true;
	const op = Object.keys(f)[0] as keyof SearchFilterNode;
	const val: any = (f as any)[op];

	if (op === "AND") return (val as any[]).every((child) => evalFilterForRow(record, child));
	if (op === "OR") return (val as any[]).some((child) => evalFilterForRow(record, child));
	if (op === "NOT") return !evalFilterForRow(record, val as any);

	if (op === "LT" || op === "GT" || op === "EQ") {
		const k = Object.keys(val)[0];
		const n = val[k];
		const v = record[k];
		if (typeof v !== "number") return false;
		if (op === "LT") return v < n;
		if (op === "GT") return v > n;
		return v === n;
	}

	const k = Object.keys(val)[0];
	const s = val[k];
	const v = record[k];
	if (typeof v !== "string") return false;
	return matchIS(v, s);
}

function applyTransformations(rows: SearchRow[], plan: TransformationPlan | null): SearchRow[] {
	if (!plan) return rows;

	const groups = new Map<string, SearchRow[]>();
	for (const row of rows) {
		const groupKey = JSON.stringify(plan.group.map((g) => row[g]));
		const bucket = groups.get(groupKey);
		if (bucket) bucket.push(row);
		else groups.set(groupKey, [row]);
	}

	const out: SearchRow[] = [];
	for (const bucket of groups.values()) {
		const first = bucket[0];
		const next: SearchRow = {};
		for (const g of plan.group) next[g] = first[g];

		for (const rule of plan.apply) {
			const values = bucket.map((row) => row[rule.field]);

			if (rule.token === "COUNT") {
				const uniq = new Set(values.map((v) => `${typeof v}:${String(v)}`));
				next[rule.applyKey] = uniq.size;
				continue;
			}

			const nums = values as number[];

			if (rule.token === "MAX") {
				next[rule.applyKey] = Math.max(...nums);
				continue;
			}
			if (rule.token === "MIN") {
				next[rule.applyKey] = Math.min(...nums);
				continue;
			}

			if (rule.token === "SUM") {
				let total = new Decimal(0);
				for (const n of nums) total = total.add(new Decimal(n));
				next[rule.applyKey] = Number(total.toNumber().toFixed(2));
				continue;
			}

			let total = new Decimal(0);
			for (const n of nums) total = total.add(new Decimal(n));
			const avg = total.toNumber() / nums.length;
			next[rule.applyKey] = Number(avg.toFixed(2));
		}

		out.push(next);
	}

	return out;
}

function sortRows(rows: SearchRow[], orderPlan: OrderPlan | null): SearchRow[] {
	if (!orderPlan) return rows;
	const direction = orderPlan.dir === "DOWN" ? -1 : 1;
	return rows.slice().sort((a, b) => {
		for (const key of orderPlan.keys) {
			const cmp = compareValues(a[key], b[key]);
			if (cmp !== 0) return cmp * direction;
		}
		return 0;
	});
}

function projectRows(rows: SearchRow[], columnsRaw: string[]): SearchRow[] {
	return rows.map((row) => {
		const out: SearchRow = {};
		for (const c of columnsRaw) out[c] = row[c];
		return out;
	});
}

// ── Service factory ─────────────────────────────────────────────────

export type SearchService = ReturnType<typeof createSearchService>;

export function createSearchService(repo: SearchRepository) {
	async function executeV2Search(kind: QueryKind, query: any): Promise<SearchRow[]> {
		if (!isPlainObject(query)) throw new Error("Missing WHERE");

		const where = query.WHERE;
		const options = query.OPTIONS;
		const transformationsRaw = query.TRANSFORMATIONS;

		if (where === undefined) throw new Error("Missing WHERE");
		if (options === undefined) throw new Error("Missing OPTIONS");

		if (!isPlainObject(where) || Object.keys(where).length > 1) {
			throw new Error("WHERE must be an object with at most one FILTER");
		}

		if (!isPlainObject(options)) throw new Error("OPTIONS must be an object with COLUMNS and optional ORDER");

		const columnsRaw = options.COLUMNS;
		const orderRaw = options.ORDER;
		const limitRaw = options.LIMIT;
		const offsetRaw = options.OFFSET;

		if (columnsRaw === undefined) throw new Error("Missing COLUMNS");
		if (!Array.isArray(columnsRaw) || columnsRaw.length === 0 || columnsRaw.some((c) => typeof c !== "string")) {
			throw new Error("Missing COLUMNS");
		}

		const hasExplicitLimit = limitRaw !== undefined;
		let limitNum = RESULT_LIMIT;
		let offsetNum = 0;

		if (limitRaw !== undefined) {
			if (typeof limitRaw !== "number" || !Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > RESULT_LIMIT) {
				throw new Error("LIMIT must be an integer between 1 and 5000");
			}
			limitNum = limitRaw;
		}

		if (offsetRaw !== undefined) {
			if (typeof offsetRaw !== "number" || !Number.isInteger(offsetRaw) || offsetRaw < 0) {
				throw new Error("OFFSET must be an integer >= 0");
			}
			offsetNum = offsetRaw;
		}

		const filterValidated = validateFilterObjectForKind(where, kind);
		if (filterValidated && "errorMessage" in (filterValidated as any)) {
			throw new Error((filterValidated as any).errorMessage);
		}

		const transformationPlan = validateTransformations(kind, transformationsRaw, columnsRaw);
		if (transformationPlan && "errorMessage" in (transformationPlan as any)) {
			throw new Error((transformationPlan as any).errorMessage);
		}

		const orderPlan = validateOrder(orderRaw, columnsRaw);
		if (orderPlan && "errorMessage" in (orderPlan as any)) {
			throw new Error((orderPlan as any).errorMessage);
		}

		const allRows =
			kind === "course_offerings" ? await repo.loadCourseRows() : await repo.loadFacilityRows();

		const filteredRows = allRows.filter((row) =>
			evalFilterForRow(row, filterValidated === null ? null : (filterValidated as SearchFilterNode)),
		);

		const transformedRows = applyTransformations(
			filteredRows,
			transformationPlan === null ? null : (transformationPlan as TransformationPlan),
		);

		if (!hasExplicitLimit && transformedRows.length > RESULT_LIMIT) {
			const err: any = new Error("Query would return more than 5000 results");
			err.status = 413;
			err.limit = RESULT_LIMIT;
			throw err;
		}

		const sortedRows = sortRows(transformedRows, orderPlan === null ? null : (orderPlan as OrderPlan));
		const pagedRows = sortedRows.slice(offsetNum, offsetNum + limitNum);
		return projectRows(pagedRows, columnsRaw);
	}

	async function executeV1Search(query: any): Promise<SearchRow[]> {
		const { allFields } = getKindFields("course_offerings");

		if (!isPlainObject(query)) throw new Error("Missing WHERE");

		const where = query.WHERE;
		const options = query.OPTIONS;

		if (where === undefined) throw new Error("Missing WHERE");
		if (options === undefined) throw new Error("Missing OPTIONS");

		if (!isPlainObject(where) || Object.keys(where).length > 1) {
			throw new Error("WHERE must be an object with at most one FILTER");
		}

		if (!isPlainObject(options)) throw new Error("OPTIONS must be an object with COLUMNS and optional ORDER");

		const columnsRaw = options.COLUMNS;
		const orderRaw = options.ORDER;

		if (columnsRaw === undefined) throw new Error("Missing COLUMNS");
		if (!Array.isArray(columnsRaw) || columnsRaw.length === 0 || columnsRaw.some((c) => typeof c !== "string")) {
			throw new Error("Missing COLUMNS");
		}

		for (const c of columnsRaw) {
			if (!allFields.has(c)) throw new Error("Unknown key in COLUMNS");
		}

		if (orderRaw !== undefined) {
			if (typeof orderRaw !== "string" || !columnsRaw.includes(orderRaw)) {
				throw new Error("ORDER must be a key in COLUMNS");
			}
		}

		const filterValidated = validateFilterObjectForKind(where, "course_offerings");
		if (filterValidated && "errorMessage" in (filterValidated as any)) {
			throw new Error((filterValidated as any).errorMessage);
		}

		const allRows = await repo.loadCourseRows();

		const filteredRows = allRows.filter((row) =>
			evalFilterForRow(row, filterValidated === null ? null : (filterValidated as SearchFilterNode)),
		);

		if (filteredRows.length > RESULT_LIMIT) {
			const err: any = new Error("Query would return more than 5000 results");
			err.status = 413;
			err.limit = RESULT_LIMIT;
			throw err;
		}

		const sortedRows =
			typeof orderRaw === "string"
				? sortRows(filteredRows, { dir: "UP", keys: [orderRaw] })
				: filteredRows;

		return projectRows(sortedRows, columnsRaw);
	}

	return { executeV1Search, executeV2Search };
}

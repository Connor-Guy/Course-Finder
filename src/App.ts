import * as fs from "node:fs/promises";
import express = require("express");
import cors = require("cors");
import multer = require("multer");
import { Decimal } from "decimal.js";
import { createCourseRepository } from "./repositories/courseRepository";
import { createCourseService } from "./services/courseService";
import { createCourseRouter } from "./routes/courseRoutes";
import { AppError, NotFoundError, ValidationError } from "./middleware/errors";
import { createBuildingRepository } from "./repositories/buildingRepository";
import { createRoomRepository } from "./repositories/roomRepository";
import { createBuildingService } from "./services/buildingService";
import { createRoomService } from "./services/roomService";
import { createBuildingRouter } from "./routes/buildingRoutes";
import { createSectionRoutes } from "./routes/sectionRoutes";
import { createDatasetRepository } from "./repositories/datasetRepository";
import { createDatasetService } from "./services/datasetService";
import { createDatasetRouter } from "./routes/datasetRoutes";

export type Application = ReturnType<typeof express>;

export type AppConfig = {
	readonly datadir: string;
};

export async function createApp(config: AppConfig): Promise<Application> {
	const app = express();
	const { datadir } = config;

	await fs.mkdir(datadir, { recursive: true });

	const courseRepo = createCourseRepository(datadir);
	const courseService = createCourseService(courseRepo);

	const buildingRepo = createBuildingRepository(datadir);
	const roomRepo = createRoomRepository(datadir);
	const buildingService = createBuildingService(buildingRepo);
	const roomService = createRoomService(roomRepo, buildingService);

	const datasetRepo = createDatasetRepository(datadir);
	const datasetService = createDatasetService(datasetRepo);

	app.use(express.static("frontend/public"));
	app.use(express.json());
	app.use(express.raw({ type: "application/*", limit: "10mb" }));
	app.use(cors());

	app.get("/api", (_req, res) => {
		res.send("App is running!");
	});


	type BuildingRecord = {
		id: string;
		name: string;
		address: string;
		lat: number;
		lon: number;
		links: {
			self: string;
			rooms: string;
		};
	};

	type RoomRecord = {
		id: string;
		building: string;
		number: string;
		seats: number;
		type: string;
		furniture: string;
		href: string;
		links: {
			self: string;
			building: string;
		};
	};

	function buildingPath(buildingID: string): string {
		return `${datadir}/${buildingID}.building.json`;
	}

	function roomPath(buildingID: string, roomID: string): string {
		return `${datadir}/${buildingID}.${roomID}.room.json`;
	}

	function isSectionFile(file: string, courseID?: string): boolean {
		const matchesShape =
			file.endsWith(".json") &&
			!file.endsWith(".building.json") &&
			!file.endsWith(".room.json") &&
			file.split(".").length === 3;

		return matchesShape && (courseID === undefined || file.startsWith(`${courseID}.`));
	}

	function isRoomFile(file: string, buildingID?: string): boolean {
		return file.endsWith(".room.json") && (buildingID === undefined || file.startsWith(`${buildingID}.`));
	}

	async function readJsonIfExists<T>(path: string): Promise<T | null> {
		try {
			const raw = await fs.readFile(path, "utf-8");
			return JSON.parse(raw) as T;
		} catch {
			return null;
		}
	}

	type QueryKind = "course_offerings" | "facilities";
	type SearchRow = Record<string, string | number>;

	type SearchFilterNode =
		| { AND: SearchFilterNode[] }
		| { OR: SearchFilterNode[] }
		| { NOT: SearchFilterNode }
		| { LT: Record<string, number> }
		| { GT: Record<string, number> }
		| { EQ: Record<string, number> }
		| { IS: Record<string, string> };

	type ApplyRule = {
		applyKey: string;
		token: "MAX" | "MIN" | "AVG" | "SUM" | "COUNT";
		field: string;
	};

	type TransformationPlan = {
		group: string[];
		apply: ApplyRule[];
	};

	type OrderPlan = {
		dir: "UP" | "DOWN";
		keys: string[];
	};

	function getKindFields(kind: QueryKind): {
		mFields: Set<string>;
		sFields: Set<string>;
		allFields: Set<string>;
	} {
		if (kind === "course_offerings") {
			const mFields = new Set(["avg", "pass", "fail", "audit", "year"]);
			const sFields = new Set(["title", "dept", "code", "instructor"]);
			return { mFields, sFields, allFields: new Set([...mFields, ...sFields]) };
		}
		const mFields = new Set(["lat", "lon", "seats"]);
		const sFields = new Set(["name", "building", "address", "number", "type", "furniture", "href"]);
		return { mFields, sFields, allFields: new Set([...mFields, ...sFields]) };
	}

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

	function validateTransformations(
		kind: QueryKind,
		transformationsRaw: any,
		columnsRaw: string[]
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

	async function loadCourseSearchRows(): Promise<SearchRow[]> {
		const files = await fs.readdir(datadir);
		const sectionFiles = files.filter((f) => isSectionFile(f));
		const courseCache = new Map<string, any>();
		const rows: SearchRow[] = [];

		const loadCourse = async (courseId: string) => {
			if (courseCache.has(courseId)) return courseCache.get(courseId);
			try {
				const raw = await fs.readFile(`${datadir}/${courseId}.json`, "utf-8");
				const course = JSON.parse(raw);
				courseCache.set(courseId, course);
				return course;
			} catch {
				courseCache.set(courseId, null);
				return null;
			}
		};

		for (const sectionFile of sectionFiles) {
			const [courseId] = sectionFile.split(".");
			const course = await loadCourse(courseId);
			if (!course) continue;

			let section: any;
			try {
				const raw = await fs.readFile(`${datadir}/${sectionFile}`, "utf-8");
				section = JSON.parse(raw);
			} catch {
				continue;
			}

			if (
				typeof course.title !== "string" ||
				typeof course.dept !== "string" ||
				typeof course.code !== "string" ||
				typeof section.instructor !== "string" ||
				typeof section.year !== "number" ||
				typeof section.avg !== "number" ||
				typeof section.pass !== "number" ||
				typeof section.fail !== "number" ||
				typeof section.audit !== "number"
			)
				continue;

			rows.push({
				title: course.title,
				dept: course.dept,
				code: course.code,
				instructor: section.instructor,
				year: section.year,
				avg: section.avg,
				pass: section.pass,
				fail: section.fail,
				audit: section.audit,
			});
		}

		return rows;
	}

	async function loadFacilitySearchRows(): Promise<SearchRow[]> {
		const files = await fs.readdir(datadir);
		const roomFiles = files.filter((f) => isRoomFile(f));
		const buildingCache = new Map<string, BuildingRecord | null>();
		const rows: SearchRow[] = [];

		const loadBuilding = async (buildingID: string): Promise<BuildingRecord | null> => {
			if (buildingCache.has(buildingID)) return buildingCache.get(buildingID) ?? null;
			const building = await readJsonIfExists<BuildingRecord>(buildingPath(buildingID));
			buildingCache.set(buildingID, building);
			return building;
		};

		for (const roomFile of roomFiles) {
			let room: RoomRecord | null = null;
			try {
				const raw = await fs.readFile(`${datadir}/${roomFile}`, "utf-8");
				room = JSON.parse(raw) as RoomRecord;
			} catch {
				room = null;
			}

			if (
				!room ||
				typeof room.building !== "string" ||
				typeof room.number !== "string" ||
				typeof room.seats !== "number" ||
				typeof room.type !== "string" ||
				typeof room.furniture !== "string" ||
				typeof room.href !== "string"
			)
				continue;

			const building = await loadBuilding(room.building);
			if (
				!building ||
				typeof building.name !== "string" ||
				typeof building.address !== "string" ||
				typeof building.lat !== "number" ||
				typeof building.lon !== "number"
			)
				continue;

			rows.push({
				lat: building.lat,
				lon: building.lon,
				seats: room.seats,
				name: building.name,
				building: room.building,
				address: building.address,
				number: room.number,
				type: room.type,
				furniture: room.furniture,
				href: room.href,
			});
		}

		return rows;
	}

	async function executeV2Search(kind: QueryKind, query: any): Promise<SearchRow[]> {
		const RESULT_LIMIT = 5000;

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

		const allRows = kind === "course_offerings" ? await loadCourseSearchRows() : await loadFacilitySearchRows();

		const filteredRows = allRows.filter((row) =>
			evalFilterForRow(row, filterValidated === null ? null : (filterValidated as SearchFilterNode))
		);

		const transformedRows = applyTransformations(
			filteredRows,
			transformationPlan === null ? null : (transformationPlan as TransformationPlan)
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

	app.use("/api/v1/datasets", createDatasetRouter(datasetService));
	app.use("/api/v2/datasets", createDatasetRouter(datasetService));

	app.post("/api/v1/search", async (req, res) => {
		const fields: Record<string, string> = {};
		const kind = req.body?.kind;
		const query = req.body?.query;

		if (kind === undefined) fields.kind = "required but missing";
		else if (kind !== "course_offerings") fields.kind = "expected to be course_offerings";

		if (query === undefined) fields.query = "required but missing";
		else if (query === null || typeof query !== "object" || Array.isArray(query)) fields.query = "expected an object";

		if (Object.keys(fields).length > 0) {
			res.status(422).json({ error: "Validation failed", fields });
			return;
		}

		const M_FIELDS = new Set(["avg", "pass", "fail", "audit", "year"]);
		const S_FIELDS = new Set(["title", "dept", "code", "instructor"]);
		const RESULT_LIMIT = 5000;

		const invalidQuery = (message: string) => res.status(400).json({ error: "Invalid query", message });

		const isPlainObject = (x: unknown): x is Record<string, any> =>
			typeof x === "object" && x !== null && !Array.isArray(x);

		const hasExactlyOneKey = (obj: Record<string, any>) => Object.keys(obj).length === 1;

		const validateIsPattern = (s: string): boolean => {
			const starPositions = [...s].map((ch, i) => (ch === "*" ? i : -1)).filter((i) => i !== -1);
			if (starPositions.length === 0) return true;
			const last = s.length - 1;
			for (const p of starPositions) {
				if (p !== 0 && p !== last) return false;
			}
			if (starPositions.length > 2) return false;
			if (starPositions.length === 2 && !(starPositions[0] === 0 && starPositions[1] === last)) return false;
			return true;
		};

		type Filter =
			| { AND: Filter[] }
			| { OR: Filter[] }
			| { NOT: Filter }
			| { LT: Record<string, number> }
			| { GT: Record<string, number> }
			| { EQ: Record<string, number> }
			| { IS: Record<string, string> };

		const validateFilterObject = (f: any): Filter | null | { errorMessage: string } => {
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
					const nested = validateFilterObject(item);
					if (nested && "errorMessage" in (nested as any)) return nested as any;
				}
				return f as Filter;
			}

			if (op === "NOT") {
				if (!isPlainObject(val) || !hasExactlyOneKey(val)) return { errorMessage: "NOT must be a FILTER object" };
				const nested = validateFilterObject(val);
				if (nested && "errorMessage" in (nested as any)) return nested as any;
				return f as Filter;
			}

			if (op === "LT" || op === "GT" || op === "EQ") {
				if (!isPlainObject(val) || !hasExactlyOneKey(val)) {
					return { errorMessage: `${op} must be an object with one mfield of type number` };
				}
				const key = Object.keys(val)[0];
				const num = val[key];
				if (!M_FIELDS.has(key) || typeof num !== "number" || !Number.isFinite(num)) {
					return { errorMessage: `${op} must be an object with one mfield of type number` };
				}
				return f as Filter;
			}

			if (op === "IS") {
				if (!isPlainObject(val) || !hasExactlyOneKey(val)) {
					return { errorMessage: `IS must be an object with one sfield of type string` };
				}
				const key = Object.keys(val)[0];
				const str = val[key];
				if (!S_FIELDS.has(key) || typeof str !== "string") {
					return { errorMessage: `IS must be an object with one sfield of type string` };
				}
				if (!validateIsPattern(str)) return { errorMessage: "IS asterisks can only be first or last character" };
				return f as Filter;
			}

			return { errorMessage: "WHERE must be an object with at most one FILTER" };
		};

		if (!isPlainObject(query)) {
			invalidQuery("Missing WHERE");
			return;
		}

		const where = query.WHERE;
		const options = query.OPTIONS;

		if (where === undefined) {
			invalidQuery("Missing WHERE");
			return;
		}
		if (options === undefined) {
			invalidQuery("Missing OPTIONS");
			return;
		}

		if (!isPlainObject(where) || Object.keys(where).length > 1) {
			invalidQuery("WHERE must be an object with at most one FILTER");
			return;
		}

		const filterValidated = validateFilterObject(where);
		if (filterValidated && "errorMessage" in (filterValidated as any)) {
			invalidQuery((filterValidated as any).errorMessage);
			return;
		}

		if (!isPlainObject(options)) {
			invalidQuery("OPTIONS must be an object with COLUMNS and optional ORDER");
			return;
		}

		const columnsRaw = options.COLUMNS;
		const orderRaw = options.ORDER;

		if (columnsRaw === undefined) {
			invalidQuery("Missing COLUMNS");
			return;
		}
		if (!Array.isArray(columnsRaw) || columnsRaw.length === 0 || columnsRaw.some((c) => typeof c !== "string")) {
			invalidQuery("Missing COLUMNS");
			return;
		}

		for (const c of columnsRaw) {
			if (!M_FIELDS.has(c) && !S_FIELDS.has(c)) {
				invalidQuery("Unknown key in COLUMNS");
				return;
			}
		}

		if (orderRaw !== undefined) {
			if (typeof orderRaw !== "string" || !columnsRaw.includes(orderRaw)) {
				invalidQuery("ORDER must be a key in COLUMNS");
				return;
			}
		}

		type OfferingRecord = {
			title: string;
			dept: string;
			code: string;
			instructor: string;
			year: number;
			avg: number;
			pass: number;
			fail: number;
			audit: number;
		};

		const files = await fs.readdir(datadir);
		const sectionFiles = files.filter((f) => isSectionFile(f));
		const courseCache = new Map<string, any>();

		const loadCourse = async (courseId: string) => {
			if (courseCache.has(courseId)) return courseCache.get(courseId);
			try {
				const raw = await fs.readFile(`${datadir}/${courseId}.json`, "utf-8");
				const course = JSON.parse(raw);
				courseCache.set(courseId, course);
				return course;
			} catch {
				courseCache.set(courseId, null);
				return null;
			}
		};

		const allOfferings: OfferingRecord[] = [];
		for (const sf of sectionFiles) {
			const [courseId] = sf.split(".");
			const course = await loadCourse(courseId);
			if (!course) continue;

			let section: any;
			try {
				const raw = await fs.readFile(`${datadir}/${sf}`, "utf-8");
				section = JSON.parse(raw);
			} catch {
				continue;
			}

			if (
				typeof course.title !== "string" ||
				typeof course.dept !== "string" ||
				typeof course.code !== "string" ||
				typeof section.instructor !== "string" ||
				typeof section.year !== "number" ||
				typeof section.avg !== "number" ||
				typeof section.pass !== "number" ||
				typeof section.fail !== "number" ||
				typeof section.audit !== "number"
			)
				continue;

			allOfferings.push({
				title: course.title,
				dept: course.dept,
				code: course.code,
				instructor: section.instructor,
				year: section.year,
				avg: section.avg,
				pass: section.pass,
				fail: section.fail,
				audit: section.audit,
			});
		}

		const matchIS = (value: string, pattern: string) => {
			const startsStar = pattern.startsWith("*");
			const endsStar = pattern.endsWith("*");
			const core = pattern.replace(/^\*/, "").replace(/\*$/, "");
			if (!startsStar && !endsStar) return value === core;
			if (startsStar && !endsStar) return value.endsWith(core);
			if (!startsStar && endsStar) return value.startsWith(core);
			return value.includes(core);
		};

		type Filter2 = typeof filterValidated extends null
			? never
			: Exclude<typeof filterValidated, { errorMessage: string }>;

		const evalFilter = (record: OfferingRecord, f: any): boolean => {
			if (!f) return true;
			const op = Object.keys(f)[0];
			const val: any = f[op];
			if (op === "AND") return val.every((child: any) => evalFilter(record, child));
			if (op === "OR") return val.some((child: any) => evalFilter(record, child));
			if (op === "NOT") return !evalFilter(record, val);
			if (op === "LT" || op === "GT" || op === "EQ") {
				const k = Object.keys(val)[0];
				const n = val[k];
				const v = (record as any)[k];
				if (typeof v !== "number") return false;
				if (op === "LT") return v < n;
				if (op === "GT") return v > n;
				return v === n;
			}
			const k = Object.keys(val)[0];
			const s = val[k];
			const v = (record as any)[k];
			if (typeof v !== "string") return false;
			return matchIS(v, s);
		};

		let results = allOfferings.filter((r) => evalFilter(r, filterValidated === null ? null : filterValidated));

		if (results.length > RESULT_LIMIT) {
			res.status(413).json({
				error: "Too many results",
				message: "Query would return more than 5000 results",
				limit: RESULT_LIMIT,
			});
			return;
		}

		if (typeof orderRaw === "string") {
			const k = orderRaw;
			results = results.slice().sort((a: any, b: any) => {
				const av = a[k],
					bv = b[k];
				if (typeof av === "number" && typeof bv === "number") {
					return av < bv ? -1 : av > bv ? 1 : 0;
				}
				const as = String(av),
					bs = String(bv);
				return as < bs ? -1 : as > bs ? 1 : 0;
			});
		}

		const projected = results.map((r) => {
			const out: Record<string, any> = {};
			for (const c of columnsRaw) out[c] = (r as any)[c];
			return out;
		});

		res.status(200).json(projected);
	});

	app.post("/api/v2/search", async (req, res) => {
		const fields: Record<string, string> = {};
		const kind = req.body?.kind;
		const query = req.body?.query;

		if (kind === undefined) fields.kind = "required but missing";
		else if (kind !== "course_offerings" && kind !== "facilities") {
			fields.kind = "expected to be course_offerings or facilities";
		}

		if (query === undefined) fields.query = "required but missing";
		else if (query === null || typeof query !== "object" || Array.isArray(query)) {
			fields.query = "expected an object";
		}

		if (Object.keys(fields).length > 0) {
			res.status(422).json({ error: "Validation failed", fields });
			return;
		}

		try {
			const results = await executeV2Search(kind as QueryKind, query);
			res.status(200).json(results);
		} catch (err: any) {
			if (err?.status === 413) {
				res.status(413).json({ error: "Too many results", message: err.message, limit: err.limit ?? 5000 });
				return;
			}
			res.status(400).json({ error: "Invalid query", message: err?.message ?? String(err) });
		}
	});

	app.use("/api/v1/courses", createCourseRouter(courseService));
	app.use(createSectionRoutes());

	app.use("/api/v2/buildings", createBuildingRouter(buildingService, roomService));

	app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
		if (err instanceof multer.MulterError) {
			res.status(400).json({ error: "Invalid upload", message: err.message });
			return;
		}
		if (err instanceof NotFoundError) {
			res.status(404).json({ error: "Not found", message: err.message });
			return;
		}
		if (err instanceof ValidationError) {
			res.status(422).json({ error: "Validation failed", fields: err.fields });
			return;
		}
		if (err instanceof AppError) {
			res.status(err.statusCode).json({ error: err.name, message: err.message });
			return;
		}
		next(err);
	});

	return app;
}

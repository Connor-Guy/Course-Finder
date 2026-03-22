import type {
	SearchFilters,
	SortDir,
	SortField,
	UploadResult,
	CourseRow,
	DatasetKind,
	DepartmentInsight,
	FacilityRoomTypeInsight,
} from "./types";

async function readErrorMessage(resp: Response): Promise<string> {
	try {
		const data = await resp.json();
		if (typeof data?.message === "string") return data.message;
		if (typeof data?.error === "string") return data.error;
		return JSON.stringify(data);
	} catch {
		const t = await resp.text().catch(() => "");
		return t || `${resp.status} ${resp.statusText}`;
	}
}

function sleep(ms: number) {
	return new Promise((r) => setTimeout(r, ms));
}

function buildWhere(filters: SearchFilters): any {
	const parts: any[] = [];

	if (filters.depts?.length) {
		const norm = filters.depts.map((d) => d.toLowerCase());
		if (norm.length === 1) parts.push({ IS: { dept: norm[0] } });
		else parts.push({ OR: norm.map((d) => ({ IS: { dept: d } })) });
	}

	const instr = (filters.instructor ?? "").trim();
	if (instr) {
		const safe = instr.replace(/\*/g, "");
		parts.push({ IS: { instructor: `*${safe}*` } });
	}

	const hasMin = typeof filters.yearMin === "number" && Number.isFinite(filters.yearMin);
	const hasMax = typeof filters.yearMax === "number" && Number.isFinite(filters.yearMax);

	if (hasMin) parts.push({ GT: { year: (filters.yearMin as number) - 1 } });
	if (hasMax) parts.push({ LT: { year: (filters.yearMax as number) + 1 } });

	if (parts.length === 0) return {};
	if (parts.length === 1) return parts[0];
	return { AND: parts };
}

export async function uploadDatasetZipAndWait(
	file: File,
	kind: DatasetKind
): Promise<UploadResult> {
	const fd = new FormData();
	fd.append("kind", kind);
	fd.append("archive", file);

	const startResp = await fetch("/api/v2/datasets", { method: "POST", body: fd });
	if (!startResp.ok) throw new Error(await readErrorMessage(startResp));

	const startData = await startResp.json();
	const id = startData?.id as string | undefined;
	if (!id) throw new Error("Upload accepted but no dataset id returned.");

	while (true) {
		await sleep(750);

		const stResp = await fetch(`/api/v2/datasets/${encodeURIComponent(id)}`);
		if (!stResp.ok) throw new Error(await readErrorMessage(stResp));
		const st = await stResp.json();

		if (st.status === "processing") continue;

		if (st.status === "failed") {
			throw new Error(st.message || "Dataset processing failed");
		}

		if (st.status === "completed") {
			const stats = st.stats || {};

			if (kind === "course_offerings") {
				return {
					coursesAdded: Number(stats.courses_added ?? 0),
					coursesModified: Number(stats.courses_modified ?? 0),
					sectionsAdded: Number(stats.sections_added ?? 0),
					sectionsModified: Number(stats.sections_modified ?? 0),
				};
			}

			return {
				buildingsAdded: Number(stats.buildings_added ?? 0),
				buildingsModified: Number(stats.buildings_modified ?? 0),
				roomsAdded: Number(stats.rooms_added ?? 0),
				roomsModified: Number(stats.rooms_modified ?? 0),
			};
		}

		throw new Error(`Unknown dataset status: ${String(st.status)}`);
	}
}

export async function searchCourses(args: {
	filters: SearchFilters;
	sortField?: SortField;
	sortDir?: SortDir;
}): Promise<{ results: CourseRow[] }> {
	const { filters, sortField, sortDir } = args;

	const COLUMNS = ["dept", "code", "title", "year", "instructor", "avg"];

	const body: any = {
		kind: "course_offerings",
		query: {
			WHERE: buildWhere(filters),
			OPTIONS: {
				COLUMNS,
				LIMIT: 5000,
			},
		},
	};

	if (sortField) {
		body.query.OPTIONS.ORDER = sortField;
	}

	const resp = await fetch("/api/v2/search", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});

	if (!resp.ok) throw new Error(await readErrorMessage(resp));

	const data = await resp.json();
	const rows = Array.isArray(data) ? (data as CourseRow[]) : [];

	if (sortField && sortDir === "desc") {
		return { results: rows.slice().reverse() };
	}

	return { results: rows };
}

async function postSearch(
	kind: DatasetKind,
	query: Record<string, unknown>,
): Promise<Array<Record<string, unknown>>> {
	const resp = await fetch("/api/v2/search", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ kind, query }),
	});
	if (!resp.ok) throw new Error(await readErrorMessage(resp));
	const data = await resp.json();
	return Array.isArray(data) ? data : [];
}

export async function fetchDepartmentInsights(): Promise<DepartmentInsight[]> {
	const rows = await postSearch("course_offerings", {
		WHERE: {},
		OPTIONS: {
			COLUMNS: ["dept", "avgGrade", "passTotal", "failTotal", "auditTotal"],
			ORDER: { dir: "DOWN", keys: ["passTotal"] },
		},
		TRANSFORMATIONS: {
			GROUP: ["dept"],
			APPLY: [
				{ avgGrade: { AVG: "avg" } },
				{ passTotal: { SUM: "pass" } },
				{ failTotal: { SUM: "fail" } },
				{ auditTotal: { SUM: "audit" } },
			],
		},
	});

	return rows
		.map((row) => {
			const pass = Number(row.passTotal ?? 0);
			const fail = Number(row.failTotal ?? 0);
			const audit = Number(row.auditTotal ?? 0);
			const enrollment = pass + fail + audit;
			return {
				dept: String(row.dept ?? "").toUpperCase(),
				enrollment,
				avgGrade: Number(row.avgGrade ?? 0),
				failRate: pass + fail === 0 ? 0 : (fail / (pass + fail)) * 100,
			} satisfies DepartmentInsight;
		})
		.filter((row) => row.dept.length > 0)
		.sort((a, b) => b.enrollment - a.enrollment);
}

export async function fetchFacilitiesRoomTypeInsights(): Promise<FacilityRoomTypeInsight[]> {
	const rows = await postSearch("facilities", {
		WHERE: {},
		OPTIONS: {
			COLUMNS: ["type", "rooms", "seats"],
			ORDER: { dir: "DOWN", keys: ["seats"] },
		},
		TRANSFORMATIONS: {
			GROUP: ["type"],
			APPLY: [
				{ rooms: { COUNT: "number" } },
				{ seats: { SUM: "seats" } },
			],
		},
	});

	return rows
		.map((row) => {
			const t = String(row.type ?? "").trim();
			return {
				roomType: t.length > 0 ? t : "Unknown",
				rooms: Number(row.rooms ?? 0),
				seats: Number(row.seats ?? 0),
			} satisfies FacilityRoomTypeInsight;
		})
		.filter((row) => row.rooms > 0 || row.seats > 0)
		.sort((a, b) => b.seats - a.seats);
}
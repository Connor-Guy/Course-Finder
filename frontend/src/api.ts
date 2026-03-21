import type {
	SearchFilters,
	SortDir,
	SortField,
	UploadResult,
	CourseRow,
	InsightCourseRow,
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

export async function fetchInsightCourses(): Promise<InsightCourseRow[]> {
	const body = {
		kind: "course_offerings",
		query: {
			WHERE: {},
			OPTIONS: {
				COLUMNS: ["dept", "code", "title", "year", "instructor", "avg", "pass", "fail", "audit"],
				ORDER: "year",
			},
		},
	};

	const resp = await fetch("/api/v1/search", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});

	if (!resp.ok) throw new Error(await readErrorMessage(resp));

	const data = await resp.json();
	const rows = Array.isArray(data) ? data : [];

	return rows.map((row) => ({
		dept: String(row.dept ?? ""),
		code: String(row.code ?? row.id ?? ""),
		title: String(row.title ?? ""),
		year: Number(row.year ?? 0),
		instructor: String(row.instructor ?? ""),
		avg: Number(row.avg ?? 0),
		pass: Number(row.pass ?? 0),
		fail: Number(row.fail ?? 0),
		audit: Number(row.audit ?? 0),
	}));
}

function sleep(ms: number) {
	return new Promise((r) => setTimeout(r, ms));
}

// Build WHERE filter object for your backend’s grammar
function buildWhere(filters: SearchFilters): any {
	const parts: any[] = [];

	// Dept: OR of exact matches
	if (filters.depts?.length) {
		const norm = filters.depts.map((d) => d.toLowerCase());
		if (norm.length === 1) parts.push({ IS: { dept: norm[0] } });
		else parts.push({ OR: norm.map((d) => ({ IS: { dept: d } })) });
	}

	// Instructor: partial match -> "*text*"
	const instr = (filters.instructor ?? "").trim();
	if (instr) {
		// Backend disallows '*' in middle; strip any user-provided '*'
		const safe = instr.replace(/\*/g, "");
		parts.push({ IS: { instructor: `*${safe}*` } });
	}

	// Year range: backend only has GT/LT/EQ, so implement inclusive range via > (min-1) and < (max+1)
	const hasMin = typeof filters.yearMin === "number" && Number.isFinite(filters.yearMin);
	const hasMax = typeof filters.yearMax === "number" && Number.isFinite(filters.yearMax);

	if (hasMin) parts.push({ GT: { year: (filters.yearMin as number) - 1 } });
	if (hasMax) parts.push({ LT: { year: (filters.yearMax as number) + 1 } });

	if (parts.length === 0) return {}; // WHERE:{} means no filter (allowed by your backend)
	if (parts.length === 1) return parts[0];
	return { AND: parts };
}

// ---- Upload ----
// POST /api/v1/datasets (multipart): kind=course_offerings, archive=<zip>
// then poll GET /api/v1/datasets/:id until completed/failed
export async function uploadDatasetZipAndWait(file: File): Promise<UploadResult> {
	const fd = new FormData();
	fd.append("kind", "course_offerings");
	fd.append("archive", file); // IMPORTANT: backend expects field name "archive"

	const startResp = await fetch("/api/v1/datasets", { method: "POST", body: fd });
	if (!startResp.ok) throw new Error(await readErrorMessage(startResp));

	const startData = await startResp.json();
	const id = startData?.id as string | undefined;
	if (!id) throw new Error("Upload accepted but no dataset id returned.");

	// Poll status
	while (true) {
		await sleep(750);

		const stResp = await fetch(`/api/v1/datasets/${encodeURIComponent(id)}`);
		if (!stResp.ok) throw new Error(await readErrorMessage(stResp));
		const st = await stResp.json();

		if (st.status === "processing") continue;

		if (st.status === "failed") {
			throw new Error(st.message || "Dataset processing failed");
		}

		if (st.status === "completed") {
			const stats = st.stats || {};
			return {
				coursesAdded: Number(stats.courses_added ?? 0),
				coursesModified: Number(stats.courses_modified ?? 0),
				sectionsAdded: Number(stats.sections_added ?? 0),
				sectionsModified: Number(stats.sections_modified ?? 0),
			};
		}

		throw new Error(`Unknown dataset status: ${String(st.status)}`);
	}
}

// ---- Search ----
// POST /api/v1/search with {kind, query:{WHERE, OPTIONS:{COLUMNS, ORDER?}}}
// Your backend returns projected array, so we cast into CourseRow
export async function searchCourses(args: {
	filters: SearchFilters;
	sortField?: SortField;
	sortDir?: SortDir; // NOTE: backend doesn’t support direction; we’ll ignore desc for now
}): Promise<{ results: CourseRow[] }> {
	const { filters, sortField, sortDir } = args;

	const COLUMNS = ["dept", "code", "title", "year", "instructor", "avg"];

	const body: any = {
		kind: "course_offerings",
		query: {
			WHERE: buildWhere(filters),
			OPTIONS: {
				COLUMNS,
			},
		},
	};

	// Backend supports ORDER as a single key (ascending only)
	if (sortField) {
		body.query.OPTIONS.ORDER = sortField;
	}

	const resp = await fetch("/api/v1/search", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});

	if (!resp.ok) throw new Error(await readErrorMessage(resp));

	const data = await resp.json();
	const rows = Array.isArray(data) ? (data as CourseRow[]) : [];

	// If user clicked “desc”, backend can’t do it; do a *client-side reverse* as a workaround.
	// If your rubric strictly requires server-side direction, you’ll need to extend backend.
	if (sortField && sortDir === "desc") {
		return { results: rows.slice().reverse() };
	}

	return { results: rows };
}

import { useEffect, useMemo, useState } from "react";
import "./styles.css";
import type {
	CourseRow,
	InsightCourseRow,
	SearchFilters,
	SortDir,
	SortField,
	UploadResult,
} from "./types";
import { DatasetUploader } from "./components/DatasetUploader";
import { Filters } from "./components/Filters";
import { ResultsTable } from "./components/ResultsTable";
import { fetchInsightCourses, searchCourses } from "./api";
import { InsightsDashboard } from "./components/InsightsDashboard";


type AppStatus = "ready" | "processing" | "error";

export default function App() {
	// Upload state
	const [status, setStatus] = useState<AppStatus>("ready");
	const [uploadResult, setUploadResult] = useState<UploadResult | null>(null);
	const [uploadError, setUploadError] = useState<string | null>(null);

	// Search state
	const [filters, setFilters] = useState<SearchFilters>({ depts: [], instructor: "" });
	const [sortField, setSortField] = useState<SortField>("dept");
	const [sortDir, setSortDir] = useState<SortDir>("asc");
	const [rows, setRows] = useState<CourseRow[]>([]);
	const [loading, setLoading] = useState(false);
	const [searchError, setSearchError] = useState<string | null>(null);

	// Chart state
	const [insightRows, setInsightRows] = useState<InsightCourseRow[]>([]);
	const [insightLoading, setInsightLoading] = useState(false);
	const [insightError, setInsightError] = useState<string | null>(null);

	const statusPill = useMemo(() => {
		if (status === "processing") return { text: "Processing…", className: "pill pill-warn" };
		if (status === "error") return { text: "Error", className: "pill pill-err" };
		return { text: "Ready", className: "pill pill-ok" };
	}, [status]);

	async function runSearch(next?: { filters?: SearchFilters; sortField?: SortField; sortDir?: SortDir }) {
		setLoading(true);
		setSearchError(null);
		try {
			const f = next?.filters ?? filters;
			const sf = next?.sortField ?? sortField;
			const sd = next?.sortDir ?? sortDir;
			const resp = await searchCourses({ filters: f, sortField: sf, sortDir: sd });
			setRows(resp.results);
		} catch (e: any) {
			setSearchError(e?.message ?? String(e));
			setRows([]);
		} finally {
			setLoading(false);
		}
	}

	async function loadInsights() {
		setInsightLoading(true);
		setInsightError(null);

		try {
			setInsightRows(await fetchInsightCourses());
		} catch (e: any) {
			setInsightError(e?.message ?? String(e));
			setInsightRows([]);
		} finally {
			setInsightLoading(false);
		}
	}

	// Required: table shows data on initial load
	useEffect(() => {
		void runSearch();
		void loadInsights();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	function onApplyFilters(nextFilters: SearchFilters) {
		setFilters(nextFilters);
		void runSearch({ filters: nextFilters });
	}

	function onSortClick(field: SortField) {
		const nextDir: SortDir = field === sortField ? (sortDir === "asc" ? "desc" : "asc") : "asc";
		setSortField(field);
		setSortDir(nextDir);
		void runSearch({ sortField: field, sortDir: nextDir });
	}

	return (
		<div className="page">
			<header className="header">
				<div>
					<div className="title">Course Explorer</div>
					<div className="subtitle">Upload datasets and explore course offerings</div>
				</div>
				<div className={statusPill.className}>{statusPill.text}</div>
			</header>

			<section className="card">
				<h2>Dataset Management</h2>

				<DatasetUploader
					onProcessingStart={() => {
						setStatus("processing");
						setUploadResult(null);
						setUploadError(null);
					}}
					onSuccess={(res) => {
						setStatus("ready");
						setUploadResult(res);
						setUploadError(null);
						void runSearch();
						void loadInsights();
					}}
					onError={(msg) => {
						setStatus("error");
						setUploadError(msg);
					}}
				/>

				{status === "processing" && (
					<div className="banner banner-warn">
						<div className="spinner" /> Processing… please wait.
					</div>
				)}

				{uploadResult && (
					<div className="banner banner-ok">
						<div><b>Processing complete</b></div>
						<div className="metrics">
							<div className="metric">
								<div className="metric-label">Courses added</div>
								<div className="metric-value">{uploadResult.coursesAdded}</div>
							</div>
							<div className="metric">
								<div className="metric-label">Courses modified</div>
								<div className="metric-value">{uploadResult.coursesModified}</div>
							</div>
							<div className="metric">
								<div className="metric-label">Sections added</div>
								<div className="metric-value">{uploadResult.sectionsAdded}</div>
							</div>
							<div className="metric">
								<div className="metric-label">Sections modified</div>
								<div className="metric-value">{uploadResult.sectionsModified}</div>
							</div>
						</div>
					</div>
				)}

				{uploadError && <div className="banner banner-err"><b>Upload failed:</b> {uploadError}</div>}
			</section>

			<InsightsDashboard
	rows={insightRows}
	loading={insightLoading}
	error={insightError}
/>

			<section className="grid">
				<div className="card">
					<h2>Filters</h2>
					<Filters value={filters} onApply={onApplyFilters} disabled={loading} />
					{searchError && <div className="banner banner-err">Search error: {searchError}</div>}
				</div>

				<div className="card">
					<div className="resultsHeader">
						<h2 style={{ margin: 0 }}>Results</h2>
						<span className="muted">{loading ? "Searching…" : `Rows: ${rows.length}`}</span>
					</div>

					<ResultsTable
						rows={rows}
						sortField={sortField}
						sortDir={sortDir}
						loading={loading}
						onSortClick={onSortClick}
					/>
				</div>
			</section>
		</div>
	);
}

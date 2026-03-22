import type { CourseRow, SortDir, SortField } from "../types";

const COLS: { key: SortField; label: string }[] = [
	{ key: "dept", label: "Dept" },
	{ key: "code", label: "Code" },
	{ key: "title", label: "Title" },
	{ key: "year", label: "Year" },
	{ key: "instructor", label: "Instructor" },
	{ key: "avg", label: "Avg" },
];

export function ResultsTable(props: {
	rows: CourseRow[];
	sortField: SortField;
	sortDir: SortDir;
	loading: boolean;
	onSortClick: (field: SortField) => void;
}) {
	const showTable = props.loading || props.rows.length > 0;

	return (
		<div className="tableWrap">
			{showTable && (
				<div className="tableScroll" aria-label="Course search results">
					<table className="table">
						<thead>
							<tr>
								{COLS.map((c) => {
									const active = c.key === props.sortField;
									const arrow = active ? (props.sortDir === "asc" ? "▲" : "▼") : "↕";
									return (
										<th key={c.key}>
											<button
												className={`thBtn ${active ? "active" : ""}`}
												onClick={() => props.onSortClick(c.key)}
												disabled={props.loading}
											>
												{c.label} <span className="arrow">{arrow}</span>
											</button>
										</th>
									);
								})}
							</tr>
						</thead>
						<tbody>
							{props.rows.map((r, idx) => (
								<tr key={`${r.dept}-${r.code}-${r.year}-${idx}`}>
									<td>{r.dept}</td>
									<td>{r.code}</td>
									<td className="titleCell">{r.title}</td>
									<td>{r.year}</td>
									<td>{r.instructor}</td>
									<td>{Number.isFinite(r.avg) ? r.avg.toFixed(1) : ""}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}

			{!props.loading && props.rows.length === 0 && (
				<div className="empty">No results match your filters.</div>
			)}

			{props.loading && (
				<div className="overlay">
					<div className="spinner" /> Loading…
				</div>
			)}
		</div>
	);
}

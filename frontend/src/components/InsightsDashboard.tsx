import { useMemo, useState } from "react";
import {
	Bar,
	BarChart,
	Brush,
	CartesianGrid,
	Legend,
	Line,
	LineChart,
	ResponsiveContainer,
	Scatter,
	ScatterChart,
	Tooltip,
	XAxis,
	YAxis,
	ZAxis,
} from "recharts";
import type { InsightCourseRow } from "../types";

type Props = {
	rows: InsightCourseRow[];
	loading: boolean;
	error?: string | null;
};

type DeptSummary = {
	dept: string;
	sections: number;
	seats: number;
	avgGrade: number;
	failRate: number;
};

function round(value: number, digits = 1) {
	const factor = 10 ** digits;
	return Math.round(value * factor) / factor;
}

export function InsightsDashboard({ rows, loading, error }: Props) {
	const [topCount, setTopCount] = useState(10);
	const [trendDepts, setTrendDepts] = useState<string[]>(["CPSC", "MATH", "STAT"]);

	const deptSummary = useMemo<DeptSummary[]>(() => {
		const grouped = new Map<
			string,
			{ sections: number; seats: number; avgSum: number; fail: number; pass: number }
		>();

		for (const row of rows) {
			const dept = row.dept?.toUpperCase?.() ?? "UNKNOWN";
			const seats = Math.max(0, row.pass + row.fail + row.audit);
			const prev = grouped.get(dept) ?? {
				sections: 0,
				seats: 0,
				avgSum: 0,
				fail: 0,
				pass: 0,
			};

			prev.sections += 1;
			prev.seats += seats;
			prev.avgSum += row.avg;
			prev.fail += row.fail;
			prev.pass += row.pass;

			grouped.set(dept, prev);
		}

		return Array.from(grouped.entries())
			.map(([dept, value]) => ({
				dept,
				sections: value.sections,
				seats: value.seats,
				avgGrade: round(value.avgSum / Math.max(value.sections, 1)),
				failRate: round((value.fail / Math.max(value.pass + value.fail, 1)) * 100, 2),
			}))
			.sort((a, b) => b.seats - a.seats);
	}, [rows]);

	const scatterData = useMemo(
		() =>
			deptSummary
				.slice(0, topCount)
				.map((item) => ({ ...item, size: Math.max(8, Math.sqrt(item.sections) * 6) })),
		[deptSummary, topCount],
	);

	const availableDepts = deptSummary.slice(0, 12).map((item) => item.dept);

	const yearTrend = useMemo(() => {
		const filtered = trendDepts.length
			? rows.filter((row) => trendDepts.includes(row.dept.toUpperCase()))
			: rows;

		const years = new Map<number, Record<string, number | string>>();
		const counts = new Map<string, number>();

		for (const row of filtered) {
			const year = row.year;
			const dept = row.dept.toUpperCase();
			const yearEntry = years.get(year) ?? { year };
			const key = `${year}-${dept}`;

			yearEntry[dept] = Number(yearEntry[dept] ?? 0) + row.avg;
			counts.set(key, (counts.get(key) ?? 0) + 1);
			years.set(year, yearEntry);
		}

		return Array.from(years.values())
			.sort((a, b) => Number(a.year) - Number(b.year))
			.map((entry) => {
				const next: Record<string, number | string | null> = { year: entry.year };

				for (const dept of trendDepts) {
					const key = `${entry.year}-${dept}`;
					const total = Number(entry[dept] ?? 0);
					const count = counts.get(key) ?? 0;
					next[dept] = count ? round(total / count) : null;
				}

				return next;
			});
	}, [rows, trendDepts]);

	function toggleTrendDept(dept: string) {
		setTrendDepts((current) =>
			current.includes(dept) ? current.filter((d) => d !== dept) : [...current, dept].slice(-4),
		);
	}

	return (
		<section className="card">
			<div className="resultsHeader">
				<div>
					<h2 style={{ margin: 0 }}>Data Insights</h2>
					<div className="muted">Interactive views built from backend course data.</div>
				</div>
				<span className="muted">{loading ? "Loading insights…" : `${rows.length} sections analyzed`}</span>
			</div>

			{error && <div className="banner banner-err">Insight error: {error}</div>}
			{!error && !loading && rows.length === 0 && (
				<div className="empty">No data available for insights yet.</div>
			)}

			{rows.length > 0 && (
				<div className="insightGrid">
					<div className="insightCard">
						<div className="insightHead">
							<div>
								<h3>Enrollment concentration by department</h3>
								<p>Shows which departments account for the most occupied seats.</p>
							</div>
						</div>

						<div className="chartWrap">
							<ResponsiveContainer width="100%" height={320}>
								<BarChart data={deptSummary}>
									<CartesianGrid strokeDasharray="3 3" />
									<XAxis dataKey="dept" />
									<YAxis />
									<Tooltip formatter={(value: number) => [value.toLocaleString(), "Seats"]} />
									<Legend />
									<Bar dataKey="seats" name="Total seats" />
									<Brush dataKey="dept" height={22} travellerWidth={10} />
								</BarChart>
							</ResponsiveContainer>
						</div>
					</div>

					<div className="insightCard">
						<div className="insightHead spread">
							<div>
								<h3>Grade vs. failure pressure</h3>
								<p>Compares average grade to failure rate for the busiest departments.</p>
							</div>

							<label className="rangeControl">
								<span>Departments shown</span>
								<input
									type="range"
									min="5"
									max={Math.max(5, Math.min(20, deptSummary.length))}
									value={Math.min(topCount, Math.max(5, Math.min(20, deptSummary.length)))}
									onChange={(e) => setTopCount(Number(e.target.value))}
								/>
							</label>
						</div>

						<div className="chartWrap">
							<ResponsiveContainer width="100%" height={320}>
								<ScatterChart>
									<CartesianGrid strokeDasharray="3 3" />
									<XAxis type="number" dataKey="avgGrade" name="Average grade" unit="%" />
									<YAxis type="number" dataKey="failRate" name="Failure rate" unit="%" />
									<ZAxis type="number" dataKey="size" range={[80, 500]} />
									<Tooltip
										cursor={{ strokeDasharray: "3 3" }}
										formatter={(value: number, name: string) => [round(value, 2), name]}
										labelFormatter={(_, payload) => payload?.[0]?.payload?.dept ?? "Department"}
									/>
									<Scatter name="Departments" data={scatterData} />
								</ScatterChart>
							</ResponsiveContainer>
						</div>
					</div>

					<div className="insightCard insightCardWide">
						<div className="insightHead spread">
							<div>
								<h3>Average grade trend over time</h3>
								<p>Lets planners compare grade movement across selected departments.</p>
							</div>

							<div className="chipRow">
								{availableDepts.map((dept) => (
									<button
										key={dept}
										type="button"
										className={`chip ${trendDepts.includes(dept) ? "chipActive" : ""}`}
										onClick={() => toggleTrendDept(dept)}
									>
										{dept}
									</button>
								))}
							</div>
						</div>

						<div className="chartWrap">
							<ResponsiveContainer width="100%" height={340}>
								<LineChart data={yearTrend}>
									<CartesianGrid strokeDasharray="3 3" />
									<XAxis dataKey="year" />
									<YAxis domain={[50, 100]} />
									<Tooltip />
									<Legend />
									{trendDepts.map((dept) => (
										<Line key={dept} type="monotone" dataKey={dept} connectNulls dot={false} />
									))}
								</LineChart>
							</ResponsiveContainer>
						</div>
					</div>
				</div>
			)}
		</section>
	);
}
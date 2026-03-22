import { useMemo, useState } from "react";
import {
	Bar,
	BarChart,
	Brush,
	CartesianGrid,
	Cell,
	LabelList,
	Legend,
	Pie,
	PieChart,
	ResponsiveContainer,
	Scatter,
	ScatterChart,
	Tooltip,
	XAxis,
	YAxis,
	ZAxis,
} from "recharts";
import type { DepartmentInsight, FacilityRoomTypeInsight } from "../types";
import { displayRoomTypeLabel } from "../utils/roomTypeLabels";

type Props = {
	deptRows: DepartmentInsight[];
	facilityRows: FacilityRoomTypeInsight[];
	loading: boolean;
	error?: string | null;
};

const PIE_COLORS = [
	"#6366f1",
	"#22c55e",
	"#f97316",
	"#ec4899",
	"#14b8a6",
	"#eab308",
	"#a855f7",
	"#64748b",
];

function round(value: number, digits = 1) {
	const factor = 10 ** digits;
	return Math.round(value * factor) / factor;
}

type ScatterDatum = DepartmentInsight & { size: number };

const SCATTER_HIT_PADDING = 10;
const SCATTER_MIN_HIT_RADIUS = 14;

function scatterSymbolRadius(size: number) {
	return Math.sqrt(Math.max(size, 1) / Math.PI);
}

/** Visible dot plus a larger transparent circle on top so small / tight points are easier to hover. */
function deptScatterShape(props: unknown) {
	const p = props as { cx?: number; cy?: number; size?: number; fill?: string };
	const { cx, cy, size = 64, fill } = p;
	if (cx == null || cy == null) return <g />;
	const r = scatterSymbolRadius(size);
	const hitR = Math.max(r + SCATTER_HIT_PADDING, SCATTER_MIN_HIT_RADIUS);
	return (
		<g>
			<circle cx={cx} cy={cy} r={r} fill={fill} />
			<circle cx={cx} cy={cy} r={hitR} fill="transparent" stroke="none" aria-hidden />
		</g>
	);
}

function deptScatterActiveShape(props: unknown) {
	const p = props as { cx?: number; cy?: number; size?: number; fill?: string };
	const { cx, cy, size = 64, fill } = p;
	if (cx == null || cy == null) return <g />;
	const r = scatterSymbolRadius(size) + 2;
	const hitR = Math.max(r + SCATTER_HIT_PADDING, SCATTER_MIN_HIT_RADIUS);
	return (
		<g>
			<circle cx={cx} cy={cy} r={r} fill={fill} stroke="hsl(220 15% 22%)" strokeWidth={2} />
			<circle cx={cx} cy={cy} r={hitR} fill="transparent" stroke="none" aria-hidden />
		</g>
	);
}

export function InsightsDashboard({ deptRows, facilityRows, loading, error }: Props) {
	const [topCount, setTopCount] = useState(10);
	const [activePieIndex, setActivePieIndex] = useState<number | undefined>(undefined);

	const deptSummary = useMemo(() => deptRows.slice(), [deptRows]);

	const scatterData = useMemo((): ScatterDatum[] => {
		return deptSummary
			.slice(0, topCount)
			.map((item) => ({ ...item, size: Math.max(8, Math.sqrt(item.enrollment) / 2) }));
	}, [deptSummary, topCount]);

	const pieData = useMemo(
		() =>
			facilityRows.map((row) => ({
				name: displayRoomTypeLabel(row.roomType),
				rooms: row.rooms,
				seats: row.seats,
			})),
		[facilityRows],
	);

	const totalSeats = useMemo(() => pieData.reduce((sum, d) => sum + d.seats, 0), [pieData]);

	const hasAny = deptRows.length > 0 || facilityRows.length > 0;

	return (
		<section className="card">
			<div className="resultsHeader">
				<div>
					<h2 style={{ margin: 0 }}>Data Insights</h2>
					<div className="muted">
						Course insights from <code>course_offerings</code>; facilities insight from{" "}
						<code>facilities</code> (when loaded on the server).
					</div>
				</div>
				<span className="muted">
					{loading
						? "Loading insights…"
						: `${deptRows.length} depts · ${facilityRows.length} room-type groups`}
				</span>
			</div>

			{error && <div className="banner banner-err">Insight error: {error}</div>}
			{!error && !loading && !hasAny && (
				<div className="empty">No data available for insights yet.</div>
			)}

			{hasAny && (
				<div className="insightGrid">
					{deptRows.length > 0 && (
						<div className="insightCard">
							<div className="insightHead">
								<div>
									<h3>Enrollment demand by department</h3>
									<p className="insightKind">
										<span className="kindPill kindPillCourse">course_offerings</span>
									</p>
									<p>Highlights where most learners are concentrated across UBC departments.</p>
								</div>
							</div>

							<div className="chartWrap">
								<ResponsiveContainer width="100%" height={320}>
									<BarChart data={deptSummary} margin={{ top: 8, right: 8, left: 8, bottom: 28 }}>
										<CartesianGrid strokeDasharray="3 3" />
										<XAxis dataKey="dept" label={{ value: "Department", position: "insideBottom", offset: -18 }} />
										<YAxis
											label={{
												value: "Students (pass + fail + audit)",
												angle: -90,
												position: "insideLeft",
												style: { textAnchor: "middle" },
											}}
										/>
										<Tooltip
											formatter={(value: number) => [Number(value).toLocaleString(), "Students"]}
										/>
										<Legend />
										<Bar dataKey="enrollment" name="Enrollment" />
										<Brush dataKey="dept" height={22} travellerWidth={10} />
									</BarChart>
								</ResponsiveContainer>
							</div>
						</div>
					)}

					{deptRows.length > 0 && (
						<div className="insightCard">
							<div className="insightHead spread">
								<div>
									<h3>Grade outcomes and failure pressure</h3>
									<p className="insightKind">
										<span className="kindPill kindPillCourse">course_offerings</span>
									</p>
									<p>Compares average grade against failure rate in high-demand departments.</p>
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

							<div className="chartWrap scatterDeptChart">
								<ResponsiveContainer width="100%" height={320}>
									<ScatterChart layout="horizontal" margin={{ top: 8, right: 8, left: 8, bottom: 28 }}>
										<CartesianGrid strokeDasharray="3 3" />
										<XAxis
											type="number"
											dataKey="avgGrade"
											name="Average grade"
											unit="%"
											label={{ value: "Avg grade (%)", position: "insideBottom", offset: -18 }}
										/>
										<YAxis
											type="number"
											dataKey="failRate"
											name="Failure rate"
											unit="%"
											label={{
												value: "Fail rate (%)",
												angle: -90,
												position: "insideLeft",
												style: { textAnchor: "middle" },
											}}
										/>
										<ZAxis type="number" dataKey="size" name="Students" range={[80, 500]} />
										<Tooltip
											cursor={{ strokeDasharray: "3 3" }}
											formatter={(
												value: number,
												name: string,
												item: { dataKey?: unknown; payload?: ScatterDatum },
											) => {
												if (item.dataKey === "size" && item.payload?.enrollment != null) {
													return [item.payload.enrollment.toLocaleString(), "Students"];
												}
												return [round(value, 2), name];
											}}
											labelFormatter={(_, payload) =>
												(payload as { payload?: { dept?: string } }[])?.[0]?.payload?.dept ??
												"Department"
											}
										/>
										<Scatter
											name="Departments"
											data={scatterData}
											shape={deptScatterShape}
											activeShape={deptScatterActiveShape}
										>
											<LabelList dataKey="dept" position="top" fontSize={11} />
										</Scatter>
									</ScatterChart>
								</ResponsiveContainer>
							</div>
						</div>
					)}

					<div className="insightCard insightCardWide">
						<div className="insightHead spread">
							<div>
								<h3>Room inventory by type (seats)</h3>
								<p className="insightKind">
									<span className="kindPill kindPillFacilities">facilities</span>
								</p>
								<p>
								Shows how total seat capacity is distributed across room types (e.g. lecture vs
									seminar), useful for space planning.
								</p>
							</div>
						</div>

						{facilityRows.length === 0 ? (
							<div className="empty">
								No facilities data returned from the API yet. When the server has processed a
								facilities dataset, this chart fills automatically—no extra UI steps are required
								for viewers.
							</div>
						) : (
							<div className="chartWrap">
								<ResponsiveContainer width="100%" height={340}>
									<PieChart margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
										<Pie
											data={pieData}
											dataKey="seats"
											nameKey="name"
											name="Seat share by room type"
											cx="50%"
											cy="50%"
											innerRadius={70}
											outerRadius={120}
											paddingAngle={2}
											activeIndex={activePieIndex}
											onMouseEnter={(_, idx) => setActivePieIndex(idx)}
											onMouseLeave={() => setActivePieIndex(undefined)}
										>
											{pieData.map((_, index) => (
												<Cell key={`cell-${index}`} fill={PIE_COLORS[index % PIE_COLORS.length]} />
											))}
										</Pie>
										<Tooltip
											formatter={(value: number, _name, props) => {
												const payload = props?.payload as { seats: number; rooms: number; name: string };
												const pct =
													totalSeats > 0 ? round((value / totalSeats) * 100, 1) : 0;
												return [
													`${value.toLocaleString()} seats (${pct}%) · ${payload?.rooms ?? 0} rooms`,
													payload?.name ?? "Type",
												];
											}}
										/>
										<Legend
											layout="horizontal"
											verticalAlign="bottom"
											wrapperStyle={{ fontSize: 12 }}
										/>
									</PieChart>
								</ResponsiveContainer>
							</div>
						)}
					</div>
				</div>
			)}
		</section>
	);
}

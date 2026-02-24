import { useEffect, useState } from "react";
import type { SearchFilters } from "../types";

const COMMON_DEPTS = ["CPSC", "MATH", "STAT", "ENGL", "BIOL", "CHEM", "PHYS", "ECON"];

export function Filters(props: {
	value: SearchFilters;
	onApply: (filters: SearchFilters) => void;
	disabled?: boolean;
}) {
	const [local, setLocal] = useState<SearchFilters>(props.value);

	useEffect(() => setLocal(props.value), [props.value]);

	function toggleDept(dept: string) {
		const set = new Set(local.depts);
		set.has(dept) ? set.delete(dept) : set.add(dept);
		setLocal({ ...local, depts: Array.from(set).sort() });
	}

	const yearError =
		local.yearMin !== undefined &&
		local.yearMax !== undefined &&
		local.yearMin > local.yearMax
			? "Min year cannot be greater than max year."
			: null;

	return (
		<div className="filters">
			<div className="field">
				<div className="label">Departments</div>
				<div className="deptGrid">
					{COMMON_DEPTS.map((d) => (
						<label key={d} className="check">
							<input
								type="checkbox"
								checked={local.depts.includes(d)}
								disabled={props.disabled}
								onChange={() => toggleDept(d)}
							/>
							{d}
						</label>
					))}
				</div>
				<div className="muted">Select one or more.</div>
			</div>

			<div className="field">
				<div className="label">Year range</div>
				<div className="row">
					<input
						type="number"
						placeholder="From"
						value={local.yearMin ?? ""}
						disabled={props.disabled}
						onChange={(e) =>
							setLocal({ ...local, yearMin: e.target.value === "" ? undefined : Number(e.target.value) })
						}
					/>
					<input
						type="number"
						placeholder="To"
						value={local.yearMax ?? ""}
						disabled={props.disabled}
						onChange={(e) =>
							setLocal({ ...local, yearMax: e.target.value === "" ? undefined : Number(e.target.value) })
						}
					/>
				</div>
				{yearError && <div className="inlineErr">{yearError}</div>}
			</div>

			<div className="field">
				<div className="label">Instructor (partial match)</div>
				<input
					type="text"
					placeholder="e.g., smith"
					value={local.instructor ?? ""}
					disabled={props.disabled}
					onChange={(e) => setLocal({ ...local, instructor: e.target.value })}
				/>
			</div>

			<div className="row">
				<button
					className="btn"
					disabled={props.disabled || !!yearError}
					onClick={() => props.onApply(local)}
				>
					Apply filters
				</button>
				<button
					className="btn btn-secondary"
					disabled={props.disabled}
					onClick={() => {
						const reset: SearchFilters = { depts: [], yearMin: undefined, yearMax: undefined, instructor: "" };
						setLocal(reset);
						props.onApply(reset);
					}}
				>
					Reset
				</button>
			</div>
		</div>
	);
}

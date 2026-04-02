export type QueryKind = "course_offerings" | "facilities";
export type SearchRow = Record<string, string | number>;

export type SearchFilterNode =
	| { AND: SearchFilterNode[] }
	| { OR: SearchFilterNode[] }
	| { NOT: SearchFilterNode }
	| { LT: Record<string, number> }
	| { GT: Record<string, number> }
	| { EQ: Record<string, number> }
	| { IS: Record<string, string> };

export type ApplyRule = {
	applyKey: string;
	token: "MAX" | "MIN" | "AVG" | "SUM" | "COUNT";
	field: string;
};

export type TransformationPlan = {
	group: string[];
	apply: ApplyRule[];
};

export type OrderPlan = {
	dir: "UP" | "DOWN";
	keys: string[];
};

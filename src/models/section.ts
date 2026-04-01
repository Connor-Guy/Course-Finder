export interface Section {
	id: string;
	instructor: string;
	year: number;
	avg: number;
	pass: number;
	fail: number;
	audit: number;
	links: {
		self: string;
		course: string;
	};
}

export type SectionBody = Pick<Section, "instructor" | "year" | "avg" | "pass" | "fail" | "audit">;

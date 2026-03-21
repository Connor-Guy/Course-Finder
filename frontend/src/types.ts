export type UploadResult = {
	coursesAdded: number;
	coursesModified: number;
	sectionsAdded: number;
	sectionsModified: number;
};

export type CourseRow = {
	dept: string;
	code: string;
	title: string;
	year: number;
	instructor: string;
	avg: number;
};

export type InsightCourseRow = CourseRow & {
	pass: number;
	fail: number;
	audit: number;
};

export type SortField = keyof Pick<
	CourseRow,
	"dept" | "code" | "title" | "year" | "instructor" | "avg"
>;

export type SortDir = "asc" | "desc";

export type SearchFilters = {
	depts: string[];
	yearMin?: number;
	yearMax?: number;
	instructor?: string;
};

export type SearchResponse = {
	total?: number;
	results: CourseRow[];
};

export type DatasetKind = "course_offerings" | "facilities";

export type UploadResult = {
	coursesAdded?: number;
	coursesModified?: number;
	sectionsAdded?: number;
	sectionsModified?: number;
	buildingsAdded?: number;
	buildingsModified?: number;
	roomsAdded?: number;
	roomsModified?: number;
};

export type CourseRow = {
	dept: string;
	code: string;
	title: string;
	year: number;
	instructor: string;
	avg: number;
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

export type DepartmentInsight = {
	dept: string;
	enrollment: number;
	avgGrade: number;
	failRate: number;
};

export type FacilityRoomTypeInsight = {
	roomType: string;
	rooms: number;
	seats: number;
};
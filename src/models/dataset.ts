export type DatasetStatus = "processing" | "completed" | "failed";

export type CourseOfferingsUploadStats = {
	files_total: number;
	files_processed: number;
	files_skipped: number;
	courses_seen: number;
	courses_added: number;
	courses_modified: number;
	sections_seen: number;
	sections_added: number;
	sections_modified: number;
};

export type FacilitiesUploadStats = {
	files_total: number;
	buildings_total: number;
	buildings_processed: number;
	buildings_skipped: number;
	buildings_added: number;
	buildings_modified: number;
	rooms_total: number;
	rooms_processed: number;
	rooms_skipped: number;
	rooms_added: number;
	rooms_modified: number;
};

export type DatasetRecord = {
	id: string;
	kind: "course_offerings" | "facilities";
	status: DatasetStatus;
	message: string;
	stats: CourseOfferingsUploadStats | FacilitiesUploadStats;
};

export type CourseOfferingInput = {
	id: string;
	Course: string;
	Title: string;
	Professor: string;
	Subject: string;
	Section: string;
	Year: string;
	Avg: number;
	Pass: number;
	Fail: number;
	Audit: number;
};

export type GeoPoint = {
	lat: number;
	lon: number;
};

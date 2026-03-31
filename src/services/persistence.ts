import * as fs from "node:fs/promises";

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

export function createPersistence(datadir: string) {
	const DATASET_FILE = `${datadir}/datasets.json`;

	// ── Path builders ──────────────────────────────────────────────

	function buildingPath(buildingID: string): string {
		return `${datadir}/${buildingID}.building.json`;
	}

	function roomPath(buildingID: string, roomID: string): string {
		return `${datadir}/${buildingID}.${roomID}.room.json`;
	}

	// ── Filename classifiers ───────────────────────────────────────

	function isCourseFile(file: string): boolean {
		return (
			file.endsWith(".json") &&
			!file.endsWith(".building.json") &&
			!file.endsWith(".room.json") &&
			file !== "datasets.json" &&
			file.split(".").length === 2
		);
	}

	function isSectionFile(file: string, courseID?: string): boolean {
		const matchesShape =
			file.endsWith(".json") &&
			!file.endsWith(".building.json") &&
			!file.endsWith(".room.json") &&
			file.split(".").length === 3;

		return matchesShape && (courseID === undefined || file.startsWith(`${courseID}.`));
	}

	function isBuildingFile(file: string): boolean {
		return file.endsWith(".building.json");
	}

	function isRoomFile(file: string, buildingID?: string): boolean {
		return file.endsWith(".room.json") && (buildingID === undefined || file.startsWith(`${buildingID}.`));
	}

	// ── Generic I/O ────────────────────────────────────────────────

	async function fileExists(path: string): Promise<boolean> {
		try {
			await fs.access(path);
			return true;
		} catch {
			return false;
		}
	}

	async function readJsonIfExists<T>(path: string): Promise<T | null> {
		try {
			const raw = await fs.readFile(path, "utf-8");
			return JSON.parse(raw) as T;
		} catch {
			return null;
		}
	}

	async function courseExists(courseID: string): Promise<boolean> {
		return fileExists(`${datadir}/${courseID}.json`);
	}

	async function listDir(): Promise<string[]> {
		return fs.readdir(datadir);
	}

	async function readFile(path: string): Promise<string> {
		return fs.readFile(path, "utf-8");
	}

	async function writeFile(path: string, data: string): Promise<void> {
		await fs.writeFile(path, data, "utf-8");
	}

	async function removeFile(path: string): Promise<void> {
		await fs.unlink(path);
	}

	// ── Course helpers ──────────────────────────────────────────────

	async function listCourses(): Promise<any[]> {
		const files = await fs.readdir(datadir);
		const courseFiles = files.filter((f) => isCourseFile(f)).sort();
		const courses: any[] = [];
		for (const file of courseFiles) {
			const content = await fs.readFile(`${datadir}/${file}`, "utf-8");
			courses.push(JSON.parse(content));
		}
		courses.sort((a, b) => String(a.id).localeCompare(String(b.id)));
		return courses;
	}

	async function readCourse(courseID: string): Promise<any | null> {
		const path = `${datadir}/${courseID}.json`;
		if (!(await fileExists(path))) return null;
		const content = await fs.readFile(path, "utf-8");
		return JSON.parse(content);
	}

	async function saveCourse(
		courseID: string,
		body: { title: string; dept: string; code: string },
	): Promise<{ created: boolean; body: any }> {
		const path = `${datadir}/${courseID}.json`;
		const existed = await fileExists(path);
		const courseBody = {
			id: courseID,
			title: body.title,
			dept: body.dept,
			code: body.code,
			links: {
				self: `/api/v1/courses/${courseID}`,
				sections: `/api/v1/courses/${courseID}/sections`,
			},
		};
		await fs.writeFile(path, JSON.stringify(courseBody, null, 2), "utf-8");
		return { created: !existed, body: courseBody };
	}

	async function deleteCourseWithSections(courseID: string): Promise<any | null> {
		const path = `${datadir}/${courseID}.json`;
		if (!(await fileExists(path))) return null;
		const raw = await fs.readFile(path, "utf-8");
		const course = JSON.parse(raw);
		const files = await fs.readdir(datadir);
		const sectionFiles = files.filter((f) => isSectionFile(f, courseID));
		await Promise.all(sectionFiles.map((f) => fs.unlink(`${datadir}/${f}`)));
		await fs.unlink(path);
		return {
			id: course.id,
			title: course.title,
			dept: course.dept,
			code: course.code,
			sections: sectionFiles.length,
		};
	}

	// ── Dataset store ──────────────────────────────────────────────

	async function readDatasets(): Promise<Record<string, DatasetRecord>> {
		try {
			const raw = await fs.readFile(DATASET_FILE, "utf-8");
			const parsed = JSON.parse(raw);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				return parsed;
			}
			return {};
		} catch {
			return {};
		}
	}

	async function writeDatasets(all: Record<string, DatasetRecord>): Promise<void> {
		await fs.writeFile(DATASET_FILE, JSON.stringify(all, null, 2), "utf-8");
	}

	function newDatasetId(): string {
		return `ds_${Date.now()}_${Math.floor(Math.random() * 1e9)}`;
	}

	return {
		datadir,
		buildingPath,
		roomPath,
		isCourseFile,
		isSectionFile,
		isBuildingFile,
		isRoomFile,
		fileExists,
		readJsonIfExists,
		courseExists,
		listDir,
		readFile,
		writeFile,
		removeFile,
		listCourses,
		readCourse,
		saveCourse,
		deleteCourseWithSections,
		readDatasets,
		writeDatasets,
		newDatasetId,
	};
}

export type Persistence = ReturnType<typeof createPersistence>;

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
		readDatasets,
		writeDatasets,
		newDatasetId,
	};
}

export type Persistence = ReturnType<typeof createPersistence>;

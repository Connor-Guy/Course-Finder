import * as fs from "node:fs/promises";
import type { DatasetRecord, CourseOfferingsUploadStats, FacilitiesUploadStats } from "../models/dataset";

function statNum(v: unknown): number {
	const n = typeof v === "number" ? v : Number(v);
	return Number.isFinite(n) ? n : 0;
}

function courseOfferingsStatsForApi(stats: unknown): CourseOfferingsUploadStats {
	const s = stats && typeof stats === "object" && !Array.isArray(stats) ? (stats as Record<string, unknown>) : {};
	return {
		files_total: statNum(s.files_total),
		files_processed: statNum(s.files_processed),
		files_skipped: statNum(s.files_skipped),
		courses_seen: statNum(s.courses_seen),
		courses_added: statNum(s.courses_added),
		courses_modified: statNum(s.courses_modified),
		sections_seen: statNum(s.sections_seen),
		sections_added: statNum(s.sections_added),
		sections_modified: statNum(s.sections_modified),
	};
}

function facilitiesStatsForApi(stats: unknown): FacilitiesUploadStats {
	const s = stats && typeof stats === "object" && !Array.isArray(stats) ? (stats as Record<string, unknown>) : {};
	return {
		files_total: statNum(s.files_total),
		buildings_total: statNum(s.buildings_total),
		buildings_processed: statNum(s.buildings_processed),
		buildings_skipped: statNum(s.buildings_skipped),
		buildings_added: statNum(s.buildings_added),
		buildings_modified: statNum(s.buildings_modified),
		rooms_total: statNum(s.rooms_total),
		rooms_processed: statNum(s.rooms_processed),
		rooms_skipped: statNum(s.rooms_skipped),
		rooms_added: statNum(s.rooms_added),
		rooms_modified: statNum(s.rooms_modified),
	};
}

export function sanitizeStats(rec: DatasetRecord): CourseOfferingsUploadStats | FacilitiesUploadStats {
	return rec.kind === "course_offerings"
		? courseOfferingsStatsForApi(rec.stats)
		: facilitiesStatsForApi(rec.stats);
}

export type DatasetRepository = ReturnType<typeof createDatasetRepository>;

export function createDatasetRepository(datadir: string) {
	const DATASET_FILE = `${datadir}/datasets.json`;

	async function readAll(): Promise<Record<string, DatasetRecord>> {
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

	async function writeAll(all: Record<string, DatasetRecord>): Promise<void> {
		await fs.writeFile(DATASET_FILE, JSON.stringify(all, null, 2), "utf-8");
	}

	async function readJsonFile<T>(path: string): Promise<T | null> {
		try {
			const raw = await fs.readFile(path, "utf-8");
			return JSON.parse(raw) as T;
		} catch {
			return null;
		}
	}

	async function writeJsonFile(path: string, data: unknown): Promise<void> {
		await fs.writeFile(path, JSON.stringify(data, null, 2), "utf-8");
	}

	function coursePath(courseId: string): string {
		return `${datadir}/${courseId}.json`;
	}

	function sectionPath(courseId: string, sectionId: string): string {
		return `${datadir}/${courseId}.${sectionId}.json`;
	}

	function buildingPath(buildingID: string): string {
		return `${datadir}/${buildingID}.building.json`;
	}

	function roomPath(buildingID: string, roomID: string): string {
		return `${datadir}/${buildingID}.${roomID}.room.json`;
	}

	return {
		readAll,
		writeAll,
		readJsonFile,
		writeJsonFile,
		coursePath,
		sectionPath,
		buildingPath,
		roomPath,
	};
}

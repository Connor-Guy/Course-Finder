import * as fs from "node:fs/promises";
import type { SearchRow } from "../models/search";

export type SearchRepository = ReturnType<typeof createSearchRepository>;

export function createSearchRepository(datadir: string) {
	function isSectionFile(file: string): boolean {
		return (
			file.endsWith(".json") &&
			!file.endsWith(".building.json") &&
			!file.endsWith(".room.json") &&
			file.split(".").length === 3
		);
	}

	function isRoomFile(file: string): boolean {
		return file.endsWith(".room.json");
	}

	async function readJsonFile<T>(path: string): Promise<T | null> {
		try {
			const raw = await fs.readFile(path, "utf-8");
			return JSON.parse(raw) as T;
		} catch {
			return null;
		}
	}

	type BuildingRecord = {
		name: string;
		address: string;
		lat: number;
		lon: number;
	};

	type RoomRecord = {
		building: string;
		number: string;
		seats: number;
		type: string;
		furniture: string;
		href: string;
	};

	async function loadCourseRows(): Promise<SearchRow[]> {
		const files = await fs.readdir(datadir);
		const sectionFiles = files.filter((f) => isSectionFile(f));
		const courseCache = new Map<string, any>();
		const rows: SearchRow[] = [];

		const loadCourse = async (courseId: string) => {
			if (courseCache.has(courseId)) return courseCache.get(courseId);
			const course = await readJsonFile<any>(`${datadir}/${courseId}.json`);
			courseCache.set(courseId, course);
			return course;
		};

		for (const sectionFile of sectionFiles) {
			const [courseId] = sectionFile.split(".");
			const course = await loadCourse(courseId);
			if (!course) continue;

			const section = await readJsonFile<any>(`${datadir}/${sectionFile}`);
			if (!section) continue;

			if (
				typeof course.title !== "string" ||
				typeof course.dept !== "string" ||
				typeof course.code !== "string" ||
				typeof section.instructor !== "string" ||
				typeof section.year !== "number" ||
				typeof section.avg !== "number" ||
				typeof section.pass !== "number" ||
				typeof section.fail !== "number" ||
				typeof section.audit !== "number"
			)
				continue;

			rows.push({
				title: course.title,
				dept: course.dept,
				code: course.code,
				instructor: section.instructor,
				year: section.year,
				avg: section.avg,
				pass: section.pass,
				fail: section.fail,
				audit: section.audit,
			});
		}

		return rows;
	}

	async function loadFacilityRows(): Promise<SearchRow[]> {
		const files = await fs.readdir(datadir);
		const roomFiles = files.filter((f) => isRoomFile(f));
		const buildingCache = new Map<string, BuildingRecord | null>();
		const rows: SearchRow[] = [];

		const loadBuilding = async (buildingID: string): Promise<BuildingRecord | null> => {
			if (buildingCache.has(buildingID)) return buildingCache.get(buildingID) ?? null;
			const building = await readJsonFile<BuildingRecord>(`${datadir}/${buildingID}.building.json`);
			buildingCache.set(buildingID, building);
			return building;
		};

		for (const roomFile of roomFiles) {
			const room = await readJsonFile<RoomRecord>(`${datadir}/${roomFile}`);

			if (
				!room ||
				typeof room.building !== "string" ||
				typeof room.number !== "string" ||
				typeof room.seats !== "number" ||
				typeof room.type !== "string" ||
				typeof room.furniture !== "string" ||
				typeof room.href !== "string"
			)
				continue;

			const building = await loadBuilding(room.building);
			if (
				!building ||
				typeof building.name !== "string" ||
				typeof building.address !== "string" ||
				typeof building.lat !== "number" ||
				typeof building.lon !== "number"
			)
				continue;

			rows.push({
				lat: building.lat,
				lon: building.lon,
				seats: room.seats,
				name: building.name,
				building: room.building,
				address: building.address,
				number: room.number,
				type: room.type,
				furniture: room.furniture,
				href: room.href,
			});
		}

		return rows;
	}

	return { loadCourseRows, loadFacilityRows };
}

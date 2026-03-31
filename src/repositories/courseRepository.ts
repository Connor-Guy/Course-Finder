import * as fs from "node:fs/promises";
import type { Course } from "../models/course";

export function createCourseRepository(datadir: string) {
	function coursePath(courseID: string): string {
		return `${datadir}/${courseID}.json`;
	}

	function isCourseFile(file: string): boolean {
		return (
			file.endsWith(".json") &&
			!file.endsWith(".building.json") &&
			!file.endsWith(".room.json") &&
			file !== "datasets.json" &&
			file.split(".").length === 2
		);
	}

	function isSectionFile(file: string, courseID: string): boolean {
		return (
			file.endsWith(".json") &&
			!file.endsWith(".building.json") &&
			!file.endsWith(".room.json") &&
			file.split(".").length === 3 &&
			file.startsWith(`${courseID}.`)
		);
	}

	async function exists(courseID: string): Promise<boolean> {
		try {
			await fs.access(coursePath(courseID));
			return true;
		} catch {
			return false;
		}
	}

	async function findAll(): Promise<Course[]> {
		const files = await fs.readdir(datadir);
		const courseFiles = files.filter(isCourseFile).sort();
		const courses: Course[] = [];
		for (const file of courseFiles) {
			const content = await fs.readFile(`${datadir}/${file}`, "utf-8");
			courses.push(JSON.parse(content));
		}
		return courses;
	}

	async function findById(courseID: string): Promise<Course | null> {
		try {
			const content = await fs.readFile(coursePath(courseID), "utf-8");
			return JSON.parse(content);
		} catch {
			return null;
		}
	}

	async function save(course: Course): Promise<void> {
		await fs.writeFile(coursePath(course.id), JSON.stringify(course, null, 2), "utf-8");
	}

	async function remove(courseID: string): Promise<void> {
		await fs.unlink(coursePath(courseID));
	}

	async function findSectionFiles(courseID: string): Promise<string[]> {
		const files = await fs.readdir(datadir);
		return files.filter((f) => isSectionFile(f, courseID));
	}

	async function removeSectionFiles(sectionFiles: string[]): Promise<void> {
		await Promise.all(sectionFiles.map((f) => fs.unlink(`${datadir}/${f}`)));
	}

	return {
		exists,
		findAll,
		findById,
		save,
		remove,
		findSectionFiles,
		removeSectionFiles,
	};
}

export type CourseRepository = ReturnType<typeof createCourseRepository>;

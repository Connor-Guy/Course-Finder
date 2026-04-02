import * as fs from "node:fs/promises";
import type { Section, SectionBody } from "../models/section";

export function createSectionRepository(datadir: string) {
	function coursePath(courseID: string): string {
		return `${datadir}/${courseID}.json`;
	}

	function sectionPath(courseID: string, sectionID: string): string {
		return `${datadir}/${courseID}.${sectionID}.json`;
	}

	async function fileExists(path: string): Promise<boolean> {
		try {
			await fs.access(path);
			return true;
		} catch {
			return false;
		}
	}

	function isSectionFile(file: string, courseID?: string): boolean {
		const matchesShape =
			file.endsWith(".json") &&
			!file.endsWith(".building.json") &&
			!file.endsWith(".room.json") &&
			file !== "datasets.json" &&
			file.split(".").length === 3;

		return matchesShape && (courseID === undefined || file.startsWith(`${courseID}.`));
	}

	return {
		async courseExists(courseID: string): Promise<boolean> {
			return fileExists(coursePath(courseID));
		},

		async listSections(courseID: string): Promise<Section[]> {
			const files = await fs.readdir(datadir);
			const sectionFiles = files.filter((f) => isSectionFile(f, courseID)).sort();

			const sections: Section[] = [];
			for (const file of sectionFiles) {
				const content = await fs.readFile(`${datadir}/${file}`, "utf-8");
				sections.push(JSON.parse(content) as Section);
			}

			sections.sort((a, b) => String(a.id).localeCompare(String(b.id)));
			return sections;
		},

		async getSection(courseID: string, sectionID: string): Promise<Section | null> {
			const path = sectionPath(courseID, sectionID);
			if (!(await fileExists(path))) {
				return null;
			}

			const content = await fs.readFile(path, "utf-8");
			return JSON.parse(content) as Section;
		},

		async saveSection(
			courseID: string,
			sectionID: string,
			body: SectionBody,
		): Promise<{ created: boolean; section: Section }> {
			const path = sectionPath(courseID, sectionID);
			const existed = await fileExists(path);

			const section: Section = {
				id: sectionID,
				instructor: body.instructor,
				year: body.year,
				avg: body.avg,
				pass: body.pass,
				fail: body.fail,
				audit: body.audit,
				links: {
					self: `/api/v1/courses/${courseID}/sections/${sectionID}`,
					course: `/api/v1/courses/${courseID}`,
				},
			};

			await fs.writeFile(path, JSON.stringify(section, null, 2), "utf-8");

			return {
				created: !existed,
				section,
			};
		},

		async deleteSection(courseID: string, sectionID: string): Promise<Section | null> {
			const existing = await this.getSection(courseID, sectionID);
			if (!existing) {
				return null;
			}

			await fs.unlink(sectionPath(courseID, sectionID));
			return existing;
		},
	};
}

export type SectionRepository = ReturnType<typeof createSectionRepository>;

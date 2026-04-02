import type { SectionBody } from "../models/section";
import type { SectionRepository } from "../repositories/sectionRepository";
import { NotFoundError } from "../middleware/errors";

export function createSectionService(repo: SectionRepository) {
	async function assertCourseExists(courseID: string): Promise<void> {
		if (!(await repo.courseExists(courseID))) {
			throw new NotFoundError("course", courseID);
		}
	}

	return {
		async listSections(courseID: string) {
			await assertCourseExists(courseID);
			return repo.listSections(courseID);
		},

		async getSection(courseID: string, sectionID: string) {
			await assertCourseExists(courseID);
			const section = await repo.getSection(courseID, sectionID);
			if (!section) throw new NotFoundError("section", sectionID);
			return section;
		},

		async saveSection(courseID: string, sectionID: string, body: SectionBody) {
			await assertCourseExists(courseID);
			return repo.saveSection(courseID, sectionID, body);
		},

		async deleteSection(courseID: string, sectionID: string) {
			await assertCourseExists(courseID);
			const section = await repo.deleteSection(courseID, sectionID);
			if (!section) throw new NotFoundError("section", sectionID);
			return section;
		},
	};
}

export type SectionService = ReturnType<typeof createSectionService>;

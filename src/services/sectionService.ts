import type { SectionBody } from "../models/section";
import { createSectionRepository } from "../repositories/sectionRepository";
import { NotFoundError } from "../middleware/errors";

const repository = createSectionRepository();

export function createSectionService() {
	async function assertCourseExists(courseID: string): Promise<void> {
		if (!(await repository.courseExists(courseID))) {
			throw new NotFoundError("course", courseID);
		}
	}

	return {
		async listSections(courseID: string) {
			await assertCourseExists(courseID);
			return repository.listSections(courseID);
		},

		async getSection(courseID: string, sectionID: string) {
			await assertCourseExists(courseID);
			const section = await repository.getSection(courseID, sectionID);
			if (!section) throw new NotFoundError("section", sectionID);
			return section;
		},

		async saveSection(courseID: string, sectionID: string, body: SectionBody) {
			await assertCourseExists(courseID);
			return repository.saveSection(courseID, sectionID, body);
		},

		async deleteSection(courseID: string, sectionID: string) {
			await assertCourseExists(courseID);
			const section = await repository.deleteSection(courseID, sectionID);
			if (!section) throw new NotFoundError("section", sectionID);
			return section;
		},
	};
}

export type SectionService = ReturnType<typeof createSectionService>;

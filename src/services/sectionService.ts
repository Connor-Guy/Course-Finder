import type { SectionBody } from "../models/section";
import { createSectionRepository } from "../repositories/sectionRepository";

const repository = createSectionRepository();

export function createSectionService() {
	return {
		async listSections(courseID: string) {
			if (!(await repository.courseExists(courseID))) {
				return null;
			}

			return repository.listSections(courseID);
		},

		async getSection(courseID: string, sectionID: string) {
			if (!(await repository.courseExists(courseID))) {
				return {
					courseMissing: true as const,
					section: null,
				};
			}

			const section = await repository.getSection(courseID, sectionID);
			return {
				courseMissing: false as const,
				section,
			};
		},

		async saveSection(courseID: string, sectionID: string, body: SectionBody) {
			if (!(await repository.courseExists(courseID))) {
				return {
					courseMissing: true as const,
				};
			}

			const { created, section } = await repository.saveSection(courseID, sectionID, body);
			return {
				courseMissing: false as const,
				created,
				section,
			};
		},

		async deleteSection(courseID: string, sectionID: string) {
			if (!(await repository.courseExists(courseID))) {
				return {
					courseMissing: true as const,
					section: null,
				};
			}

			const section = await repository.deleteSection(courseID, sectionID);
			return {
				courseMissing: false as const,
				section,
			};
		},
	};
}

export type SectionService = ReturnType<typeof createSectionService>;

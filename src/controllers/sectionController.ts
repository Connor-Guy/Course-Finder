import type { Request, Response } from "express";
import type { SectionService } from "../services/sectionService";
import { notFound } from "../middleware/centralValidation";

export function createSectionController(service: SectionService) {
	return {
		async list(req: Request, res: Response) {
			const { limit, offset } = res.locals;
			const sections = await service.listSections(req.params.course);

			if (!sections) {
				notFound(res, "course", req.params.course);
				return;
			}

			res.status(200).json({
				total: sections.length,
				limit,
				offset,
				items: sections.slice(offset, offset + limit),
			});
		},

		async get(req: Request, res: Response) {
			const result = await service.getSection(req.params.course, req.params.section);

			if (result.courseMissing) {
				notFound(res, "course", req.params.course);
				return;
			}

			if (!result.section) {
				notFound(res, "section", req.params.section);
				return;
			}

			res.status(200).json(result.section);
		},

		async put(req: Request, res: Response) {
			const result = await service.saveSection(req.params.course, req.params.section, req.body);

			if (result.courseMissing) {
				notFound(res, "course", req.params.course);
				return;
			}

			result.created ? res.status(201).json(result.section) : res.sendStatus(204);
		},

		async delete(req: Request, res: Response) {
			const result = await service.deleteSection(req.params.course, req.params.section);

			if (result.courseMissing) {
				notFound(res, "course", req.params.course);
				return;
			}

			if (!result.section) {
				notFound(res, "section", req.params.section);
				return;
			}

			res.status(200).json({
				id: result.section.id,
				instructor: result.section.instructor,
				year: result.section.year,
				avg: result.section.avg,
				pass: result.section.pass,
				fail: result.section.fail,
				audit: result.section.audit,
			});
		},
	};
}

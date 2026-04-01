import type { Request, Response, NextFunction } from "express";
import type { SectionService } from "../services/sectionService";

export function createSectionController(service: SectionService) {
	return {
		async list(req: Request, res: Response, next: NextFunction) {
			try {
				const { limit, offset } = res.locals;
				const sections = await service.listSections(req.params.course);
				res.status(200).json({
					total: sections.length,
					limit,
					offset,
					items: sections.slice(offset, offset + limit),
				});
			} catch (err) {
				next(err);
			}
		},

		async get(req: Request, res: Response, next: NextFunction) {
			try {
				const section = await service.getSection(req.params.course, req.params.section);
				res.status(200).json(section);
			} catch (err) {
				next(err);
			}
		},

		async put(req: Request, res: Response, next: NextFunction) {
			try {
				const { created, section } = await service.saveSection(req.params.course, req.params.section, req.body);
				created ? res.status(201).json(section) : res.sendStatus(204);
			} catch (err) {
				next(err);
			}
		},

		async delete(req: Request, res: Response, next: NextFunction) {
			try {
				const section = await service.deleteSection(req.params.course, req.params.section);
				res.status(200).json({
					id: section.id,
					instructor: section.instructor,
					year: section.year,
					avg: section.avg,
					pass: section.pass,
					fail: section.fail,
					audit: section.audit,
				});
			} catch (err) {
				next(err);
			}
		},
	};
}

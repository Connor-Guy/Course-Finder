import type { Request, Response } from "express";
import type { CourseService } from "../services/courseService";
import { notFound } from "../middleware/centralValidation";

export function createCourseController(service: CourseService) {
	return {
		async list(req: Request, res: Response) {
			const { limit, offset } = res.locals;
			const courses = await service.listCourses();
			res.status(200).json({
				total: courses.length,
				limit,
				offset,
				items: courses.slice(offset, offset + limit),
			});
		},

		async get(req: Request, res: Response) {
			const course = await service.getCourse(req.params.course);
			if (!course) {
				notFound(res, "course", req.params.course);
				return;
			}
			res.status(200).json(course);
		},

		async put(req: Request, res: Response) {
			const { created, course } = await service.saveCourse(req.params.course, req.body);
			created ? res.status(201).json(course) : res.sendStatus(204);
		},

		async delete(req: Request, res: Response) {
			const result = await service.deleteCourse(req.params.course);
			if (!result) {
				notFound(res, "course", req.params.course);
				return;
			}
			res.status(200).json({
				id: result.course.id,
				title: result.course.title,
				dept: result.course.dept,
				code: result.course.code,
				sections: result.sectionsRemoved,
			});
		},
	};
}

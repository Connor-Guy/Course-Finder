import type { Request, Response, NextFunction } from "express";
import type { CourseService } from "../services/courseService";

export function createCourseController(service: CourseService) {
	return {
		async list(req: Request, res: Response, next: NextFunction) {
			try {
				const { limit, offset } = res.locals;
				const courses = await service.listCourses();
				res.status(200).json({
					total: courses.length,
					limit,
					offset,
					items: courses.slice(offset, offset + limit),
				});
			} catch (err) {
				next(err);
			}
		},

		async get(req: Request, res: Response, next: NextFunction) {
			try {
				const course = await service.getCourse(req.params.course);
				res.status(200).json(course);
			} catch (err) {
				next(err);
			}
		},

		async put(req: Request, res: Response, next: NextFunction) {
			try {
				const { created, course } = await service.saveCourse(req.params.course, req.body);
				created ? res.status(201).json(course) : res.sendStatus(204);
			} catch (err) {
				next(err);
			}
		},

		async delete(req: Request, res: Response, next: NextFunction) {
			try {
				const result = await service.deleteCourse(req.params.course);
				res.status(200).json({
					id: result.course.id,
					title: result.course.title,
					dept: result.course.dept,
					code: result.course.code,
					sections: result.sectionsRemoved,
				});
			} catch (err) {
				next(err);
			}
		},
	};
}

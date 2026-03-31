import { Router } from "express";
import type { CourseService } from "../services/courseService";
import { createCourseController } from "../controllers/courseController";
import { validatePagination, validateCourseBody } from "../middleware/centralValidation";

export function createCourseRouter(service: CourseService): Router {
	const router = Router();
	const ctrl = createCourseController(service);

	router.get("/", validatePagination, ctrl.list);
	router.get("/:course", ctrl.get);
	router.put("/:course", validateCourseBody, ctrl.put);
	router.delete("/:course", ctrl.delete);

	return router;
}

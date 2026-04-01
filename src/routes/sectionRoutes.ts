import { Router } from "express";
import { createSectionController } from "../controllers/sectionController";
import { validatePagination, validateSectionBody } from "../middleware/centralValidation";
import { createSectionService } from "../services/sectionService";

export function createSectionRoutes() {
	const router = Router();
	const service = createSectionService();
	const controller = createSectionController(service);

	router.get("/api/v1/courses/:course/sections", validatePagination, controller.list);
	router.get("/api/v1/courses/:course/sections/:section", controller.get);
	router.put("/api/v1/courses/:course/sections/:section", validateSectionBody, controller.put);
	router.delete("/api/v1/courses/:course/sections/:section", controller.delete);

	return router;
}

import { Router } from "express";
import multer = require("multer");
import type { DatasetService } from "../services/datasetService";
import { createDatasetController } from "../controllers/datasetController";

export function createDatasetRouter(service: DatasetService) {
	const router = Router();
	const ctrl = createDatasetController(service);

	const upload = multer({
		storage: multer.memoryStorage(),
		limits: { fileSize: 64 * 1024 * 1024 },
	});
	const datasetUpload = upload.fields([
		{ name: "archive", maxCount: 1 },
		{ name: "file", maxCount: 1 },
	]);

	router.get("/", ctrl.list);
	router.post("/", datasetUpload, ctrl.post);
	router.get("/:id", ctrl.get);

	return router;
}

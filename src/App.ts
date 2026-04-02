import express = require("express");
import cors = require("cors");
import multer = require("multer");
import * as fs from "node:fs/promises";
import { AppError, NotFoundError, ValidationError } from "./middleware/errors";
import { createCourseRepository } from "./repositories/courseRepository";
import { createCourseService } from "./services/courseService";
import { createCourseRouter } from "./routes/courseRoutes";
import { createBuildingRepository } from "./repositories/buildingRepository";
import { createRoomRepository } from "./repositories/roomRepository";
import { createBuildingService } from "./services/buildingService";
import { createRoomService } from "./services/roomService";
import { createBuildingRouter } from "./routes/buildingRoutes";
import { createSectionRoutes } from "./routes/sectionRoutes";
import { createSectionRepository } from "./repositories/sectionRepository";
import { createSectionService } from "./services/sectionService";
import { createDatasetRepository } from "./repositories/datasetRepository";
import { createDatasetService } from "./services/datasetService";
import { createDatasetRouter } from "./routes/datasetRoutes";
import { createSearchRepository } from "./repositories/searchRepository";
import { createSearchService } from "./services/searchService";
import { createSearchRouter } from "./routes/searchRoutes";

export type Application = ReturnType<typeof express>;

export type AppConfig = {
	readonly datadir: string;
};

export async function createApp(config: AppConfig): Promise<Application> {
	const app = express();
	const { datadir } = config;

	await fs.mkdir(datadir, { recursive: true });

	const courseRepo = createCourseRepository(datadir);
	const courseService = createCourseService(courseRepo);

	const sectionRepo = createSectionRepository(datadir);
	const sectionService = createSectionService(sectionRepo);

	const buildingRepo = createBuildingRepository(datadir);
	const roomRepo = createRoomRepository(datadir);
	const buildingService = createBuildingService(buildingRepo);
	const roomService = createRoomService(roomRepo, buildingService);

	const datasetRepo = createDatasetRepository(datadir);
	const datasetService = createDatasetService(datasetRepo);

	const searchRepo = createSearchRepository(datadir);
	const searchService = createSearchService(searchRepo);

	app.use(express.static("frontend/public"));
	app.use(express.json());
	app.use(express.raw({ type: "application/*", limit: "10mb" }));
	app.use(cors());

	app.get("/api", (_req, res) => {
		res.send("App is running!");
	});

	app.use("/api/v1/courses", createCourseRouter(courseService));
	app.use(createSectionRoutes(sectionService));

	app.use("/api/v2/buildings", createBuildingRouter(buildingService, roomService));

	app.use("/api/v1/datasets", createDatasetRouter(datasetService));
	app.use("/api/v2/datasets", createDatasetRouter(datasetService));

	const { v1Router: searchV1, v2Router: searchV2 } = createSearchRouter(searchService);
	app.use("/api/v1/search", searchV1);
	app.use("/api/v2/search", searchV2);

	app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
		if (err instanceof multer.MulterError) {
			res.status(400).json({ error: "Invalid upload", message: err.message });
			return;
		}
		if (err instanceof NotFoundError) {
			res.status(404).json({ error: "Not found", message: err.message });
			return;
		}
		if (err instanceof ValidationError) {
			res.status(422).json({ error: "Validation failed", fields: err.fields });
			return;
		}
		if (err instanceof AppError) {
			res.status(err.statusCode).json({ error: err.name, message: err.message });
			return;
		}
		next(err);
	});

	return app;
}

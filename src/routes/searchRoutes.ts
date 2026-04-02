import { Router } from "express";
import type { SearchService } from "../services/searchService";
import { createSearchController } from "../controllers/searchController";

export function createSearchRouter(service: SearchService) {
	const ctrl = createSearchController(service);

	const v1Router = Router();
	v1Router.post("/", ctrl.v1);

	const v2Router = Router();
	v2Router.post("/", ctrl.v2);

	return { v1Router, v2Router };
}

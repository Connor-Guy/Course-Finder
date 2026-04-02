import { Router } from "express";
import type { BuildingService } from "../services/buildingService";
import type { RoomService } from "../services/roomService";
import { createBuildingController } from "../controllers/buildingController";
import { createRoomController } from "../controllers/roomController";
import { validatePagination, validateBuildingBody, validateRoomBody } from "../middleware/centralValidation";

export function createBuildingRouter(buildingService: BuildingService, roomService: RoomService): Router {
	const router = Router();
	const buildings = createBuildingController(buildingService);
	const rooms = createRoomController(roomService);

	router.get("/", validatePagination, buildings.list);
	router.get("/:building", buildings.get);
	router.put("/:building", validateBuildingBody, buildings.put);
	router.delete("/:building", buildings.delete);

	router.get("/:building/rooms", validatePagination, rooms.list);
	router.get("/:building/rooms/:room", rooms.get);
	router.put("/:building/rooms/:room", validateRoomBody, rooms.put);
	router.delete("/:building/rooms/:room", rooms.delete);

	return router;
}

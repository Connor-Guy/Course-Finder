import type { Request, Response, NextFunction } from "express";
import type { BuildingService } from "../services/buildingService";

export function createBuildingController(service: BuildingService) {
	return {
		async list(req: Request, res: Response, next: NextFunction) {
			try {
				const { limit, offset } = res.locals;
				const buildings = await service.listBuildings();
				res.status(200).json({
					total: buildings.length,
					limit,
					offset,
					items: buildings.slice(offset, offset + limit),
				});
			} catch (err) {
				next(err);
			}
		},

		async get(req: Request, res: Response, next: NextFunction) {
			try {
				const building = await service.getBuilding(req.params.building);
				res.status(200).json(building);
			} catch (err) {
				next(err);
			}
		},

		async put(req: Request, res: Response, next: NextFunction) {
			try {
				const { created, building } = await service.saveBuilding(req.params.building, req.body);
				created ? res.status(201).json(building) : res.sendStatus(204);
			} catch (err) {
				next(err);
			}
		},

		async delete(req: Request, res: Response, next: NextFunction) {
			try {
				const result = await service.deleteBuilding(req.params.building);
				res.status(200).json({
					id: result.building.id,
					name: result.building.name,
					address: result.building.address,
					lat: result.building.lat,
					lon: result.building.lon,
					rooms: result.roomsRemoved,
				});
			} catch (err) {
				next(err);
			}
		},
	};
}

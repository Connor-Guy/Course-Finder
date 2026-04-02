import type { Building } from "../models/building";
import type { BuildingRepository } from "../repositories/buildingRepository";
import { NotFoundError } from "../middleware/errors";

export function createBuildingService(repo: BuildingRepository) {
	async function listBuildings(): Promise<Building[]> {
		const buildings = await repo.findAll();
		buildings.sort((a, b) => a.id.localeCompare(b.id));
		return buildings;
	}

	async function getBuilding(buildingID: string): Promise<Building> {
		const building = await repo.findById(buildingID);
		if (!building) throw new NotFoundError("building", buildingID);
		return building;
	}

	async function saveBuilding(
		buildingID: string,
		input: { name: string; address: string; lat: number; lon: number },
	): Promise<{ created: boolean; building: Building }> {
		const existed = await repo.exists(buildingID);
		const building: Building = {
			id: buildingID,
			name: input.name,
			address: input.address,
			lat: input.lat,
			lon: input.lon,
			links: {
				self: `/api/v2/buildings/${buildingID}`,
				rooms: `/api/v2/buildings/${buildingID}/rooms`,
			},
		};
		await repo.save(building);
		return { created: !existed, building };
	}

	async function deleteBuilding(buildingID: string): Promise<{ building: Building; roomsRemoved: number }> {
		const building = await repo.findById(buildingID);
		if (!building) throw new NotFoundError("building", buildingID);
		const roomFiles = await repo.findRoomFiles(buildingID);
		await repo.removeRoomFiles(roomFiles);
		await repo.remove(buildingID);
		return { building, roomsRemoved: roomFiles.length };
	}

	async function assertExists(buildingID: string): Promise<void> {
		if (!(await repo.exists(buildingID))) throw new NotFoundError("building", buildingID);
	}

	return {
		listBuildings,
		getBuilding,
		saveBuilding,
		deleteBuilding,
		assertExists,
	};
}

export type BuildingService = ReturnType<typeof createBuildingService>;

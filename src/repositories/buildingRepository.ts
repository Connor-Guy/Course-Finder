import * as fs from "node:fs/promises";
import type { Building } from "../models/building";

export function createBuildingRepository(datadir: string) {
	function buildingPath(buildingID: string): string {
		return `${datadir}/${buildingID}.building.json`;
	}

	function isBuildingFile(file: string): boolean {
		return file.endsWith(".building.json");
	}

	function isRoomFile(file: string, buildingID: string): boolean {
		return file.endsWith(".room.json") && file.startsWith(`${buildingID}.`);
	}

	async function exists(buildingID: string): Promise<boolean> {
		try {
			await fs.access(buildingPath(buildingID));
			return true;
		} catch {
			return false;
		}
	}

	async function findAll(): Promise<Building[]> {
		const files = await fs.readdir(datadir);
		const buildingFiles = files.filter(isBuildingFile).sort();
		const buildings: Building[] = [];
		for (const file of buildingFiles) {
			const content = await fs.readFile(`${datadir}/${file}`, "utf-8");
			buildings.push(JSON.parse(content));
		}
		return buildings;
	}

	async function findById(buildingID: string): Promise<Building | null> {
		try {
			const content = await fs.readFile(buildingPath(buildingID), "utf-8");
			return JSON.parse(content);
		} catch {
			return null;
		}
	}

	async function save(building: Building): Promise<void> {
		await fs.writeFile(buildingPath(building.id), JSON.stringify(building, null, 2), "utf-8");
	}

	async function remove(buildingID: string): Promise<void> {
		await fs.unlink(buildingPath(buildingID));
	}

	async function findRoomFiles(buildingID: string): Promise<string[]> {
		const files = await fs.readdir(datadir);
		return files.filter((f) => isRoomFile(f, buildingID));
	}

	async function removeRoomFiles(roomFiles: string[]): Promise<void> {
		await Promise.all(roomFiles.map((f) => fs.unlink(`${datadir}/${f}`)));
	}

	return {
		exists,
		findAll,
		findById,
		save,
		remove,
		findRoomFiles,
		removeRoomFiles,
	};
}

export type BuildingRepository = ReturnType<typeof createBuildingRepository>;

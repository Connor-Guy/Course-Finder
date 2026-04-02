import * as fs from "node:fs/promises";
import type { Room } from "../models/room";

export function createRoomRepository(datadir: string) {
	function roomPath(buildingID: string, roomID: string): string {
		return `${datadir}/${buildingID}.${roomID}.room.json`;
	}

	function isRoomFile(file: string, buildingID: string): boolean {
		return file.endsWith(".room.json") && file.startsWith(`${buildingID}.`);
	}

	async function findAll(buildingID: string): Promise<Room[]> {
		const files = await fs.readdir(datadir);
		const roomFiles = files.filter((f) => isRoomFile(f, buildingID)).sort();
		const rooms: Room[] = [];
		for (const file of roomFiles) {
			const content = await fs.readFile(`${datadir}/${file}`, "utf-8");
			rooms.push(JSON.parse(content));
		}
		return rooms;
	}

	async function findById(buildingID: string, roomID: string): Promise<Room | null> {
		try {
			const content = await fs.readFile(roomPath(buildingID, roomID), "utf-8");
			return JSON.parse(content);
		} catch {
			return null;
		}
	}

	async function exists(buildingID: string, roomID: string): Promise<boolean> {
		try {
			await fs.access(roomPath(buildingID, roomID));
			return true;
		} catch {
			return false;
		}
	}

	async function save(buildingID: string, room: Room): Promise<void> {
		await fs.writeFile(roomPath(buildingID, room.id), JSON.stringify(room, null, 2), "utf-8");
	}

	async function remove(buildingID: string, roomID: string): Promise<void> {
		await fs.unlink(roomPath(buildingID, roomID));
	}

	return {
		findAll,
		findById,
		exists,
		save,
		remove,
	};
}

export type RoomRepository = ReturnType<typeof createRoomRepository>;

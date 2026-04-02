import type { Room } from "../models/room";
import type { RoomRepository } from "../repositories/roomRepository";
import type { BuildingService } from "./buildingService";
import { NotFoundError } from "../middleware/errors";

export function createRoomService(repo: RoomRepository, buildingService: BuildingService) {
	async function listRooms(buildingID: string): Promise<Room[]> {
		await buildingService.assertExists(buildingID);
		const rooms = await repo.findAll(buildingID);
		rooms.sort((a, b) => a.id.localeCompare(b.id));
		return rooms;
	}

	async function getRoom(buildingID: string, roomID: string): Promise<Room> {
		await buildingService.assertExists(buildingID);
		const room = await repo.findById(buildingID, roomID);
		if (!room) throw new NotFoundError("room", roomID);
		return room;
	}

	async function saveRoom(
		buildingID: string,
		roomID: string,
		input: { building: string; number: string; type: string; furniture: string; href: string; seats: number },
	): Promise<{ created: boolean; room: Room }> {
		await buildingService.assertExists(buildingID);
		const existed = await repo.exists(buildingID, roomID);
		const room: Room = {
			id: roomID,
			building: input.building,
			number: input.number,
			type: input.type,
			furniture: input.furniture,
			href: input.href,
			seats: input.seats,
			links: {
				self: `/api/v2/buildings/${buildingID}/rooms/${roomID}`,
				building: `/api/v2/buildings/${buildingID}`,
			},
		};
		await repo.save(buildingID, room);
		return { created: !existed, room };
	}

	async function deleteRoom(buildingID: string, roomID: string): Promise<Room> {
		await buildingService.assertExists(buildingID);
		const room = await repo.findById(buildingID, roomID);
		if (!room) throw new NotFoundError("room", roomID);
		await repo.remove(buildingID, roomID);
		return room;
	}

	return {
		listRooms,
		getRoom,
		saveRoom,
		deleteRoom,
	};
}

export type RoomService = ReturnType<typeof createRoomService>;

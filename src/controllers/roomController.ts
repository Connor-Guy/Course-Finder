import type { Request, Response, NextFunction } from "express";
import type { RoomService } from "../services/roomService";

export function createRoomController(service: RoomService) {
	return {
		async list(req: Request, res: Response, next: NextFunction) {
			try {
				const { limit, offset } = res.locals;
				const rooms = await service.listRooms(req.params.building);
				res.status(200).json({
					total: rooms.length,
					limit,
					offset,
					items: rooms.slice(offset, offset + limit),
				});
			} catch (err) {
				next(err);
			}
		},

		async get(req: Request, res: Response, next: NextFunction) {
			try {
				const room = await service.getRoom(req.params.building, req.params.room);
				res.status(200).json(room);
			} catch (err) {
				next(err);
			}
		},

		async put(req: Request, res: Response, next: NextFunction) {
			try {
				const { created, room } = await service.saveRoom(req.params.building, req.params.room, req.body);
				created ? res.status(201).json(room) : res.sendStatus(204);
			} catch (err) {
				next(err);
			}
		},

		async delete(req: Request, res: Response, next: NextFunction) {
			try {
				const room = await service.deleteRoom(req.params.building, req.params.room);
				res.status(200).json({
					id: room.id,
					building: room.building,
					number: room.number,
					type: room.type,
					furniture: room.furniture,
					href: room.href,
					seats: room.seats,
				});
			} catch (err) {
				next(err);
			}
		},
	};
}

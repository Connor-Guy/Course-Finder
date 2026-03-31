import type { Response } from "express";

export function notFound(res: Response, kind: "course" | "section" | "building" | "room" | "dataset", id: string): void {
	res.status(404).json({
		error: "Not found",
		message: `no ${kind} with id '${id}'`,
	});
}

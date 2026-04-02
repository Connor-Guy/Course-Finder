import type { Request, Response, NextFunction } from "express";
import type { SearchService } from "../services/searchService";
import { TooManyResultsError } from "../middleware/errors";

export function createSearchController(service: SearchService) {
	return {
		async v1(req: Request, res: Response, _next: NextFunction) {
			const fields: Record<string, string> = {};
			const kind = req.body?.kind;
			const query = req.body?.query;

			if (kind === undefined) fields.kind = "required but missing";
			else if (kind !== "course_offerings") fields.kind = "expected to be course_offerings";

			if (query === undefined) fields.query = "required but missing";
			else if (query === null || typeof query !== "object" || Array.isArray(query))
				fields.query = "expected an object";

			if (Object.keys(fields).length > 0) {
				res.status(422).json({ error: "Validation failed", fields });
				return;
			}

			try {
				const results = await service.executeV1Search(query);
				res.status(200).json(results);
			} catch (err: any) {
				if (err instanceof TooManyResultsError) {
					res.status(413).json({ error: "Too many results", message: err.message, limit: 5000 });
					return;
				}
				res.status(400).json({ error: "Invalid query", message: err?.message ?? String(err) });
			}
		},

		async v2(req: Request, res: Response, _next: NextFunction) {
			const fields: Record<string, string> = {};
			const kind = req.body?.kind;
			const query = req.body?.query;

			if (kind === undefined) fields.kind = "required but missing";
			else if (kind !== "course_offerings" && kind !== "facilities") {
				fields.kind = "expected to be course_offerings or facilities";
			}

			if (query === undefined) fields.query = "required but missing";
			else if (query === null || typeof query !== "object" || Array.isArray(query)) {
				fields.query = "expected an object";
			}

			if (Object.keys(fields).length > 0) {
				res.status(422).json({ error: "Validation failed", fields });
				return;
			}

			try {
				const results = await service.executeV2Search(kind, query);
				res.status(200).json(results);
			} catch (err: any) {
				if (err instanceof TooManyResultsError) {
					res.status(413).json({ error: "Too many results", message: err.message, limit: 5000 });
					return;
				}
				res.status(400).json({ error: "Invalid query", message: err?.message ?? String(err) });
			}
		},
	};
}

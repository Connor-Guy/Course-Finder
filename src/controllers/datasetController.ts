import type { Request, Response, NextFunction } from "express";
import type { DatasetService } from "../services/datasetService";

export function createDatasetController(service: DatasetService) {
	return {
		async list(_req: Request, res: Response, next: NextFunction) {
			try {
				const result = await service.listDatasets();
				res.status(200).json(result);
			} catch (err) {
				next(err);
			}
		},

		async get(req: Request, res: Response, next: NextFunction) {
			try {
				const result = await service.getDataset(req.params.id);
				res.status(200).json(result);
			} catch (err) {
				next(err);
			}
		},

		async post(req: Request, res: Response, next: NextFunction) {
			try {
				const kindNorm = normalizeMultipartText(req.body?.kind);
				const uploaded = uploadedDatasetFile(req);
				const archiveBuffer = uploaded?.buffer as Buffer | undefined;

				const fields: Record<string, string> = {};

				if (kindNorm === undefined) {
					fields.kind = "required but missing";
				} else if (kindNorm !== "course_offerings" && kindNorm !== "facilities") {
					fields.kind = "expected to be course_offerings or facilities";
				}

				if (!uploaded) {
					fields.archive = "required but missing";
				} else if (!uploaded.buffer || uploaded.size === 0) {
					fields.archive = "expected non-empty file";
				}

				if (Object.keys(fields).length > 0) {
					res.status(422).json({ error: "Validation failed", fields });
					return;
				}

				const kind = kindNorm as "course_offerings" | "facilities";
				const versionBase = String(req.originalUrl ?? req.url ?? "").startsWith("/api/v1")
					? "/api/v1/datasets"
					: "/api/v2/datasets";

				const { id, kind: k, locationPath } = await service.createDataset(kind, archiveBuffer as Buffer, versionBase);

				res
					.status(202)
					.location(locationPath)
					.json({ id, status: "processing", kind: k, message: "Dataset accepted for processing" });
			} catch (err) {
				next(err);
			}
		},
	};
}

function normalizeMultipartText(raw: unknown): string | undefined {
	if (raw === undefined || raw === null) return undefined;
	if (Array.isArray(raw)) {
		const first = raw[0];
		return typeof first === "string" ? first.trim().toLowerCase() : undefined;
	}
	if (typeof raw === "string") return raw.trim().toLowerCase();
	return undefined;
}

function uploadedDatasetFile(req: Request): Express.Multer.File | undefined {
	const bag = req.files as Record<string, Express.Multer.File[]> | undefined;
	if (!bag) return undefined;
	return bag.archive?.[0] ?? bag.file?.[0];
}

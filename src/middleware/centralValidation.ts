import type { Request, Response, NextFunction } from "express";

// ── Pagination middleware ──────────────────────────────────────────

export function validatePagination(req: Request, res: Response, next: NextFunction): void {
	const errors: Record<string, string> = {};
	const limitRaw = req.query.limit;
	const offsetRaw = req.query.offset;
	const limitNum = limitRaw === undefined ? 100 : Number(limitRaw);
	const offsetNum = offsetRaw === undefined ? 0 : Number(offsetRaw);
	if (
		limitRaw !== undefined &&
		(typeof limitRaw !== "string" || !Number.isInteger(limitNum) || limitNum < 1 || limitNum > 5000)
	) {
		errors.limit = "expected an integer between 1 and 5000";
	}
	if (offsetRaw !== undefined && (typeof offsetRaw !== "string" || !Number.isInteger(offsetNum) || offsetNum < 0)) {
		errors.offset = "expected an integer >= 0";
	}
	if (Object.keys(errors).length > 0) {
		res.status(400).json({ error: "Invalid request parameters", params: errors });
		return;
	}
	res.locals.limit = limitNum;
	res.locals.offset = offsetNum;
	next();
}

// ── Course body middleware ──────────────────────────────────────────

export function validateCourseBody(req: Request, res: Response, next: NextFunction): void {
	const fields: Record<string, string> = {};
	const { body } = req;
	if (body?.title === undefined) fields.title = "required but missing";
	else if (typeof body.title !== "string") fields.title = "expected a string";
	if (body?.dept === undefined) fields.dept = "required but missing";
	else if (typeof body.dept !== "string") fields.dept = "expected a string";
	if (body?.code === undefined) fields.code = "required but missing";
	else if (typeof body.code !== "string") fields.code = "expected a string";
	if (Object.keys(fields).length > 0) {
		res.status(422).json({ error: "Validation failed", fields });
		return;
	}
	next();
}

// ── Section body middleware ─────────────────────────────────────────

export function validateSectionBody(req: Request, res: Response, next: NextFunction): void {
	const fields: Record<string, string> = {};
	const { instructor, year, avg, pass, fail, audit } = req.body ?? {};
	if (instructor === undefined) fields.instructor = "required but missing";
	else if (typeof instructor !== "string") fields.instructor = "expected a string";
	if (year === undefined) fields.year = "required but missing";
	else if (typeof year !== "number" || year < 1900 || year > 2099)
		fields.year = "expected a number between 1900 and 2099";
	if (avg === undefined) fields.avg = "required but missing";
	else if (typeof avg !== "number" || avg < 0 || avg > 100) fields.avg = "expected a number between 0 and 100";
	if (pass === undefined) fields.pass = "required but missing";
	else if (typeof pass !== "number" || pass < 0) fields.pass = "expected a number >= 0";
	if (fail === undefined) fields.fail = "required but missing";
	else if (typeof fail !== "number" || fail < 0) fields.fail = "expected a number >= 0";
	if (audit === undefined) fields.audit = "required but missing";
	else if (typeof audit !== "number" || audit < 0) fields.audit = "expected a number >= 0";
	if (Object.keys(fields).length > 0) {
		res.status(422).json({ error: "Validation failed", fields });
		return;
	}
	next();
}

// ── Response helpers ────────────────────────────────────────────────

export function notFound(
	res: Response,
	kind: "course" | "section" | "building" | "room" | "dataset",
	id: string
): void {
	res.status(404).json({
		error: "Not found",
		message: `no ${kind} with id '${id}'`,
	});
}

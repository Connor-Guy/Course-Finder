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

// ── Building validation rules (pure function) ─────────────────────

export function checkBuildingBody(body: any): Record<string, string> {
	const fields: Record<string, string> = {};
	if (body?.name === undefined) fields.name = "required but missing";
	else if (typeof body.name !== "string") fields.name = "expected a string";
	if (body?.address === undefined) fields.address = "required but missing";
	else if (typeof body.address !== "string") fields.address = "expected a string";
	if (body?.lat === undefined) fields.lat = "required but missing";
	else if (typeof body.lat !== "number") fields.lat = "expected a number";
	if (body?.lon === undefined) fields.lon = "required but missing";
	else if (typeof body.lon !== "number") fields.lon = "expected a number";
	return fields;
}

// ── Room validation rules (pure function) ──────────────────────────

export function checkRoomBody(body: any, parentBuildingID?: string): Record<string, string> {
	const fields: Record<string, string> = {};
	if (body?.building === undefined) fields.building = "required but missing";
	else if (typeof body.building !== "string") fields.building = "expected a string";
	else if (parentBuildingID !== undefined && body.building !== parentBuildingID) {
		fields.building = "must match parent building in path";
	}
	if (body?.number === undefined) fields.number = "required but missing";
	else if (typeof body.number !== "string") fields.number = "expected a string";
	if (body?.type === undefined) fields.type = "required but missing";
	else if (typeof body.type !== "string") fields.type = "expected a string";
	if (body?.furniture === undefined) fields.furniture = "required but missing";
	else if (typeof body.furniture !== "string") fields.furniture = "expected a string";
	if (body?.href === undefined) fields.href = "required but missing";
	else if (typeof body.href !== "string") fields.href = "expected a string";
	if (body?.seats === undefined) fields.seats = "required but missing";
	else if (typeof body.seats !== "number" || body.seats < 0) fields.seats = "expected a number >= 0";
	return fields;
}

// ── Building body middleware ────────────────────────────────────────

export function validateBuildingBody(req: Request, res: Response, next: NextFunction): void {
	const fields = checkBuildingBody(req.body);
	if (Object.keys(fields).length > 0) {
		res.status(422).json({ error: "Validation failed", fields });
		return;
	}
	next();
}

// ── Room body middleware ────────────────────────────────────────────

export function validateRoomBody(req: Request, res: Response, next: NextFunction): void {
	const fields = checkRoomBody(req.body, req.params.building);
	if (Object.keys(fields).length > 0) {
		res.status(422).json({ error: "Validation failed", fields });
		return;
	}
	next();
}

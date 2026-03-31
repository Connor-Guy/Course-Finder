export function parsePagination(query: any): { limitNum: number; offsetNum: number; errors: Record<string, string> } {
	const errors: Record<string, string> = {};
	const limitRaw = query.limit;
	const offsetRaw = query.offset;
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
	return { limitNum, offsetNum, errors };
}

export function validateCourseBody(body: any): Record<string, string> {
	const fields: Record<string, string> = {};
	if (body?.title === undefined) fields.title = "required but missing";
	else if (typeof body.title !== "string") fields.title = "expected a string";
	if (body?.dept === undefined) fields.dept = "required but missing";
	else if (typeof body.dept !== "string") fields.dept = "expected a string";
	if (body?.code === undefined) fields.code = "required but missing";
	else if (typeof body.code !== "string") fields.code = "expected a string";
	return fields;
}

export function validateSectionBody(body: any): Record<string, string> {
	const fields: Record<string, string> = {};
	const { instructor, year, avg, pass, fail, audit } = body ?? {};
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
	return fields;
}

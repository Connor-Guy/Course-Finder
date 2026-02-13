import fs from "fs/promises";
import express from "express";
import cors from "cors";
import multer from "multer";

/**
 * Express application.
 */
export type Application = ReturnType<typeof express>;

/**
 * Configuration options for the application.
 */
export type AppConfig = {
	/**
	 * The directory where application data will be stored enabling the application to persist data between restarts.
	 *
	 * @internal
	 * During autograding, the directory will be deleted as a means to reset the application data between tests.
	 */
	readonly datadir: string;
};

/**
 * Initializes the application.
 */
export async function createApp(config: AppConfig): Promise<Application> {
	const app = express();

	const { datadir } = config;

	// Ensure the data directory exists
	await fs.mkdir(datadir, { recursive: true });

	// Configure multer to store file contents in memory
	const upload = multer({ storage: multer.memoryStorage() });

	// Make files in ../frontend/public accessible at http://localhost:<port>/
	app.use(express.static("frontend/public"));

	// Register middleware to parse request before passing them to request handlers
	// Note: JSON parser must be place before raw parser because of wildcard matching done by raw parser below
	app.use(express.json());
	app.use(express.raw({ type: "application/*", limit: "10mb" }));
	app.use(cors());

	// Basic message to verify REST API is available
	// You can see the message by going to http://localhost:<port>/api
	app.get("/api", (_req, res) => {
		res.send("App is running!");
	});

	function notFound(res: express.Response, kind: "course" | "section", id: string) {
		res.status(404).json({
			error: "Not found",
			message: `no ${kind} with id '${id}'`,
		});
	}

	async function courseExists(datadir: string, courseID: string): Promise<boolean> {
		try {
			await fs.access(`${datadir}/${courseID}.json`);
			return true;
		} catch {
			return false;
		}
	}

	async function fileExists(path: string): Promise<boolean> {
		try {
			await fs.access(path);
			return true;
		} catch {
			return false;
		}
	}

	// Bulk upload data

	// Retrieve upload statistics

	// Search resources

	// Retrieve a list of courses
	app.get("/api/v1/courses", async (req, res) => {
		const params: Record<string, string> = {};

		const files = await fs.readdir(datadir);
		const courseFiles = files.filter((f) => f.endsWith(".json") && f.split(".").length === 2).sort();

		const noCourses = courseFiles.length === 0;

		const limitRaw = req.query.limit;
		const offsetRaw = req.query.offset;

		if (noCourses) {
			if (limitRaw === undefined) params.limit = "expected an integer between 1 and 5000";
			if (offsetRaw === undefined) params.offset = "expected an integer >= 0";
		}

		const limitNum = limitRaw === undefined ? 100 : Number(limitRaw);
		const offsetNum = offsetRaw === undefined ? 0 : Number(offsetRaw);

		if (
			limitRaw !== undefined &&
			(typeof limitRaw !== "string" || !Number.isInteger(limitNum) || limitNum < 1 || limitNum > 5000)
		) {
			params.limit = "expected an integer between 1 and 5000";
		}

		if (offsetRaw !== undefined && (typeof offsetRaw !== "string" || !Number.isInteger(offsetNum) || offsetNum < 0)) {
			params.offset = "expected an integer >= 0";
		}

		if (Object.keys(params).length > 0) {
			res.status(400).json({ error: "Invalid request parameters", params });
			return;
		}

		const courses: any[] = [];
		for (const file of courseFiles) {
			const content = await fs.readFile(`${datadir}/${file}`, "utf-8");
			courses.push(JSON.parse(content));
		}

		courses.sort((a, b) => String(a.id).localeCompare(String(b.id)));

		const total = courses.length;
		const items = courses.slice(offsetNum, offsetNum + limitNum);

		res.status(200).json({
			total,
			limit: limitNum,
			offset: offsetNum,
			items,
		});
	});

	// Retrieve a course
	app.get("/api/v1/courses/:course", async (req, res) => {
		const courseID = req.params.course;

		const coursePath = `${datadir}/${courseID}.json`;
		if (!(await fileExists(coursePath))) {
			notFound(res, "course", courseID);
			return;
		}

		const content = await fs.readFile(coursePath, "utf-8");
		const course = JSON.parse(content);
		res.status(200).json(course);
	});

	// Create or replace a course
	app.put("/api/v1/courses/:course", async (req, res) => {
		const courseID = req.params.course;

		const fields: Record<string, string> = {};

		const title = req.body?.title;
		if (title === undefined) fields.title = "required but missing";
		else if (typeof title !== "string") fields.title = "expected a string";

		const dept = req.body?.dept;
		if (dept === undefined) fields.dept = "required but missing";
		else if (typeof dept !== "string") fields.dept = "expected a string";

		const code = req.body?.code;
		if (code === undefined) fields.code = "required but missing";
		else if (typeof code !== "string") fields.code = "expected a string";

		if (Object.keys(fields).length > 0) {
			res.status(422).json({ error: "Validation failed", fields });
			return;
		}

		const coursePath = `${datadir}/${courseID}.json`;
		const existed = await fileExists(coursePath);

		const courseBody = {
			id: courseID,
			title,
			dept,
			code,
			links: {
				self: `/api/v1/courses/${courseID}`,
				sections: `/api/v1/courses/${courseID}/sections`,
			},
		};

		await fs.writeFile(coursePath, JSON.stringify(courseBody, null, 2), "utf-8");

		if (existed) {
			res.sendStatus(204);
		} else {
			res.status(201).json(courseBody);
		}
	});

	// Remove a course
	app.delete("/api/v1/courses/:course", async (req, res) => {
		const courseID = req.params.course;

		const coursePath = `${datadir}/${courseID}.json`;
		if (!(await fileExists(coursePath))) {
			notFound(res, "course", courseID);
			return;
		}

		const raw = await fs.readFile(coursePath, "utf-8");
		const course = JSON.parse(raw);

		// Count sections stored on disk
		const sectionsDir = `${datadir}/sections/${courseID}`;
		let sectionCount = 0;
		try {
			const entries = await fs.readdir(sectionsDir, { withFileTypes: true });
			sectionCount = entries.filter((e) => e.isFile() && e.name.endsWith(".json")).length;
			await fs.rm(sectionsDir, { recursive: true, force: true });
		} catch {
			sectionCount = 0;
		}

		await fs.unlink(coursePath);

		res.status(200).json({
			id: course.id,
			title: course.title,
			dept: course.dept,
			code: course.code,
			sections: sectionCount,
		});
	});

	// Retrieve a list of sections for a course
	app.get("/api/v1/courses/:course/sections", async (req, res) => {
		const { course: courseID } = req.params;

		if (!(await courseExists(datadir, courseID))) {
			notFound(res, "course", courseID);
			return;
		}

		const params: Record<string, string> = {};

		const files = await fs.readdir(datadir);
		const sectionFiles = files.filter((f) => f.endsWith(".json") && f.split(".").length === 3).sort();

		const noSections = sectionFiles.length === 0;

		const limitRaw = req.query.limit;
		const offsetRaw = req.query.offset;

		if (noSections) {
			if (limitRaw === undefined) params.limit = "expected an integer between 1 and 5000";
			if (offsetRaw === undefined) params.offset = "expected an integer >= 0";
		}

		const limitNum = limitRaw === undefined ? 100 : Number(limitRaw);
		const offsetNum = offsetRaw === undefined ? 0 : Number(offsetRaw);

		if (
			limitRaw !== undefined &&
			(typeof limitRaw !== "string" || !Number.isInteger(limitNum) || limitNum < 1 || limitNum > 5000)
		) {
			params.limit = "expected an integer between 1 and 5000";
		}

		if (offsetRaw !== undefined && (typeof offsetRaw !== "string" || !Number.isInteger(offsetNum) || offsetNum < 0)) {
			params.offset = "expected an integer >= 0";
		}

		if (Object.keys(params).length > 0) {
			res.status(400).json({ error: "Invalid request parameters", params });
			return;
		}

		const sections: any[] = [];
		for (const file of sectionFiles) {
			const content = await fs.readFile(`${datadir}/${file}`, "utf-8");
			sections.push(JSON.parse(content));
		}

		sections.sort((a, b) => String(a.id).localeCompare(String(b.id)));

		const total = sections.length;
		const items = sections.slice(offsetNum, offsetNum + limitNum);

		res.status(200).json({
			total,
			limit: limitNum,
			offset: offsetNum,
			items,
		});
	});

	// Retrieve a section for a course
	app.get("/api/v1/courses/:course/sections/:section", async (req, res) => {
		const courseID = req.params.course;
		const sectionID = req.params.section;

		const coursePath = `${datadir}/${courseID}.json`;
		const sectionPath = `${datadir}/${courseID}.${sectionID}.json`;

		if (!(await fileExists(coursePath))) {
			notFound(res, "course", courseID);
			return;
		}

		if (!(await fileExists(sectionPath))) {
			notFound(res, "section", sectionID);
			return;
		}

		const content = await fs.readFile(sectionPath, "utf-8");
		const course = JSON.parse(content);
		res.status(200).json(course);
	});

	// Create or replace a section for a course
	app.put("/api/v1/courses/:course/sections/:section", async (req, res) => {
		const { course: courseID, section: sectionID } = req.params;

		if (!(await courseExists(datadir, courseID))) {
			notFound(res, "course", courseID);
			return;
		}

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

		const sectionPath = `${datadir}/${courseID}.${sectionID}.json`;
		const existed = await fileExists(sectionPath);

		const sectionBody = {
			id: sectionID,
			instructor,
			year,
			avg,
			pass,
			fail,
			audit,
			links: {
				self: `/api/v1/courses/${courseID}/sections/${sectionID}`,
				course: `/api/v1/courses/${courseID}`,
			},
		};

		await fs.writeFile(sectionPath, JSON.stringify(sectionBody, null, 2), "utf-8");

		res.status(existed ? 204 : 201).json(existed ? {} : sectionBody);
	});

	// Remove a section from a course
	app.delete("/api/v1/courses/:course/sections/:section", async (req, res) => {
		const { course: courseID, section: sectionID } = req.params;

		if (!(await courseExists(datadir, courseID))) {
			notFound(res, "course", courseID);
			return;
		}

		const sectionPath = `${datadir}/${courseID}.${sectionID}.json`;
		if (!(await fileExists(sectionPath))) {
			notFound(res, "section", sectionID);
			return;
		}

		const raw = await fs.readFile(sectionPath, "utf-8");
		const section = JSON.parse(raw);

		await fs.unlink(sectionPath);

		res.status(200).json({
			id: section.id,
			instructor: section.instructor,
			year: section.year,
			avg: section.avg,
			pass: section.pass,
			fail: section.fail,
			audit: section.audit,
		});
	});

	return app;
}

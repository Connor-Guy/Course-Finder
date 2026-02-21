import * as fs from "node:fs/promises";
import express = require("express");
import cors = require("cors");
import multer = require("multer");
import JSZip = require("jszip");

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

	//Helpers for dataset

	type DatasetStatus = "processing" | "completed" | "failed";

	type DatasetRecord = {
		id: string;
		kind: string;
		status: DatasetStatus;
		createdAt: string;
		completedAt?: string;
		error?: string;

		coursesAdded: number;
		coursesModified: number;
		sectionsAdded: number;
		sectionsModified: number;
	};

	const DATASET_FILE = `${datadir}/datasets.json`;

	async function readDatasets(): Promise<Record<string, DatasetRecord>> {
		try {
			const raw = await fs.readFile(DATASET_FILE, "utf-8");
			const parsed = JSON.parse(raw);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
			return {};
		} catch {
			return {};
		}
	}

	async function writeDatasets(all: Record<string, DatasetRecord>): Promise<void> {
		await fs.writeFile(DATASET_FILE, JSON.stringify(all, null, 2), "utf-8");
	}

	function newDatasetId(): string {
		return `ds_${Date.now()}_${Math.floor(Math.random() * 1e9)}`;
	}

	function badRequest(res: express.Response, message: string) {
		res.status(400).json({ error: "Invalid request", message });
	}

	function datasetNotFound(res: express.Response, id: string) {
		res.status(404).json({
			error: "Not found",
			message: `no dataset with id '${id}'`,
		});
	}

	function normalizeCourseId(subject: unknown, code: unknown): string | null {
		if (typeof subject !== "string" || typeof code !== "string") return null;
		const s = subject.trim().toLowerCase();
		const c = code.trim().toLowerCase();
		if (!s || !c) return null;
		return `${s}${c}`;
	}

	function normalizeSectionId(year: unknown, session: unknown, section: unknown): string | null {
		if (typeof year !== "string" && typeof year !== "number") return null;
		if (typeof session !== "string") return null;
		if (typeof section !== "string" && typeof section !== "number") return null;

		const yNum = typeof year === "number" ? year : Number(year);
		if (!Number.isInteger(yNum)) return null;

		const yy = String(yNum).slice(-2);
		const sess = session.trim().toLowerCase();
		const sec = String(section).trim();

		if (!yy || !sess || !sec) return null;
		return `${yy}${sess}${sec}`;
	}

	function numOrNull(x: unknown): number | null {
		if (typeof x === "number" && Number.isFinite(x)) return x;
		if (typeof x === "string" && x.trim() !== "" && Number.isFinite(Number(x))) return Number(x);
		return null;
	}

	async function loadJsonIfExists(path: string): Promise<any | null> {
		try {
			const raw = await fs.readFile(path, "utf-8");
			return JSON.parse(raw);
		} catch {
			return null;
		}
	}

	async function processCourseOfferringsZip(datasetId: string, zipBuffer: Buffer): Promise<void> {
		const all = await readDatasets();
		const rec = all[datasetId];

		if (!rec) return;

		try {
			const zip = await JSZip.loadAsync(zipBuffer);
			const fileNames = Object.keys(zip.files).filter((name) => !zip.files[name].dir);

			for (const name of fileNames) {
				const file = zip.files[name];
				const text = await file.async("string");

				let parsed: any;
				try {
					parsed = JSON.parse(text);
				} catch {
					throw new Error(`invalid JSON in '${name}'`);
				}

				const results = parsed?.result;
				if (!Array.isArray(results)) {
					throw new Error(`missing or invalid 'result' array in '${name}'`);
				}

				for (const row of results) {
					const subject = row?.Subject;
					const courseCode = row?.Course;
					const title = row?.Title;
					const yearRaw = row?.Year;
					const session = row?.Session;
					const sectionNum = row?.Section;
					const prof = row?.Professor;

					const avgRaw = row?.Avg;
					const passRaw = row?.Pass;
					const failRaw = row?.Fail;
					const auditRaw = row?.Audit;
					const courseId = normalizeCourseId(subject, courseCode);
					if (!courseId) continue;

					const yearNum = numOrNull(yearRaw);
					const sectionId = normalizeSectionId(yearRaw, session, sectionNum);

					const coursePath = `${datadir}/${courseId}.json`;
					const existingCourse = await loadJsonIfExists(coursePath);

					const nextCourse = {
						id: courseId,
						title: typeof title === "string" ? title : (existingCourse?.title ?? ""),
						dept: typeof subject === "string" ? subject : (existingCourse?.dept ?? ""),
						code: typeof courseCode === "string" ? courseCode : (existingCourse?.code ?? ""),
						links: {
							self: `/api/v1/courses/${courseId}`,
							sections: `/api/v1/courses/${courseId}/sections`,
						},
					};

					if (!existingCourse) {
						await fs.writeFile(coursePath, JSON.stringify(nextCourse, null, 2), "utf-8");
						rec.coursesAdded += 1;
					} else {
						const changed =
							existingCourse.title !== nextCourse.title ||
							existingCourse.dept !== nextCourse.dept ||
							existingCourse.code !== nextCourse.code;

						if (changed) {
							await fs.writeFile(coursePath, JSON.stringify(nextCourse, null, 2), "utf-8");
							rec.coursesModified += 1;
						}
					}

					if (!sectionId || yearNum === null) continue;

					const avg = numOrNull(avgRaw);
					const pass = numOrNull(passRaw);
					const fail = numOrNull(failRaw);
					const audit = numOrNull(auditRaw);

					if (avg === null || pass === null || fail === null || audit === null) continue;

					const sectionPath = `${datadir}/${courseId}.${sectionId}.json`;
					const existingSection = await loadJsonIfExists(sectionPath);

					const nextSection = {
						id: sectionId,
						instructor: typeof prof === "string" ? prof : (existingSection?.instructor ?? ""),
						year: yearNum,
						avg,
						pass,
						fail,
						audit,
						links: {
							self: `/api/v1/courses/${courseId}/sections/${sectionId}`,
							course: `/api/v1/courses/${courseId}`,
						},
					};

					if (!existingSection) {
						await fs.writeFile(sectionPath, JSON.stringify(nextSection, null, 2), "utf-8");
						rec.sectionsAdded += 1;
					} else {
						const changed =
							existingSection.instructor !== nextSection.instructor ||
							existingSection.year !== nextSection.year ||
							existingSection.avg !== nextSection.avg ||
							existingSection.pass !== nextSection.pass ||
							existingSection.fail !== nextSection.fail ||
							existingSection.audit !== nextSection.audit;

						if (changed) {
							await fs.writeFile(sectionPath, JSON.stringify(nextSection, null, 2), "utf-8");
							rec.sectionsModified += 1;
						}
					}
				}
			}
			rec.status = "completed";
			rec.completedAt = new Date().toISOString();
			all[datasetId] = rec;
			await writeDatasets(all);
		} catch (err: any) {
			rec.status = "failed";
			rec.completedAt = new Date().toISOString();
			rec.error = err?.message ? String(err.message) : "dataset processing failed";
			all[datasetId] = rec;
			await writeDatasets(all);
		}
	}

	// Bulk upload data
	app.post("/api/v1/datasets", upload.single("archive"), async (req, res) => {
		const kind = req.body?.kind;
		if (typeof kind !== "string" || kind.trim() === "") {
			badRequest(res, "missing or invalid kind");
			return;
		}

		if (kind !== "course_offerings") {
			badRequest(res, "unsupported kind");
			return;
		}

		if (!req.file || !req.file.buffer) {
			badRequest(res, "missing archive file");
			return;
		}

		const id = newDatasetId();

		const all = await readDatasets();

		all[id] = {
			id,
			kind,
			status: "processing",
			createdAt: new Date().toISOString(),
			coursesAdded: 0,
			coursesModified: 0,
			sectionsAdded: 0,
			sectionsModified: 0,
		};
		await writeDatasets(all);

		res.status(202).json({
			id,
			status: "processing",
			kind: "course_offerings",
			message: "Dataset accepted for processing",
		});

		void processCourseOfferringsZip(id, req.file.buffer);
	});

	app.get("/api/v1/datasets", async (_req, res) => {
		const all = await readDatasets();
		const records = Object.values(all);

		res.status(200).json({
			total: records.length,
			processing: records.filter((r) => r.status === "processing").length,
			completed: records.filter((r) => r.status === "completed").length,
			failed: records.filter((r) => r.status === "failed").length,
		});
	});

	// Retrieve upload statistics

	app.get("/api/v1/datasets/:id", async (req, res) => {
		const id = req.params.id;
		const all = await readDatasets();
		const rec = all[id];

		if (!rec) {
			datasetNotFound(res, id);
			return;
		}

		res.status(200).json({
			id: rec.id,
			kind: rec.kind,
			status: rec.status,
			createdAt: rec.createdAt,
			completedAt: rec.completedAt ?? null,
			error: rec.error ?? null,
			coursesAdded: rec.coursesAdded,
			coursesModified: rec.coursesModified,
			sectionsAdded: rec.sectionsAdded,
			sectionsModified: rec.sectionsModified,
		});
	});

	// Search resources

	// Retrieve a list of courses
	app.get("/api/v1/courses", async (req, res) => {
		const params: Record<string, string> = {};

		const files = await fs.readdir(datadir);
		const courseFiles = files
			.filter((f) => f.endsWith(".json") && f.split(".").length === 2 && f !== "datasets.json")
			.sort();

		//CHANGED
		//const noCourses = courseFiles.length === 0;

		const limitRaw = req.query.limit;
		const offsetRaw = req.query.offset;

		///CHANGED

		// if (noCourses) {
		// 	if (limitRaw === undefined) params.limit = "expected an integer between 1 and 5000";
		// 	if (offsetRaw === undefined) params.offset = "expected an integer >= 0";
		// }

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
		//CHANGED
		// const sectionsDir = `${datadir}/sections/${courseID}`;
		// let sectionCount = 0;
		// try {
		// 	const entries = await fs.readdir(sectionsDir, { withFileTypes: true });
		// 	sectionCount = entries.filter((e) => e.isFile() && e.name.endsWith(".json")).length;
		// 	await fs.rm(sectionsDir, { recursive: true, force: true });
		// } catch {
		// 	sectionCount = 0;
		// }

		const files = await fs.readdir(datadir);
		const sectionFiles = files.filter(
			(f) => f.startsWith(`${courseID}.`) && f.endsWith(".json") && f.split(".").length === 3
		);

		const sectionCount = sectionFiles.length;

		await Promise.all(sectionFiles.map((f) => fs.unlink(`${datadir}/${f}`)));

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
		const sectionFiles = files
			.filter((f) => f.startsWith(`${courseID}.`) && f.endsWith(".json") && f.split(".").length === 3)
			.sort();

		//CHANGED
		//const noSections = sectionFiles.length === 0;

		const limitRaw = req.query.limit;
		const offsetRaw = req.query.offset;

		//CHANGED
		// if (noSections) {
		// 	if (limitRaw === undefined) params.limit = "expected an integer between 1 and 5000";
		// 	if (offsetRaw === undefined) params.offset = "expected an integer >= 0";
		// }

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
		const section = JSON.parse(content);
		res.status(200).json(section);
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

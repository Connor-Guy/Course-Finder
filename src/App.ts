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

	function notFound(res: express.Response, kind: "course" | "section" | "building" | "room", id: string) {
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

	// Helpers for dataset
	type DatasetStatus = "processing" | "completed" | "failed";

	type CourseOfferingsUploadStats = {
		files_total: number;
		files_processed: number;
		files_skipped: number;

		courses_seen: number;
		courses_added: number;
		courses_modified: number;

		sections_seen: number;
		sections_added: number;
		sections_modified: number;
	};

	type FacilitiesUploadStats = {
		buildings_total: number;
		buildings_processed: number;
		buildings_skipped: number;
		buildings_seen: number;
		buildings_added: number;
		buildings_modified: number;

		rooms_total: number;
		rooms_processed: number;
		rooms_skipped: number;
		rooms_seen: number;
		rooms_added: number;
		rooms_modified: number;
	};

	type DatasetRecord = {
		id: string;
		kind: "course_offerings" | "facilities";
		status: DatasetStatus;
		message: string;
		stats: CourseOfferingsUploadStats | FacilitiesUploadStats;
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

	async function processCourseOfferringsZip(datasetId: string, zipBuffer: Buffer): Promise<void> {
		const all = await readDatasets();
		const rec = all[datasetId] as DatasetRecord & { kind: "course_offerings"; stats: CourseOfferingsUploadStats };
		if (!rec) return;

		if (rec.kind !== "course_offerings") {
			return;
		}

		const save = async () => {
			all[datasetId] = rec;
			await writeDatasets(all);
		};

		const toNum = (x: unknown): number | null => {
			if (typeof x === "number" && Number.isFinite(x)) return x;
			if (typeof x === "string" && x.trim() !== "" && Number.isFinite(Number(x))) return Number(x);
			return null;
		};

		let zip: JSZip;
		try {
			zip = await JSZip.loadAsync(zipBuffer);
		} catch {
			rec.status = "failed";
			rec.message = "Data is not in a valid zip format";
			await save();
			return;
		}

		const courseFiles = Object.keys(zip.files).filter((name) => name.startsWith("courses/") && !zip.files[name].dir);

		if (courseFiles.length === 0) {
			rec.status = "failed";
			rec.message = "Missing root courses directory";
			await save();
			return;
		}

		rec.stats.files_total = courseFiles.length;

		type Offering = {
			id: string;
			Course: string;
			Title: string;
			Professor: string;
			Subject: string;
			Section: string;
			Year: string;
			Avg: number;
			Pass: number;
			Fail: number;
			Audit: number;
		};

		const offerings: Offering[] = [];

		for (const name of courseFiles) {
			const text = await zip.files[name].async("string");

			let parsed: any;
			try {
				parsed = JSON.parse(text);
			} catch {
				rec.stats.files_skipped += 1;
				continue;
			}

			if (!Array.isArray(parsed?.result)) {
				rec.stats.files_skipped += 1;
				continue;
			}

			rec.stats.files_processed += 1;

			for (const row of parsed.result) {
				const idRaw = row?.id;
				const idStr =
					typeof idRaw === "string"
						? idRaw
						: typeof idRaw === "number" && Number.isFinite(idRaw)
							? String(idRaw)
							: null;

				if (
					idStr === null ||
					typeof row?.Course !== "string" ||
					typeof row?.Title !== "string" ||
					typeof row?.Professor !== "string" ||
					typeof row?.Subject !== "string" ||
					typeof row?.Section !== "string" ||
					typeof row?.Year !== "string"
				) {
					continue;
				}

				const avg = toNum(row.Avg);
				const pass = toNum(row.Pass);
				const fail = toNum(row.Fail);
				const audit = toNum(row.Audit);
				if (avg === null || pass === null || fail === null || audit === null) continue;

				offerings.push({
					id: row.id,
					Course: row.Course,
					Title: row.Title,
					Professor: row.Professor,
					Subject: row.Subject,
					Section: row.Section,
					Year: row.Year,
					Avg: avg,
					Pass: pass,
					Fail: fail,
					Audit: audit,
				});
			}
		}

		const seenCourseIds = new Set<string>();
		const seenSectionIds = new Set<string>();

		for (const o of offerings) {
			seenCourseIds.add(`${o.Subject}${o.Course}`);
			seenSectionIds.add(o.id);
		}
		rec.stats.courses_seen = seenCourseIds.size;
		rec.stats.sections_seen = seenSectionIds.size;

		for (const o of offerings) {
			const courseId = `${o.Subject}${o.Course}`;
			const coursePath = `${datadir}/${courseId}.json`;

			let existing: any = null;
			try {
				existing = JSON.parse(await fs.readFile(coursePath, "utf-8"));
			} catch {
				existing = null;
			}

			const nextCourse = {
				id: courseId,
				code: o.Course,
				title: o.Title,
				dept: o.Subject,
				links: {
					self: `/api/v1/courses/${courseId}`,
					sections: `/api/v1/courses/${courseId}/sections`,
				},
			};

			if (!existing) {
				await fs.writeFile(coursePath, JSON.stringify(nextCourse, null, 2), "utf-8");
				rec.stats.courses_added += 1;
			} else {
				const changed =
					existing.code !== nextCourse.code || existing.title !== nextCourse.title || existing.dept !== nextCourse.dept;

				if (changed) {
					await fs.writeFile(coursePath, JSON.stringify(nextCourse, null, 2), "utf-8");
					rec.stats.courses_modified += 1;
				}
			}
		}

		for (const o of offerings) {
			const courseId = `${o.Subject}${o.Course}`;
			const sectionId = o.id;

			const yearNum = o.Section === "overall" ? 1900 : toNum(o.Year);
			if (yearNum === null) continue;

			const sectionPath = `${datadir}/${courseId}.${sectionId}.json`;

			let existing: any = null;
			try {
				existing = JSON.parse(await fs.readFile(sectionPath, "utf-8"));
			} catch {
				existing = null;
			}

			const nextSection = {
				id: sectionId,
				instructor: o.Professor,
				year: yearNum,
				avg: o.Avg,
				pass: o.Pass,
				fail: o.Fail,
				audit: o.Audit,
				links: {
					self: `/api/v1/courses/${courseId}/sections/${sectionId}`,
					course: `/api/v1/courses/${courseId}`,
				},
			};

			if (!existing) {
				await fs.writeFile(sectionPath, JSON.stringify(nextSection, null, 2), "utf-8");
				rec.stats.sections_added += 1;
			} else {
				const changed =
					existing.instructor !== nextSection.instructor ||
					existing.year !== nextSection.year ||
					existing.avg !== nextSection.avg ||
					existing.pass !== nextSection.pass ||
					existing.fail !== nextSection.fail ||
					existing.audit !== nextSection.audit;

				if (changed) {
					await fs.writeFile(sectionPath, JSON.stringify(nextSection, null, 2), "utf-8");
					rec.stats.sections_modified += 1;
				}
			}
		}

		rec.status = "completed";
		rec.message = "Dataset processing complete";
		await save();
	}

	async function processFacilitiesZip(datasetId: string, zipBuffer: Buffer): Promise<void> {
		const parse5 = await import("parse5");
		const all = await readDatasets();
		const rec = all[datasetId] as any;
		if (!rec) return;

		if (rec.kind !== "facilities") {
			return;
		}

		const save = async () => {
			all[datasetId] = rec;
			await writeDatasets(all);
		};

		const getTextContent = (node: any): string => {
			if (node.value && node.nodeName === "#text") return node.value;
			let text = "";
			if (node.childNodes && Array.isArray(node.childNodes)) {
				for (const child of node.childNodes) {
					text += getTextContent(child);
				}
			}
			return text.trim();
		};

		const getAttrValue = (node: any, attrName: string): string | null => {
			if (!node.attrs) return null;
			const attr = node.attrs.find((a: any) => a.name === attrName);
			return attr ? attr.value : null;
		};

		const findElementsByTag = (node: any, tagName: string): any[] => {
			const results: any[] = [];
			const traverse = (n: any) => {
				if (n.nodeName === tagName) results.push(n);
				if (n.childNodes && Array.isArray(n.childNodes)) {
					for (const child of n.childNodes) traverse(child);
				}
			};
			traverse(node);
			return results;
		};

		const hasClass = (node: any, className: string): boolean => {
			if (!node.attrs) return false;
			const classAttr = node.attrs.find((a: any) => a.name === "class");
			if (!classAttr) return false;
			return classAttr.value.includes(className);
		};

		let zip: JSZip;
		try {
			zip = await JSZip.loadAsync(zipBuffer);
		} catch {
			rec.status = "failed";
			rec.message = "Data is not in a valid zip format";
			await save();
			return;
		}

		if (!zip.files["index.htm"]) {
			rec.status = "failed";
			rec.message = "Missing index.htm file";
			await save();
			return;
		}

		let indexContent: string;
		try {
			indexContent = await zip.files["index.htm"].async("string");
		} catch {
			rec.status = "failed";
			rec.message = "index.htm could not be parsed";
			await save();
			return;
		}

		let document: any;
		try {
			document = parse5.parse(indexContent);

			if (!document || !document.childNodes || !Array.isArray(document.childNodes)) {
				throw new Error("Invalid document structure");
			}

			const htmlElement = document.childNodes.find((node: any) => node.nodeName === "html");
			if (!htmlElement) {
				throw new Error("Missing html element");
			}
		} catch {
			rec.status = "failed";
			rec.message = "index.htm could not be parsed";
			await save();
			return;
		}

		const tables = findElementsByTag(document, "table");
		const buildingTable = tables.find((t) => hasClass(t, "views-table"));

		if (!buildingTable) {
			rec.status = "failed";
			rec.message = "No building table found in index.htm";
			await save();
			return;
		}

		type Building = {
			shortname: string;
			fullname: string;
			address: string;
			link: string;
		};

		const buildings: Building[] = [];
		const tbody = findElementsByTag(buildingTable, "tbody")[0];

		if (tbody) {
			const rows = findElementsByTag(tbody, "tr");

			for (const row of rows) {
				const cells = findElementsByTag(row, "td");

				const titleCell = cells.find((c) => hasClass(c, "views-field-title"));
				const codeCell = cells.find((c) => hasClass(c, "views-field-field-building-code"));
				const addressCell = cells.find((c) => hasClass(c, "views-field-field-building-address"));

				if (!titleCell || !codeCell || !addressCell) continue;

				const titleLink = findElementsByTag(titleCell, "a")[0];
				if (!titleLink) continue;

				const fullname = getTextContent(titleLink);
				const link = getAttrValue(titleLink, "href");
				const shortname = getTextContent(codeCell);
				const address = getTextContent(addressCell);

				if (fullname && shortname && address && link) {
					buildings.push({ shortname, fullname, address, link });
				}
			}
		}

		rec.stats.buildings_total = buildings.length;

		type Room = {
			number: string;
			seats: number;
			furniture: string;
			type: string;
			href: string;
		};

		type BuildingWithRooms = Building & {
			rooms: Room[];
		};

		const buildingsWithRooms: BuildingWithRooms[] = [];

		for (const building of buildings) {
			const rooms: Room[] = [];

			const linkedFile = building.link;
			if (linkedFile && zip.files[linkedFile]) {
				try {
					const roomContent = await zip.files[linkedFile].async("string");
					const roomDoc = parse5.parse(roomContent);
					const roomTables = findElementsByTag(roomDoc, "table");
					const roomTable = roomTables.find((t) => hasClass(t, "views-table"));

					if (roomTable) {
						const roomTbody = findElementsByTag(roomTable, "tbody")[0];
						if (roomTbody) {
							const roomRows = findElementsByTag(roomTbody, "tr");

							for (const roomRow of roomRows) {
								const cells = findElementsByTag(roomRow, "td");

								const numberCell = cells.find((c) => hasClass(c, "views-field-field-room-number"));
								const seatsCell = cells.find((c) => hasClass(c, "views-field-field-room-capacity"));
								const furnitureCell = cells.find((c) => hasClass(c, "views-field-field-room-furniture"));
								const typeCell = cells.find((c) => hasClass(c, "views-field-field-room-type"));
								const hrefCell = cells.find((c) => hasClass(c, "views-field-nothing"));

								if (!numberCell || !seatsCell || !furnitureCell || !typeCell || !hrefCell) continue;

								const numberLink = findElementsByTag(numberCell, "a")[0];
								if (!numberLink) continue;

								const number = getTextContent(numberLink);
								const seatsStr = getTextContent(seatsCell);
								const seats = parseInt(seatsStr, 10);
								const furniture = getTextContent(furnitureCell);
								const type = getTextContent(typeCell);

								const hrefLink = findElementsByTag(hrefCell, "a")[0];
								const href = hrefLink ? getAttrValue(hrefLink, "href") : "";

								if (number && !isNaN(seats) && furniture && type && href) {
									rooms.push({ number, seats, furniture, type, href });
								}
							}
						}
					}
				} catch {
					// skip bad room file
				}
			}

			buildingsWithRooms.push({
				...building,
				rooms,
			});

			rec.stats.buildings_processed += 1;
		}

		for (const buildingData of buildingsWithRooms) {
			const buildingId = buildingData.shortname;
			const buildingPath = `${datadir}/${buildingId}.building.json`;

			let existing: any = null;
			try {
				existing = JSON.parse(await fs.readFile(buildingPath, "utf-8"));
			} catch {
				existing = null;
			}

			const nextBuilding = {
				id: buildingId,
				name: buildingData.fullname,
				address: buildingData.address,
				links: {
					self: `/api/v2/buildings/${buildingId}`,
					rooms: `/api/v2/buildings/${buildingId}/rooms`,
				},
			};

			if (!existing) {
				await fs.writeFile(buildingPath, JSON.stringify(nextBuilding, null, 2), "utf-8");
				rec.stats.buildings_added += 1;
			} else {
				const changed = existing.name !== nextBuilding.name || existing.address !== nextBuilding.address;

				if (changed) {
					await fs.writeFile(buildingPath, JSON.stringify(nextBuilding, null, 2), "utf-8");
					rec.stats.buildings_modified += 1;
				}
			}

			rec.stats.rooms_total += buildingData.rooms.length;

			for (const room of buildingData.rooms) {
				const roomId = `${buildingId}_${room.number}`;
				const roomPath = `${datadir}/${buildingId}.${roomId}.room.json`;

				let existingRoom: any = null;
				try {
					existingRoom = JSON.parse(await fs.readFile(roomPath, "utf-8"));
				} catch {
					existingRoom = null;
				}

				const nextRoom = {
					id: roomId,
					building: buildingId,
					number: room.number,
					seats: room.seats,
					type: room.type,
					furniture: room.furniture,
					href: room.href,
					links: {
						self: `/api/v2/buildings/${buildingId}/rooms/${roomId}`,
						building: `/api/v2/buildings/${buildingId}`,
					},
				};

				if (!existingRoom) {
					await fs.writeFile(roomPath, JSON.stringify(nextRoom, null, 2), "utf-8");
					rec.stats.rooms_added += 1;
				} else {
					const changed =
						existingRoom.number !== nextRoom.number ||
						existingRoom.seats !== nextRoom.seats ||
						existingRoom.type !== nextRoom.type ||
						existingRoom.furniture !== nextRoom.furniture ||
						existingRoom.href !== nextRoom.href;

					if (changed) {
						await fs.writeFile(roomPath, JSON.stringify(nextRoom, null, 2), "utf-8");
						rec.stats.rooms_modified += 1;
					}
				}

				rec.stats.rooms_processed += 1;
			}
		}

		rec.stats.rooms_seen = buildingsWithRooms.reduce((sum, b) => sum + b.rooms.length, 0);
		const seenBuildingIds = new Set(buildings.map((b) => b.shortname));
		rec.stats.buildings_seen = seenBuildingIds.size;

		rec.status = "completed";
		rec.message = "Dataset processing complete";
		await save();
	}

	app.post("/api/v1/datasets", upload.single("archive"), async (req, res) => {
		const fields: Record<string, string> = {};

		const kindRaw = req.body?.kind;
		const archiveBuffer = req.file?.buffer as Buffer;

		if (kindRaw === undefined) fields.kind = "required but missing";
		else if (kindRaw !== "course_offerings" && kindRaw !== "facilities")
			fields.kind = "expected to be course_offerings or facilities";

		if (!req.file) fields.archive = "required but missing";
		else if (!req.file.buffer || req.file.size === 0) fields.archive = "expected non-empty file";

		if (Object.keys(fields).length > 0) {
			res.status(422).json({ error: "Validation failed", fields });
			return;
		}

		const kind = kindRaw as "course_offerings" | "facilities";

		const id = newDatasetId();
		const all = await readDatasets();

		const stats: CourseOfferingsUploadStats | FacilitiesUploadStats =
			kind === "course_offerings"
				? {
						files_total: 0,
						files_processed: 0,
						files_skipped: 0,
						courses_seen: 0,
						courses_added: 0,
						courses_modified: 0,
						sections_seen: 0,
						sections_added: 0,
						sections_modified: 0,
					}
				: {
						buildings_total: 0,
						buildings_processed: 0,
						buildings_skipped: 0,
						buildings_seen: 0,
						buildings_added: 0,
						buildings_modified: 0,
						rooms_total: 0,
						rooms_processed: 0,
						rooms_skipped: 0,
						rooms_seen: 0,
						rooms_added: 0,
						rooms_modified: 0,
					};

		all[id] = {
			id,
			status: "processing",
			kind,
			stats,
			message: "Dataset accepted for processing",
		};
		await writeDatasets(all);

		res.status(202).json({
			id,
			status: "processing",
			kind,
			message: "Processing in progress",
		});

		if (kind === "course_offerings") {
			void processCourseOfferringsZip(id, archiveBuffer);
		} else {
			void processFacilitiesZip(id, archiveBuffer);
		}
	});

	app.get("/api/v1/datasets/:id", async (req, res) => {
		const id = req.params.id;
		const all = await readDatasets();
		const rec = all[id];

		if (!rec) {
			res.status(404).json({ error: "Not found", message: `no dataset with id '${id}'` });
			return;
		}

		res.status(200).json({
			id: rec.id,
			status: rec.status,
			kind: rec.kind,
			stats: rec.stats,
			message: rec.message,
		});
	});

	app.post("/api/v1/search", async (req, res) => {
		const fields: Record<string, string> = {};

		const kind = req.body?.kind;
		const query = req.body?.query;

		if (kind === undefined) fields.kind = "required but missing";
		else if (kind !== "course_offerings") fields.kind = "expected to be course_offerings";

		if (query === undefined) fields.query = "required but missing";
		else if (query === null || typeof query !== "object" || Array.isArray(query)) fields.query = "expected an object";

		if (Object.keys(fields).length > 0) {
			res.status(422).json({ error: "Validation failed", fields });
			return;
		}

		const M_FIELDS = new Set(["avg", "pass", "fail", "audit", "year"]);
		const S_FIELDS = new Set(["title", "dept", "code", "instructor"]);
		const RESULT_LIMIT = 5000;

		const invalidQuery = (message: string) => res.status(400).json({ error: "Invalid query", message });

		const isPlainObject = (x: unknown): x is Record<string, any> =>
			typeof x === "object" && x !== null && !Array.isArray(x);

		const hasExactlyOneKey = (obj: Record<string, any>) => Object.keys(obj).length === 1;

		const validateIsPattern = (s: string): boolean => {
			const starPositions = [...s].map((ch, i) => (ch === "*" ? i : -1)).filter((i) => i !== -1);
			if (starPositions.length === 0) return true;
			const last = s.length - 1;
			for (const p of starPositions) {
				if (p !== 0 && p !== last) return false;
			}
			if (starPositions.length > 2) return false;
			if (starPositions.length === 2 && !(starPositions[0] === 0 && starPositions[1] === last)) return false;
			return true;
		};

		type Filter =
			| { AND: Filter[] }
			| { OR: Filter[] }
			| { NOT: Filter }
			| { LT: Record<string, number> }
			| { GT: Record<string, number> }
			| { EQ: Record<string, number> }
			| { IS: Record<string, string> };

		const validateFilterObject = (f: any): Filter | null | { errorMessage: string } => {
			if (f === undefined || f === null) return null;

			if (!isPlainObject(f)) return { errorMessage: "WHERE must be an object with at most one FILTER" };
			if (Object.keys(f).length > 1) return { errorMessage: "WHERE must be an object with at most one FILTER" };
			if (Object.keys(f).length === 0) return null;

			const op = Object.keys(f)[0];
			const val = f[op];

			if (op === "AND" || op === "OR") {
				if (!Array.isArray(val) || val.length === 0) {
					return {
						errorMessage:
							op === "AND"
								? "AND must be a non-empty array of FILTER objects"
								: "OR must be a non-empty array of FILTER objects",
					};
				}
				for (const item of val) {
					if (!isPlainObject(item) || !hasExactlyOneKey(item)) {
						return {
							errorMessage:
								op === "AND"
									? "AND must be a non-empty array of FILTER objects"
									: "OR must be a non-empty array of FILTER objects",
						};
					}
					const nested = validateFilterObject(item);
					if (nested && "errorMessage" in (nested as any)) return nested as any;
				}
				return f as Filter;
			}

			if (op === "NOT") {
				if (!isPlainObject(val) || !hasExactlyOneKey(val)) return { errorMessage: "NOT must be a FILTER object" };
				const nested = validateFilterObject(val);
				if (nested && "errorMessage" in (nested as any)) return nested as any;
				return f as Filter;
			}

			if (op === "LT" || op === "GT" || op === "EQ") {
				if (!isPlainObject(val) || !hasExactlyOneKey(val)) {
					return { errorMessage: `${op} must be an object with one mfield of type number` };
				}
				const key = Object.keys(val)[0];
				const num = val[key];
				if (!M_FIELDS.has(key) || typeof num !== "number" || !Number.isFinite(num)) {
					return { errorMessage: `${op} must be an object with one mfield of type number` };
				}
				return f as Filter;
			}

			if (op === "IS") {
				if (!isPlainObject(val) || !hasExactlyOneKey(val)) {
					return { errorMessage: `IS must be an object with one sfield of type string` };
				}
				const key = Object.keys(val)[0];
				const str = val[key];
				if (!S_FIELDS.has(key) || typeof str !== "string") {
					return { errorMessage: `IS must be an object with one sfield of type string` };
				}
				if (!validateIsPattern(str)) {
					return { errorMessage: "IS asterisks can only be first or last character" };
				}
				return f as Filter;
			}

			return { errorMessage: "WHERE must be an object with at most one FILTER" };
		};

		if (!isPlainObject(query)) {
			invalidQuery("Missing WHERE");
			return;
		}

		const where = query.WHERE;
		const options = query.OPTIONS;

		if (where === undefined) {
			invalidQuery("Missing WHERE");
			return;
		}
		if (options === undefined) {
			invalidQuery("Missing OPTIONS");
			return;
		}

		if (!isPlainObject(where) || Object.keys(where).length > 1) {
			invalidQuery("WHERE must be an object with at most one FILTER");
			return;
		}
		const filterObj = where;
		const filterValidated = validateFilterObject(filterObj);
		if (filterValidated && "errorMessage" in (filterValidated as any)) {
			invalidQuery((filterValidated as any).errorMessage);
			return;
		}

		if (!isPlainObject(options)) {
			invalidQuery("OPTIONS must be an object with COLUMNS and optional ORDER");
			return;
		}

		const columnsRaw = options.COLUMNS;
		const orderRaw = options.ORDER;

		if (columnsRaw === undefined) {
			invalidQuery("Missing COLUMNS");
			return;
		}
		if (!Array.isArray(columnsRaw) || columnsRaw.length === 0 || columnsRaw.some((c) => typeof c !== "string")) {
			invalidQuery("Missing COLUMNS");
			return;
		}

		for (const c of columnsRaw) {
			if (!M_FIELDS.has(c) && !S_FIELDS.has(c)) {
				invalidQuery("Unknown key in COLUMNS");
				return;
			}
		}

		if (orderRaw !== undefined) {
			if (typeof orderRaw !== "string" || !columnsRaw.includes(orderRaw)) {
				invalidQuery("ORDER must be a key in COLUMNS");
				return;
			}
		}

		type OfferingRecord = {
			title: string;
			dept: string;
			code: string;
			instructor: string;
			year: number;
			avg: number;
			pass: number;
			fail: number;
			audit: number;
		};

		const files = await fs.readdir(datadir);
		const sectionFiles = files.filter((f) => f.endsWith(".json") && f.split(".").length === 3);

		const courseCache = new Map<string, any>();

		const loadCourse = async (courseId: string) => {
			if (courseCache.has(courseId)) return courseCache.get(courseId);
			try {
				const raw = await fs.readFile(`${datadir}/${courseId}.json`, "utf-8");
				const course = JSON.parse(raw);
				courseCache.set(courseId, course);
				return course;
			} catch {
				courseCache.set(courseId, null);
				return null;
			}
		};

		const allOfferings: OfferingRecord[] = [];
		for (const sf of sectionFiles) {
			const [courseId] = sf.split(".");
			const course = await loadCourse(courseId);
			if (!course) continue;

			let section: any;
			try {
				const raw = await fs.readFile(`${datadir}/${sf}`, "utf-8");
				section = JSON.parse(raw);
			} catch {
				continue;
			}

			if (
				typeof course.title !== "string" ||
				typeof course.dept !== "string" ||
				typeof course.code !== "string" ||
				typeof section.instructor !== "string" ||
				typeof section.year !== "number" ||
				typeof section.avg !== "number" ||
				typeof section.pass !== "number" ||
				typeof section.fail !== "number" ||
				typeof section.audit !== "number"
			) {
				continue;
			}

			allOfferings.push({
				title: course.title,
				dept: course.dept,
				code: course.code,
				instructor: section.instructor,
				year: section.year,
				avg: section.avg,
				pass: section.pass,
				fail: section.fail,
				audit: section.audit,
			});
		}

		const matchIS = (value: string, pattern: string) => {
			const startsStar = pattern.startsWith("*");
			const endsStar = pattern.endsWith("*");
			const core = pattern.replace(/^\*/, "").replace(/\*$/, "");

			if (!startsStar && !endsStar) return value === core;
			if (startsStar && !endsStar) return value.endsWith(core);
			if (!startsStar && endsStar) return value.startsWith(core);
			return value.includes(core);
		};

		const evalFilter = (record: OfferingRecord, f: Filter | null): boolean => {
			if (!f) return true;

			const op = Object.keys(f)[0] as keyof Filter;
			const val: any = (f as any)[op];

			if (op === "AND") return (val as any[]).every((child) => evalFilter(record, child));
			if (op === "OR") return (val as any[]).some((child) => evalFilter(record, child));
			if (op === "NOT") return !evalFilter(record, val as any);

			if (op === "LT" || op === "GT" || op === "EQ") {
				const k = Object.keys(val)[0];
				const n = val[k];
				const v = (record as any)[k];
				if (typeof v !== "number") return false;

				if (op === "LT") return v < n;
				if (op === "GT") return v > n;
				return v === n;
			}

			const k = Object.keys(val)[0];
			const s = val[k];
			const v = (record as any)[k];
			if (typeof v !== "string") return false;
			return matchIS(v, s);
		};

		const filterForEval: Filter | null = filterValidated === null ? null : (filterValidated as Filter);

		let results = allOfferings.filter((r) => evalFilter(r, filterForEval));

		if (results.length > RESULT_LIMIT) {
			res.status(413).json({
				error: "Too many results",
				message: "Query would return more than 5000 results",
				limit: RESULT_LIMIT,
			});
			return;
		}

		if (typeof orderRaw === "string") {
			const k = orderRaw;
			results = results.slice().sort((a: any, b: any) => {
				const av = a[k];
				const bv = b[k];
				if (typeof av === "number" && typeof bv === "number") return av - bv;
				return String(av).localeCompare(String(bv));
			});
		}

		const projected = results.map((r) => {
			const out: Record<string, any> = {};
			for (const c of columnsRaw) out[c] = (r as any)[c];
			return out;
		});

		res.status(200).json(projected);
	});

	app.get("/api/v1/courses", async (req, res) => {
		const params: Record<string, string> = {};

		const files = await fs.readdir(datadir);
		const courseFiles = files
			.filter((f) => f.endsWith(".json") && f.split(".").length === 2 && f !== "datasets.json")
			.sort();

		const limitRaw = req.query.limit;
		const offsetRaw = req.query.offset;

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

	app.delete("/api/v1/courses/:course", async (req, res) => {
		const courseID = req.params.course;

		const coursePath = `${datadir}/${courseID}.json`;
		if (!(await fileExists(coursePath))) {
			notFound(res, "course", courseID);
			return;
		}

		const raw = await fs.readFile(coursePath, "utf-8");
		const course = JSON.parse(raw);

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

		const limitRaw = req.query.limit;
		const offsetRaw = req.query.offset;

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

	app.put("/api/v2/buildings/:building", async (req, res) => {
		const buildingID = req.params.building;

		const fields: Record<string, string> = {};
		const name = req.body?.name;
		if (name === undefined) fields.name = "required but missing";
		else if (typeof name !== "string") fields.name = "expected a string";

		const address = req.body?.address;
		if (address === undefined) fields.address = "required but missing";
		else if (typeof address !== "string") fields.address = "expected a string";

		const lat = req.body?.lat;
		if (lat === undefined) fields.lat = "required but missing";
		else if (typeof lat !== "number") fields.lat = "expected a number";

		const lon = req.body?.lon;
		if (lon === undefined) fields.lon = "required but missing";
		else if (typeof lon !== "number") fields.lon = "expected a number";

		if (Object.keys(fields).length > 0) {
			res.status(422).json({ error: "Validation failed", fields });
			return;
		}

		const buildingPath = `${datadir}/${buildingID}.json`;
		const existed = await fileExists(buildingPath);

		const buildingBody = {
			id: buildingID,
			name,
			address,
			lat,
			lon,
			links: {
				self: `/api/v2/buildings/${buildingID}`,
				rooms: `/api/v2/buildings/${buildingID}/rooms`,
			},
		};

		await fs.writeFile(buildingPath, JSON.stringify(buildingBody, null, 2), "utf-8");
		if (existed) {
			res.sendStatus(204);
		} else {
			res.status(201).json(buildingBody);
		}
	});

	app.get("/api/v2/buildings", async (req, res) => {
		const params: Record<string, string> = {};

		const files = await fs.readdir(datadir);
		const buildingFiles = files
			.filter((f) => f.endsWith(".json") && f.split(".").length === 2 && f !== "datasets.json")
			.sort();

		const limitRaw = req.query.limit;
		const offsetRaw = req.query.offset;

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

		const buildings: any[] = [];
		for (const file of buildingFiles) {
			const content = await fs.readFile(`${datadir}/${file}`, "utf-8");
			buildings.push(JSON.parse(content));
		}

		buildings.sort((a, b) => String(a.id).localeCompare(String(b.id)));
		const total = buildings.length;
		const items = buildings.slice(offsetNum, offsetNum + limitNum);

		res.status(200).json({
			total,
			limit: limitNum,
			offset: offsetNum,
			items,
		});
	});

	app.get("/api/v2/buildings/:building", async (req, res) => {
		const buildingID = req.params.building;

		const buildingPath = `${datadir}/${buildingID}.json`;
		if (!(await fileExists(buildingPath))) {
			notFound(res, "building", buildingID);
			return;
		}

		const content = await fs.readFile(buildingPath, "utf-8");
		const building = JSON.parse(content);
		res.status(200).json(building);
	});

	app.delete("/api/v2/buildings/:building", async (req, res) => {
		const buildingID = req.params.building;

		const buildingPath = `${datadir}/${buildingID}.json`;
		if (!(await fileExists(buildingPath))) {
			notFound(res, "building", buildingID);
			return;
		}

		const raw = await fs.readFile(buildingPath, "utf-8");
		const building = JSON.parse(raw);

		await fs.unlink(buildingPath);

		res.status(200).json({
			id: building.id,
			name: building.name,
			address: building.address,
			lat: building.lat,
			lon: building.lon,
		});
	});

	app.put("/api/v2/buildings/:building/rooms/:room", async (req, res) => {
		const buildingID = req.params.building;
		const roomID = req.params.room;

		const buildingPath = `${datadir}/${buildingID}.json`;
		if (!(await fileExists(buildingPath))) {
			notFound(res, "building", buildingID);
			return;
		}

		const fields: Record<string, string> = {};
		const { building, number, type, furniture, href, seats } = req.body ?? {};
		if (building === undefined) fields.building = "required but missing";
		else if (typeof building !== "string") fields.building = "expected a string";
		else if (building != buildingID) fields.building = "must match parent building in path";

		if (number === undefined) fields.number = "required but missing";
		else if (typeof number !== "string") fields.number = "expected a string";

		if (type === undefined) fields.type = "required but missing";
		else if (typeof type !== "string") fields.type = "expected a string";

		if (furniture === undefined) fields.furniture = "required but missing";
		else if (typeof furniture !== "string") fields.furniture = "expected a string";

		if (href === undefined) fields.href = "required but missing";
		else if (typeof href !== "string") fields.href = "expected a string";

		if (seats === undefined) fields.seats = "required but missing";
		else if (typeof seats !== "number" || seats < 0) fields.seats = "expected a number >= 0";

		if (Object.keys(fields).length > 0) {
			res.status(422).json({ error: "Validation failed", fields });
			return;
		}

		const roomPath = `${datadir}/${buildingID}.${roomID}.json`;
		const existed = await fileExists(roomPath);

		const roomBody = {
			id: roomID,
			building,
			number,
			type,
			furniture,
			href,
			seats,
			links: {
				self: `/api/v2/buildings/${buildingID}/rooms/${roomID}`,
				building: `/api/v2/buildings/${buildingID}`,
			},
		};

		await fs.writeFile(roomPath, JSON.stringify(roomBody, null, 2), "utf-8");
		if (existed) {
			res.sendStatus(204);
		} else {
			res.status(201).json(roomBody);
		}
	});

	app.get("/api/v2/buildings/:building/rooms", async (req, res) => {
		const buildingID = req.params.building;

		const buildingPath = `${datadir}/${buildingID}.json`;
		if (!(await fileExists(buildingPath))) {
			notFound(res, "building", buildingID);
			return;
		}

		const params: Record<string, string> = {};

		const files = await fs.readdir(datadir);
		const roomFiles = files
			.filter((f) => f.startsWith(`${buildingID}.`) && f.endsWith(".json") && f.split(".").length === 3)
			.sort();

		const limitRaw = req.query.limit;
		const offsetRaw = req.query.offset;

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

		const rooms: any[] = [];
		for (const file of roomFiles) {
			const content = await fs.readFile(`${datadir}/${file}`, "utf-8");
			rooms.push(JSON.parse(content));
		}

		rooms.sort((a, b) => String(a.id).localeCompare(String(b.id)));
		const total = rooms.length;
		const items = rooms.slice(offsetNum, offsetNum + limitNum);

		res.status(200).json({
			total,
			limit: limitNum,
			offset: offsetNum,
			items,
		});
	});

	app.get("/api/v2/buildings/:building/rooms/:room", async (req, res) => {
		const buildingID = req.params.building;
		const roomID = req.params.room;

		const buildingPath = `${datadir}/${buildingID}.json`;
		const roomPath = `${datadir}/${buildingID}.${roomID}.json`;
		if (!(await fileExists(buildingPath))) {
			notFound(res, "building", buildingID);
			return;
		}
		if (!(await fileExists(roomPath))) {
			notFound(res, "room", roomID);
			return;
		}

		const content = await fs.readFile(roomPath, "utf-8");
		const room = JSON.parse(content);
		res.status(200).json(room);
	});

	app.delete("/api/v2/buildings/:building/rooms/:room", async (req, res) => {
		const buildingID = req.params.building;
		const roomID = req.params.room;

		if (!(await fileExists(`${datadir}/${buildingID}.json`))) {
			notFound(res, "building", buildingID);
			return;
		}

		const roomPath = `${datadir}/${buildingID}.${roomID}.json`;
		if (!(await fileExists(roomPath))) {
			notFound(res, "room", roomID);
			return;
		}

		const raw = await fs.readFile(roomPath, "utf-8");
		const room = JSON.parse(raw);

		await fs.unlink(roomPath);

		res.status(200).json({
			id: room.id,
			building: room.building,
			number: room.number,
			type: room.type,
			furniture: room.furniture,
			href: room.href,
			seats: room.seats,
		});
	});

	return app;
}

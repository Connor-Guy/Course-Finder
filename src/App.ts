import * as fs from "node:fs/promises";
import express = require("express");
import cors = require("cors");
import multer = require("multer");
import JSZip = require("jszip");
import * as http from "node:http";
import { Decimal } from "decimal.js";

/**
 * Express application.
 */
export type Application = ReturnType<typeof express>;

/**
 * Configuration options for the application.
 */
export type AppConfig = {
	readonly datadir: string;
};

export async function createApp(config: AppConfig): Promise<Application> {
	const app = express();
	const { datadir } = config;

	await fs.mkdir(datadir, { recursive: true });

	const upload = multer({
		storage: multer.memoryStorage(),
		limits: { fileSize: 64 * 1024 * 1024 },
	});
	const datasetUpload = upload.fields([
		{ name: "archive", maxCount: 1 },
		{ name: "file", maxCount: 1 },
	]);

	app.use(express.static("frontend/public"));
	app.use(express.json());
	app.use(express.raw({ type: "application/*", limit: "10mb" }));
	app.use(cors());

	app.get("/api", (_req, res) => {
		res.send("App is running!");
	});

	function notFound(res: express.Response, kind: "course" | "section" | "building" | "room" | "dataset", id: string) {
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

	const TEAM_NUMBER = "077";

	type GeoPoint = {
		lat: number;
		lon: number;
	};

	type BuildingRecord = {
		id: string;
		name: string;
		address: string;
		lat: number;
		lon: number;
		links: {
			self: string;
			rooms: string;
		};
	};

	type RoomRecord = {
		id: string;
		building: string;
		number: string;
		seats: number;
		type: string;
		furniture: string;
		href: string;
		links: {
			self: string;
			building: string;
		};
	};

	function buildingPath(buildingID: string): string {
		return `${datadir}/${buildingID}.building.json`;
	}

	function roomPath(buildingID: string, roomID: string): string {
		return `${datadir}/${buildingID}.${roomID}.room.json`;
	}

	function isCourseFile(file: string): boolean {
		return (
			file.endsWith(".json") &&
			!file.endsWith(".building.json") &&
			!file.endsWith(".room.json") &&
			file !== "datasets.json" &&
			file.split(".").length === 2
		);
	}

	function isSectionFile(file: string, courseID?: string): boolean {
		const matchesShape =
			file.endsWith(".json") &&
			!file.endsWith(".building.json") &&
			!file.endsWith(".room.json") &&
			file.split(".").length === 3;

		return matchesShape && (courseID === undefined || file.startsWith(`${courseID}.`));
	}

	function isBuildingFile(file: string): boolean {
		return file.endsWith(".building.json");
	}

	function isRoomFile(file: string, buildingID?: string): boolean {
		return file.endsWith(".room.json") && (buildingID === undefined || file.startsWith(`${buildingID}.`));
	}

	async function readJsonIfExists<T>(path: string): Promise<T | null> {
		try {
			const raw = await fs.readFile(path, "utf-8");
			return JSON.parse(raw) as T;
		} catch {
			return null;
		}
	}

	/**
	 * Geolocation service: GET with URL-encoded address from index.htm building row.
	 * If the request fails, HTTP status is not 200, body has `error`, or lat/lon are missing/invalid, returns null (skip building).
	 */
	async function fetchGeoFromHttp(address: string): Promise<GeoPoint | null> {
		const url = `http://cs310.students.cs.ubc.ca:11316/api/v1/project_team${TEAM_NUMBER}/${encodeURIComponent(address)}`;

		const parseLatLon = (parsed: any): GeoPoint | null => {
			const lat =
				typeof parsed?.lat === "number" && Number.isFinite(parsed.lat)
					? parsed.lat
					: typeof parsed?.lat === "string" && parsed.lat.trim() !== "" && Number.isFinite(Number(parsed.lat))
						? Number(parsed.lat)
						: null;
			const lon =
				typeof parsed?.lon === "number" && Number.isFinite(parsed.lon)
					? parsed.lon
					: typeof parsed?.lon === "string" && parsed.lon.trim() !== "" && Number.isFinite(Number(parsed.lon))
						? Number(parsed.lon)
						: null;
			if (lat === null || lon === null) return null;
			return { lat, lon };
		};

		return new Promise((resolve) => {
			http
				.get(url, (resp) => {
					let raw = "";
					resp.setEncoding("utf8");

					resp.on("data", (chunk) => {
						raw += chunk;
					});

					resp.on("end", () => {
						if (resp.statusCode !== 200) {
							resolve(null);
							return;
						}

						try {
							const parsed = JSON.parse(raw);
							if (parsed?.error) {
								resolve(null);
								return;
							}
							const pt = parseLatLon(parsed);
							resolve(pt);
						} catch {
							resolve(null);
						}
					});
				})
				.on("error", () => resolve(null));
		});
	}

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
		buildings_added: number;
		buildings_modified: number;
		rooms_total: number;
		rooms_processed: number;
		rooms_skipped: number;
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

	/** Coerce persisted stats to numbers; GET responses must not mix course vs facilities stat keys. */
	function statNum(v: unknown): number {
		const n = typeof v === "number" ? v : Number(v);
		return Number.isFinite(n) ? n : 0;
	}

	function courseOfferingsStatsForApi(stats: unknown): CourseOfferingsUploadStats {
		const s = stats && typeof stats === "object" && !Array.isArray(stats) ? (stats as Record<string, unknown>) : {};
		return {
			files_total: statNum(s.files_total),
			files_processed: statNum(s.files_processed),
			files_skipped: statNum(s.files_skipped),
			courses_seen: statNum(s.courses_seen),
			courses_added: statNum(s.courses_added),
			courses_modified: statNum(s.courses_modified),
			sections_seen: statNum(s.sections_seen),
			sections_added: statNum(s.sections_added),
			sections_modified: statNum(s.sections_modified),
		};
	}

	function facilitiesStatsForApi(stats: unknown): FacilitiesUploadStats {
		const s = stats && typeof stats === "object" && !Array.isArray(stats) ? (stats as Record<string, unknown>) : {};
		return {
			buildings_total: statNum(s.buildings_total),
			buildings_processed: statNum(s.buildings_processed),
			buildings_skipped: statNum(s.buildings_skipped),
			buildings_added: statNum(s.buildings_added),
			buildings_modified: statNum(s.buildings_modified),
			rooms_total: statNum(s.rooms_total),
			rooms_processed: statNum(s.rooms_processed),
			rooms_skipped: statNum(s.rooms_skipped),
			rooms_added: statNum(s.rooms_added),
			rooms_modified: statNum(s.rooms_modified),
		};
	}

	const DATASET_FILE = `${datadir}/datasets.json`;

	async function readDatasets(): Promise<Record<string, DatasetRecord>> {
		try {
			const raw = await fs.readFile(DATASET_FILE, "utf-8");
			const parsed = JSON.parse(raw);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				return parsed;
			}
			return {};
		} catch {
			return {};
		}
	}

	async function writeDatasets(all: Record<string, DatasetRecord>): Promise<void> {
		await fs.writeFile(DATASET_FILE, JSON.stringify(all, null, 2), "utf-8");
	}

	function normalizeMultipartText(raw: unknown): string | undefined {
		if (raw === undefined || raw === null) {
			return undefined;
		}
		if (Array.isArray(raw)) {
			const first = raw[0];
			return typeof first === "string" ? first.trim().toLowerCase() : undefined;
		}
		if (typeof raw === "string") {
			return raw.trim().toLowerCase();
		}
		return undefined;
	}

	function uploadedDatasetFile(req: express.Request): Express.Multer.File | undefined {
		const bag = req.files as Record<string, Express.Multer.File[]> | undefined;
		if (!bag) {
			return undefined;
		}
		return bag.archive?.[0] ?? bag.file?.[0];
	}

	function newDatasetId(): string {
		return `ds_${Date.now()}_${Math.floor(Math.random() * 1e9)}`;
	}

	function validateBuildingBody(body: any): Record<string, string> {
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

	function validateRoomBody(body: any, parentBuildingID?: string): Record<string, string> {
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

	type CourseOfferingInput = {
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

	function toFiniteNumber(x: unknown): number | null {
		if (typeof x === "number" && Number.isFinite(x)) return x;
		if (typeof x === "string" && x.trim() !== "" && Number.isFinite(Number(x))) return Number(x);
		return null;
	}

	function parseCourseOfferingRow(row: any): CourseOfferingInput | null {
		const idRaw = row?.id;
		const id =
			typeof idRaw === "string" ? idRaw : typeof idRaw === "number" && Number.isFinite(idRaw) ? String(idRaw) : null;

		const yearRaw = row?.Year;
		const year =
			typeof yearRaw === "string"
				? yearRaw
				: typeof yearRaw === "number" && Number.isFinite(yearRaw)
					? String(yearRaw)
					: null;

		if (
			id === null ||
			typeof row?.Course !== "string" ||
			typeof row?.Title !== "string" ||
			typeof row?.Professor !== "string" ||
			typeof row?.Subject !== "string" ||
			typeof row?.Section !== "string" ||
			year === null
		) {
			return null;
		}

		const avg = toFiniteNumber(row.Avg);
		const pass = toFiniteNumber(row.Pass);
		const fail = toFiniteNumber(row.Fail);
		const audit = toFiniteNumber(row.Audit);

		if (avg === null || pass === null || fail === null || audit === null) {
			return null;
		}

		return {
			id,
			Course: row.Course,
			Title: row.Title,
			Professor: row.Professor,
			Subject: row.Subject,
			Section: row.Section,
			Year: year,
			Avg: avg,
			Pass: pass,
			Fail: fail,
			Audit: audit,
		};
	}

	function offeringYearForCourseTitle(offering: CourseOfferingInput): number {
		if (offering.Section === "overall") {
			return Number.POSITIVE_INFINITY;
		}
		const year = toFiniteNumber(offering.Year);
		return year ?? Number.NEGATIVE_INFINITY;
	}

	async function processCourseOfferingsZip(datasetId: string, zipBuffer: Buffer): Promise<void> {
		const all = await readDatasets();
		const rec = all[datasetId] as DatasetRecord & { kind: "course_offerings"; stats: CourseOfferingsUploadStats };
		if (!rec || rec.kind !== "course_offerings") {
			return;
		}

		const save = async () => {
			all[datasetId] = rec;
			await writeDatasets(all);
		};

		try {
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
			const offerings: CourseOfferingInput[] = [];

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
					const parsedRow = parseCourseOfferingRow(row);
					if (parsedRow) {
						offerings.push(parsedRow);
					}
				}
			}

			const seenCourseIds = new Set<string>();
			const seenSectionIds = new Set<string>();

			for (const offering of offerings) {
				seenCourseIds.add(`${offering.Subject}${offering.Course}`);
				seenSectionIds.add(`${offering.Subject}${offering.Course}.${offering.id}`);
			}

			rec.stats.courses_seen = seenCourseIds.size;
			rec.stats.sections_seen = seenSectionIds.size;

			const latestOfferingByCourse = new Map<string, CourseOfferingInput>();

			for (const offering of offerings) {
				const courseId = `${offering.Subject}${offering.Course}`;
				const current = latestOfferingByCourse.get(courseId);

				if (!current) {
					latestOfferingByCourse.set(courseId, offering);
					continue;
				}

				const currentYear = offeringYearForCourseTitle(current);
				const nextYear = offeringYearForCourseTitle(offering);

				if (nextYear >= currentYear) {
					latestOfferingByCourse.set(courseId, offering);
				}
			}

			for (const [courseId, offering] of latestOfferingByCourse.entries()) {
				const coursePath = `${datadir}/${courseId}.json`;

				const nextCourse = {
					id: courseId,
					code: offering.Course,
					title: offering.Title,
					dept: offering.Subject,
					links: {
						self: `/api/v1/courses/${courseId}`,
						sections: `/api/v1/courses/${courseId}/sections`,
					},
				};

				const existing = await readJsonIfExists<any>(coursePath);

				if (!existing) {
					await fs.writeFile(coursePath, JSON.stringify(nextCourse, null, 2), "utf-8");
					rec.stats.courses_added += 1;
				} else {
					const changed =
						existing.code !== nextCourse.code ||
						existing.title !== nextCourse.title ||
						existing.dept !== nextCourse.dept;

					if (changed) {
						await fs.writeFile(coursePath, JSON.stringify(nextCourse, null, 2), "utf-8");
						rec.stats.courses_modified += 1;
					}
				}
			}

			for (const offering of offerings) {
				const courseId = `${offering.Subject}${offering.Course}`;
				const sectionId = offering.id;

				const yearNum = offering.Section === "overall" ? 1900 : toFiniteNumber(offering.Year);
				if (yearNum === null) {
					continue;
				}

				const sectionPath = `${datadir}/${courseId}.${sectionId}.json`;

				const nextSection = {
					id: sectionId,
					instructor: offering.Professor,
					year: yearNum,
					avg: offering.Avg,
					pass: offering.Pass,
					fail: offering.Fail,
					audit: offering.Audit,
					links: {
						self: `/api/v1/courses/${courseId}/sections/${sectionId}`,
						course: `/api/v1/courses/${courseId}`,
					},
				};

				const existing = await readJsonIfExists<any>(sectionPath);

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
		} catch {
			rec.status = "failed";
			rec.message = "Dataset processing failed";
			await save();
		}
	}

	async function processFacilitiesZip(datasetId: string, zipBuffer: Buffer): Promise<void> {
		const parse5 = await import("parse5");

		const all = await readDatasets();
		const rec = all[datasetId] as DatasetRecord & { kind: "facilities"; stats: FacilitiesUploadStats };
		if (!rec || rec.kind !== "facilities") {
			return;
		}

		const save = async () => {
			all[datasetId] = rec;
			await writeDatasets(all);
		};

		const getTextContent = (node: any): string => {
			if (node?.nodeName === "#text" && typeof node.value === "string") {
				return node.value;
			}

			let text = "";
			if (node?.childNodes && Array.isArray(node.childNodes)) {
				for (const child of node.childNodes) {
					text += getTextContent(child);
				}
			}
			return text.trim();
		};

		const getAttrValue = (node: any, attrName: string): string | null => {
			if (!node?.attrs || !Array.isArray(node.attrs)) return null;
			const attr = node.attrs.find((a: any) => a.name === attrName);
			return attr ? attr.value : null;
		};

		const hasClass = (node: any, className: string): boolean => {
			const classAttr = getAttrValue(node, "class");
			if (!classAttr) return false;
			return classAttr.split(/\s+/).includes(className);
		};

		const findElementsByTag = (node: any, tagName: string): any[] => {
			const results: any[] = [];

			const walk = (curr: any) => {
				if (!curr) return;
				if (curr.nodeName === tagName) results.push(curr);
				if (curr.childNodes && Array.isArray(curr.childNodes)) {
					for (const child of curr.childNodes) {
						walk(child);
					}
				}
			};

			walk(node);
			return results;
		};

		/** Relative href from index.htm: strip leading `./` (may repeat) before resolving into the zip. */
		const normalizeZipPath = (href: string, basePrefix = ""): string => {
			let cleaned = href.trim();
			while (cleaned.startsWith("./")) {
				cleaned = cleaned.slice(2);
			}
			cleaned = cleaned.replace(/^\/+/, "");
			return `${basePrefix}${cleaned}`;
		};

		/** Zip entries may use "\\" (Windows); JSZip keeps them as-is, so normalize before matching. */
		const normalizeZipEntryPath = (name: string): string => name.replace(/^\/+/, "").replace(/\\/g, "/");

		try {
			let zip: JSZip;
			try {
				zip = await JSZip.loadAsync(zipBuffer);
			} catch {
				rec.status = "failed";
				rec.message = "Data is not in a valid zip format";
				await save();
				return;
			}

			const allFileNames = Object.keys(zip.files).filter((name) => !zip.files[name].dir);

			/** Spec: index.htm at the root of the archive only (not nested paths). */
			const isRootIndexHtm = (name: string): boolean => {
				const n = normalizeZipEntryPath(name).toLowerCase().replace(/^\.\//, "");
				return n === "index.htm";
			};

			const rootIndexEntryName = allFileNames.find((name) => isRootIndexHtm(name));

			if (rootIndexEntryName === undefined) {
				rec.status = "failed";
				rec.message = "Missing index.htm file";
				await save();
				return;
			}

			const indexFile = zip.files[rootIndexEntryName];
			let indexContent: string;
			try {
				indexContent = await indexFile.async("string");
			} catch {
				rec.status = "failed";
				rec.message = "index.htm could not be parsed";
				await save();
				return;
			}

			let indexDoc: any;
			try {
				indexDoc = parse5.parse(indexContent);
			} catch {
				rec.status = "failed";
				rec.message = "index.htm could not be parsed";
				await save();
				return;
			}

			const getRowCells = (row: any): any[] => [...findElementsByTag(row, "td"), ...findElementsByTag(row, "th")];

			/** Spec: a table with class views-table in parsed index.htm. */
			const viewsTables = findElementsByTag(indexDoc, "table").filter((t) => hasClass(t, "views-table"));
			if (viewsTables.length === 0) {
				rec.status = "failed";
				rec.message = "No building table found in index.htm";
				await save();
				return;
			}

			/** Building rows: tr cells with title, building-code, and address fields (per course spec). */
			let buildingRows: any[] = [];
			for (const table of viewsTables) {
				const rows = findElementsByTag(table, "tr");
				const matchingRows = rows.filter((row) => {
					const cells = getRowCells(row);
					return (
						cells.some((c) => hasClass(c, "views-field-title")) &&
						cells.some((c) => hasClass(c, "views-field-field-building-code")) &&
						cells.some((c) => hasClass(c, "views-field-field-building-address"))
					);
				});
				if (matchingRows.length > 0) {
					buildingRows = matchingRows;
					break;
				}
			}

			if (buildingRows.length === 0) {
				rec.status = "failed";
				rec.message = "No building table found in index.htm";
				await save();
				return;
			}

			/** Root index.htm → links resolve relative to zip root. */
			const zipRoot = "";

			type ParsedBuilding = {
				shortname: string;
				fullname: string;
				address: string;
				href: string;
			};

			type ParsedRoom = {
				number: string;
				seats: number;
				furniture: string;
				type: string;
				href: string;
			};

			const parsedBuildings: ParsedBuilding[] = [];

			for (const row of buildingRows) {
				const cells = getRowCells(row);

				/* Spec — building row: cells by class; skip row if any required cell or <a> is missing. */
				const titleCell = cells.find((c) => hasClass(c, "views-field-title"));
				const codeCell = cells.find((c) => hasClass(c, "views-field-field-building-code"));
				const addressCell = cells.find((c) => hasClass(c, "views-field-field-building-address"));

				if (!titleCell || !codeCell || !addressCell) {
					rec.stats.buildings_skipped += 1;
					continue;
				}

				const titleLink = findElementsByTag(titleCell, "a")[0];
				if (!titleLink) {
					rec.stats.buildings_skipped += 1;
					continue;
				}

				/* fullname: text of <a> in views-field-title; link: href on that <a>. */
				const fullname = getTextContent(titleLink);
				const href = getAttrValue(titleLink, "href");
				/* shortname / address: text content of the code and address cells. */
				const shortname = getTextContent(codeCell);
				const address = getTextContent(addressCell);

				if (!fullname || !shortname || !address || !href) {
					rec.stats.buildings_skipped += 1;
					continue;
				}

				const normalizedHref = normalizeZipPath(href, zipRoot);

				parsedBuildings.push({
					shortname,
					fullname,
					address,
					href: normalizedHref,
				});
			}

			rec.stats.buildings_total = parsedBuildings.length;

			/*
			 * Load resources (spec): buildings before rooms for each processed building.
			 * Building id = shortname; name/address/lat/lon from index + geo; validate like PUT /api/v2/buildings/{id}.
			 * Create if missing; else update only when name, address, lat, or lon differ.
			 */
			for (const building of parsedBuildings) {
				/* Geolocation: skip entire building if no lat/lon */
				const geo = await fetchGeoFromHttp(building.address);
				if (!geo) {
					rec.stats.buildings_skipped += 1;
					continue;
				}

				const nextBuilding: BuildingRecord = {
					id: building.shortname,
					name: building.fullname,
					address: building.address,
					lat: geo.lat,
					lon: geo.lon,
					links: {
						self: `/api/v2/buildings/${building.shortname}`,
						rooms: `/api/v2/buildings/${building.shortname}/rooms`,
					},
				};

				if (Object.keys(validateBuildingBody(nextBuilding)).length > 0) {
					rec.stats.buildings_skipped += 1;
					continue;
				}

				const existingBuilding = await readJsonIfExists<BuildingRecord>(buildingPath(building.shortname));

				if (!existingBuilding) {
					await fs.writeFile(buildingPath(building.shortname), JSON.stringify(nextBuilding, null, 2), "utf-8");
					rec.stats.buildings_added += 1;
				} else {
					const changed =
						existingBuilding.name !== nextBuilding.name ||
						existingBuilding.address !== nextBuilding.address ||
						existingBuilding.lat !== nextBuilding.lat ||
						existingBuilding.lon !== nextBuilding.lon;

					if (changed) {
						await fs.writeFile(buildingPath(building.shortname), JSON.stringify(nextBuilding, null, 2), "utf-8");
						rec.stats.buildings_modified += 1;
					}
				}

				rec.stats.buildings_processed += 1;

				/* Rooms only after building persisted; room id = shortname_number; validate like PUT .../rooms/{room} */

				function findZipFile(zip: JSZip, path: string): JSZip.JSZipObject | undefined {
					const lookupOne = (relPath: string): JSZip.JSZipObject | undefined => {
						const cleaned = normalizeZipEntryPath(relPath);
						return (
							zip.files[cleaned] ??
							zip.files[cleaned.replace(/\//g, "\\")] ??
							Object.values(zip.files).find((f) => {
								if (f.dir) return false;
								const fn = normalizeZipEntryPath(f.name);
								return fn === cleaned || fn.endsWith(`/${cleaned}`);
							})
						);
					};

					let found = lookupOne(path);
					if (found) return found;

					/* Archives use `.htm`; some index links use `.html` (or the reverse). */
					const lower = path.toLowerCase();
					if (lower.endsWith(".html")) {
						found = lookupOne(`${path.slice(0, -5)}.htm`);
					} else if (lower.endsWith(".htm")) {
						found = lookupOne(`${path.slice(0, -4)}.html`);
					}
					return found;
				}

				/* Linked HTML is relative to zip root (building.href from index.htm). If missing, unparseable, or no room table: skip rooms only; building stays valid. */
				const buildingFile = findZipFile(zip, building.href);

				if (!buildingFile) {
					continue;
				}

				let roomContent: string;
				try {
					roomContent = await buildingFile.async("string");
				} catch {
					continue;
				}

				let roomDoc: any;
				try {
					roomDoc = parse5.parse(roomContent);
				} catch {
					continue;
				}

				const roomTables = findElementsByTag(roomDoc, "table").filter((t) => hasClass(t, "views-table"));

				let roomRows: any[] = [];
				for (const table of roomTables) {
					const rows = findElementsByTag(table, "tr");
					const matchingRows = rows.filter((row) => {
						const cells = findElementsByTag(row, "td");
						return (
							cells.some((c) => hasClass(c, "views-field-field-room-number")) &&
							cells.some((c) => hasClass(c, "views-field-field-room-capacity")) &&
							cells.some((c) => hasClass(c, "views-field-field-room-furniture")) &&
							cells.some((c) => hasClass(c, "views-field-field-room-type")) &&
							cells.some((c) => hasClass(c, "views-field-nothing"))
						);
					});

					if (matchingRows.length > 0) {
						roomRows = matchingRows;
						break;
					}
				}

				rec.stats.rooms_total += roomRows.length;

				const parsedRooms: ParsedRoom[] = [];

				for (const row of roomRows) {
					const cells = findElementsByTag(row, "td");

					const numberCell = cells.find((c) => hasClass(c, "views-field-field-room-number"));
					const seatsCell = cells.find((c) => hasClass(c, "views-field-field-room-capacity"));
					const furnitureCell = cells.find((c) => hasClass(c, "views-field-field-room-furniture"));
					const typeCell = cells.find((c) => hasClass(c, "views-field-field-room-type"));
					const hrefCell = cells.find((c) => hasClass(c, "views-field-nothing"));

					if (!numberCell || !seatsCell || !furnitureCell || !typeCell || !hrefCell) {
						rec.stats.rooms_skipped += 1;
						continue;
					}

					const numberLink = findElementsByTag(numberCell, "a")[0];
					if (!numberLink) {
						rec.stats.rooms_skipped += 1;
						continue;
					}

					/* href: <a> in views-field-nothing; some rows use the number cell's <a> when the nothing-cell has no link */
					const hrefLink = findElementsByTag(hrefCell, "a")[0] ?? numberLink;
					const href = getAttrValue(hrefLink, "href");

					/* number: <a> in views-field-field-room-number */
					const number = getTextContent(numberLink);
					const seatsRaw = getTextContent(seatsCell);
					const seats = Number(seatsRaw);
					const furniture = getTextContent(furnitureCell);
					const type = getTextContent(typeCell);

					if (number.trim() === "" || !Number.isFinite(seats) || href === null || href.trim() === "") {
						rec.stats.rooms_skipped += 1;
						continue;
					}

					parsedRooms.push({
						number,
						seats,
						furniture,
						type,
						href,
					});
				}

				for (const room of parsedRooms) {
					const roomID = `${building.shortname}_${room.number}`;

					const nextRoom: RoomRecord = {
						id: roomID,
						building: building.shortname,
						number: room.number,
						seats: room.seats,
						type: room.type,
						furniture: room.furniture,
						href: room.href,
						links: {
							self: `/api/v2/buildings/${building.shortname}/rooms/${roomID}`,
							building: `/api/v2/buildings/${building.shortname}`,
						},
					};

					if (Object.keys(validateRoomBody(nextRoom, building.shortname)).length > 0) {
						rec.stats.rooms_skipped += 1;
						continue;
					}

					const existingRoom = await readJsonIfExists<RoomRecord>(roomPath(building.shortname, roomID));

					if (!existingRoom) {
						await fs.writeFile(roomPath(building.shortname, roomID), JSON.stringify(nextRoom, null, 2), "utf-8");
						rec.stats.rooms_added += 1;
					} else {
						const changed =
							existingRoom.building !== nextRoom.building ||
							existingRoom.number !== nextRoom.number ||
							existingRoom.seats !== nextRoom.seats ||
							existingRoom.type !== nextRoom.type ||
							existingRoom.furniture !== nextRoom.furniture ||
							existingRoom.href !== nextRoom.href;

						if (changed) {
							await fs.writeFile(roomPath(building.shortname, roomID), JSON.stringify(nextRoom, null, 2), "utf-8");
							rec.stats.rooms_modified += 1;
						}
					}

					rec.stats.rooms_processed += 1;
				}
			}

			rec.status = "completed";
			rec.message = "Dataset processing complete";
			await save();
		} catch {
			rec.status = "failed";
			rec.message = "Dataset processing failed";
			await save();
		}
	}

	type QueryKind = "course_offerings" | "facilities";
	type SearchRow = Record<string, string | number>;

	type SearchFilterNode =
		| { AND: SearchFilterNode[] }
		| { OR: SearchFilterNode[] }
		| { NOT: SearchFilterNode }
		| { LT: Record<string, number> }
		| { GT: Record<string, number> }
		| { EQ: Record<string, number> }
		| { IS: Record<string, string> };

	type ApplyRule = {
		applyKey: string;
		token: "MAX" | "MIN" | "AVG" | "SUM" | "COUNT";
		field: string;
	};

	type TransformationPlan = {
		group: string[];
		apply: ApplyRule[];
	};

	type OrderPlan = {
		dir: "UP" | "DOWN";
		keys: string[];
	};

	function getKindFields(kind: QueryKind): {
		mFields: Set<string>;
		sFields: Set<string>;
		allFields: Set<string>;
	} {
		if (kind === "course_offerings") {
			const mFields = new Set(["avg", "pass", "fail", "audit", "year"]);
			const sFields = new Set(["title", "dept", "code", "instructor"]);
			return { mFields, sFields, allFields: new Set([...mFields, ...sFields]) };
		}

		const mFields = new Set(["lat", "lon", "seats"]);
		const sFields = new Set(["name", "building", "address", "number", "type", "furniture", "href"]);
		return { mFields, sFields, allFields: new Set([...mFields, ...sFields]) };
	}

	function isPlainObject(x: unknown): x is Record<string, any> {
		return typeof x === "object" && x !== null && !Array.isArray(x);
	}

	function hasExactlyOneKey(obj: Record<string, any>): boolean {
		return Object.keys(obj).length === 1;
	}

	function validateIsPattern(s: string): boolean {
		const starPositions = [...s].map((ch, i) => (ch === "*" ? i : -1)).filter((i) => i !== -1);
		if (starPositions.length === 0) return true;
		const last = s.length - 1;
		for (const p of starPositions) {
			if (p !== 0 && p !== last) return false;
		}
		if (starPositions.length > 2) return false;
		if (starPositions.length === 2 && !(starPositions[0] === 0 && starPositions[1] === last)) return false;
		return true;
	}

	function matchIS(value: string, pattern: string): boolean {
		const startsStar = pattern.startsWith("*");
		const endsStar = pattern.endsWith("*");
		const core = pattern.replace(/^\*/, "").replace(/\*$/, "");

		if (!startsStar && !endsStar) return value === core;
		if (startsStar && !endsStar) return value.endsWith(core);
		if (!startsStar && endsStar) return value.startsWith(core);
		return value.includes(core);
	}

	function compareValues(a: string | number, b: string | number): number {
		if (a < b) return -1;
		if (a > b) return 1;
		return 0;
	}

	function validateFilterObjectForKind(f: any, kind: QueryKind): SearchFilterNode | null | { errorMessage: string } {
		const { mFields, sFields } = getKindFields(kind);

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
				const nested = validateFilterObjectForKind(item, kind);
				if (nested && "errorMessage" in (nested as any)) return nested as any;
			}

			return f as SearchFilterNode;
		}

		if (op === "NOT") {
			if (!isPlainObject(val) || !hasExactlyOneKey(val)) {
				return { errorMessage: "NOT must be a FILTER object" };
			}
			const nested = validateFilterObjectForKind(val, kind);
			if (nested && "errorMessage" in (nested as any)) return nested as any;
			return f as SearchFilterNode;
		}

		if (op === "LT" || op === "GT" || op === "EQ") {
			if (!isPlainObject(val) || !hasExactlyOneKey(val)) {
				return { errorMessage: `${op} must be an object with one mfield of type number` };
			}

			const key = Object.keys(val)[0];
			const num = val[key];

			if (!mFields.has(key) || typeof num !== "number" || !Number.isFinite(num)) {
				return { errorMessage: `${op} must be an object with one mfield of type number` };
			}

			return f as SearchFilterNode;
		}

		if (op === "IS") {
			if (!isPlainObject(val) || !hasExactlyOneKey(val)) {
				return { errorMessage: "IS must be an object with one sfield of type string" };
			}

			const key = Object.keys(val)[0];
			const str = val[key];

			if (!sFields.has(key) || typeof str !== "string") {
				return { errorMessage: "IS must be an object with one sfield of type string" };
			}

			if (!validateIsPattern(str)) {
				return { errorMessage: "IS asterisks can only be first or last character" };
			}

			return f as SearchFilterNode;
		}

		return { errorMessage: "WHERE must be an object with at most one FILTER" };
	}

	function evalFilterForRow(record: SearchRow, f: SearchFilterNode | null): boolean {
		if (!f) return true;

		const op = Object.keys(f)[0] as keyof SearchFilterNode;
		const val: any = (f as any)[op];

		if (op === "AND") return (val as any[]).every((child) => evalFilterForRow(record, child));
		if (op === "OR") return (val as any[]).some((child) => evalFilterForRow(record, child));
		if (op === "NOT") return !evalFilterForRow(record, val as any);

		if (op === "LT" || op === "GT" || op === "EQ") {
			const k = Object.keys(val)[0];
			const n = val[k];
			const v = record[k];

			if (typeof v !== "number") return false;
			if (op === "LT") return v < n;
			if (op === "GT") return v > n;
			return v === n;
		}

		const k = Object.keys(val)[0];
		const s = val[k];
		const v = record[k];

		if (typeof v !== "string") return false;
		return matchIS(v, s);
	}

	function validateTransformations(
		kind: QueryKind,
		transformationsRaw: any,
		columnsRaw: string[]
	): TransformationPlan | null | { errorMessage: string } {
		const { allFields, mFields } = getKindFields(kind);

		if (transformationsRaw === undefined) {
			for (const c of columnsRaw) {
				if (!allFields.has(c)) {
					return { errorMessage: "Unknown key in COLUMNS" };
				}
			}
			return null;
		}

		if (!isPlainObject(transformationsRaw)) {
			return { errorMessage: "TRANSFORMATIONS must be an object with GROUP and APPLY" };
		}

		const groupRaw = transformationsRaw.GROUP;
		const applyRaw = transformationsRaw.APPLY;

		if (!Array.isArray(groupRaw) || groupRaw.length === 0 || groupRaw.some((g) => typeof g !== "string")) {
			return { errorMessage: "GROUP must be a non-empty array of keys" };
		}

		for (const g of groupRaw) {
			if (!allFields.has(g)) {
				return { errorMessage: "GROUP contains an unknown key" };
			}
		}

		if (!Array.isArray(applyRaw)) {
			return { errorMessage: "APPLY must be an array" };
		}

		const applyKeySet = new Set<string>();
		const applyRules: ApplyRule[] = [];

		for (const item of applyRaw) {
			if (!isPlainObject(item) || !hasExactlyOneKey(item)) {
				return { errorMessage: "Each APPLY rule must have exactly one APPLY key" };
			}

			const applyKey = Object.keys(item)[0];
			if (applyKey.length === 0 || applyKey.includes("_")) {
				return { errorMessage: "applykey cannot be empty or contain underscore" };
			}
			if (applyKeySet.has(applyKey)) {
				return { errorMessage: "APPLY keys must be unique" };
			}
			applyKeySet.add(applyKey);

			const body = item[applyKey];
			if (!isPlainObject(body) || !hasExactlyOneKey(body)) {
				return { errorMessage: "Each APPLY rule must contain exactly one token" };
			}

			const token = Object.keys(body)[0] as ApplyRule["token"];
			const field = body[token];

			if (!["MAX", "MIN", "AVG", "SUM", "COUNT"].includes(token)) {
				return { errorMessage: "Unknown APPLY token" };
			}

			if (typeof field !== "string" || !allFields.has(field)) {
				return { errorMessage: "APPLY token must reference a valid key" };
			}

			if (token !== "COUNT" && !mFields.has(field)) {
				return { errorMessage: `${token} must use an mfield` };
			}

			applyRules.push({ applyKey, token, field });
		}

		const allowedColumns = new Set<string>([...groupRaw, ...applyRules.map((r) => r.applyKey)]);

		for (const c of columnsRaw) {
			if (!allowedColumns.has(c)) {
				return { errorMessage: "COLUMNS must contain only GROUP keys or APPLY keys" };
			}
		}

		for (const g of groupRaw) {
			if (!columnsRaw.includes(g)) {
				return { errorMessage: "All GROUP keys must appear in COLUMNS" };
			}
		}

		return {
			group: groupRaw,
			apply: applyRules,
		};
	}

	function validateOrder(orderRaw: any, columnsRaw: string[]): OrderPlan | null | { errorMessage: string } {
		if (orderRaw === undefined) return null;

		if (typeof orderRaw === "string") {
			if (!columnsRaw.includes(orderRaw)) {
				return { errorMessage: "ORDER must be a key in COLUMNS" };
			}
			return { dir: "UP", keys: [orderRaw] };
		}

		if (!isPlainObject(orderRaw)) {
			return { errorMessage: "ORDER must be a key in COLUMNS or an object with dir and keys" };
		}

		const dir = orderRaw.dir;
		const keys = orderRaw.keys;

		if ((dir !== "UP" && dir !== "DOWN") || !Array.isArray(keys) || keys.length === 0) {
			return { errorMessage: "ORDER must contain dir and a non-empty keys array" };
		}

		if (keys.some((k) => typeof k !== "string" || !columnsRaw.includes(k))) {
			return { errorMessage: "Each ORDER key must be in COLUMNS" };
		}

		return { dir, keys };
	}

	function applyTransformations(rows: SearchRow[], plan: TransformationPlan | null): SearchRow[] {
		if (!plan) return rows;

		const groups = new Map<string, SearchRow[]>();

		for (const row of rows) {
			const groupKey = JSON.stringify(plan.group.map((g) => row[g]));
			const bucket = groups.get(groupKey);
			if (bucket) bucket.push(row);
			else groups.set(groupKey, [row]);
		}

		const out: SearchRow[] = [];

		for (const bucket of groups.values()) {
			const first = bucket[0];
			const next: SearchRow = {};

			for (const g of plan.group) {
				next[g] = first[g];
			}

			for (const rule of plan.apply) {
				const values = bucket.map((row) => row[rule.field]);

				if (rule.token === "COUNT") {
					const uniq = new Set(values.map((v) => `${typeof v}:${String(v)}`));
					next[rule.applyKey] = uniq.size;
					continue;
				}

				const nums = values as number[];

				if (rule.token === "MAX") {
					next[rule.applyKey] = Math.max(...nums);
					continue;
				}

				if (rule.token === "MIN") {
					next[rule.applyKey] = Math.min(...nums);
					continue;
				}

				if (rule.token === "SUM") {
					let total = new Decimal(0);
					for (const n of nums) total = total.add(new Decimal(n));
					next[rule.applyKey] = Number(total.toNumber().toFixed(2));
					continue;
				}

				let total = new Decimal(0);
				for (const n of nums) total = total.add(new Decimal(n));
				const avg = total.toNumber() / nums.length;
				next[rule.applyKey] = Number(avg.toFixed(2));
			}

			out.push(next);
		}

		return out;
	}

	function sortRows(rows: SearchRow[], orderPlan: OrderPlan | null): SearchRow[] {
		if (!orderPlan) return rows;

		const direction = orderPlan.dir === "DOWN" ? -1 : 1;

		return rows.slice().sort((a, b) => {
			for (const key of orderPlan.keys) {
				const cmp = compareValues(a[key], b[key]);
				if (cmp !== 0) return cmp * direction;
			}
			return 0;
		});
	}

	function projectRows(rows: SearchRow[], columnsRaw: string[]): SearchRow[] {
		return rows.map((row) => {
			const out: SearchRow = {};
			for (const c of columnsRaw) out[c] = row[c];
			return out;
		});
	}

	async function loadCourseSearchRows(): Promise<SearchRow[]> {
		const files = await fs.readdir(datadir);
		const sectionFiles = files.filter((f) => isSectionFile(f));

		const courseCache = new Map<string, any>();
		const rows: SearchRow[] = [];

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

		for (const sectionFile of sectionFiles) {
			const [courseId] = sectionFile.split(".");
			const course = await loadCourse(courseId);
			if (!course) continue;

			let section: any;
			try {
				const raw = await fs.readFile(`${datadir}/${sectionFile}`, "utf-8");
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

			rows.push({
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

		return rows;
	}

	async function loadFacilitySearchRows(): Promise<SearchRow[]> {
		const files = await fs.readdir(datadir);
		const roomFiles = files.filter((f) => isRoomFile(f));

		const buildingCache = new Map<string, BuildingRecord | null>();
		const rows: SearchRow[] = [];

		const loadBuilding = async (buildingID: string): Promise<BuildingRecord | null> => {
			if (buildingCache.has(buildingID)) return buildingCache.get(buildingID) ?? null;

			const building = await readJsonIfExists<BuildingRecord>(buildingPath(buildingID));
			buildingCache.set(buildingID, building);
			return building;
		};

		for (const roomFile of roomFiles) {
			let room: RoomRecord | null = null;
			try {
				const raw = await fs.readFile(`${datadir}/${roomFile}`, "utf-8");
				room = JSON.parse(raw) as RoomRecord;
			} catch {
				room = null;
			}

			if (
				!room ||
				typeof room.building !== "string" ||
				typeof room.number !== "string" ||
				typeof room.seats !== "number" ||
				typeof room.type !== "string" ||
				typeof room.furniture !== "string" ||
				typeof room.href !== "string"
			) {
				continue;
			}

			const building = await loadBuilding(room.building);
			if (
				!building ||
				typeof building.name !== "string" ||
				typeof building.address !== "string" ||
				typeof building.lat !== "number" ||
				typeof building.lon !== "number"
			) {
				continue;
			}

			rows.push({
				lat: building.lat,
				lon: building.lon,
				seats: room.seats,
				name: building.name,
				building: room.building,
				address: building.address,
				number: room.number,
				type: room.type,
				furniture: room.furniture,
				href: room.href,
			});
		}

		return rows;
	}

	async function executeV2Search(kind: QueryKind, query: any): Promise<SearchRow[]> {
		const RESULT_LIMIT = 5000;

		if (!isPlainObject(query)) {
			throw new Error("Missing WHERE");
		}

		const where = query.WHERE;
		const options = query.OPTIONS;
		const transformationsRaw = query.TRANSFORMATIONS;

		if (where === undefined) throw new Error("Missing WHERE");
		if (options === undefined) throw new Error("Missing OPTIONS");

		if (!isPlainObject(where) || Object.keys(where).length > 1) {
			throw new Error("WHERE must be an object with at most one FILTER");
		}

		if (!isPlainObject(options)) {
			throw new Error("OPTIONS must be an object with COLUMNS and optional ORDER");
		}

		const columnsRaw = options.COLUMNS;
		const orderRaw = options.ORDER;
		const limitRaw = options.LIMIT;
		const offsetRaw = options.OFFSET;

		if (columnsRaw === undefined) throw new Error("Missing COLUMNS");
		if (!Array.isArray(columnsRaw) || columnsRaw.length === 0 || columnsRaw.some((c) => typeof c !== "string")) {
			throw new Error("Missing COLUMNS");
		}

		const hasExplicitLimit = limitRaw !== undefined;
		let limitNum = RESULT_LIMIT;
		let offsetNum = 0;

		if (limitRaw !== undefined) {
			if (typeof limitRaw !== "number" || !Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > RESULT_LIMIT) {
				throw new Error("LIMIT must be an integer between 1 and 5000");
			}
			limitNum = limitRaw;
		}

		if (offsetRaw !== undefined) {
			if (typeof offsetRaw !== "number" || !Number.isInteger(offsetRaw) || offsetRaw < 0) {
				throw new Error("OFFSET must be an integer >= 0");
			}
			offsetNum = offsetRaw;
		}

		const filterValidated = validateFilterObjectForKind(where, kind);
		if (filterValidated && "errorMessage" in (filterValidated as any)) {
			throw new Error((filterValidated as any).errorMessage);
		}

		const transformationPlan = validateTransformations(kind, transformationsRaw, columnsRaw);
		if (transformationPlan && "errorMessage" in (transformationPlan as any)) {
			throw new Error((transformationPlan as any).errorMessage);
		}

		const orderPlan = validateOrder(orderRaw, columnsRaw);
		if (orderPlan && "errorMessage" in (orderPlan as any)) {
			throw new Error((orderPlan as any).errorMessage);
		}

		const allRows = kind === "course_offerings" ? await loadCourseSearchRows() : await loadFacilitySearchRows();

		const filteredRows = allRows.filter((row) =>
			evalFilterForRow(row, filterValidated === null ? null : (filterValidated as SearchFilterNode))
		);

		const transformedRows = applyTransformations(
			filteredRows,
			transformationPlan === null ? null : (transformationPlan as TransformationPlan)
		);

		if (!hasExplicitLimit && transformedRows.length > RESULT_LIMIT) {
			const err: any = new Error("Query would return more than 5000 results");
			err.status = 413;
			err.limit = RESULT_LIMIT;
			throw err;
		}

		const sortedRows = sortRows(transformedRows, orderPlan === null ? null : (orderPlan as OrderPlan));
		const pagedRows = sortedRows.slice(offsetNum, offsetNum + limitNum);
		return projectRows(pagedRows, columnsRaw);
	}

	async function handlePostDataset(req: express.Request, res: express.Response): Promise<void> {
		try {
			const fields: Record<string, string> = {};
			const kindNorm = normalizeMultipartText(req.body?.kind);
			const uploaded = uploadedDatasetFile(req);
			const archiveBuffer = uploaded?.buffer as Buffer | undefined;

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
							buildings_added: 0,
							buildings_modified: 0,
							rooms_total: 0,
							rooms_processed: 0,
							rooms_skipped: 0,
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

			const datasetsLocationBase = String(req.originalUrl ?? req.url ?? "").startsWith("/api/v1")
				? "/api/v1/datasets"
				: "/api/v2/datasets";

			res
				.status(202)
				.location(`${datasetsLocationBase}/${encodeURIComponent(id)}`)
				.json({
					id,
					status: "processing",
					kind,
					message: "Dataset accepted for processing",
				});

			const buffer = archiveBuffer as Buffer;
			if (kind === "course_offerings") {
				void processCourseOfferingsZip(id, buffer);
			} else {
				void processFacilitiesZip(id, buffer);
			}
		} catch (err: any) {
			res.status(500).json({
				error: "Internal server error",
				message: err?.message ?? String(err),
			});
		}
	}

	async function handleGetDataset(req: express.Request, res: express.Response): Promise<void> {
		const id = req.params.id;
		const all = await readDatasets();
		const rec = all[id];

		if (!rec) {
			notFound(res, "dataset", id);
			return;
		}

		const statsOut =
			rec.kind === "course_offerings" ? courseOfferingsStatsForApi(rec.stats) : facilitiesStatsForApi(rec.stats);

		res.status(200).json({
			id: rec.id,
			status: rec.status,
			kind: rec.kind,
			stats: statsOut,
			message: rec.message,
		});
	}

	async function handleListDatasets(_req: express.Request, res: express.Response): Promise<void> {
		const all = await readDatasets();
		const items = Object.values(all);

		res.status(200).json({
			total: items.length,
			items: items.map((rec) => ({
				id: rec.id,
				status: rec.status,
				kind: rec.kind,
				message: rec.message,
			})),
		});
	}

	app.get("/api/v1/datasets", handleListDatasets);
	app.post("/api/v1/datasets", datasetUpload, handlePostDataset);
	app.get("/api/v1/datasets/:id", handleGetDataset);

	app.get("/api/v2/datasets", handleListDatasets);
	app.post("/api/v2/datasets", datasetUpload, handlePostDataset);
	app.get("/api/v2/datasets/:id", handleGetDataset);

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
		const sectionFiles = files.filter((f) => isSectionFile(f));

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
				if (typeof av === "number" && typeof bv === "number") {
					if (av < bv) return -1;
					if (av > bv) return 1;
					return 0;
				}
				const as = String(av);
				const bs = String(bv);
				if (as < bs) return -1;
				if (as > bs) return 1;
				return 0;
			});
		}

		const projected = results.map((r) => {
			const out: Record<string, any> = {};
			for (const c of columnsRaw) out[c] = (r as any)[c];
			return out;
		});

		res.status(200).json(projected);
	});

	app.post("/api/v2/search", async (req, res) => {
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
			const results = await executeV2Search(kind as QueryKind, query);
			res.status(200).json(results);
		} catch (err: any) {
			if (err?.status === 413) {
				res.status(413).json({
					error: "Too many results",
					message: err.message,
					limit: err.limit ?? 5000,
				});
				return;
			}

			res.status(400).json({
				error: "Invalid query",
				message: err?.message ?? String(err),
			});
		}
	});

	app.get("/api/v1/courses", async (req, res) => {
		const params: Record<string, string> = {};

		const files = await fs.readdir(datadir);
		const courseFiles = files.filter((f) => isCourseFile(f)).sort();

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
		const sectionFiles = files.filter((f) => isSectionFile(f, courseID));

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
		const sectionFiles = files.filter((f) => isSectionFile(f, courseID)).sort();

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
		const fields = validateBuildingBody(req.body);

		if (Object.keys(fields).length > 0) {
			res.status(422).json({ error: "Validation failed", fields });
			return;
		}

		const { name, address, lat, lon } = req.body;
		const path = buildingPath(buildingID);
		const existed = await fileExists(path);

		const buildingBody: BuildingRecord = {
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

		await fs.writeFile(path, JSON.stringify(buildingBody, null, 2), "utf-8");

		if (existed) {
			res.sendStatus(204);
		} else {
			res.status(201).json(buildingBody);
		}
	});

	app.get("/api/v2/buildings", async (req, res) => {
		const params: Record<string, string> = {};

		const files = await fs.readdir(datadir);
		const buildingFiles = files.filter((f) => isBuildingFile(f)).sort();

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

		const buildings: BuildingRecord[] = [];
		for (const file of buildingFiles) {
			const content = await fs.readFile(`${datadir}/${file}`, "utf-8");
			buildings.push(JSON.parse(content));
		}

		buildings.sort((a, b) => String(a.id).localeCompare(String(b.id)));

		res.status(200).json({
			total: buildings.length,
			limit: limitNum,
			offset: offsetNum,
			items: buildings.slice(offsetNum, offsetNum + limitNum),
		});
	});

	app.get("/api/v2/buildings/:building", async (req, res) => {
		const buildingID = req.params.building;

		const path = buildingPath(buildingID);
		if (!(await fileExists(path))) {
			notFound(res, "building", buildingID);
			return;
		}

		const content = await fs.readFile(path, "utf-8");
		const building = JSON.parse(content);
		res.status(200).json(building);
	});

	app.delete("/api/v2/buildings/:building", async (req, res) => {
		const buildingID = req.params.building;

		const path = buildingPath(buildingID);
		if (!(await fileExists(path))) {
			notFound(res, "building", buildingID);
			return;
		}

		const raw = await fs.readFile(path, "utf-8");
		const building = JSON.parse(raw);

		const files = await fs.readdir(datadir);
		const roomFiles = files.filter((f) => isRoomFile(f, buildingID));

		await Promise.all(roomFiles.map((f) => fs.unlink(`${datadir}/${f}`)));
		await fs.unlink(path);

		res.status(200).json({
			id: building.id,
			name: building.name,
			address: building.address,
			lat: building.lat,
			lon: building.lon,
			rooms: roomFiles.length,
		});
	});

	app.put("/api/v2/buildings/:building/rooms/:room", async (req, res) => {
		const buildingID = req.params.building;
		const roomID = req.params.room;

		if (!(await fileExists(buildingPath(buildingID)))) {
			notFound(res, "building", buildingID);
			return;
		}

		const fields = validateRoomBody(req.body, buildingID);

		if (Object.keys(fields).length > 0) {
			res.status(422).json({ error: "Validation failed", fields });
			return;
		}

		const { building, number, type, furniture, href, seats } = req.body;
		const path = roomPath(buildingID, roomID);
		const existed = await fileExists(path);

		const roomBody: RoomRecord = {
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

		await fs.writeFile(path, JSON.stringify(roomBody, null, 2), "utf-8");

		if (existed) {
			res.sendStatus(204);
		} else {
			res.status(201).json(roomBody);
		}
	});

	app.get("/api/v2/buildings/:building/rooms", async (req, res) => {
		const buildingID = req.params.building;

		if (!(await fileExists(buildingPath(buildingID)))) {
			notFound(res, "building", buildingID);
			return;
		}

		const params: Record<string, string> = {};

		const files = await fs.readdir(datadir);
		const roomFiles = files.filter((f) => isRoomFile(f, buildingID)).sort();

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

		const rooms: RoomRecord[] = [];
		for (const file of roomFiles) {
			const content = await fs.readFile(`${datadir}/${file}`, "utf-8");
			rooms.push(JSON.parse(content));
		}

		rooms.sort((a, b) => String(a.id).localeCompare(String(b.id)));

		res.status(200).json({
			total: rooms.length,
			limit: limitNum,
			offset: offsetNum,
			items: rooms.slice(offsetNum, offsetNum + limitNum),
		});
	});

	app.get("/api/v2/buildings/:building/rooms/:room", async (req, res) => {
		const buildingID = req.params.building;
		const roomID = req.params.room;

		if (!(await fileExists(buildingPath(buildingID)))) {
			notFound(res, "building", buildingID);
			return;
		}

		const path = roomPath(buildingID, roomID);
		if (!(await fileExists(path))) {
			notFound(res, "room", roomID);
			return;
		}

		const content = await fs.readFile(path, "utf-8");
		const room = JSON.parse(content);
		res.status(200).json(room);
	});

	app.delete("/api/v2/buildings/:building/rooms/:room", async (req, res) => {
		const buildingID = req.params.building;
		const roomID = req.params.room;

		if (!(await fileExists(buildingPath(buildingID)))) {
			notFound(res, "building", buildingID);
			return;
		}

		const path = roomPath(buildingID, roomID);
		if (!(await fileExists(path))) {
			notFound(res, "room", roomID);
			return;
		}

		const raw = await fs.readFile(path, "utf-8");
		const room = JSON.parse(raw);

		await fs.unlink(path);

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

	app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
		if (err instanceof multer.MulterError) {
			res.status(400).json({ error: "Invalid upload", message: err.message });
			return;
		}
		next(err);
	});

	return app;
}

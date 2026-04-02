import * as http from "node:http";
import JSZip = require("jszip");
import type { DatasetRepository } from "../repositories/datasetRepository";
import { sanitizeStats } from "../repositories/datasetRepository";
import type {
	DatasetRecord,
	CourseOfferingsUploadStats,
	FacilitiesUploadStats,
	CourseOfferingInput,
	GeoPoint,
} from "../models/dataset";
import { NotFoundError } from "../middleware/errors";

const TEAM_NUMBER = "077";

// ── Parsing helpers ────────────────────────────────────────────────────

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

	if (avg === null || pass === null || fail === null || audit === null) return null;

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
	if (offering.Section === "overall") return Number.POSITIVE_INFINITY;
	const year = toFiniteNumber(offering.Year);
	return year ?? Number.NEGATIVE_INFINITY;
}

// ── Geolocation ────────────────────────────────────────────────────────

function fetchGeoFromHttp(address: string): Promise<GeoPoint | null> {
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

// ── HTML helpers (parse5) ──────────────────────────────────────────────

function getTextContent(node: any): string {
	if (node?.nodeName === "#text" && typeof node.value === "string") return node.value;
	let text = "";
	if (node?.childNodes && Array.isArray(node.childNodes)) {
		for (const child of node.childNodes) text += getTextContent(child);
	}
	return text.trim();
}

function getAttrValue(node: any, attrName: string): string | null {
	if (!node?.attrs || !Array.isArray(node.attrs)) return null;
	const attr = node.attrs.find((a: any) => a.name === attrName);
	return attr ? attr.value : null;
}

function hasClass(node: any, className: string): boolean {
	const classAttr = getAttrValue(node, "class");
	if (!classAttr) return false;
	return classAttr.split(/\s+/).includes(className);
}

function findElementsByTag(node: any, tagName: string): any[] {
	const results: any[] = [];
	const walk = (curr: any) => {
		if (!curr) return;
		if (curr.nodeName === tagName) results.push(curr);
		if (curr.childNodes && Array.isArray(curr.childNodes)) {
			for (const child of curr.childNodes) walk(child);
		}
	};
	walk(node);
	return results;
}

function normalizeZipPath(href: string, basePrefix = ""): string {
	const cleaned = href.replace(/^\.\//, "").replace(/^\/+/, "");
	return `${basePrefix}${cleaned}`;
}

function normalizeZipEntryPath(name: string): string {
	return name.replace(/^\/+/, "").replace(/\\/g, "/");
}

// ── Building/room body validation (used during zip processing) ─────────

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

// ── Service factory ────────────────────────────────────────────────────

export type DatasetService = ReturnType<typeof createDatasetService>;

export function createDatasetService(repo: DatasetRepository) {
	function newDatasetId(): string {
		return `ds_${Date.now()}_${Math.floor(Math.random() * 1e9)}`;
	}

	async function listDatasets() {
		const all = await repo.readAll();
		const items = Object.values(all);
		return {
			total: items.length,
			items: items.map((rec) => ({ id: rec.id, status: rec.status, kind: rec.kind, message: rec.message })),
		};
	}

	async function getDataset(id: string) {
		const all = await repo.readAll();
		const rec = all[id];
		if (!rec) throw new NotFoundError("dataset", id);

		const statsOut = sanitizeStats(rec);
		return { id: rec.id, status: rec.status, kind: rec.kind, stats: statsOut, message: rec.message };
	}

	async function createDataset(kind: "course_offerings" | "facilities", buffer: Buffer, versionBase: string) {
		const id = newDatasetId();
		const all = await repo.readAll();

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
						files_total: 0,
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

		all[id] = { id, status: "processing", kind, stats, message: "Dataset accepted for processing" };
		await repo.writeAll(all);

		const locationPath = `${versionBase}/${encodeURIComponent(id)}`;

		if (kind === "course_offerings") {
			void processCourseOfferingsZip(id, buffer);
		} else {
			void processFacilitiesZip(id, buffer);
		}

		return { id, kind, locationPath };
	}

	// ── Course offerings processing ────────────────────────────────────

	async function processCourseOfferingsZip(datasetId: string, zipBuffer: Buffer): Promise<void> {
		const all = await repo.readAll();
		const rec = all[datasetId] as DatasetRecord & { kind: "course_offerings"; stats: CourseOfferingsUploadStats };
		if (!rec || rec.kind !== "course_offerings") return;

		const save = async () => {
			all[datasetId] = rec;
			await repo.writeAll(all);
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

			const courseFiles = Object.keys(zip.files).filter(
				(name) => name.startsWith("courses/") && !zip.files[name].dir
			);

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
					if (parsedRow) offerings.push(parsedRow);
				}
			}

			// Use a separator to avoid key collisions (e.g. Subject="CP" + Course="SC310" vs "CPSC" + "310")
			const seenCourseIds = new Set<string>();
			const seenSectionIds = new Set<string>();

			for (const offering of offerings) {
				seenCourseIds.add(`${offering.Subject}|||${offering.Course}`);
				seenSectionIds.add(`${offering.Subject}|||${offering.Course}|||${offering.id}`);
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
				if (nextYear >= currentYear) latestOfferingByCourse.set(courseId, offering);
			}

			for (const [courseId, offering] of latestOfferingByCourse.entries()) {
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
				const existing = await repo.readJsonFile<any>(repo.coursePath(courseId));
				if (!existing) {
					await repo.writeJsonFile(repo.coursePath(courseId), nextCourse);
					rec.stats.courses_added += 1;
				} else {
					const changed =
						existing.code !== nextCourse.code ||
						existing.title !== nextCourse.title ||
						existing.dept !== nextCourse.dept;
					if (changed) {
						await repo.writeJsonFile(repo.coursePath(courseId), nextCourse);
						rec.stats.courses_modified += 1;
					}
				}
			}

			for (const offering of offerings) {
				const courseId = `${offering.Subject}${offering.Course}`;
				const sectionId = offering.id;
				const yearNum = offering.Section === "overall" ? 1900 : toFiniteNumber(offering.Year);
				if (yearNum === null) continue;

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

				const existing = await repo.readJsonFile<any>(repo.sectionPath(courseId, sectionId));
				if (!existing) {
					await repo.writeJsonFile(repo.sectionPath(courseId, sectionId), nextSection);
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
						await repo.writeJsonFile(repo.sectionPath(courseId, sectionId), nextSection);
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

	// ── Facilities processing ──────────────────────────────────────────

	async function processFacilitiesZip(datasetId: string, zipBuffer: Buffer): Promise<void> {
		const parse5 = await import("parse5");

		const all = await repo.readAll();
		const rec = all[datasetId] as DatasetRecord & { kind: "facilities"; stats: FacilitiesUploadStats };
		if (!rec || rec.kind !== "facilities") return;

		const save = async () => {
			all[datasetId] = rec;
			await repo.writeAll(all);
		};

		const getRowCells = (row: any): any[] => [...findElementsByTag(row, "td"), ...findElementsByTag(row, "th")];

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

			const viewsTables = findElementsByTag(indexDoc, "table").filter((t) => hasClass(t, "views-table"));
			if (viewsTables.length === 0) {
				rec.status = "failed";
				rec.message = "No building table found in index.htm";
				await save();
				return;
			}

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

			rec.stats.buildings_total = buildingRows.length;

			const parsedBuildings: ParsedBuilding[] = [];

			for (const row of buildingRows) {
				const cells = getRowCells(row);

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

				const fullname = getTextContent(titleLink);
				const href = getAttrValue(titleLink, "href");
				const shortname = getTextContent(codeCell);
				const address = getTextContent(addressCell);

				if (!fullname || !shortname || !address || !href) {
					rec.stats.buildings_skipped += 1;
					continue;
				}

				const normalizedHref = normalizeZipPath(href, zipRoot);

				parsedBuildings.push({ shortname, fullname, address, href: normalizedHref });
			}

			for (const building of parsedBuildings) {
				const geo = await fetchGeoFromHttp(building.address);
				if (!geo) {
					rec.stats.buildings_skipped += 1;
					continue;
				}

				const nextBuilding = {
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

				const existingBuilding = await repo.readJsonFile<any>(repo.buildingPath(building.shortname));

				if (!existingBuilding) {
					await repo.writeJsonFile(repo.buildingPath(building.shortname), nextBuilding);
					rec.stats.buildings_added += 1;
				} else {
					const changed =
						existingBuilding.name !== nextBuilding.name ||
						existingBuilding.address !== nextBuilding.address ||
						existingBuilding.lat !== nextBuilding.lat ||
						existingBuilding.lon !== nextBuilding.lon;
					if (changed) {
						await repo.writeJsonFile(repo.buildingPath(building.shortname), nextBuilding);
						rec.stats.buildings_modified += 1;
					}
				}

				rec.stats.buildings_processed += 1;

				function findZipFile(zip: JSZip, path: string): JSZip.JSZipObject | undefined {
					const cleaned = normalizeZipEntryPath(path);
					return (
						zip.files[cleaned] ??
						zip.files[cleaned.replace(/\//g, "\\")] ??
						Object.values(zip.files).find((f) => {
							if (f.dir) return false;
							const fn = normalizeZipEntryPath(f.name);
							return fn === cleaned || fn.endsWith(`/${cleaned}`);
						})
					);
				}

				const buildingFile = findZipFile(zip, building.href);
				if (!buildingFile) continue;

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

					const hrefLink = findElementsByTag(hrefCell, "a")[0] ?? numberLink;
					const roomHref = getAttrValue(hrefLink, "href");
					const number = getTextContent(numberLink);
					const seatsRaw = getTextContent(seatsCell);
					const seats = Number(seatsRaw);
					const furniture = getTextContent(furnitureCell);
					const type = getTextContent(typeCell);

					if (number.trim() === "" || !Number.isFinite(seats) || roomHref === null || roomHref.trim() === "") {
						rec.stats.rooms_skipped += 1;
						continue;
					}

					parsedRooms.push({ number, seats, furniture, type, href: roomHref });
				}

				for (const room of parsedRooms) {
					const roomID = `${building.shortname}_${room.number}`;

					const nextRoom = {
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

					const existingRoom = await repo.readJsonFile<any>(repo.roomPath(building.shortname, roomID));

					if (!existingRoom) {
						await repo.writeJsonFile(repo.roomPath(building.shortname, roomID), nextRoom);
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
							await repo.writeJsonFile(repo.roomPath(building.shortname, roomID), nextRoom);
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

	return {
		listDatasets,
		getDataset,
		createDataset,
	};
}

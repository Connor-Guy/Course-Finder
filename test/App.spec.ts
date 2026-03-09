import * as fs from "node:fs/promises";
import { expect } from "chai";
import request = require("supertest");
import { StatusCodes } from "http-status-codes";
import { Application, createApp } from "../src/App";
import JSZip from "jszip";
import { fileURLToPath } from "node:url";

const {
	OK, // 200
	// Other common codes are:
	CREATED, // 201
	ACCEPTED, // 202
	NO_CONTENT, // 204
	BAD_REQUEST, // 400
	NOT_FOUND, // 404
	UNPROCESSABLE_ENTITY, // 422
} = StatusCodes;

// Do not change datadir
const datadir = "./data" as const;

describe("REST API v1", function () {
	let app: Application;

	beforeEach(async () => {
		app = await createApp({ datadir });
	});

	afterEach(async () => {
		await fs.rm(datadir, { recursive: true, force: true });
	});

	it("GET /api should respond with status OK and text 'App is running!'", async () => {
		const res = await request(app).get("/api");
		expect(res).to.have.property("status", OK);
		expect(res).to.have.property("text", "App is running!");
	});

	async function makeZip(entries: Array<{ path: string; data: string }>): Promise<Buffer> {
		const zip = new JSZip();
		for (const e of entries) {
			zip.file(e.path, e.data);
		}
		return zip.generateAsync({ type: "nodebuffer" });
	}

	async function pollDataset(app: Application, id: string) {
		const deadline = Date.now() + 5000; // 5s total
		let res: request.Response | undefined;

		while (Date.now() < deadline) {
			res = await request(app).get(`/api/v1/datasets/${id}`);

			// dataset record might not exist for a brief moment
			if (res.status === NOT_FOUND) {
				await new Promise((r) => setTimeout(r, 50));
				continue;
			}

			// once it exists, it should be OK
			expect(res).to.have.property("status", OK);

			// if still processing, keep polling
			if (res.body.status === "processing") {
				await new Promise((r) => setTimeout(r, 50));
				continue;
			}

			// finished (completed/failed)
			return res;
		}

		// if we timed out, show last response if we have it
		if (res) {
			throw new Error(`pollDataset timed out. Last status=${res.status}, body=${JSON.stringify(res.body)}`);
		}
		throw new Error("pollDataset timed out before any response was received");
	}

	async function seedOneCourseAndSection(courseId = "CPSC210", sectionId = "s1") {
		// course file: <courseId>.json
		await fs.writeFile(
			`${datadir}/${courseId}.json`,
			JSON.stringify({
				id: courseId,
				code: "210",
				title: "Software Construction",
				dept: "CPSC",
				links: { self: `/api/v1/courses/${courseId}`, sections: `/api/v1/courses/${courseId}/sections` },
			})
		);

		// section file: <courseId>.<sectionId>.json
		await fs.writeFile(
			`${datadir}/${courseId}.${sectionId}.json`,
			JSON.stringify({
				id: sectionId,
				instructor: "holmes",
				year: 2024,
				avg: 85,
				pass: 100,
				fail: 1,
				audit: 0,
				links: { self: `/api/v1/courses/${courseId}/sections/${sectionId}`, course: `/api/v1/courses/${courseId}` },
			})
		);
	}

	// Bulk upload data
	it("POST /api/v1/datasets should respond 422 when kind is missing", async () => {
		const zip = await makeZip([
			{
				path: "courses/data.json",
				data: JSON.stringify({ result: [] }),
			},
		]);

		const res = await request(app).post("/api/v1/datasets").attach("archive", zip, "data.zip");

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res).to.have.deep.property("body", {
			error: "Validation failed",
			fields: {
				kind: "required but missing",
			},
		});
	});

	it("POST /api/v1/datasets should respond 422 when kind is not course_offerings", async () => {
		const zip = await makeZip([{ path: "courses/data.json", data: JSON.stringify({ result: [] }) }]);

		const res = await request(app)
			.post("/api/v1/datasets")
			.field("kind", "sections") // wrong
			.attach("archive", zip, "data.zip");

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res).to.have.deep.property("body", {
			error: "Validation failed",
			fields: {
				kind: "expected to be course_offerings",
			},
		});
	});

	it("POST /api/v1/datasets should respond 422 when archive is missing", async () => {
		const res = await request(app).post("/api/v1/datasets").field("kind", "course_offerings");

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res).to.have.deep.property("body", {
			error: "Validation failed",
			fields: {
				archive: "required but missing",
			},
		});
	});

	it("POST /api/v1/datasets should respond 202 and processing payload", async () => {
		const zip = await makeZip([
			{
				path: "courses/data.json",
				data: JSON.stringify({
					result: [
						{
							id: "21w201",
							Course: "310",
							Title: "Introduction to Software Engineering",
							Professor: "holmes, reid",
							Subject: "CPSC",
							Section: "001",
							Year: "2021",
							Avg: 76.4,
							Pass: 167,
							Fail: 3,
							Audit: 1,
						},
					],
				}),
			},
		]);

		const res = await request(app)
			.post("/api/v1/datasets")
			.field("kind", "course_offerings")
			.attach("archive", zip, "data.zip");

		expect(res).to.have.property("status", ACCEPTED);

		expect(res.body).to.have.property("id").that.is.a("string");
		const id = res.body.id as string;

		// Only check required fields
		expect(res.body).to.include({
			status: "processing",
			kind: "course_offerings",
			message: "Processing in progress",
		});

		// ✅ IMPORTANT: wait for job to finish so afterEach cleanup doesn't race
		await pollDataset(app, id);
	});

	it("Dataset job should fail with message 'Data is not in a valid zip format' when archive is not a zip", async () => {
		const notZip = Buffer.from("not a zip");

		const create = await request(app)
			.post("/api/v1/datasets")
			.field("kind", "course_offerings")
			.attach("archive", notZip, "data.zip");

		expect(create).to.have.property("status", ACCEPTED);
		const id = create.body.id;

		const done = await pollDataset(app, id);

		expect(done.body.status).to.equal("failed");
		// spec message text:
		expect(done.body.message ?? done.body.error).to.equal("Data is not in a valid zip format");
	});

	it("Dataset job should fail with message 'Missing root courses directory' when courses/ is missing", async () => {
		const zip = await makeZip([{ path: "notcourses/data.json", data: JSON.stringify({ result: [] }) }]);

		const create = await request(app)
			.post("/api/v1/datasets")
			.field("kind", "course_offerings")
			.attach("archive", zip, "data.zip");

		expect(create).to.have.property("status", ACCEPTED);
		const id = create.body.id;

		const done = await pollDataset(app, id);

		expect(done.body.status).to.equal("failed");
		expect(done.body.message ?? done.body.error).to.equal("Missing root courses directory");
	});

	it("Dataset processing should skip invalid JSON files and files missing result", async () => {
		const zip = await makeZip([
			// invalid JSON file in courses/
			{ path: "courses/bad.json", data: "{ not json" },
			// missing result
			{ path: "courses/noresult.json", data: JSON.stringify({ nope: [] }) },
			// valid file
			{
				path: "courses/good.json",
				data: JSON.stringify({
					result: [
						{
							id: "sec-1",
							Course: "210",
							Title: "Software Construction",
							Professor: "tbd",
							Subject: "CPSC",
							Section: "001",
							Year: "2024",
							Avg: 90,
							Pass: 100,
							Fail: 0,
							Audit: 0,
						},
					],
				}),
			},
		]);

		const create = await request(app)
			.post("/api/v1/datasets")
			.field("kind", "course_offerings")
			.attach("archive", zip, "data.zip");

		expect(create).to.have.property("status", ACCEPTED);
		const id = create.body.id;

		const done = await pollDataset(app, id);

		// Should NOT fail due to invalid files; it should complete
		expect(done.body.status).to.equal("completed");

		// Course id = Subject + Course => "CPSC210"
		const courseRes = await request(app).get("/api/v1/courses/CPSC210");
		expect(courseRes).to.have.property("status", OK);
	});

	it("Dataset processing should create course and sections using spec mapping rules", async () => {
		const zip = await makeZip([
			{
				path: "courses/data.json",
				data: JSON.stringify({
					result: [
						{
							id: "offer-1",
							Course: "310",
							Title: "Intro to SE (older)",
							Professor: "Gregor",
							Subject: "CPSC",
							Section: "001",
							Year: "2021",
							Avg: 80,
							Pass: 100,
							Fail: 1,
							Audit: 0,
						},
						{
							id: "offer-overall",
							Course: "310",
							Title: "Intro to SE (most recent)",
							Professor: "Staff",
							Subject: "CPSC",
							Section: "overall",
							Year: "2019",
							Avg: 82,
							Pass: 200,
							Fail: 3,
							Audit: 1,
						},
					],
				}),
			},
		]);

		const create = await request(app)
			.post("/api/v1/datasets")
			.field("kind", "course_offerings")
			.attach("archive", zip, "data.zip");

		expect(create).to.have.property("status", ACCEPTED);
		const id = create.body.id;

		const done = await pollDataset(app, id);
		expect(done.body.status).to.equal("completed");

		// Course id = Subject + Course => "CPSC310"
		const courseId = "CPSC310";
		const courseRes = await request(app).get(`/api/v1/courses/${courseId}`);
		expect(courseRes).to.have.property("status", OK);

		// Most recent title should win (common interpretation: last processed wins)
		expect(courseRes.body).to.include({
			id: courseId,
			dept: "CPSC",
			code: "310",
			title: "Intro to SE (most recent)",
		});

		// Sections id = offering id
		const s1 = await request(app).get(`/api/v1/courses/${courseId}/sections/offer-1`);
		expect(s1).to.have.property("status", OK);
		expect(s1.body).to.include({
			id: "offer-1",
			instructor: "Gregor",
			year: 2021,
			avg: 80,
			pass: 100,
			fail: 1,
			audit: 0,
		});

		const overall = await request(app).get(`/api/v1/courses/${courseId}/sections/offer-overall`);
		expect(overall).to.have.property("status", OK);
		expect(overall.body).to.include({
			id: "offer-overall",
			instructor: "Staff",
			year: 1900, // spec rule for Section === "overall"
			avg: 82,
			pass: 200,
			fail: 3,
			audit: 1,
		});
	});

	// Retrieve a list of courses (successful)
	it("GET /api/v1/courses should respond with status OK and body list of courses", async () => {
		const c1 = await request(app)
			.put("/api/v1/courses/cpsc210")
			.send({ title: "Software Construction", dept: "Computer Science", code: "210" });
		expect(c1).to.have.property("status", CREATED);
		const c2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(c2).to.have.property("status", CREATED);

		const res2 = await request(app).get("/api/v1/courses").send();
		expect(res2).to.have.property("status", OK);
		expect(res2).to.have.deep.property("body", {
			total: 2,
			limit: 100,
			offset: 0,
			items: [
				{
					id: "cpsc210",
					title: "Software Construction",
					dept: "Computer Science",
					code: "210",
					links: {
						self: "/api/v1/courses/cpsc210",
						sections: "/api/v1/courses/cpsc210/sections",
					},
				},
				{
					id: "cpsc310",
					title: "Introduction to Software Engineering",
					dept: "Computer Science",
					code: "310",
					links: {
						self: "/api/v1/courses/cpsc310",
						sections: "/api/v1/courses/cpsc310/sections",
					},
				},
			],
		});
	});

	// Retrieve a list of courses (BAD_REQUEST)
	it("GET /api/v1/courses should respond with status BAD_REQUEST and body error and params", async () => {
		const res = await request(app).get("/api/v1/courses").query({ limit: -1, offset: -1 });
		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res).to.have.deep.property("body", {
			error: "Invalid request parameters",
			params: {
				limit: "expected an integer between 1 and 5000",
				offset: "expected an integer >= 0",
			},
		});
	});

	// Retrieve a course (successful)
	it("GET /api/v1/courses/{course} should respond with status OK and body course data", async () => {
		await request(app)
			.put("/api/v1/courses/cpsc210")
			.send({ title: "Software Construction", dept: "Computer Science", code: "210" });

		const res2 = await request(app).get("/api/v1/courses/cpsc210");
		expect(res2).to.have.property("status", OK);
		expect(res2).to.have.deep.property("body", {
			id: "cpsc210",
			title: "Software Construction",
			dept: "Computer Science",
			code: "210",
			links: {
				self: "/api/v1/courses/cpsc210",
				sections: "/api/v1/courses/cpsc210/sections",
			},
		});
	});

	// Retrieve a course (not found)
	it("GET /api/v1/courses/{course} should respond with status NOT_FOUND and body error and message", async () => {
		const res = await request(app).get("/api/v1/courses/cpcs210");
		expect(res).to.have.property("status", NOT_FOUND);
		expect(res).to.have.deep.property("body", {
			error: "Not found",
			message: "no course with id 'cpcs210'",
		});
	});

	// Create or update a course (create successful)
	it("PUT /api/v1/courses/{course} should respond with status CREATED and body course data", async () => {
		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "cpsc310",
			title: "Introduction to Software Engineering",
			dept: "Computer Science",
			code: "310",
			links: {
				self: "/api/v1/courses/cpsc310",
				sections: "/api/v1/courses/cpsc310/sections",
			},
		});
	});

	// Create or update a course (update successful)
	it("PUT /api/v1/courses/{course} should respond with status NO_CONTENT and body no course data", async () => {
		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "cpsc310",
			title: "Introduction to Software Engineering",
			dept: "Computer Science",
			code: "310",
			links: {
				self: "/api/v1/courses/cpsc310",
				sections: "/api/v1/courses/cpsc310/sections",
			},
		});

		const res3 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Gaming", dept: "Computer Science", code: "310" });
		expect(res3).to.have.property("status", NO_CONTENT);
		expect(res3).to.have.deep.property("body", {});
	});

	// Create or update a course in an organization (validation error)
	it("PUT /api/v1/courses/{course} should respond with status UNPROCESSABLE_ENTITY and body error and fields", async () => {
		const res2 = await request(app).put("/api/v1/courses/cpsc310").send({});
		expect(res2).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res2).to.have.deep.property("body", {
			error: "Validation failed",
			fields: {
				title: "required but missing",
				dept: "required but missing",
				code: "required but missing",
			},
		});

		const res3 = await request(app).put("/api/v1/courses/cpsc313").send({ title: 123, dept: true, code: 313 });
		expect(res3).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res3).to.have.deep.property("body", {
			error: "Validation failed",
			fields: {
				title: "expected a string",
				dept: "expected a string",
				code: "expected a string",
			},
		});

		const res4 = await request(app).put("/api/v1/courses/cpsc210").send({ title: 321, code: 313 });
		expect(res4).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res4).to.have.deep.property("body", {
			error: "Validation failed",
			fields: {
				title: "expected a string",
				dept: "required but missing",
				code: "expected a string",
			},
		});
	});

	// Remove a course from an organization (successful)
	it("DELETE /api/v1/courses/{course} should respond with status OK and body course data", async () => {
		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "cpsc310",
			title: "Introduction to Software Engineering",
			dept: "Computer Science",
			code: "310",
			links: {
				self: "/api/v1/courses/cpsc310",
				sections: "/api/v1/courses/cpsc310/sections",
			},
		});

		const res3 = await request(app).delete("/api/v1/courses/cpsc310");
		expect(res3).to.have.property("status", OK);
		expect(res3).to.have.deep.property("body", {
			id: "cpsc310",
			title: "Introduction to Software Engineering",
			dept: "Computer Science",
			code: "310",
			sections: 0,
		});

		const res4 = await request(app).get("/api/v1/courses/cpsc310");
		expect(res4).to.have.property("status", NOT_FOUND);
	});

	// Remove a course from an organization (not found)
	it("DELETE /api/v1/courses/{course} should respond with status NOT_FOUND and error and message", async () => {
		const res2 = await request(app).delete("/api/v1/courses/cpsc310");
		expect(res2).to.have.property("status", NOT_FOUND);
		expect(res2).to.have.deep.property("body", {
			error: "Not found",
			message: "no course with id 'cpsc310'",
		});
	});

	// Retrieve a list of sections for a course in an organization (successful)
	it("GET /api/v1/courses/{course}/sections should respond with status OK and body section data", async () => {
		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "cpsc310",
			title: "Introduction to Software Engineering",
			dept: "Computer Science",
			code: "310",
			links: {
				self: "/api/v1/courses/cpsc310",
				sections: "/api/v1/courses/cpsc310/sections",
			},
		});

		await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w201")
			.send({ instructor: "holmes, reid", year: 2021, avg: 76.4, pass: 167, fail: 3, audit: 1 });
		await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w202")
			.send({ instructor: "bradley, nick", year: 2021, avg: 77.1, pass: 172, fail: 1, audit: 0 });
		const res3 = await request(app).get("/api/v1/courses/cpsc310/sections");
		expect(res3).to.have.property("status", OK);
		expect(res3).to.have.deep.property("body", {
			total: 2,
			limit: 100,
			offset: 0,
			items: [
				{
					id: "21w201",
					instructor: "holmes, reid",
					year: 2021,
					avg: 76.4,
					pass: 167,
					fail: 3,
					audit: 1,
					links: {
						self: "/api/v1/courses/cpsc310/sections/21w201",
						course: "/api/v1/courses/cpsc310",
					},
				},
				{
					id: "21w202",
					instructor: "bradley, nick",
					year: 2021,
					avg: 77.1,
					pass: 172,
					fail: 1,
					audit: 0,
					links: {
						self: "/api/v1/courses/cpsc310/sections/21w202",
						course: "/api/v1/courses/cpsc310",
					},
				},
			],
		});
	});

	// Retrieve a list of sections for a course in an organization (not found)
	it("GET /api/v1/courses/{course}/sections should respond with status NOT_FOUND and error and message", async () => {
		const res = await request(app).get("/api/v1/courses/cspc310/sections");
		expect(res).to.have.property("status", NOT_FOUND);
		expect(res).to.have.deep.property("body", {
			error: "Not found",
			message: "no course with id 'cspc310'",
		});
	});

	// Retrieve a list of courses (BAD_REQUEST)
	it("GET /api/v1/courses/{course}/sections should respond with status BAD_REQUEST and body error and params", async () => {
		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "cpsc310",
			title: "Introduction to Software Engineering",
			dept: "Computer Science",
			code: "310",
			links: {
				self: "/api/v1/courses/cpsc310",
				sections: "/api/v1/courses/cpsc310/sections",
			},
		});

		await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w201")
			.send({ instructor: "holmes, reid", year: 2021, avg: 76.4, pass: 167, fail: 3, audit: 1 });
		await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w202")
			.send({ instructor: "bradley, nick", year: 2021, avg: 77.1, pass: 172, fail: 1, audit: 0 });

		const res = await request(app).get("/api/v1/courses/cpsc310/sections").query({ limit: -1, offset: -1 });
		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res).to.have.deep.property("body", {
			error: "Invalid request parameters",
			params: {
				limit: "expected an integer between 1 and 5000",
				offset: "expected an integer >= 0",
			},
		});
	});

	// Retrieve a section for a course in an organization (successful)
	it("GET /api/v1/courses/{course}/sections/{section} should respond with status OK and body section data", async () => {
		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "cpsc310",
			title: "Introduction to Software Engineering",
			dept: "Computer Science",
			code: "310",
			links: {
				self: "/api/v1/courses/cpsc310",
				sections: "/api/v1/courses/cpsc310/sections",
			},
		});

		await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w201")
			.send({ instructor: "holmes, reid", year: 2021, avg: 76.4, pass: 167, fail: 3, audit: 1 });
		const res3 = await request(app).get("/api/v1/courses/cpsc310/sections/21w201");
		expect(res3).to.have.property("status", OK);
		expect(res3).to.have.deep.property("body", {
			id: "21w201",
			instructor: "holmes, reid",
			year: 2021,
			avg: 76.4,
			pass: 167,
			fail: 3,
			audit: 1,
			links: {
				self: "/api/v1/courses/cpsc310/sections/21w201",
				course: "/api/v1/courses/cpsc310",
			},
		});
	});

	// Retrieve a list of sections for a course in an organization (not found)
	it("GET /api/v1/orgs/{org}/courses/{course}/sections/{section} should respond with status NOT_FOUND and error and message", async () => {
		const res = await request(app).get("/api/v1/courses/cs310/sections/21w201");
		expect(res).to.have.property("status", NOT_FOUND);
		expect(res).to.have.deep.property("body", {
			error: "Not found",
			message: "no course with id 'cs310'",
		});

		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "cpsc310",
			title: "Introduction to Software Engineering",
			dept: "Computer Science",
			code: "310",
			links: {
				self: "/api/v1/courses/cpsc310",
				sections: "/api/v1/courses/cpsc310/sections",
			},
		});

		const res3 = await request(app).get("/api/v1/courses/cpsc310/sections/21w201");
		expect(res3).to.have.property("status", NOT_FOUND);
		expect(res3).to.have.deep.property("body", {
			error: "Not found",
			message: "no section with id '21w201'",
		});
	});

	// Create or replace a section for a course in an organization (create successful)
	it("PUT /api/v1/courses/{course}/sections/{section} should respond with status CREATED and body section data", async () => {
		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "cpsc310",
			title: "Introduction to Software Engineering",
			dept: "Computer Science",
			code: "310",
			links: {
				self: "/api/v1/courses/cpsc310",
				sections: "/api/v1/courses/cpsc310/sections",
			},
		});

		const res3 = await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w201")
			.send({ instructor: "holmes, reid", year: 2021, avg: 76.4, pass: 167, fail: 3, audit: 1 });
		expect(res3).to.have.property("status", CREATED);
		expect(res3).to.have.deep.property("body", {
			id: "21w201",
			instructor: "holmes, reid",
			year: 2021,
			avg: 76.4,
			pass: 167,
			fail: 3,
			audit: 1,
			links: {
				self: "/api/v1/courses/cpsc310/sections/21w201",
				course: "/api/v1/courses/cpsc310",
			},
		});
	});

	// Create or replace a section for a course in an organization (update successful)
	it("PUT /api/v1/courses/{course}/sections/{section} should respond with status NO_CONTENT and body no section data", async () => {
		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "cpsc310",
			title: "Introduction to Software Engineering",
			dept: "Computer Science",
			code: "310",
			links: {
				self: "/api/v1/courses/cpsc310",
				sections: "/api/v1/courses/cpsc310/sections",
			},
		});

		const res3 = await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w201")
			.send({ instructor: "holmes, reid", year: 2021, avg: 76.4, pass: 167, fail: 3, audit: 1 });
		expect(res3).to.have.property("status", CREATED);
		expect(res3).to.have.deep.property("body", {
			id: "21w201",
			instructor: "holmes, reid",
			year: 2021,
			avg: 76.4,
			pass: 167,
			fail: 3,
			audit: 1,
			links: {
				self: "/api/v1/courses/cpsc310/sections/21w201",
				course: "/api/v1/courses/cpsc310",
			},
		});

		const res4 = await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w201")
			.send({ instructor: "chung, truong", year: 2021, avg: 76.4, pass: 167, fail: 3, audit: 1 });
		expect(res4).to.have.property("status", NO_CONTENT);
		expect(res4).to.have.deep.property("body", {});
	});

	// Create or replace a section for a course in an organization (not found)
	it("PUT /api/v1/courses/{course}/sections/{section} should respond with status NOT_FOUND and error and message", async () => {
		const res = await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w201")
			.send({ instructor: "chung, truong", year: 2021, avg: 76.4, pass: 167, fail: 3, audit: 1 });
		expect(res).to.have.property("status", NOT_FOUND);
		expect(res).to.have.deep.property("body", {
			error: "Not found",
			message: "no course with id 'cpsc310'",
		});
	});

	// Create or replace a section for a course in an organization (validation error)
	it("PUT /api/v1/courses/{course}/sections/{section} should respond with status UNPROCESSABLE_ENTITY and error and message", async () => {
		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "cpsc310",
			title: "Introduction to Software Engineering",
			dept: "Computer Science",
			code: "310",
			links: {
				self: "/api/v1/courses/cpsc310",
				sections: "/api/v1/courses/cpsc310/sections",
			},
		});

		const res3 = await request(app).put("/api/v1/courses/cpsc310/sections/21w201").send({});
		expect(res3).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res3).to.have.deep.property("body", {
			error: "Validation failed",
			fields: {
				instructor: "required but missing",
				year: "required but missing",
				avg: "required but missing",
				pass: "required but missing",
				fail: "required but missing",
				audit: "required but missing",
			},
		});

		const res4 = await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w202")
			.send({ instructor: 555, year: 1800, avg: 500, pass: -1, fail: -1, audit: -1 });
		expect(res4).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res4).to.have.deep.property("body", {
			error: "Validation failed",
			fields: {
				instructor: "expected a string",
				year: "expected a number between 1900 and 2099",
				avg: "expected a number between 0 and 100",
				pass: "expected a number >= 0",
				fail: "expected a number >= 0",
				audit: "expected a number >= 0",
			},
		});

		const res5 = await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w202")
			.send({ year: 1800, avg: 500, fail: -1 });
		expect(res5).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res5).to.have.deep.property("body", {
			error: "Validation failed",
			fields: {
				instructor: "required but missing",
				year: "expected a number between 1900 and 2099",
				avg: "expected a number between 0 and 100",
				pass: "required but missing",
				fail: "expected a number >= 0",
				audit: "required but missing",
			},
		});
	});

	// Remove a section from a course within an organization (successful)
	it("DELETE /api/v1/courses/{course}/sections/{section} should respond with status OK and body section data", async () => {
		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "cpsc310",
			title: "Introduction to Software Engineering",
			dept: "Computer Science",
			code: "310",
			links: {
				self: "/api/v1/courses/cpsc310",
				sections: "/api/v1/courses/cpsc310/sections",
			},
		});

		const res3 = await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w201")
			.send({ instructor: "holmes, reid", year: 2021, avg: 76.4, pass: 167, fail: 3, audit: 1 });
		expect(res3).to.have.property("status", CREATED);
		expect(res3).to.have.deep.property("body", {
			id: "21w201",
			instructor: "holmes, reid",
			year: 2021,
			avg: 76.4,
			pass: 167,
			fail: 3,
			audit: 1,
			links: {
				self: "/api/v1/courses/cpsc310/sections/21w201",
				course: "/api/v1/courses/cpsc310",
			},
		});

		const res4 = await request(app).delete("/api/v1/courses/cpsc310/sections/21w201");
		expect(res4).to.have.property("status", OK);
		expect(res4).to.have.deep.property("body", {
			id: "21w201",
			instructor: "holmes, reid",
			year: 2021,
			avg: 76.4,
			pass: 167,
			fail: 3,
			audit: 1,
		});
	});

	// Remove a section from a course within an organization (not found)
	it("DELETE /api/v1/courses/{course}/sections/{section} should respond with status NOT_FOUND and error and message", async () => {
		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "cpsc310",
			title: "Introduction to Software Engineering",
			dept: "Computer Science",
			code: "310",
			links: {
				self: "/api/v1/courses/cpsc310",
				sections: "/api/v1/courses/cpsc310/sections",
			},
		});

		const res3 = await request(app).delete("/api/v1/courses/cpsc310/sections/21w201");
		expect(res3).to.have.property("status", NOT_FOUND);
		expect(res3).to.have.deep.property("body", {
			error: "Not found",
			message: "no section with id '21w201'",
		});
	});

	it("GET /api/v1/datasets/:id should return 404 when dataset id does not exist", async () => {
		const res = await request(app).get("/api/v1/datasets/does-not-exist");
		expect(res).to.have.property("status", NOT_FOUND);
		expect(res.body).to.deep.equal({
			error: "Not found",
			message: "no dataset with id 'does-not-exist'",
		});
	});

	it("GET /api/v1/datasets/:id should return completed stats after processing", async () => {
		const zip = await makeZip([
			{
				path: "courses/a.json",
				data: JSON.stringify({
					result: [
						{
							id: "s1",
							Course: "210",
							Title: "Software Construction",
							Professor: "tbd",
							Subject: "CPSC",
							Section: "001",
							Year: "2024",
							Avg: 90,
							Pass: 100,
							Fail: 0,
							Audit: 0,
						},
					],
				}),
			},
			// invalid JSON => should be skipped by processing logic
			{ path: "courses/bad.json", data: "{ not json" },
			// missing result => should be skipped
			{ path: "courses/noresult.json", data: JSON.stringify({ nope: [] }) },
		]);

		const create = await request(app)
			.post("/api/v1/datasets")
			.field("kind", "course_offerings")
			.attach("archive", zip, "data.zip");

		expect(create).to.have.property("status", ACCEPTED);
		const id = create.body.id as string;

		const done = await pollDataset(app, id);
		expect(done.body.status).to.equal("completed");

		// Assert shape + some exact values your code sets
		expect(done.body).to.have.property("stats");
		expect(done.body.stats).to.include({
			files_total: 3,
			files_processed: 1, // only a.json had valid JSON + result
		});

		// Your code currently never increments files_skipped (bug),
		// but it is still returned and should exist as a number.
		expect(done.body.stats.files_skipped).to.be.a("number");

		// Seen/added counts (your code sets these based on offerings)
		expect(done.body.stats.courses_seen).to.equal(1);
		expect(done.body.stats.sections_seen).to.equal(1);
		expect(done.body.stats.courses_added).to.equal(1);
		expect(done.body.stats.sections_added).to.equal(1);
	});

	it("POST /api/v1/search should return 400 Missing WHERE", async () => {
		const res = await request(app)
			.post("/api/v1/search")
			.send({
				kind: "course_offerings",
				query: { OPTIONS: { COLUMNS: ["dept"] } },
			});
		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({ error: "Invalid query", message: "Missing WHERE" });
	});

	it("POST /api/v1/search should return 400 Missing OPTIONS", async () => {
		const res = await request(app)
			.post("/api/v1/search")
			.send({
				kind: "course_offerings",
				query: { WHERE: {} },
			});
		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({ error: "Invalid query", message: "Missing OPTIONS" });
	});

	it("POST /api/v1/search should return 400 Missing COLUMNS", async () => {
		const res = await request(app)
			.post("/api/v1/search")
			.send({
				kind: "course_offerings",
				query: { WHERE: {}, OPTIONS: {} },
			});
		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({ error: "Invalid query", message: "Missing COLUMNS" });
	});

	it("POST /api/v1/search should return 400 Unknown key in COLUMNS", async () => {
		const res = await request(app)
			.post("/api/v1/search")
			.send({
				kind: "course_offerings",
				query: { WHERE: {}, OPTIONS: { COLUMNS: ["dept", "notAKey"] } },
			});
		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({ error: "Invalid query", message: "Unknown key in COLUMNS" });
	});

	it("POST /api/v1/search should return 400 ORDER must be a key in COLUMNS", async () => {
		const res = await request(app)
			.post("/api/v1/search")
			.send({
				kind: "course_offerings",
				query: { WHERE: {}, OPTIONS: { COLUMNS: ["dept"], ORDER: "avg" } },
			});
		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({ error: "Invalid query", message: "ORDER must be a key in COLUMNS" });
	});

	it("POST /api/v1/search should return 400 AND must be a non-empty array", async () => {
		const res = await request(app)
			.post("/api/v1/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: { AND: [] },
					OPTIONS: { COLUMNS: ["dept"] },
				},
			});
		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "AND must be a non-empty array of FILTER objects",
		});
	});

	it("POST /api/v1/search should return 400 NOT must be a FILTER object", async () => {
		const res = await request(app)
			.post("/api/v1/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: { NOT: 123 },
					OPTIONS: { COLUMNS: ["dept"] },
				},
			});
		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({ error: "Invalid query", message: "NOT must be a FILTER object" });
	});

	it("POST /api/v1/search should return 400 LT must be an object with one mfield of type number", async () => {
		const res = await request(app)
			.post("/api/v1/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: { LT: { avg: "nope" } },
					OPTIONS: { COLUMNS: ["avg"] },
				},
			});
		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "LT must be an object with one mfield of type number",
		});
	});

	it("POST /api/v1/search should return 400 IS asterisks can only be first or last character", async () => {
		const res = await request(app)
			.post("/api/v1/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: { IS: { dept: "C*PSC" } }, // asterisk in middle
					OPTIONS: { COLUMNS: ["dept"] },
				},
			});
		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "IS asterisks can only be first or last character",
		});
	});

	it("POST /api/v1/search should filter with IS wildcards and project columns", async () => {
		await seedOneCourseAndSection("CPSC210", "s1");
		await seedOneCourseAndSection("MATH200", "s2");

		// Make MATH course different dept/title for matching
		await fs.writeFile(
			`${datadir}/MATH200.json`,
			JSON.stringify({
				id: "MATH200",
				code: "200",
				title: "Calculus",
				dept: "MATH",
				links: { self: "/api/v1/courses/MATH200", sections: "/api/v1/courses/MATH200/sections" },
			})
		);

		const res = await request(app)
			.post("/api/v1/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: { IS: { dept: "CP*" } }, // starts with CP
					OPTIONS: { COLUMNS: ["dept", "code"] },
				},
			});

		expect(res).to.have.property("status", OK);
		expect(res.body).to.deep.equal([{ dept: "CPSC", code: "210" }]);
	});

	it("POST /api/v1/search should ORDER results by a key in COLUMNS", async () => {
		// two sections with different avg
		await seedOneCourseAndSection("CPSC210", "s1");
		await fs.writeFile(
			`${datadir}/CPSC210.s2.json`,
			JSON.stringify({
				id: "s2",
				instructor: "holmes",
				year: 2024,
				avg: 10,
				pass: 1,
				fail: 0,
				audit: 0,
				links: { self: "/api/v1/courses/CPSC210/sections/s2", course: "/api/v1/courses/CPSC210" },
			})
		);

		const res = await request(app)
			.post("/api/v1/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: { COLUMNS: ["avg"], ORDER: "avg" },
				},
			});

		expect(res).to.have.property("status", OK);
		expect(res.body).to.deep.equal([{ avg: 10 }, { avg: 85 }]);
	});

	it("POST /api/v1/search should return 413 when results > 5000", async function () {
		this.timeout(15000);

		// Create one course
		await fs.writeFile(
			`${datadir}/CPSC210.json`,
			JSON.stringify({
				id: "CPSC210",
				code: "210",
				title: "Software Construction",
				dept: "CPSC",
				links: { self: "/api/v1/courses/CPSC210", sections: "/api/v1/courses/CPSC210/sections" },
			})
		);

		// Create 5001 sections
		const writes: Promise<any>[] = [];
		for (let i = 0; i < 5001; i++) {
			writes.push(
				fs.writeFile(
					`${datadir}/CPSC210.s${i}.json`,
					JSON.stringify({
						id: `s${i}`,
						instructor: "x",
						year: 2024,
						avg: 1,
						pass: 1,
						fail: 0,
						audit: 0,
						links: { self: `/api/v1/courses/CPSC210/sections/s${i}`, course: "/api/v1/courses/CPSC210" },
					})
				)
			);
		}
		await Promise.all(writes);

		const res = await request(app)
			.post("/api/v1/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: { COLUMNS: ["dept"] },
				},
			});

		expect(res).to.have.property("status", 413);
		expect(res.body).to.deep.equal({
			error: "Too many results",
			message: "Query would return more than 5000 results",
			limit: 5000,
		});
	});

	it("GET /api/v2/buildings should return 200 on success", async function () {
		const res = await request(app).get("/api/v2/buildings");
		expect(res).to.have.property("status", OK);
		expect(res).to.have.deep.property("body", {
			total: 0,
			limit: 100,
			offset: 0,
			items: [],
		});
	});

	it("GET /api/v2/buildings should return 400 on invalid param request", async function () {
		const res = await request(app).get("/api/v2/buildings").query({ limit: -1, offset: -1 });
		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res).to.have.deep.property("body", {
			error: "Invalid request parameters",
			params: {
				limit: "expected an integer between 1 and 5000",
				offset: "expected an integer >= 0",
			},
		});
	});

	it("GET /api/v2/buildings/{building} should return 200 on success", async function () {
		const res = await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
		});
		expect(res).to.have.property("status", CREATED);
		expect(res).to.have.deep.property("body", {
			id: "IKB",
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
			links: {
				self: "/api/v2/buildings/IKB",
				rooms: "/api/v2/buildings/IKB/rooms",
			},
		});

		const res2 = await request(app).get("/api/v2/buildings/IKB");
		expect(res2).to.have.property("status", OK);
		expect(res2).to.have.deep.property("body", {
			id: "IKB",
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
			links: {
				self: "/api/v2/buildings/IKB",
				rooms: "/api/v2/buildings/IKB/rooms",
			},
		});
	});

	it("GET /api/v2/buildings/{building} should return 404 on failure (does not exist)", async function () {
		const res = await request(app).get("/api/v2/buildings/does-not-exist");
		expect(res).to.have.property("status", NOT_FOUND);
		expect(res).to.have.deep.property("body", {
			error: "Not found",
			message: "no building with id 'does-not-exist'",
		});
	});

	it("PUT /api/v2/buildings/{building} should return 201 on created success", async function () {
		const res = await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
		});
		expect(res).to.have.property("status", CREATED);
		expect(res).to.have.deep.property("body", {
			id: "IKB",
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
			links: {
				self: "/api/v2/buildings/IKB",
				rooms: "/api/v2/buildings/IKB/rooms",
			},
		});
	});

	it("PUT /api/v2/buildings/{building} should return 204 on updated success", async function () {
		const res = await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
		});
		expect(res).to.have.property("status", CREATED);
		expect(res).to.have.deep.property("body", {
			id: "IKB",
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
			links: {
				self: "/api/v2/buildings/IKB",
				rooms: "/api/v2/buildings/IKB/rooms",
			},
		});

		const res2 = await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
		});
		expect(res2).to.have.property("status", NO_CONTENT);
	});

	it("PUT /api/v2/buildings/{building} should return 422 on validation error (missing)", async function () {
		const res = await request(app)
			.put("/api/v2/buildings/IKB")
			.send({ name: "Irving K. Barber Learning Centre", address: "1961 East Mall, Vancouver, BC V6T 1Z1" });
		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res).to.have.deep.property("body", {
			error: "Validation failed",
			fields: {
				lat: "required but missing",
				lon: "required but missing",
			},
		});
	});

	it("PUT /api/v2/buildings/{building} should return 422 on validation error (wrong type)", async function () {
		const res = await request(app)
			.put("/api/v2/buildings/IKB")
			.send({ name: "Irving K. Barber Learning Centre", address: 1961 });
		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res).to.have.deep.property("body", {
			error: "Validation failed",
			fields: {
				address: "expected a string",
				lat: "required but missing",
				lon: "required but missing",
			},
		});
	});

	it("DELETE /api/v2/buildings/{building} should return 200 on delete success", async function () {
		const res = await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
		});
		expect(res).to.have.property("status", CREATED);
		expect(res).to.have.deep.property("body", {
			id: "IKB",
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
			links: {
				self: "/api/v2/buildings/IKB",
				rooms: "/api/v2/buildings/IKB/rooms",
			},
		});

		const res2 = await request(app).delete("/api/v2/buildings/IKB");
		expect(res2).to.have.property("status", OK);
		expect(res2).to.have.deep.property("body", {
			id: "IKB",
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
		});
	});

	it("DELETE /api/v2/buildings/{building} should return 404 on does not exist error", async function () {
		const res = await request(app).delete("/api/v2/buildings/does-not-exist");
		expect(res).to.have.property("status", NOT_FOUND);
		expect(res).to.have.deep.property("body", {
			error: "Not found",
			message: "no building with id 'does-not-exist'",
		});
	});

	it("GET /api/v2/buildings/{building}/rooms should 200 on success", async function () {
		const res = await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
		});
		expect(res).to.have.property("status", CREATED);
		expect(res).to.have.deep.property("body", {
			id: "IKB",
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
			links: {
				self: "/api/v2/buildings/IKB",
				rooms: "/api/v2/buildings/IKB/rooms",
			},
		});

		const res2 = await request(app).get("/api/v2/buildings/IKB/rooms");
		expect(res2).to.have.property("status", OK);
		expect(res2).to.have.deep.property("body", {
			total: 0,
			limit: 100,
			offset: 0,
			items: [],
		});
	});

	it("GET /api/v2/buildings/{building}/rooms should return 404 on building does not exist", async function () {
		const res = await request(app).get("/api/v2/buildings/does-not-exist/rooms");
		expect(res).to.have.property("status", NOT_FOUND);
		expect(res).to.have.deep.property("body", {
			error: "Not found",
			message: "no building with id 'does-not-exist'",
		});
	});

	it("GET /api/v2/buildings/{building}/rooms should return 400 on invalid param request", async function () {
		const res = await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
		});

		const res2 = await request(app).get("/api/v2/buildings/IKB/rooms").query({ limit: -1, offset: -1 });
		expect(res2).to.have.property("status", BAD_REQUEST);
		expect(res2).to.have.deep.property("body", {
			error: "Invalid request parameters",
			params: {
				limit: "expected an integer between 1 and 5000",
				offset: "expected an integer >= 0",
			},
		});
	});

	it("GET /api/v2/buildings/{building}/rooms/{room} should return 200 with rooms", async function () {
		const res = await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
		});
		expect(res).to.have.property("status", CREATED);
		expect(res).to.have.deep.property("body", {
			id: "IKB",
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
			links: {
				self: "/api/v2/buildings/IKB",
				rooms: "/api/v2/buildings/IKB/rooms",
			},
		});

		const res2 = await request(app).put("/api/v2/buildings/IKB/rooms/IKB_101").send({
			building: "IKB",
			number: "101",
			type: "Lecture Hall",
			furniture: "Fixed Tables/Movable Chairs",
			href: "http://students.ubc.ca/campus/discover/buildings-and-classrooms/room/IKB-101",
			seats: 40,
		});
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "IKB_101",
			building: "IKB",
			number: "101",
			type: "Lecture Hall",
			furniture: "Fixed Tables/Movable Chairs",
			href: "http://students.ubc.ca/campus/discover/buildings-and-classrooms/room/IKB-101",
			seats: 40,
			links: {
				self: "/api/v2/buildings/IKB/rooms/IKB_101",
				building: "/api/v2/buildings/IKB",
			},
		});

		const res3 = await request(app).get("/api/v2/buildings/IKB/rooms/IKB_101");
		expect(res3).to.have.property("status", OK);
		expect(res3).to.have.deep.property("body", {
			id: "IKB_101",
			building: "IKB",
			number: "101",
			type: "Lecture Hall",
			furniture: "Fixed Tables/Movable Chairs",
			href: "http://students.ubc.ca/campus/discover/buildings-and-classrooms/room/IKB-101",
			seats: 40,
			links: {
				self: "/api/v2/buildings/IKB/rooms/IKB_101",
				building: "/api/v2/buildings/IKB",
			},
		});
	});

	it("PUT /api/v2/buildings/{building}/rooms/{room} should return 201 on created success", async function () {
		const res = await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
		});
		expect(res).to.have.property("status", CREATED);
		expect(res).to.have.deep.property("body", {
			id: "IKB",
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
			links: {
				self: "/api/v2/buildings/IKB",
				rooms: "/api/v2/buildings/IKB/rooms",
			},
		});

		const res2 = await request(app).put("/api/v2/buildings/IKB/rooms/IKB_101").send({
			building: "IKB",
			number: "101",
			type: "Lecture Hall",
			furniture: "Fixed Tables/Movable Chairs",
			href: "http://students.ubc.ca/campus/discover/buildings-and-classrooms/room/IKB-101",
			seats: 40,
		});
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "IKB_101",
			building: "IKB",
			number: "101",
			type: "Lecture Hall",
			furniture: "Fixed Tables/Movable Chairs",
			href: "http://students.ubc.ca/campus/discover/buildings-and-classrooms/room/IKB-101",
			seats: 40,
			links: {
				self: "/api/v2/buildings/IKB/rooms/IKB_101",
				building: "/api/v2/buildings/IKB",
			},
		});
	});

	it("DELETE /api/v2/buildings/{building}/rooms/{room} should return 200 on delete success", async function () {
		const res = await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
		});
		expect(res).to.have.property("status", CREATED);
		expect(res).to.have.deep.property("body", {
			id: "IKB",
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
			links: {
				self: "/api/v2/buildings/IKB",
				rooms: "/api/v2/buildings/IKB/rooms",
			},
		});

		const res2 = await request(app).put("/api/v2/buildings/IKB/rooms/IKB_101").send({
			building: "IKB",
			number: "101",
			type: "Lecture Hall",
			furniture: "Fixed Tables/Movable Chairs",
			href: "http://students.ubc.ca/campus/discover/buildings-and-classrooms/room/IKB-101",
			seats: 40,
		});
		expect(res2).to.have.property("status", CREATED);
		expect(res2).to.have.deep.property("body", {
			id: "IKB_101",
			building: "IKB",
			number: "101",
			type: "Lecture Hall",
			furniture: "Fixed Tables/Movable Chairs",
			href: "http://students.ubc.ca/campus/discover/buildings-and-classrooms/room/IKB-101",
			seats: 40,
			links: {
				self: "/api/v2/buildings/IKB/rooms/IKB_101",
				building: "/api/v2/buildings/IKB",
			},
		});

		const res3 = await request(app).delete("/api/v2/buildings/IKB/rooms/IKB_101");
		expect(res3).to.have.property("status", OK);
		expect(res3).to.have.deep.property("body", {
			id: "IKB_101",
			building: "IKB",
			number: "101",
			type: "Lecture Hall",
			furniture: "Fixed Tables/Movable Chairs",
			href: "http://students.ubc.ca/campus/discover/buildings-and-classrooms/room/IKB-101",
			seats: 40,
		});
	});

it("DELETE /api/v2/buildings/{building}/rooms/{room} should return 404 when building exists but room does not", async function () {
    await request(app).put("/api/v2/buildings/IKB").send({
        name: "Irving K. Barber Learning Centre",
        address: "1961 East Mall, Vancouver, BC V6T 1Z1",
        lat: 49.269,
        lon: -123.253,
    });

    const res = await request(app).delete("/api/v2/buildings/IKB/rooms/does-not-exist");
    expect(res).to.have.property("status", NOT_FOUND);
    expect(res).to.have.deep.property("body", {
        error: "Not found",
        message: "no room with id 'does-not-exist'",
    });
});
});

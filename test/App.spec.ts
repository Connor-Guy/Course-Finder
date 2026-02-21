import * as fs from "node:fs/promises";
import { expect } from "chai";
import request = require("supertest");
import { StatusCodes } from "http-status-codes";
import { Application, createApp } from "../src/App";
import JSZip from "jszip";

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

	// Bulk upload data
	it("POST /api/v1/datasets should bulk upload course_offerings zip and create course + sections", async () => {
		// Build a zip archive (your code reads ALL files, does not require courses/ folder)
		const zip = new JSZip();
		zip.file(
			"courses/data.json",
			JSON.stringify({
				result: [
					{
						Subject: "CPSC",
						Course: "310",
						Title: "Intro to SE",
						Professor: "holmes, reid",
						Year: "2021",
						Session: "w",
						Section: "201",
						Avg: 76.4,
						Pass: 167,
						Fail: 3,
						Audit: 1,
					},
					{
						Subject: "CPSC",
						Course: "310",
						Title: "Intro to SE (updated title)",
						Professor: "bradley, nick",
						Year: "2021",
						Session: "w",
						Section: "202",
						Avg: 77.1,
						Pass: 172,
						Fail: 1,
						Audit: 0,
					},
				],
			})
		);

		const archive = await zip.generateAsync({ type: "nodebuffer" });

		// Upload dataset (multipart)
		const up = await request(app)
			.post("/api/v1/datasets")
			.field("kind", "course_offerings")
			.attach("archive", archive, "courses.zip");

		// Your code returns 200 (not 202) and this body shape
		expect(up).to.have.property("status", OK);
		expect(up.body).to.have.property("status", "processing");
		expect(up.body).to.have.property("id").that.is.a("string");
		expect(up.body).to.have.nested.property("links.self");

		const id = up.body.id as string;

		// Poll dataset status until completed/failed
		let st = await request(app).get(`/api/v1/datasets/${id}`);
		expect(st).to.have.property("status", OK);

		for (let i = 0; i < 60 && st.body.status === "processing"; i++) {
			await new Promise((r) => setTimeout(r, 25));
			st = await request(app).get(`/api/v1/datasets/${id}`);
			expect(st).to.have.property("status", OK);
		}

		expect(st.body.status).to.not.equal("processing");
		if (st.body.status === "failed") {
			expect.fail(`dataset processing failed: ${st.body.error}`);
		}
		expect(st.body.status).to.equal("completed");

		// Your code normalizes course id to lowercase "cpsc310"
		const courseRes = await request(app).get("/api/v1/courses/cpsc310");
		expect(courseRes).to.have.property("status", OK);

		// Title should be from the "most recent" row you processed (your loop overwrites)
		expect(courseRes.body).to.deep.equal({
			id: "cpsc310",
			title: "Intro to SE (updated title)",
			dept: "CPSC",
			code: "310",
			links: {
				self: "/api/v1/courses/cpsc310",
				sections: "/api/v1/courses/cpsc310/sections",
			},
		});

		// Sections: your code creates section id = yy + session + section => "21w201", "21w202"
		const sectionsRes = await request(app).get("/api/v1/courses/cpsc310/sections");
		expect(sectionsRes).to.have.property("status", OK);

		expect(sectionsRes.body).to.have.property("total", 2);
		expect(sectionsRes.body.items).to.be.an("array");

		const ids = sectionsRes.body.items.map((s: any) => s.id);
		expect(ids).to.deep.equal(["21w201", "21w202"]);

		const s201 = sectionsRes.body.items.find((s: any) => s.id === "21w201");
		expect(s201).to.deep.equal({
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

	// Retrieve a list of courses (successful)
	it("GET /api/v1/courses should respond with status OK and body list of courses in an org", async () => {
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
});

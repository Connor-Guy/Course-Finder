import fs from "fs/promises";
import { expect } from "chai";
import request from "supertest";
import { StatusCodes } from "http-status-codes";
import { Application, createApp } from "../src/App";

const {
	OK, // 200
	// Other common codes are:
	CREATED, // 201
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
		const res = await request(app).get("/api/v1/courses");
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
});

import * as fs from "node:fs/promises";
import { expect } from "chai";
import request from "supertest";
import { StatusCodes } from "http-status-codes";
import { Application, createApp } from "../src/App";
import JSZip from "jszip";

const { OK, CREATED, ACCEPTED, NO_CONTENT, BAD_REQUEST, NOT_FOUND, UNPROCESSABLE_ENTITY } = StatusCodes;

const datadir = "./data" as const;

function isCourseFile(file: string): boolean {
	return (
		file.endsWith(".json") &&
		!file.endsWith(".building.json") &&
		!file.endsWith(".room.json") &&
		file !== "datasets.json" &&
		file.split(".").length === 2
	);
}

function isSectionFile(file: string): boolean {
	return (
		file.endsWith(".json") &&
		!file.endsWith(".building.json") &&
		!file.endsWith(".room.json") &&
		file !== "datasets.json" &&
		file.split(".").length === 3
	);
}

function isBuildingFile(file: string): boolean {
	return file.endsWith(".building.json");
}

function isRoomFile(file: string): boolean {
	return file.endsWith(".room.json");
}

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
		const deadline = Date.now() + 5000;
		let res: request.Response | undefined;

		while (Date.now() < deadline) {
			res = await request(app).get(`/api/v1/datasets/${id}`);

			if (res.status === NOT_FOUND) {
				await new Promise((r) => setTimeout(r, 50));
				continue;
			}

			expect(res).to.have.property("status", OK);

			if (res.body.status === "processing") {
				await new Promise((r) => setTimeout(r, 50));
				continue;
			}

			return res;
		}

		if (res) {
			throw new Error(`pollDataset timed out. Last status=${res.status}, body=${JSON.stringify(res.body)}`);
		}
		throw new Error("pollDataset timed out before any response was received");
	}

	async function makeValidCourseZip(): Promise<Buffer> {
		const zip = new JSZip();

		zip.file(
			"courses/test.json",
			JSON.stringify({
				result: [
					{
						id: "12345",
						Course: "310",
						Title: "Software Engineering",
						Professor: "Gregor",
						Subject: "CPSC",
						Section: "001",
						Year: "2024",
						Avg: 85,
						Pass: 100,
						Fail: 2,
						Audit: 1,
					},
				],
			})
		);

		return zip.generateAsync({ type: "nodebuffer" });
	}

	async function makeInvalidZipBuffer(): Promise<Buffer> {
		return Buffer.from("this is not a zip file", "utf8");
	}

	async function waitForDatasetCompletion(id: string, version: "v1" | "v2" = "v2"): Promise<any> {
		const deadline = Date.now() + 10000;
		let res: any;

		while (Date.now() < deadline) {
			res = await request(app).get(`/api/${version}/datasets/${id}`);

			if (res.status === NOT_FOUND) {
				await new Promise((resolve) => setTimeout(resolve, 50));
				continue;
			}

			expect(res).to.have.property("status", OK);

			if (res.body.status === "processing") {
				await new Promise((resolve) => setTimeout(resolve, 50));
				continue;
			}

			return res.body;
		}

		if (res) {
			throw new Error(
				`waitForDatasetCompletion timed out. Last status=${res.status}, body=${JSON.stringify(res.body)}`
			);
		}
		throw new Error("waitForDatasetCompletion timed out before any response was received");
	}

	async function seedOneCourseAndSection(courseId = "CPSC210", sectionId = "s1") {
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

	async function seedBuilding(buildingID: string, name: string, address: string, lat: number, lon: number) {
		const res = await request(app).put(`/api/v2/buildings/${buildingID}`).send({
			name,
			address,
			lat,
			lon,
		});
		expect(res).to.have.property("status", CREATED);
	}

	async function seedRoom(
		buildingID: string,
		roomID: string,
		number: string,
		seats: number,
		type = "Lecture Hall",
		furniture = "Movable Chairs",
		href = `http://example.com/${buildingID}/${roomID}`
	) {
		const res = await request(app).put(`/api/v2/buildings/${buildingID}/rooms/${roomID}`).send({
			building: buildingID,
			number,
			type,
			furniture,
			href,
			seats,
		});
		expect(res).to.have.property("status", CREATED);
	}

	async function seedCourse(courseID: string, title: string, dept: string, code: string) {
		const res = await request(app).put(`/api/v1/courses/${courseID}`).send({
			title,
			dept,
			code,
		});
		expect(res).to.have.property("status", CREATED);
	}

	async function seedSection(
		courseID: string,
		sectionID: string,
		instructor: string,
		year: number,
		avg: number,
		pass = 100,
		fail = 0,
		audit = 0
	) {
		const res = await request(app).put(`/api/v1/courses/${courseID}/sections/${sectionID}`).send({
			instructor,
			year,
			avg,
			pass,
			fail,
			audit,
		});
		expect(res).to.have.property("status", CREATED);
	}

	it("POST /api/v1/datasets should respond 422 when kind is missing", async () => {
		const zip = await makeZip([{ path: "courses/data.json", data: JSON.stringify({ result: [] }) }]);

		const res = await request(app).post("/api/v1/datasets").attach("archive", zip, "data.zip");

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res).to.have.deep.property("body", {
			error: "Validation failed",
			fields: {
				kind: "required but missing",
			},
		});
	});

	it("POST /api/v1/datasets should respond 422 when kind is invalid", async () => {
		const zip = await makeZip([{ path: "courses/data.json", data: JSON.stringify({ result: [] }) }]);

		const res = await request(app)
			.post("/api/v1/datasets")
			.field("kind", "sections")
			.attach("archive", zip, "data.zip");

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res).to.have.deep.property("body", {
			error: "Validation failed",
			fields: {
				kind: "expected to be course_offerings or facilities",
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
		expect(res.headers.location).to.equal(`/api/v1/datasets/${encodeURIComponent(id)}`);

		expect(res.body).to.include({
			status: "processing",
			kind: "course_offerings",
			message: "Dataset accepted for processing",
		});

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
			{ path: "courses/bad.json", data: "{ not json" },
			{ path: "courses/noresult.json", data: JSON.stringify({ nope: [] }) },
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

		expect(done.body.status).to.equal("completed");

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

		const courseId = "CPSC310";
		const courseRes = await request(app).get(`/api/v1/courses/${courseId}`);
		expect(courseRes).to.have.property("status", OK);
		expect(courseRes.body).to.include({
			id: courseId,
			dept: "CPSC",
			code: "310",
			title: "Intro to SE (most recent)",
		});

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
			year: 1900,
			avg: 82,
			pass: 200,
			fail: 3,
			audit: 1,
		});
	});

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

	it("GET /api/v1/courses/{course} should respond with status NOT_FOUND and body error and message", async () => {
		const res = await request(app).get("/api/v1/courses/cpcs210");
		expect(res).to.have.property("status", NOT_FOUND);
		expect(res).to.have.deep.property("body", {
			error: "Not found",
			message: "no course with id 'cpcs210'",
		});
	});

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

	it("PUT /api/v1/courses/{course} should respond with status NO_CONTENT and body no course data", async () => {
		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);

		const res3 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Gaming", dept: "Computer Science", code: "310" });
		expect(res3).to.have.property("status", NO_CONTENT);
		expect(res3).to.have.deep.property("body", {});
	});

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

	it("DELETE /api/v1/courses/{course} should respond with status OK and body course data", async () => {
		const res2 = await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });
		expect(res2).to.have.property("status", CREATED);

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

	it("DELETE /api/v1/courses/{course} should respond with status NOT_FOUND and error and message", async () => {
		const res2 = await request(app).delete("/api/v1/courses/cpsc310");
		expect(res2).to.have.property("status", NOT_FOUND);
		expect(res2).to.have.deep.property("body", {
			error: "Not found",
			message: "no course with id 'cpsc310'",
		});
	});

	it("GET /api/v1/courses/{course}/sections should respond with status OK and body section data", async () => {
		await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });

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

	it("GET /api/v1/courses/{course}/sections should respond with status NOT_FOUND and error and message", async () => {
		const res = await request(app).get("/api/v1/courses/cspc310/sections");
		expect(res).to.have.property("status", NOT_FOUND);
		expect(res).to.have.deep.property("body", {
			error: "Not found",
			message: "no course with id 'cspc310'",
		});
	});

	it("GET /api/v1/courses/{course}/sections should respond with status BAD_REQUEST and body error and params", async () => {
		await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });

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

	it("GET /api/v1/courses/{course}/sections/{section} should respond with status OK and body section data", async () => {
		await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });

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

	it("GET /api/v1/orgs/{org}/courses/{course}/sections/{section} should respond with status NOT_FOUND and error and message", async () => {
		const res = await request(app).get("/api/v1/courses/cs310/sections/21w201");
		expect(res).to.have.property("status", NOT_FOUND);
		expect(res).to.have.deep.property("body", {
			error: "Not found",
			message: "no course with id 'cs310'",
		});

		await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });

		const res3 = await request(app).get("/api/v1/courses/cpsc310/sections/21w201");
		expect(res3).to.have.property("status", NOT_FOUND);
		expect(res3).to.have.deep.property("body", {
			error: "Not found",
			message: "no section with id '21w201'",
		});
	});

	it("PUT /api/v1/courses/{course}/sections/{section} should respond with status CREATED and body section data", async () => {
		await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });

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

	it("PUT /api/v1/courses/{course}/sections/{section} should respond with status NO_CONTENT and body no section data", async () => {
		await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });

		await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w201")
			.send({ instructor: "holmes, reid", year: 2021, avg: 76.4, pass: 167, fail: 3, audit: 1 });

		const res4 = await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w201")
			.send({ instructor: "chung, truong", year: 2021, avg: 76.4, pass: 167, fail: 3, audit: 1 });
		expect(res4).to.have.property("status", NO_CONTENT);
		expect(res4).to.have.deep.property("body", {});
	});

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

	it("PUT /api/v1/courses/{course}/sections/{section} should respond with status UNPROCESSABLE_ENTITY and error and message", async () => {
		await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });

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

	it("DELETE /api/v1/courses/{course}/sections/{section} should respond with status OK and body section data", async () => {
		await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });

		await request(app)
			.put("/api/v1/courses/cpsc310/sections/21w201")
			.send({ instructor: "holmes, reid", year: 2021, avg: 76.4, pass: 167, fail: 3, audit: 1 });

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

	it("DELETE /api/v1/courses/{course}/sections/{section} should respond with status NOT_FOUND and error and message", async () => {
		await request(app)
			.put("/api/v1/courses/cpsc310")
			.send({ title: "Introduction to Software Engineering", dept: "Computer Science", code: "310" });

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
			{ path: "courses/bad.json", data: "{ not json" },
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

		expect(done.body).to.have.property("stats");
		expect(done.body.stats).to.include({
			files_total: 3,
			files_processed: 1,
		});
		expect(done.body.stats.files_skipped).to.be.a("number");
		expect(done.body.stats.courses_seen).to.equal(1);
		expect(done.body.stats.sections_seen).to.equal(1);
		expect(done.body.stats.courses_added).to.equal(1);
		expect(done.body.stats.sections_added).to.equal(1);
		expect(done.body.stats).to.not.have.property("buildings_total");
		expect(done.body.stats).to.not.have.property("rooms_added");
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
					WHERE: { IS: { dept: "C*PSC" } },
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
					WHERE: { IS: { dept: "CP*" } },
					OPTIONS: { COLUMNS: ["dept", "code"] },
				},
			});

		expect(res).to.have.property("status", OK);
		expect(res.body).to.deep.equal([{ dept: "CPSC", code: "210" }]);
	});

	it("POST /api/v1/search should ORDER results by a key in COLUMNS", async () => {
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
		await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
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
		await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
		});

		const res2 = await request(app).delete("/api/v2/buildings/IKB");
		expect(res2).to.have.property("status", OK);
		expect(res2).to.have.deep.property("body", {
			id: "IKB",
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
			rooms: 0,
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
		await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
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
		await request(app).put("/api/v2/buildings/IKB").send({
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
		await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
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
		await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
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
		await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: 49.269,
			lon: -123.253,
		});

		await request(app).put("/api/v2/buildings/IKB/rooms/IKB_101").send({
			building: "IKB",
			number: "101",
			type: "Lecture Hall",
			furniture: "Fixed Tables/Movable Chairs",
			href: "http://students.ubc.ca/campus/discover/buildings-and-classrooms/room/IKB-101",
			seats: 40,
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

	it("POST /api/v2/search should return 422 when kind is missing", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				query: {
					WHERE: {},
					OPTIONS: {
						COLUMNS: ["building", "number", "seats"],
					},
				},
			});

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res.body).to.deep.equal({
			error: "Validation failed",
			fields: {
				kind: "required but missing",
			},
		});
	});

	it("POST /api/v2/search should query facilities rows with filtering and multi-key ORDER", async () => {
		await seedBuilding(
			"IKB",
			"Irving K. Barber Learning Centre",
			"1961 East Mall, Vancouver, BC V6T 1Z1",
			49.269,
			-123.253
		);
		await seedBuilding(
			"DMP",
			"Hugh Dempster Pavilion",
			"6245 Agronomy Road, Vancouver, BC V6T 1Z4",
			49.26125,
			-123.24807
		);

		await seedRoom("IKB", "IKB_101", "101", 40);
		await seedRoom("IKB", "IKB_102", "102", 20);
		await seedRoom("DMP", "DMP_110", "110", 30);

		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: { GT: { seats: 25 } },
					OPTIONS: {
						COLUMNS: ["building", "number", "seats"],
						ORDER: {
							dir: "UP",
							keys: ["seats", "building", "number"],
						},
					},
				},
			});

		expect(res).to.have.property("status", OK);
		expect(res.body).to.deep.equal([
			{ building: "DMP", number: "110", seats: 30 },
			{ building: "IKB", number: "101", seats: 40 },
		]);
	});

	it("POST /api/v2/search should support facilities GROUP with MAX and COUNT", async () => {
		await seedBuilding(
			"IKB",
			"Irving K. Barber Learning Centre",
			"1961 East Mall, Vancouver, BC V6T 1Z1",
			49.269,
			-123.253
		);
		await seedBuilding(
			"DMP",
			"Hugh Dempster Pavilion",
			"6245 Agronomy Road, Vancouver, BC V6T 1Z4",
			49.26125,
			-123.24807
		);

		await seedRoom("IKB", "IKB_101", "101", 40);
		await seedRoom("IKB", "IKB_102", "102", 20);
		await seedRoom("DMP", "DMP_110", "110", 30);

		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: {},
					OPTIONS: {
						COLUMNS: ["name", "maxSeats", "roomCount"],
						ORDER: {
							dir: "DOWN",
							keys: ["maxSeats", "name"],
						},
					},
					TRANSFORMATIONS: {
						GROUP: ["name"],
						APPLY: [{ maxSeats: { MAX: "seats" } }, { roomCount: { COUNT: "number" } }],
					},
				},
			});

		expect(res).to.have.property("status", OK);
		expect(res.body).to.deep.equal([
			{ name: "Irving K. Barber Learning Centre", maxSeats: 40, roomCount: 2 },
			{ name: "Hugh Dempster Pavilion", maxSeats: 30, roomCount: 1 },
		]);
	});

	it("POST /api/v2/search should support course_offerings multi-key ORDER", async () => {
		await seedCourse("cpsc210", "Software Construction", "CPSC", "210");
		await seedCourse("math200", "Calculus III", "MATH", "200");

		await seedSection("cpsc210", "s1", "holmes", 2023, 85);
		await seedSection("cpsc210", "s2", "wolfman", 2022, 80);
		await seedSection("math200", "s1", "newton", 2022, 90);

		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: {
						COLUMNS: ["dept", "year", "avg"],
						ORDER: {
							dir: "UP",
							keys: ["year", "avg", "dept"],
						},
					},
				},
			});

		expect(res).to.have.property("status", OK);
		expect(res.body).to.deep.equal([
			{ dept: "CPSC", year: 2022, avg: 80 },
			{ dept: "MATH", year: 2022, avg: 90 },
			{ dept: "CPSC", year: 2023, avg: 85 },
		]);
	});

	it("POST /api/v2/search should support course_offerings GROUP with AVG", async () => {
		await seedCourse("cpsc210", "Software Construction", "CPSC", "210");
		await seedCourse("cpsc213", "Introduction to Computer Systems", "CPSC", "213");
		await seedCourse("math200", "Calculus III", "MATH", "200");

		await seedSection("cpsc210", "s1", "holmes", 2022, 80);
		await seedSection("cpsc210", "s2", "wolfman", 2023, 81);
		await seedSection("cpsc213", "s1", "reid", 2022, 80);
		await seedSection("math200", "s1", "newton", 2022, 90);

		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: {
						COLUMNS: ["dept", "overallAvg"],
						ORDER: {
							dir: "UP",
							keys: ["dept"],
						},
					},
					TRANSFORMATIONS: {
						GROUP: ["dept"],
						APPLY: [{ overallAvg: { AVG: "avg" } }],
					},
				},
			});

		expect(res).to.have.property("status", OK);
		expect(res.body).to.deep.equal([
			{ dept: "CPSC", overallAvg: 80.33 },
			{ dept: "MATH", overallAvg: 90 },
		]);
	});

	it("POST /api/v2/search should return 400 when AVG uses a string field", async () => {
		await seedBuilding(
			"IKB",
			"Irving K. Barber Learning Centre",
			"1961 East Mall, Vancouver, BC V6T 1Z1",
			49.269,
			-123.253
		);
		await seedRoom("IKB", "IKB_101", "101", 40);

		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: {},
					OPTIONS: {
						COLUMNS: ["name", "badAvg"],
					},
					TRANSFORMATIONS: {
						GROUP: ["name"],
						APPLY: [{ badAvg: { AVG: "name" } }],
					},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "AVG must use an mfield",
		});
	});

	it("POST /api/v2/search should return 400 when an ORDER key is not in COLUMNS", async () => {
		await seedBuilding(
			"IKB",
			"Irving K. Barber Learning Centre",
			"1961 East Mall, Vancouver, BC V6T 1Z1",
			49.269,
			-123.253
		);
		await seedRoom("IKB", "IKB_101", "101", 40);

		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: {},
					OPTIONS: {
						COLUMNS: ["building", "seats"],
						ORDER: {
							dir: "UP",
							keys: ["number"],
						},
					},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "Each ORDER key must be in COLUMNS",
		});
	});

	it("GET /api/v2/datasets returns empty list initially", async () => {
		const res = await request(app).get("/api/v2/datasets");

		expect(res).to.have.property("status", OK);
		expect(res.body).to.have.property("total", 0);
		expect(res.body).to.have.property("items").that.is.an("array").with.length(0);
	});

	it("GET /api/v1/datasets returns empty list initially", async () => {
		const res = await request(app).get("/api/v1/datasets");

		expect(res).to.have.property("status", OK);
		expect(res.body).to.have.property("total", 0);
		expect(res.body).to.have.property("items").that.is.an("array").with.length(0);
	});

	it("POST /api/v2/datasets rejects missing kind", async () => {
		const zip = await makeValidCourseZip();

		const res = await request(app).post("/api/v2/datasets").attach("archive", zip, "courses.zip");

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res.body).to.deep.equal({
			error: "Validation failed",
			fields: {
				kind: "required but missing",
			},
		});
	});

	it("POST /api/v2/datasets rejects invalid kind", async () => {
		const zip = await makeValidCourseZip();

		const res = await request(app)
			.post("/api/v2/datasets")
			.field("kind", "banana")
			.attach("archive", zip, "courses.zip");

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res.body).to.deep.equal({
			error: "Validation failed",
			fields: {
				kind: "expected to be course_offerings or facilities",
			},
		});
	});

	it("POST /api/v2/datasets rejects missing archive", async () => {
		const res = await request(app).post("/api/v2/datasets").field("kind", "course_offerings");

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res.body).to.deep.equal({
			error: "Validation failed",
			fields: {
				archive: "required but missing",
			},
		});
	});

	it("POST /api/v2/datasets accepts upload using file field and case-insensitive kind", async () => {
		const zip = await makeValidCourseZip();

		const postRes = await request(app)
			.post("/api/v2/datasets")
			.field("kind", "Course_Offerings ")
			.attach("file", zip, "courses.zip");

		expect(postRes).to.have.property("status", ACCEPTED);
		expect(postRes.body).to.have.property("status", "processing");
		expect(postRes.body).to.have.property("kind", "course_offerings");
		expect(postRes.body).to.have.property("id").that.is.a("string");

		await waitForDatasetCompletion(postRes.body.id, "v2");
	});

	it("GET /api/v2/datasets/:id returns 404 for unknown dataset", async () => {
		const res = await request(app).get("/api/v2/datasets/not-a-real-id");

		expect(res).to.have.property("status", NOT_FOUND);
		expect(res.body).to.deep.equal({
			error: "Not found",
			message: "no dataset with id 'not-a-real-id'",
		});
	});

	it("POST /api/v2/datasets accepts a valid course dataset and eventually completes", async () => {
		const zip = await makeValidCourseZip();

		const postRes = await request(app)
			.post("/api/v2/datasets")
			.field("kind", "course_offerings")
			.attach("archive", zip, "courses.zip");

		expect(postRes).to.have.property("status", ACCEPTED);
		expect(postRes.body).to.have.property("status", "processing");
		expect(postRes.body).to.have.property("kind", "course_offerings");
		expect(postRes.body).to.have.property("id").that.is.a("string");
		expect(postRes.headers.location).to.equal(`/api/v2/datasets/${encodeURIComponent(postRes.body.id)}`);

		const dataset = await waitForDatasetCompletion(postRes.body.id, "v2");
		expect(dataset).to.include({
			status: "completed",
			kind: "course_offerings",
			message: "Dataset processing complete",
		});
		expect(dataset.stats).to.include({
			files_total: 1,
			files_processed: 1,
			courses_seen: 1,
			sections_seen: 1,
		});

		// Sanity check: reported stats should match what got persisted to disk.
		const files = await fs.readdir(datadir);
		const coursesOnDisk = files.filter(isCourseFile).length;
		const sectionsOnDisk = files.filter(isSectionFile).length;
		expect(coursesOnDisk).to.equal(dataset.stats.courses_seen);
		expect(sectionsOnDisk).to.equal(dataset.stats.sections_seen);
	});

	it("POST /api/v1/datasets accepts a valid course dataset and can be read back through v1 GET", async () => {
		const zip = await makeValidCourseZip();

		const postRes = await request(app)
			.post("/api/v1/datasets")
			.field("kind", "course_offerings")
			.attach("archive", zip, "courses.zip");

		expect(postRes).to.have.property("status", ACCEPTED);
		expect(postRes.body).to.have.property("status", "processing");

		const dataset = await waitForDatasetCompletion(postRes.body.id, "v1");
		expect(dataset).to.include({
			status: "completed",
			kind: "course_offerings",
		});
	});

	it("POST /api/v2/datasets with invalid zip eventually fails", async () => {
		const invalidZip = await makeInvalidZipBuffer();

		const postRes = await request(app)
			.post("/api/v2/datasets")
			.field("kind", "course_offerings")
			.attach("archive", invalidZip, "bad.zip");

		expect(postRes).to.have.property("status", ACCEPTED);
		expect(postRes.body).to.have.property("status", "processing");

		const dataset = await waitForDatasetCompletion(postRes.body.id, "v2");
		expect(dataset).to.include({
			status: "failed",
			message: "Data is not in a valid zip format",
		});
	});

	it("GET /api/v2/datasets lists created datasets", async () => {
		const zip = await makeValidCourseZip();

		const postRes = await request(app)
			.post("/api/v2/datasets")
			.field("kind", "course_offerings")
			.attach("archive", zip, "courses.zip");

		expect(postRes).to.have.property("status", ACCEPTED);

		await waitForDatasetCompletion(postRes.body.id, "v2");

		const listRes = await request(app).get("/api/v2/datasets");
		expect(listRes).to.have.property("status", OK);
		expect(listRes.body.total).to.be.at.least(1);
		expect(listRes.body.items).to.be.an("array");

		const found = listRes.body.items.find((item: any) => item.id === postRes.body.id);
		expect(found).to.exist;
		expect(found.kind).to.equal("course_offerings");
	});

	it("uploading a valid course dataset creates course and section resources", async () => {
		const zip = await makeValidCourseZip();

		const postRes = await request(app)
			.post("/api/v2/datasets")
			.field("kind", "course_offerings")
			.attach("archive", zip, "courses.zip");

		await waitForDatasetCompletion(postRes.body.id, "v2");

		const coursesRes = await request(app).get("/api/v1/courses");
		expect(coursesRes).to.have.property("status", OK);
		expect(coursesRes.body).to.have.property("total", 1);

		const courseId = coursesRes.body.items[0].id;
		expect(courseId).to.equal("CPSC310");

		const sectionsRes = await request(app).get(`/api/v1/courses/${courseId}/sections`);
		expect(sectionsRes).to.have.property("status", OK);
		expect(sectionsRes.body).to.have.property("total", 1);
		expect(sectionsRes.body.items[0].avg).to.equal(85);
	});

	it("POST /api/v2/search should return 422 when query is missing", async () => {
		const res = await request(app).post("/api/v2/search").send({
			kind: "course_offerings",
		});

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res.body).to.deep.equal({
			error: "Validation failed",
			fields: {
				query: "required but missing",
			},
		});
	});

	it("POST /api/v2/search should return 422 when query is not an object", async () => {
		const res = await request(app).post("/api/v2/search").send({
			kind: "course_offerings",
			query: "nope",
		});

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res.body).to.deep.equal({
			error: "Validation failed",
			fields: {
				query: "expected an object",
			},
		});
	});

	it("POST /api/v2/search should return 400 when WHERE is missing", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					OPTIONS: { COLUMNS: ["dept"] },
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "Missing WHERE",
		});
	});

	it("POST /api/v2/search should return 400 when OPTIONS is missing", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "Missing OPTIONS",
		});
	});

	it("POST /api/v2/search should return 400 when COLUMNS is missing", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: {},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "Missing COLUMNS",
		});
	});

	it("POST /api/v2/search should return 400 when COLUMNS contains an unknown facilities key", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: {},
					OPTIONS: {
						COLUMNS: ["building", "avg"],
					},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "Unknown key in COLUMNS",
		});
	});

	it("POST /api/v2/search should return 400 when ORDER object is malformed", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: {},
					OPTIONS: {
						COLUMNS: ["building", "seats"],
						ORDER: { dir: "SIDEWAYS", keys: [] },
					},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "ORDER must contain dir and a non-empty keys array",
		});
	});

	it("POST /api/v2/search should return 400 when TRANSFORMATIONS is not an object", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: { COLUMNS: ["dept"] },
					TRANSFORMATIONS: 123,
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "TRANSFORMATIONS must be an object with GROUP and APPLY",
		});
	});

	it("POST /api/v2/search should return 400 when GROUP is empty", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: { COLUMNS: ["dept"] },
					TRANSFORMATIONS: {
						GROUP: [],
						APPLY: [],
					},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "GROUP must be a non-empty array of keys",
		});
	});

	it("POST /api/v2/search should return 400 when GROUP contains an unknown key", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: {},
					OPTIONS: { COLUMNS: ["building"] },
					TRANSFORMATIONS: {
						GROUP: ["avg"],
						APPLY: [],
					},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "GROUP contains an unknown key",
		});
	});

	it("POST /api/v2/search should return 400 when APPLY is not an array", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: { COLUMNS: ["dept"] },
					TRANSFORMATIONS: {
						GROUP: ["dept"],
						APPLY: 5,
					},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "APPLY must be an array",
		});
	});

	it("POST /api/v2/search should return 400 when APPLY keys are duplicated", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: { COLUMNS: ["dept", "x"] },
					TRANSFORMATIONS: {
						GROUP: ["dept"],
						APPLY: [{ x: { MAX: "avg" } }, { x: { MIN: "avg" } }],
					},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "APPLY keys must be unique",
		});
	});

	it("POST /api/v2/search should return 400 when applykey contains underscore", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: { COLUMNS: ["dept", "bad_key"] },
					TRANSFORMATIONS: {
						GROUP: ["dept"],
						APPLY: [{ bad_key: { MAX: "avg" } }],
					},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "applykey cannot be empty or contain underscore",
		});
	});

	it("POST /api/v2/search should return 400 when APPLY token is unknown", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: { COLUMNS: ["dept", "x"] },
					TRANSFORMATIONS: {
						GROUP: ["dept"],
						APPLY: [{ x: { MEDIAN: "avg" } }],
					},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "Unknown APPLY token",
		});
	});

	it("POST /api/v2/search should return 400 when APPLY field is invalid", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: {},
					OPTIONS: { COLUMNS: ["building", "x"] },
					TRANSFORMATIONS: {
						GROUP: ["building"],
						APPLY: [{ x: { MAX: "avg" } }],
					},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "APPLY token must reference a valid key",
		});
	});

	it("POST /api/v2/search should return 400 when COLUMNS contains a key not in GROUP or APPLY", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: { COLUMNS: ["dept", "avg"] },
					TRANSFORMATIONS: {
						GROUP: ["dept"],
						APPLY: [],
					},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "COLUMNS must contain only GROUP keys or APPLY keys",
		});
	});

	it("POST /api/v2/search should return 400 when a GROUP key is missing from COLUMNS", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: { COLUMNS: ["x"] },
					TRANSFORMATIONS: {
						GROUP: ["dept"],
						APPLY: [{ x: { MAX: "avg" } }],
					},
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "All GROUP keys must appear in COLUMNS",
		});
	});

	it("POST /api/v2/search should support SUM and MIN on facilities", async () => {
		await seedBuilding("IKB", "Irving K. Barber Learning Centre", "1961 East Mall", 49.269, -123.253);
		await seedRoom("IKB", "IKB_101", "101", 40);
		await seedRoom("IKB", "IKB_102", "102", 20);

		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: {},
					OPTIONS: {
						COLUMNS: ["building", "minSeats", "sumSeats"],
					},
					TRANSFORMATIONS: {
						GROUP: ["building"],
						APPLY: [{ minSeats: { MIN: "seats" } }, { sumSeats: { SUM: "seats" } }],
					},
				},
			});

		expect(res).to.have.property("status", OK);
		expect(res.body).to.deep.equal([{ building: "IKB", minSeats: 20, sumSeats: 60 }]);
	});

	it("POST /api/v2/search should support COUNT on a string field", async () => {
		await seedBuilding("IKB", "Irving K. Barber Learning Centre", "1961 East Mall", 49.269, -123.253);
		await seedRoom("IKB", "IKB_101", "101", 40, "Lecture Hall");
		await seedRoom("IKB", "IKB_102", "102", 50, "Lecture Hall");
		await seedRoom("IKB", "IKB_103", "103", 60, "Lab");

		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: {},
					OPTIONS: {
						COLUMNS: ["building", "typeCount"],
					},
					TRANSFORMATIONS: {
						GROUP: ["building"],
						APPLY: [{ typeCount: { COUNT: "type" } }],
					},
				},
			});

		expect(res).to.have.property("status", OK);
		expect(res.body).to.deep.equal([{ building: "IKB", typeCount: 2 }]);
	});

	it("DELETE /api/v2/buildings/{building} should delete all child rooms", async () => {
		await seedBuilding("IKB", "Irving K. Barber Learning Centre", "1961 East Mall", 49.269, -123.253);
		await seedRoom("IKB", "IKB_101", "101", 40);
		await seedRoom("IKB", "IKB_102", "102", 20);

		const del = await request(app).delete("/api/v2/buildings/IKB");
		expect(del).to.have.property("status", OK);
		expect(del.body.rooms).to.equal(2);

		const room1 = await request(app).get("/api/v2/buildings/IKB/rooms/IKB_101");
		expect(room1).to.have.property("status", NOT_FOUND);
		expect(room1.body).to.deep.equal({
			error: "Not found",
			message: "no building with id 'IKB'",
		});
	});

	it("PUT /api/v2/buildings/{building}/rooms/{room} should return 404 when parent building does not exist", async () => {
		const res = await request(app).put("/api/v2/buildings/NOPE/rooms/NOPE_1").send({
			building: "NOPE",
			number: "1",
			type: "Lecture Hall",
			furniture: "Movable Chairs",
			href: "http://example.com/nope/1",
			seats: 10,
		});

		expect(res).to.have.property("status", NOT_FOUND);
		expect(res.body).to.deep.equal({
			error: "Not found",
			message: "no building with id 'NOPE'",
		});
	});

	it("PUT /api/v2/buildings/{building}/rooms/{room} should return 422 when building in body mismatches path", async () => {
		await seedBuilding("IKB", "Irving K. Barber Learning Centre", "1961 East Mall", 49.269, -123.253);

		const res = await request(app).put("/api/v2/buildings/IKB/rooms/IKB_101").send({
			building: "DMP",
			number: "101",
			type: "Lecture Hall",
			furniture: "Movable Chairs",
			href: "http://example.com/IKB/101",
			seats: 10,
		});

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res.body).to.deep.equal({
			error: "Validation failed",
			fields: {
				building: "must match parent building in path",
			},
		});
	});

	it("GET /api/v2/buildings/{building}/rooms/{room} should return 404 when room does not exist", async () => {
		await seedBuilding("IKB", "Irving K. Barber Learning Centre", "1961 East Mall", 49.269, -123.253);

		const res = await request(app).get("/api/v2/buildings/IKB/rooms/IKB_999");

		expect(res).to.have.property("status", NOT_FOUND);
		expect(res.body).to.deep.equal({
			error: "Not found",
			message: "no room with id 'IKB_999'",
		});
	});

	it("POST /api/v2/datasets should accept a facilities upload and eventually fail on invalid zip", async () => {
		const invalidZip = await makeInvalidZipBuffer();

		const postRes = await request(app)
			.post("/api/v2/datasets")
			.field("kind", "facilities")
			.attach("archive", invalidZip, "bad.zip");

		expect(postRes).to.have.property("status", ACCEPTED);

		const dataset = await waitForDatasetCompletion(postRes.body.id, "v2");
		expect(dataset).to.include({
			status: "failed",
			kind: "facilities",
			message: "Data is not in a valid zip format",
		});
	});

	it("POST /api/v2/datasets should fail for facilities zip missing index.htm", async () => {
		const zip = await makeZip([{ path: "foo/bar.htm", data: "<html></html>" }]);

		const postRes = await request(app)
			.post("/api/v2/datasets")
			.field("kind", "facilities")
			.attach("archive", zip, "facilities.zip");

		expect(postRes).to.have.property("status", ACCEPTED);

		const dataset = await waitForDatasetCompletion(postRes.body.id, "v2");
		expect(dataset).to.include({
			status: "failed",
			kind: "facilities",
			message: "Missing index.htm file",
		});
	});

	it("POST /api/v2/datasets should require root index.htm (nested index path alone is not valid)", async () => {
		const zip = new JSZip();
		zip.file(
			"campus\\index.htm",
			"<html><body><table><tr><td>not the expected structure</td></tr></table></body></html>"
		);
		const buf = await zip.generateAsync({ type: "nodebuffer" });

		const postRes = await request(app)
			.post("/api/v2/datasets")
			.field("kind", "facilities")
			.attach("archive", buf, "facilities.zip");

		expect(postRes).to.have.property("status", ACCEPTED);

		const dataset = await waitForDatasetCompletion(postRes.body.id, "v2");
		expect(dataset).to.include({
			status: "failed",
			kind: "facilities",
			message: "Missing index.htm file",
		});
	});

	it("POST /api/v2/datasets should fail for facilities zip with unparsable building table", async () => {
		const zip = await makeZip([
			{
				path: "index.htm",
				data: "<html><body><table><tr><td>not the expected structure</td></tr></table></body></html>",
			},
		]);

		const postRes = await request(app)
			.post("/api/v2/datasets")
			.field("kind", "facilities")
			.attach("archive", zip, "facilities.zip");

		expect(postRes).to.have.property("status", ACCEPTED);

		const dataset = await waitForDatasetCompletion(postRes.body.id, "v2");
		expect(dataset).to.include({
			status: "failed",
			kind: "facilities",
			message: "No building table found in index.htm",
		});
	});

	it("PUT /api/v2/buildings/{building} should return 422 when lat/lon have wrong types", async function () {
		const res = await request(app).put("/api/v2/buildings/IKB").send({
			name: "Irving K. Barber Learning Centre",
			address: "1961 East Mall, Vancouver, BC V6T 1Z1",
			lat: "49.269",
			lon: false,
		});

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res.body).to.deep.equal({
			error: "Validation failed",
			fields: {
				lat: "expected a number",
				lon: "expected a number",
			},
		});
	});

	it("GET /api/v2/buildings should list persisted buildings", async function () {
		await seedBuilding("IKB", "Irving K. Barber Learning Centre", "1961 East Mall", 49.269, -123.253);
		await seedBuilding("DMP", "Hugh Dempster Pavilion", "6245 Agronomy Road", 49.26125, -123.24807);

		const res = await request(app).get("/api/v2/buildings");

		expect(res).to.have.property("status", OK);
		expect(res.body.total).to.equal(2);
		expect(res.body.items).to.deep.equal([
			{
				id: "DMP",
				name: "Hugh Dempster Pavilion",
				address: "6245 Agronomy Road",
				lat: 49.26125,
				lon: -123.24807,
				links: {
					self: "/api/v2/buildings/DMP",
					rooms: "/api/v2/buildings/DMP/rooms",
				},
			},
			{
				id: "IKB",
				name: "Irving K. Barber Learning Centre",
				address: "1961 East Mall",
				lat: 49.269,
				lon: -123.253,
				links: {
					self: "/api/v2/buildings/IKB",
					rooms: "/api/v2/buildings/IKB/rooms",
				},
			},
		]);
	});

	it("PUT /api/v2/buildings/{building}/rooms/{room} should return 204 on update success", async function () {
		await seedBuilding("IKB", "Irving K. Barber Learning Centre", "1961 East Mall", 49.269, -123.253);

		const created = await request(app).put("/api/v2/buildings/IKB/rooms/IKB_101").send({
			building: "IKB",
			number: "101",
			type: "Lecture Hall",
			furniture: "Fixed Tables/Movable Chairs",
			href: "http://example.com/IKB/101",
			seats: 40,
		});
		expect(created).to.have.property("status", CREATED);

		const updated = await request(app).put("/api/v2/buildings/IKB/rooms/IKB_101").send({
			building: "IKB",
			number: "101",
			type: "Small Group",
			furniture: "Movable Chairs",
			href: "http://example.com/IKB/101-new",
			seats: 55,
		});
		expect(updated).to.have.property("status", NO_CONTENT);

		const getRes = await request(app).get("/api/v2/buildings/IKB/rooms/IKB_101");
		expect(getRes).to.have.property("status", OK);
		expect(getRes.body).to.deep.equal({
			id: "IKB_101",
			building: "IKB",
			number: "101",
			type: "Small Group",
			furniture: "Movable Chairs",
			href: "http://example.com/IKB/101-new",
			seats: 55,
			links: {
				self: "/api/v2/buildings/IKB/rooms/IKB_101",
				building: "/api/v2/buildings/IKB",
			},
		});
	});

	it("PUT /api/v2/buildings/{building}/rooms/{room} should return 422 for multiple missing room fields", async function () {
		await seedBuilding("IKB", "Irving K. Barber Learning Centre", "1961 East Mall", 49.269, -123.253);

		const res = await request(app).put("/api/v2/buildings/IKB/rooms/IKB_101").send({});

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res.body).to.deep.equal({
			error: "Validation failed",
			fields: {
				building: "required but missing",
				number: "required but missing",
				type: "required but missing",
				furniture: "required but missing",
				href: "required but missing",
				seats: "required but missing",
			},
		});
	});

	it("PUT /api/v2/buildings/{building}/rooms/{room} should return 422 for wrong room field types", async function () {
		await seedBuilding("IKB", "Irving K. Barber Learning Centre", "1961 East Mall", 49.269, -123.253);

		const res = await request(app).put("/api/v2/buildings/IKB/rooms/IKB_101").send({
			building: 123,
			number: 101,
			type: 999,
			furniture: true,
			href: 777,
			seats: -1,
		});

		expect(res).to.have.property("status", UNPROCESSABLE_ENTITY);
		expect(res.body).to.deep.equal({
			error: "Validation failed",
			fields: {
				building: "expected a string",
				number: "expected a string",
				type: "expected a string",
				furniture: "expected a string",
				href: "expected a string",
				seats: "expected a number >= 0",
			},
		});
	});

	it("GET /api/v2/buildings/{building}/rooms should list persisted rooms", async function () {
		await seedBuilding("IKB", "Irving K. Barber Learning Centre", "1961 East Mall", 49.269, -123.253);
		await seedRoom(
			"IKB",
			"IKB_101",
			"101",
			40,
			"Lecture Hall",
			"Fixed Tables/Movable Chairs",
			"http://example.com/IKB/101"
		);
		await seedRoom("IKB", "IKB_102", "102", 20, "Lab", "Movable Chairs", "http://example.com/IKB/102");

		const res = await request(app).get("/api/v2/buildings/IKB/rooms");

		expect(res).to.have.property("status", OK);
		expect(res.body.total).to.equal(2);
		expect(res.body.items).to.deep.equal([
			{
				id: "IKB_101",
				building: "IKB",
				number: "101",
				seats: 40,
				type: "Lecture Hall",
				furniture: "Fixed Tables/Movable Chairs",
				href: "http://example.com/IKB/101",
				links: {
					self: "/api/v2/buildings/IKB/rooms/IKB_101",
					building: "/api/v2/buildings/IKB",
				},
			},
			{
				id: "IKB_102",
				building: "IKB",
				number: "102",
				seats: 20,
				type: "Lab",
				furniture: "Movable Chairs",
				href: "http://example.com/IKB/102",
				links: {
					self: "/api/v2/buildings/IKB/rooms/IKB_102",
					building: "/api/v2/buildings/IKB",
				},
			},
		]);
	});

	it("DELETE /api/v2/buildings/{building}/rooms/{room} should return 404 when building does not exist", async function () {
		const res = await request(app).delete("/api/v2/buildings/NOPE/rooms/NOPE_1");

		expect(res).to.have.property("status", NOT_FOUND);
		expect(res.body).to.deep.equal({
			error: "Not found",
			message: "no building with id 'NOPE'",
		});
	});

	it("POST /api/v2/search should return 400 when OR is empty", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: { OR: [] },
					OPTIONS: { COLUMNS: ["building"] },
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "OR must be a non-empty array of FILTER objects",
		});
	});

	it("POST /api/v2/search should return 400 when NOT is not a filter object", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: { NOT: 7 },
					OPTIONS: { COLUMNS: ["building"] },
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "NOT must be a FILTER object",
		});
	});

	it("POST /api/v2/search should return 400 when IS uses invalid asterisk placement", async () => {
		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: { IS: { building: "I*KB" } },
					OPTIONS: { COLUMNS: ["building"] },
				},
			});

		expect(res).to.have.property("status", BAD_REQUEST);
		expect(res.body).to.deep.equal({
			error: "Invalid query",
			message: "IS asterisks can only be first or last character",
		});
	});

	it("POST /api/v2/search should support ORDER as a single string key", async () => {
		await seedCourse("cpsc210", "Software Construction", "CPSC", "210");
		await seedSection("cpsc210", "s1", "holmes", 2024, 85);
		await seedSection("cpsc210", "s2", "wolfman", 2024, 70);

		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: {
						COLUMNS: ["avg"],
						ORDER: "avg",
					},
				},
			});

		expect(res).to.have.property("status", OK);
		expect(res.body).to.deep.equal([{ avg: 70 }, { avg: 85 }]);
	});

	it("POST /api/v2/search should support WHERE with AND/NOT on facilities", async () => {
		await seedBuilding("IKB", "Irving K. Barber Learning Centre", "1961 East Mall", 49.269, -123.253);
		await seedRoom("IKB", "IKB_101", "101", 40, "Lecture Hall");
		await seedRoom("IKB", "IKB_102", "102", 20, "Lab");

		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "facilities",
				query: {
					WHERE: {
						AND: [{ GT: { seats: 10 } }, { NOT: { IS: { type: "Lab" } } }],
					},
					OPTIONS: {
						COLUMNS: ["number", "type", "seats"],
					},
				},
			});

		expect(res).to.have.property("status", OK);
		expect(res.body).to.deep.equal([{ number: "101", type: "Lecture Hall", seats: 40 }]);
	});

	it("POST /api/v2/search should return 413 when transformed results exceed 5000", async function () {
		this.timeout(20000);

		await seedCourse("cpsc210", "Software Construction", "CPSC", "210");

		const writes: Array<Promise<any>> = [];
		for (let i = 0; i < 5001; i++) {
			writes.push(
				fs.writeFile(
					`${datadir}/cpsc210.s${i}.json`,
					JSON.stringify({
						id: `s${i}`,
						instructor: `inst${i}`,
						year: 2024,
						avg: i,
						pass: 1,
						fail: 0,
						audit: 0,
						links: {
							self: `/api/v1/courses/cpsc210/sections/s${i}`,
							course: "/api/v1/courses/cpsc210",
						},
					})
				)
			);
		}
		await Promise.all(writes);

		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: {
						COLUMNS: ["instructor"],
					},
				},
			});

		expect(res).to.have.property("status", 413);
		expect(res.body).to.deep.equal({
			error: "Too many results",
			message: "Query would return more than 5000 results",
			limit: 5000,
		});
	});

	it("POST /api/v2/search should accept OPTIONS.LIMIT to cap large course result sets", async function () {
		this.timeout(20000);

		await seedCourse("cpsc210", "Software Construction", "CPSC", "210");

		const writes: Array<Promise<any>> = [];
		for (let i = 0; i < 5001; i++) {
			writes.push(
				fs.writeFile(
					`${datadir}/cpsc210.s${i}.json`,
					JSON.stringify({
						id: `s${i}`,
						instructor: `inst${i}`,
						year: 2024,
						avg: i,
						pass: 1,
						fail: 0,
						audit: 0,
						links: {
							self: `/api/v1/courses/cpsc210/sections/s${i}`,
							course: "/api/v1/courses/cpsc210",
						},
					})
				)
			);
		}
		await Promise.all(writes);

		const res = await request(app)
			.post("/api/v2/search")
			.send({
				kind: "course_offerings",
				query: {
					WHERE: {},
					OPTIONS: {
						COLUMNS: ["instructor"],
						LIMIT: 5000,
					},
				},
			});

		expect(res).to.have.property("status", OK);
		expect(res.body).to.be.an("array").with.length(5000);
	});

	it("POST /api/v2/datasets accepts a facilities dataset and eventually completes", async function () {
		this.timeout(15000);

		const zip = await makeZip([
			{
				path: "index.htm",
				data: `
				<html>
					<body>
						<table class="views-table">
							<tr>
								<td class="views-field views-field-title">
									<a href="./campus/discover/buildings-and-classrooms/IKB.htm">Irving K. Barber Learning Centre</a>
								</td>
								<td class="views-field views-field-field-building-code">IKB</td>
								<td class="views-field views-field-field-building-address">1961 East Mall V6T 1Z1</td>
							</tr>
						</table>
					</body>
				</html>
				`,
			},
			{
				path: "campus/discover/buildings-and-classrooms/IKB.htm",
				data: `
				<html>
					<body>
						<table class="views-table">
							<tr>
								<td class="views-field views-field-field-room-number">
									<a href="http://students.ubc.ca/campus/discover/buildings-and-classrooms/room/IKB-101">101</a>
								</td>
								<td class="views-field views-field-field-room-capacity">40</td>
								<td class="views-field views-field-field-room-furniture">Fixed Tables/Movable Chairs</td>
								<td class="views-field views-field-field-room-type">Lecture Hall</td>
								<td class="views-field views-field-nothing">
									<a href="http://students.ubc.ca/campus/discover/buildings-and-classrooms/room/IKB-101">More info</a>
								</td>
							</tr>
						</table>
					</body>
				</html>
				`,
			},
		]);

		const postRes = await request(app)
			.post("/api/v2/datasets")
			.field("kind", "facilities")
			.attach("archive", zip, "facilities.zip");

		expect(postRes).to.have.property("status", ACCEPTED);
		expect(postRes.body).to.include({
			status: "processing",
			kind: "facilities",
		});
		expect(postRes.body.id).to.be.a("string");

		const dataset = await waitForDatasetCompletion(postRes.body.id, "v2");
		expect(dataset.status).to.equal("completed");
		expect(dataset.kind).to.equal("facilities");
		expect(dataset.message).to.equal("Dataset processing complete");
		expect(dataset.stats.buildings_total).to.equal(1);
		expect(dataset.stats.buildings_processed).to.equal(1);
		expect(dataset.stats.rooms_processed).to.equal(1);
		expect(dataset.stats).to.not.have.property("files_total");
		expect(dataset.stats).to.not.have.property("courses_seen");

		const buildingRes = await request(app).get("/api/v2/buildings/IKB");
		expect(buildingRes).to.have.property("status", OK);
		expect(buildingRes.body.id).to.equal("IKB");

		const roomsRes = await request(app).get("/api/v2/buildings/IKB/rooms");
		expect(roomsRes).to.have.property("status", OK);
		expect(roomsRes.body.total).to.equal(1);
		expect(roomsRes.body.items[0]).to.include({
			id: "IKB_101",
			building: "IKB",
			number: "101",
			seats: 40,
			type: "Lecture Hall",
			furniture: "Fixed Tables/Movable Chairs",
		});

		// Sanity check: reported stats should match what got persisted to disk.
		const files = await fs.readdir(datadir);
		const buildingsOnDisk = files.filter(isBuildingFile).length;
		const roomsOnDisk = files.filter(isRoomFile).length;
		expect(buildingsOnDisk).to.equal(dataset.stats.buildings_added + dataset.stats.buildings_modified);
		expect(roomsOnDisk).to.equal(dataset.stats.rooms_added + dataset.stats.rooms_modified);
	});
	it("POST /api/v2/datasets with campus.zip should produce expected facilities stats", async function () {
		this.timeout(30000);

		const zip = await fs.readFile("./test/resources/campus.zip");

		const postRes = await request(app)
			.post("/api/v2/datasets")
			.field("kind", "facilities")
			.attach("archive", zip, "campus.zip");

		expect(postRes).to.have.property("status", ACCEPTED);
		expect(postRes.body).to.have.property("id").that.is.a("string");

		const dataset = await waitForDatasetCompletion(postRes.body.id, "v2");

		expect(dataset.status).to.equal("completed");
		expect(dataset.kind).to.equal("facilities");
		expect(dataset.message).to.equal("Dataset processing complete");

		// Instructor-provided campus.zip deltas.
		expect(dataset.stats).to.include({
			buildings_added: 74,
			buildings_modified: 0,
			rooms_added: 364,
			rooms_modified: 0,
		});

		// Sanity check: reported stats should match what got persisted to disk.
		const files = await fs.readdir(datadir);
		const buildingsOnDisk = files.filter(isBuildingFile).length;
		const roomsOnDisk = files.filter(isRoomFile).length;
		expect(buildingsOnDisk).to.equal(dataset.stats.buildings_added + dataset.stats.buildings_modified);
		expect(roomsOnDisk).to.equal(dataset.stats.rooms_added + dataset.stats.rooms_modified);
	});
});

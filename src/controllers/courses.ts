// controllers/courses.ts
import type { Request, Response } from "express";
import type { Persistence } from "../services/persistence";
import { parsePagination, validateCourseBody } from "../helpers/validation";
import { notFound } from "../helpers/responses";

export function createCourseController(p: Persistence) {
  return {
    async list(req: Request, res: Response) {
      const { limitNum, offsetNum, errors } = parsePagination(req.query);
      if (Object.keys(errors).length > 0) {
        res.status(400).json({ error: "Invalid request parameters", params: errors });
        return;
      }
      const courses = await p.listCourses();          // wraps readdir + filter + readFile
      res.status(200).json({
        total: courses.length, limit: limitNum, offset: offsetNum,
        items: courses.slice(offsetNum, offsetNum + limitNum),
      });
    },

    async get(req: Request, res: Response) {
      const course = await p.readCourse(req.params.course);
      if (!course) { notFound(res, "course", req.params.course); return; }
      res.status(200).json(course);
    },

    async put(req: Request, res: Response) {
      const fields = validateCourseBody(req.body);
      if (Object.keys(fields).length > 0) {
        res.status(422).json({ error: "Validation failed", fields });
        return;
      }
      const { created, body } = await p.saveCourse(req.params.course, req.body);
      created ? res.status(201).json(body) : res.sendStatus(204);
    },

    async delete(req: Request, res: Response) {
      const result = await p.deleteCourseWithSections(req.params.course);
      if (!result) { notFound(res, "course", req.params.course); return; }
      res.status(200).json(result);
    },
  };
}
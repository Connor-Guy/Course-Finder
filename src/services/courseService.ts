import type { Course } from "../models/course";
import type { CourseRepository } from "../repositories/courseRepository";
import { NotFoundError } from "../middleware/errors";

export function createCourseService(repo: CourseRepository) {
	async function listCourses(): Promise<Course[]> {
		const courses = await repo.findAll();
		courses.sort((a, b) => a.id.localeCompare(b.id));
		return courses;
	}

	async function getCourse(courseID: string): Promise<Course> {
		const course = await repo.findById(courseID);
		if (!course) throw new NotFoundError("course", courseID);
		return course;
	}

	async function saveCourse(
		courseID: string,
		input: { title: string; dept: string; code: string },
	): Promise<{ created: boolean; course: Course }> {
		const existed = await repo.exists(courseID);
		const course: Course = {
			id: courseID,
			title: input.title,
			dept: input.dept,
			code: input.code,
			links: {
				self: `/api/v1/courses/${courseID}`,
				sections: `/api/v1/courses/${courseID}/sections`,
			},
		};
		await repo.save(course);
		return { created: !existed, course };
	}

	async function deleteCourse(courseID: string): Promise<{ course: Course; sectionsRemoved: number }> {
		const course = await repo.findById(courseID);
		if (!course) throw new NotFoundError("course", courseID);
		const sectionFiles = await repo.findSectionFiles(courseID);
		await repo.removeSectionFiles(sectionFiles);
		await repo.remove(courseID);
		return { course, sectionsRemoved: sectionFiles.length };
	}

	return {
		listCourses,
		getCourse,
		saveCourse,
		deleteCourse,
	};
}

export type CourseService = ReturnType<typeof createCourseService>;

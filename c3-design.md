# C3 Design Document (Courses + Sections)

## Declared Graded Area
`Courses and sections` (`/api/v1/courses` and `/api/v1/courses/:course/sections`).

Justification (1 sentence): this is where we did the most complete “vertical slice” refactor, moving code out of `App.ts` into routes, controllers, services, and repositories while keeping the same HTTP behavior.

## Brief Architecture Overview
We use a layered, MVC-like structure:

- **Routes**: define the URL path + HTTP method, and attach middleware (like validation).
- **Controllers**: handle HTTP-only concerns (read `req.params`/`req.body`, choose status codes, shape JSON), then call services.
- **Services**: hold the domain/business logic (like “does this course exist?”), and throw typed domain errors.
- **Repositories**: isolate persistence (read/write JSON files in `datadir`).
- **Middleware**: handle shared cross-cutting concerns (validation and centralized error translation).

For example, the course/section routes attach validators from `src/middleware/centralValidation.ts`, controllers call `courseService` / `sectionService`, and services call repositories for file I/O.

## Required Design Decisions

### 1) How will services access repositories?
**Decision:** Dependency injection.

- **Why:** `createCourseService(repo)` (and the section service wiring) receives a repository instance from `App.ts`.
- **Tradeoff:** you have to build the wiring in one place (`App.ts`) before the app starts.

### 2) How will you structure validation?
**Decision:** Middleware-first validators.

- **Why:** the shared validation rules live in `src/middleware/centralValidation.ts` as reusable Express middleware (for example `validatePagination`, `validateCourseBody`, `validateSectionBody`) and routers attach them per-route.
- **Tradeoff:** request-shape validation happens in middleware, while some domain rules still must be checked in services (because services know the real state in the repository).

### 3) How will you represent domain errors?
**Decision:** Custom Error subclasses (typed errors).

- **Why:** services throw typed errors like `NotFoundError`, and the centralized Express error handler converts them into the required HTTP responses.
- **Tradeoff:** you need a small error framework (extra files/types) instead of relying only on status codes.

### 4) How will you organize your modules?
**Decision:** Per-resource (feature-first).

- **Why:** courses and sections each have their own `routes/`, `controllers/`, `services/`, and `repositories/`, so reviewers can focus on one feature at a time.
- **Tradeoff:** some helper code (like validation and errors) must live in shared modules to avoid duplication.

## Request Flow (Simple Diagram)
Example: `GET /api/v1/courses` and `GET /api/v1/courses/:course/sections`.

```
Client
  |
  v
Course/Section Routes (paths + validators)
  |
  v
Controllers (req/res only)
  |
  v
Services (domain logic, throw typed errors)
  |
  v
Repositories (JSON file I/O)
  |
  v
Client
```

## Before vs After (Commit Link)
Before: course/section logic and persistence were mixed into `src/App.ts` (large inline handlers).

After: course/section endpoints are split into thin routes, HTTP-only controllers, services for business rules, and repositories for file I/O.

Commit diff link: https://github.students.cs.ubc.ca/CPSC310-2025W-T2/project_team077/commit/e055c29

## Remaining Technical Debt / Future Improvements
- Keep gradually standardizing behavior across all endpoints so validation and error styles are consistent (even for features outside the graded area).
- Add more focused unit tests for the pure service logic (pagination boundaries, ordering, and “not found” cases) to reduce reliance on full API tests.

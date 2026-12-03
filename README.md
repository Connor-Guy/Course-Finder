# UBC Course Finder

A full-stack web app for browsing and searching UBC departments, courses and course sections. Built with a partner as a course project at the University of British Columbia (Feb – Apr 2026).

## Features

- Browse UBC departments and the courses each one offers
- Look up a course and list its sections
- Search for a specific department or course
- Clear error messages when a resource doesn't exist or the input is invalid

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | HTML, CSS, JavaScript |
| Backend | TypeScript, Node.js, Express |
| Data | JSON files accessed through a repository layer |
| Testing | Mocha, Chai, Supertest, nyc (coverage) |
| Tooling | ESLint, Prettier |

## Architecture

```
Browser (HTML/CSS/JS)
        │  HTTP
        ▼
Routes → Validation middleware → Controllers → Services → Repositories → JSON files
                                                   │
                                     typed errors → central error handler → HTTP response
```

The backend uses a layered, feature-first structure. Each resource (courses, sections) has its own routes, controllers, services and repositories.

- **Routes** define paths and methods and attach validators.
- **Validation middleware** checks requests before they reach the business logic.
- **Controllers** handle HTTP concerns and call services.
- **Services** hold the business logic and throw typed errors such as `NotFoundError`.
- **Repositories** handle all reading and writing of data.
- **A central error handler** turns typed errors into the right HTTP status codes, so error responses are consistent across endpoints.

## API

Every endpoint is versioned under `/api/v1`, so the response format can change in a future version without breaking existing clients. Responses include links to related resources (HATEOAS), so a client can move between departments and courses without hardcoding URLs.

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/api/v1/orgs` | List all departments |
| GET | `/api/v1/orgs/:orgId` | Get one department and its courses |
| GET | `/api/v1/courses` | List courses |
| GET | `/api/v1/courses/:course/sections` | List the sections of a course |

### Status codes

| Code | Meaning |
| --- | --- |
| 200 | Request succeeded |
| 400 | Request couldn't be parsed |
| 404 | Department, course or section not found |
| 422 | Request parsed, but the input failed validation |

## Design decisions

- **Dependency injection:** repositories are passed into services (for example, `createCourseService(repo)`) and wired together in `App.ts`. This keeps the services easy to test and lets the storage be swapped out.
- **Storage behind a repository layer:** only the repositories touch the JSON files, so moving to a database such as PostgreSQL would only change that one layer.
- **Middleware-first validation:** shared validators reject bad input early. Checks that depend on stored data stay in the services.
- **Typed errors with one central handler:** services stay free of HTTP details, and every endpoint reports errors the same way.

## Testing

Automated API tests cover:

- Endpoint responses and status codes
- Query parsing
- Error cases (missing resources, invalid input)

## Running locally

Requires Node.js 24.

```bash
npm install
npm start      # starts the Express server
npm test       # runs the test suite
npm run cover  # runs the tests with a coverage report
```

Then open the frontend in the `frontend/` folder in your browser.

## Limitations and next steps

- **Storage:** JSON files can lose updates under concurrent writes and have no indexes or transactions. The next step is to move the data into PostgreSQL by changing only the repository layer.
- **Deployment:** the app currently runs locally only. A possible setup is the frontend on AWS Amplify and the API on API Gateway + Lambda with RDS PostgreSQL (a JSON file wouldn't persist on Lambda).
- **Features:** add pagination and search filters (such as course level or term) through query parameters.
- **Testing:** add focused unit tests for service logic and run the tests automatically on every push (CI).



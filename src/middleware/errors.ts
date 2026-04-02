export class AppError extends Error {
	constructor(
		public readonly statusCode: number,
		message: string,
	) {
		super(message);
		this.name = this.constructor.name;
	}
}

export class NotFoundError extends AppError {
	constructor(
		public readonly kind: string,
		public readonly id: string,
	) {
		super(404, `no ${kind} with id '${id}'`);
	}
}

export class ValidationError extends AppError {
	constructor(public readonly fields: Record<string, string>) {
		super(422, "Validation failed");
	}
}

export class TooManyResultsError extends AppError {
	constructor(count: number) {
		super(413, `Query returned ${count} results, exceeding the limit of 5000`);
	}
}

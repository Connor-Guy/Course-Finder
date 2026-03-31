export interface Course {
	id: string;
	title: string;
	dept: string;
	code: string;
	links: {
		self: string;
		sections: string;
	};
}

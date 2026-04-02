export interface Room {
	id: string;
	building: string;
	number: string;
	type: string;
	furniture: string;
	href: string;
	seats: number;
	links: {
		self: string;
		building: string;
	};
}

export interface Building {
	id: string;
	name: string;
	address: string;
	lat: number;
	lon: number;
	links: {
		self: string;
		rooms: string;
	};
}

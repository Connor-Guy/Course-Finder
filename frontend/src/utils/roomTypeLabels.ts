/**
 * Maps raw `type` strings from facilities HTML into clearer labels for charts.
 * Keys are normalized lowercase; unknown values get light title-casing.
 */
const ROOM_TYPE_DISPLAY = new Map<string, string>([
	["tiered large group", "Tiered large group"],
	["open design", "Open design"],
	["general purpose", "General purpose"],
	["small group", "Small group"],
	["case style", "Case-style"],
	["tbd", "Not specified"],
	["active learning", "Active learning"],
	["studio lab", "Studio / lab"],
	["unknown", "Unknown"],
]);

function normalizeKey(raw: string): string {
	return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

function titleCaseWords(s: string): string {
	return s
		.trim()
		.replace(/\s+/g, " ")
		.split(" ")
		.map((w) => {
			if (w.length <= 3 && w === w.toUpperCase()) return w;
			return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
		})
		.join(" ");
}

export function displayRoomTypeLabel(raw: string): string {
	const key = normalizeKey(raw);
	if (!key) return "Unknown";
	const mapped = ROOM_TYPE_DISPLAY.get(key);
	if (mapped) return mapped;
	return titleCaseWords(raw);
}

/*
===========================================================================
inn-badges.ts - World actions use the Black Gull enamel pictograms.
===========================================================================
*/
const badges: Readonly<Record<string, string>> = {
	"inn-seat": "seat",
	"inn-table": "food",
	"inn-call": "bell",
	"inn-waitress": "bell",
	"gull-darts": "target",
	"inn-stairs": "up",
	"inn-down": "down",
	"inn-west": "door",
	"inn-front": "door",
	"kali-invite": "flower",
	kali: "music",
	"inn-kali": "music",
	bram: "cup",
	"inn-bram": "cup",
	"inn-hire": "ship",
	"inn-land": "anchor",
	"boat-helm": "helm",
	"boat-board": "ship",
	"boat-return": "anchor"
};

/*
================
badgePath

Discard the seat or captain number so all instances share a texture.
================
*/
export function badgePath( id: string, hot: boolean ): string {
	const key = id.split( ":", 1 )[0]!;
	return "/assets/black-gull-badges/" + (badges[key] ?? "bell") + (hot ? "-lit" : "") + ".texture";
}

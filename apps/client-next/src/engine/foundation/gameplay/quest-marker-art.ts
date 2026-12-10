/*
===========================================================================

quest-marker-art.ts - the Experimental "Quest marker colours" picks

Port-only. The v1.150 client draws every NPC quest marker as a scroll
(856500: start, going, end, alternate). The v1.696 client draws coloured
"?" and "!" models instead (later-native, v1.696: quest_mark_* and
ex_mark_* in yellow, blue, grey and red); the weekly purple and seasonal
orange are build-derived recolours (port-only, custom,
scripts/build/effects/questMarkerArt.mjs).

The option picks a model by the server's marker state (markers.go: 1
offer, 2 in progress, 3 report, 4 too low) and the quest's category, the
daily table's period (/assets/data/questMarkers.json): a quest the table
does not name is a normal quest. The marker priority (first record per
NPC by key) and the wire stay native; only the drawn model changes.

===========================================================================
*/

// The categories the daily table's period names.
const CATEGORIES = [ "daily", "weekly", "seasonal" ] as const;
export type QuestMarkerCategory = typeof CATEGORIES[number];
export type QuestMarkerCategories = ReadonlyMap<number, QuestMarkerCategory>;

// The server's marker states (markers.go).
const STATE_OFFER = 1;
const STATE_GOING = 2;
const STATE_REPORT = 3;
const STATE_TOO_LOW = 4;
// The published categories file's identity.
const CATEGORIES_FORMAT = "sro-quest-marker-categories";
const CATEGORIES_VERSION = 1;

// The colour per category; a normal quest is yellow.
const OFFER_MODELS = {
	normal: "res/etc/quest_mark_y.bsr",
	daily: "res/etc/quest_mark_b.bsr",
	weekly: "res/etc/port_quest_mark_p.bsr",
	seasonal: "res/etc/port_quest_mark_o.bsr"
} as const;
const REPORT_MODELS = {
	normal: "res/etc/ex_mark_y.bsr",
	daily: "res/etc/ex_mark_b.bsr",
	weekly: "res/etc/port_ex_mark_p.bsr",
	seasonal: "res/etc/port_ex_mark_o.bsr"
} as const;
const GOING_MODEL = "res/etc/quest_mark_g.bsr";
const TOO_LOW_MODEL = "res/etc/quest_mark_r.bsr";

/*
================
questMarkerResource

The model a marker in this state draws for a quest of this category, or
undefined where the native record's own model stays.
================
*/
export function questMarkerResource( state: number, category: QuestMarkerCategory | undefined ): string | undefined {
	if ( state === STATE_OFFER ) return OFFER_MODELS[category ?? "normal"];
	if ( state === STATE_REPORT ) return REPORT_MODELS[category ?? "normal"];
	if ( state === STATE_GOING ) return GOING_MODEL;
	if ( state === STATE_TOO_LOW ) return TOO_LOW_MODEL;
	return undefined;
}

/*
================
decodeQuestMarkerCategories

The published categories file, keyed by quest id. A wrong format, a
non-integer id or an unknown category refuses the whole file.
================
*/
export function decodeQuestMarkerCategories( value: unknown ): QuestMarkerCategories {
	const file = value as { format?: unknown; version?: unknown; categories?: unknown; } | null;
	if (
		!file || file.format !== CATEGORIES_FORMAT || file.version !== CATEGORIES_VERSION ||
		!file.categories || typeof file.categories !== "object" || Array.isArray( file.categories )
	) {
		throw Error( "Invalid quest marker categories" );
	}
	const categories = new Map<number, QuestMarkerCategory>();
	for ( const [key, category] of Object.entries( file.categories ) ) {
		const id = Number( key );
		if (
			!Number.isInteger( id ) || id <= 0 || typeof category !== "string" ||
			!(CATEGORIES as readonly string[]).includes( category )
		) {
			throw Error( "Invalid quest marker categories" );
		}
		categories.set( id, category as QuestMarkerCategory );
	}
	return categories;
}

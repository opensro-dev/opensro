/*
===========================================================================

world-map-arena.ts - the M window's later regional page sets

The later client's regional M pages and the labels and signs placed on them:
the Battle Arena's (port-only, not native to v1.150, #3910) and the Forgotten
World's (native: the Shipwreck's two pages and Togui's), both published by
import_vsro_arena_maps.py as later-arena-map.json and
later-forgotten-world-map.json. This module decodes both and chooses the page
set a player's M window uses (native, Alexandria's expanded set, plus these).
world-map.ts owns the native pages and the layout this builds on; nothing
there depends on them.

===========================================================================
*/
import {
	decodeMapIcons,
	decodeMapLabels,
	decodeWorldMapLayout,
	expandedWorldMapOn,
	type MapIcon,
	type MapLabel,
	nativeLayout,
	type TownPage,
	type WorldMapLayout
} from "./world-map";

/*
================
LaterPageSet

One later client page set: its pages (worldmap_mapinfo rows,
import_vsro_arena_maps.py), the English text their captions and labels name,
the signs placed on them (worldmap_localinfo rows) and their labels. Absent
unless the later client was imported.
================
*/
export interface LaterPageSet {
	readonly pages: readonly TownPage[];
	readonly strings: Readonly<Record<string, string>>;
	readonly icons: readonly MapIcon[];
	readonly labels: readonly MapLabel[];
}

// The catalogues' format tags (import_vsro_arena_maps.py PAGE_SETS).
const ARENA_MAP_FORMAT = "sro-later-arena-map";
const FORGOTTEN_WORLD_MAP_FORMAT = "sro-later-forgotten-world-map";

/*
================
decodeLaterPageSet

Reads one later page catalogue: the pages in the published mapinfo row shape
(decodeWorldMapLayout reads them) with their caption keys, the signs in the
published localinfo row shape (decodeMapIcons reads the kind 2 icons,
decodeMapLabels the kind 1 labels) and the English text both name. Null for
an absent catalogue; a malformed one throws, as a broken import must not
pass for a missing one.
================
*/
function decodeLaterPageSet( raw: unknown, format: string ): LaterPageSet | null {
	if ( raw === null || raw === undefined ) return null;
	const catalog = raw as {
		format?: unknown;
		rows?: unknown;
		captions?: unknown;
		strings?: unknown;
		signs?: unknown;
	};
	if ( catalog.format !== format || typeof catalog.captions !== "object" || !catalog.captions ) {
		throw Error( "Invalid " + format + " catalogue" );
	}
	// decodeWorldMapLayout drops a row it cannot read, so a malformed page
	// would otherwise pass as a smaller page set; a catalogue must publish
	// every row it lists. The signs may be absent, never another shape.
	if ( !Array.isArray( catalog.rows ) || (catalog.signs !== undefined && !Array.isArray( catalog.signs )) ) {
		throw Error( "Invalid " + format + " catalogue" );
	}
	const captions = catalog.captions as Record<string, unknown>;
	const signs = catalog.signs ?? [];
	const strings = Object.fromEntries(
		Object.entries( (catalog.strings ?? {}) as Record<string, unknown> )
			.filter( ( entry ): entry is [string, string] => typeof entry[1] === "string" )
	);
	const pages = decodeWorldMapLayout( { rows: catalog.rows } ).extra.map( page => {
		const caption = captions[String( page.id )];
		if ( typeof caption !== "string" ) throw Error( "Page " + page.id + " of " + format + " has no caption" );
		// Every caption key must have its English: the window heads the page
		// with it, and the import refuses a page without one.
		if ( typeof strings[caption] !== "string" ) throw Error( "Invalid " + format + " catalogue" );
		return { ...page, caption };
	} );
	if ( pages.length !== catalog.rows.length ) throw Error( "Invalid " + format + " catalogue" );
	return {
		pages,
		strings,
		icons: decodeMapIcons( { rows: signs } ),
		// A page's labels never sit on the overview (page 0), so their
		// authored coordinates need no origin: the layout argument is unused.
		labels: decodeMapLabels( { rows: signs }, strings )
	};
}

/*
================
decodeArenaMap

Reads later-arena-map.json: the Battle Arena's pages (port-only, #3910), the
Flag worlds' signs and their English text.
================
*/
export function decodeArenaMap( raw: unknown ): LaterPageSet | null {
	return decodeLaterPageSet( raw, ARENA_MAP_FORMAT );
}

/*
================
decodeForgottenWorldMap

Reads later-forgotten-world-map.json: the Forgotten World's three regional
pages (rows 13-15), their zone labels and the gate signs, and their English
text.
================
*/
export function decodeForgottenWorldMap( raw: unknown ): LaterPageSet | null {
	return decodeLaterPageSet( raw, FORGOTTEN_WORLD_MAP_FORMAT );
}

/*
================
arenaMapOn

The arena pages join the window while the shard runs the Battle Arena
(the gameplay view carries its feed only then).
================
*/
export function arenaMapOn( game: { readonly battleArena?: unknown; } | null | undefined ): boolean {
	return game?.battleArena !== null && game?.battleArena !== undefined;
}

/*
================
withLaterPages

A layout with the later sets' pages among its extra pages, in page id order:
5758D0 walks the regional pages by ascending id and the first whose boxes
hold the pose wins (the small Score world's second gate lies in the large
one's box too, and page 6 answers).
================
*/
export function withLaterPages( layout: WorldMapLayout, sets: readonly LaterPageSet[] ): WorldMapLayout {
	const pages = sets.flatMap( set => set.pages );
	if ( pages.length === 0 ) return layout;
	return { overview: layout.overview, extra: [ ...pages, ...layout.extra ].sort( ( a, b ) => a.id - b.id ) };
}

/*
================
chosenWorldMap

The pages, icons and labels the M window uses for this player: the published
expanded set while Alexandria runs (expandedWorldMapOn), else the native one,
and the later page sets added on top - the Forgotten World's whenever the
build published them (native pages, picked only by position) and the Battle
Arena's while the shard runs it (port-only, #3910). The window and its
warm-up both ask here, so they never disagree.
================
*/
export function chosenWorldMap(
	game: { readonly alexandria?: boolean; readonly battleArena?: unknown; } | null | undefined,
	data:
		| {
			readonly mapLayout?: WorldMapLayout;
			readonly mapIcons?: readonly MapIcon[];
			readonly expandedMapIcons?: readonly MapIcon[];
			readonly mapLabels?: readonly MapLabel[];
			readonly expandedMapLabels?: readonly MapLabel[];
			readonly arenaMap?: LaterPageSet | null;
			readonly forgottenWorldMap?: LaterPageSet | null;
		}
		| null
		| undefined
): {
	readonly layout: WorldMapLayout | undefined;
	readonly icons: readonly MapIcon[] | undefined;
	readonly labels: readonly MapLabel[] | undefined;
} {
	const expanded = expandedWorldMapOn( game );
	const layout = expanded ? data?.mapLayout : undefined;
	const icons = expanded ? data?.expandedMapIcons : data?.mapIcons;
	const labels = expanded ? data?.expandedMapLabels : data?.mapLabels;
	const arena = arenaMapOn( game ) ? data?.arenaMap ?? null : null;
	const forgottenWorld = data?.forgottenWorldMap ?? null;
	const sets = [ arena, forgottenWorld ].filter( ( set ): set is LaterPageSet => set !== null );
	if ( sets.length === 0 ) return { layout, icons, labels };
	return {
		layout: withLaterPages( layout ?? nativeLayout(), sets ),
		icons: [ ...icons ?? [], ...sets.flatMap( set => set.icons ) ],
		labels: [ ...labels ?? [], ...sets.flatMap( set => set.labels ) ]
	};
}

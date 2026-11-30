/*
===========================================================================

world-map-arena.ts - the M window's page set: the Battle Arena's pages

Port-only, not native to v1.150 (#3910): the later client's Battle Arena
world pages and the Flag worlds' signs (later-arena-map.json, from
import_vsro_arena_maps.py), and the choice of the page set a player's M
window uses (native, Alexandria's expanded set, plus the arena's while
the shard runs it). world-map.ts owns the native pages and the layout
this builds on; nothing there depends on the arena.

===========================================================================
*/
import {
	decodeMapIcons,
	decodeWorldMapLayout,
	expandedWorldMapOn,
	type MapIcon,
	nativeLayout,
	type TownPage,
	type WorldMapLayout
} from "./world-map";

/*
================
ArenaMap

Port-only, not native to v1.150 (#3910): the later client's Battle Arena
pages (worldmap_mapinfo rows 6-11, import_vsro_arena_maps.py), their
captions' English text and the Flag worlds' signs. Absent unless the
later client was imported.
================
*/
export interface ArenaMap {
	readonly pages: readonly TownPage[];
	readonly strings: Readonly<Record<string, string>>;
	readonly icons: readonly MapIcon[];
}

// The catalogue's format tag (import_vsro_arena_maps.py CATALOG_FORMAT).
const ARENA_MAP_FORMAT = "sro-later-arena-map";

/*
================
decodeArenaMap

Reads later-arena-map.json: the pages in the published mapinfo row shape
(decodeWorldMapLayout reads them) with their caption keys, and the signs
in the published localinfo row shape (decodeMapIcons). Null for an
absent catalogue; a malformed one throws, as a broken import must not
pass for a missing one.
================
*/
export function decodeArenaMap( raw: unknown ): ArenaMap | null {
	if ( raw === null || raw === undefined ) return null;
	const catalog = raw as {
		format?: unknown;
		rows?: unknown;
		captions?: unknown;
		strings?: unknown;
		signs?: unknown;
	};
	if ( catalog.format !== ARENA_MAP_FORMAT || typeof catalog.captions !== "object" || !catalog.captions ) {
		throw Error( "Invalid arena map catalogue" );
	}
	const captions = catalog.captions as Record<string, unknown>;
	const pages = decodeWorldMapLayout( { rows: catalog.rows } ).extra.map( page => {
		const caption = captions[String( page.id )];
		if ( typeof caption !== "string" ) throw Error( "Arena map page " + page.id + " has no caption" );
		return { ...page, caption };
	} );
	const strings = Object.fromEntries(
		Object.entries( (catalog.strings ?? {}) as Record<string, unknown> )
			.filter( ( entry ): entry is [string, string] => typeof entry[1] === "string" )
	);
	return { pages, strings, icons: decodeMapIcons( { rows: catalog.signs ?? [] } ) };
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
withArenaPages

A layout with the arena pages among its extra pages, in page id order:
5758D0 walks the regional pages by ascending id and the first whose
boxes hold the pose wins (the small Score world's second gate lies in
the large one's box too, and page 6 answers).
================
*/
export function withArenaPages( layout: WorldMapLayout, arena: ArenaMap | null ): WorldMapLayout {
	if ( !arena ) return layout;
	return { overview: layout.overview, extra: [ ...arena.pages, ...layout.extra ].sort( ( a, b ) => a.id - b.id ) };
}

/*
================
chosenWorldMap

The pages and icons the M window uses for this player: the published
expanded set while Alexandria runs (expandedWorldMapOn), else the native
one, and the Battle Arena's pages and signs added while the shard runs it
(port-only, #3910). The window and its warm-up both ask here, so they
never disagree.
================
*/
export function chosenWorldMap(
	game: { readonly alexandria?: boolean; readonly battleArena?: unknown; } | null | undefined,
	data:
		| {
			readonly mapLayout?: WorldMapLayout;
			readonly mapIcons?: readonly MapIcon[];
			readonly expandedMapIcons?: readonly MapIcon[];
			readonly arenaMap?: ArenaMap | null;
		}
		| null
		| undefined
): { readonly layout: WorldMapLayout | undefined; readonly icons: readonly MapIcon[] | undefined; } {
	const expanded = expandedWorldMapOn( game );
	const layout = expanded ? data?.mapLayout : undefined;
	const icons = expanded ? data?.expandedMapIcons : data?.mapIcons;
	const arena = arenaMapOn( game ) ? data?.arenaMap ?? null : null;
	if ( !arena ) return { layout, icons };
	return { layout: withArenaPages( layout ?? nativeLayout(), arena ), icons: [ ...icons ?? [], ...arena.icons ] };
}

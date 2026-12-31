/*
===========================================================================

resources.ts - title metadata admission and collection across screen changes

Visible title rendering admits work; the UI frame collects it even after
world entry so completed metadata cannot retain shared asset slots.

===========================================================================
*/
import type { AssetOwner } from "@/engine/contracts/assets";
import type { FontAtlas } from "@/engine/foundation/rendering/ui-glyphs";
import { decodeUiFont } from "@/engine/foundation/rendering/ui-glyphs";
import { RES_LAYOUT_V1696_IMAGE_ROOT, resLayoutImages } from "@/engine/foundation/ui/res-layout";
import type { ResLayoutImages } from "@/engine/foundation/ui/res-layout";
import type { TitleLater, TitleLayout } from "./internal/title-contract";
const FONT_SLOT = 1;
const TITLE_RESOURCE_BYTES = 4 << 20;
// Port-only, not native (v1.696 interface, #5118): demand the later title assets separately.
const LATER_PATHS = [
	"/assets/cif/layouts-v1696/pstitle.json",
	"/assets/cif/layouts-v1696/pscharacterselect.json",
	"/assets/data/v1696-text/textuisystem.json",
	"/assets/data/res-ui-v1696/niflobbycharinfo.json",
	"/assets/data/res-ui-v1696/index.json",
	"/assets/text/textzonename.en.json"
];
// The slot of the v1.696 index, which names the stems shared with v1.150 (#5148).
const LATER_INDEX_SLOT = 10;
// The slot of the zone names: the lobby panel names the character's town.
const LATER_ZONES_SLOT = 11;
/*
================
decodeLaterImages

The v1.696 image set, each stem the index shares with v1.150 resolving to
the v1.150 file. An index without the list (a build before it) shares none.
================
*/
function decodeLaterImages( raw: unknown ): ResLayoutImages {
	if ( !raw || typeof raw !== "object" || Array.isArray( raw ) ) throw Error( "Invalid index" );
	const shared = (raw as { shared?: unknown; }).shared ?? [];
	if ( !Array.isArray( shared ) ) throw Error( "Invalid index shared list" );
	return resLayoutImages( RES_LAYOUT_V1696_IMAGE_ROOT, shared as string[] );
}
/*
================
createTitleResources
================
*/
export function createTitleResources(
	assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel">,
	base: string,
	sharedFont?: { readonly value: FontAtlas | null; }
) {
	// 0x748630 loads pstitle.txt; its EUROPE_SYSTEM branch differs from the
	// separate legacy pstitle_europe.txt (which includes Korean rating badges).
	const paths = [
		"/assets/cif/layouts/pstitle.json",
		"/assets/fonts/native-ui-font-atlas.json",
		"/assets/text/textuisystem.en.json",
		"/assets/cif/layouts/pscharacterselect_europe.json",
		"/assets/cif/layouts/pscharactercreate_europe.json",
		"/assets/cif/layouts/pscharactercreatechina.json"
	];
	const jobs = new Map<number, number>(), values: unknown[] = [];
	const allPaths = [ ...paths, ...LATER_PATHS ];
	let error: string | null = null, disposed = false;
	// Port-only, not native (v1.696 interface, #5118): later failures leave the retail title usable.
	let laterFailed = false, laterText: Record<string, string> | null = null;
	return {
		/*
		================
		step

		Demand gates new requests only, never collection of admitted work.
		================
		*/
		step( needed = true, later = false ) {
			if ( disposed ) return false;
			let changed = false;
			// The HUD owns glyph admission and retries. Only a standalone title loads its own font.
			if ( sharedFont && !values[FONT_SLOT] ) {
				values[FONT_SLOT] = sharedFont.value;
				changed = !!values[FONT_SLOT];
			}
			for ( const [index, id] of jobs ) {
				const result = assets.take( id );
				if ( !result ) continue;
				jobs.delete( index );
				changed = true;
				try {
					if ( result.kind === "error" ) throw Error( allPaths[index] + ": " + result.error.slice( 0, 180 ) );
					if ( result.kind !== "bytes" ) {
						throw Error( "Retail title resource unavailable: " + allPaths[index] );
					}
					const value: unknown = JSON.parse(
						new TextDecoder( "utf-8", { fatal: true } ).decode( result.buffer )
					);
					values[index] = index === FONT_SLOT ?
						decodeUiFont( value ) :
						index === LATER_INDEX_SLOT ?
						decodeLaterImages( value ) :
						value;
				} catch ( reason ) {
					if ( index >= paths.length ) laterFailed = true;
					else error = String( reason );
				}
			}
			if ( needed && !error ) {
				for ( let i = 0; i < (later ? allPaths.length : paths.length) && assets.available() > 0; i++ ) {
					if ( i === FONT_SLOT && sharedFont ) continue;
					if ( i >= paths.length && laterFailed ) continue;
					if ( !values[i] && !jobs.has( i ) ) {
						jobs.set( i, assets.request( new URL( allPaths[i]!, base ).href, TITLE_RESOURCE_BYTES ) );
					}
				}
			}
			return changed;
		},
		/*
		================
		data
		================
		*/
		data() {
			// Port-only, not native (v1.696 interface, #5118): merge the immutable text tables once.
			if ( !laterFailed && !laterText && values[2] && values[6] && values[7] && values[8] && values[9] ) {
				laterText = {
					...(values[2] as { entries: Record<string, string>; }).entries,
					...(values[8] as Record<string, string>)
				};
			}
			const laterReady = !laterFailed && values[6] && values[7] && values[9] && values[LATER_INDEX_SLOT] &&
				values[LATER_ZONES_SLOT];
			return values[0] && values[1] && values[2] && values[3] ?
				{
					creation: [ values[4], values[5] ] as (TitleLayout | undefined)[],
					nodes: (values[0] as TitleLayout).controlsByName,
					dockNodes: (values[3] as TitleLayout).controlsByName,
					dockSections: (values[3] as TitleLayout).sections,
					font: values[1] as FontAtlas,
					text: (values[2] as { entries: Record<string, string>; }).entries,
					// Port-only, not native (v1.696 interface, #5118): publish only a complete later set.
					later: laterReady && laterText ?
						{
							nodes: (values[6] as TitleLayout).controlsByName,
							dockNodes: (values[7] as TitleLayout).controlsByName,
							dockSections: (values[7] as TitleLayout).sections,
							text: laterText,
							charInfo: values[9] as TitleLater["charInfo"],
							images: values[LATER_INDEX_SLOT] as ResLayoutImages,
							zones: (values[LATER_ZONES_SLOT] as { entries: Record<string, string>; }).entries
						} satisfies TitleLater :
						undefined
				} :
				null;
		},
		/*
		================
		error
		================
		*/
		error: () => error,
		/*
		================
		dispose
		================
		*/
		dispose() {
			disposed = true;
			for ( const id of jobs.values() ) assets.cancel( id );
			jobs.clear();
			values.length = 0;
		}
	};
}

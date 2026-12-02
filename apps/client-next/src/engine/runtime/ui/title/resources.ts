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
import type { TitleLayout } from "./internal/title-contract";
const TITLE_RESOURCE_BYTES = 4 << 20;
// Port-only, not native (v1.696 interface, #5118): demand the later title assets separately.
const LATER_PATHS = [
	"/assets/cif/layouts-v1696/pstitle.json",
	"/assets/cif/layouts-v1696/pscharacterselect.json",
	"/assets/data/v1696-text/textuisystem.json",
	"/assets/data/res-ui-v1696/niflobbycharinfo.json"
];
/*
================
createTitleResources
================
*/
export function createTitleResources(
	assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel">,
	base: string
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
			for ( const [index, id] of jobs ) {
				const result = assets.take( id );
				if ( !result ) continue;
				jobs.delete( index );
				changed = true;
				try {
					if ( result.kind !== "bytes" ) {
						throw Error( "Retail title resource unavailable: " + allPaths[index] );
					}
					const value: unknown = JSON.parse(
						new TextDecoder( "utf-8", { fatal: true } ).decode( result.buffer )
					);
					values[index] = index === 1 ? decodeUiFont( value ) : value;
				} catch ( reason ) {
					if ( index >= paths.length ) laterFailed = true;
					else error = String( reason );
				}
			}
			if ( needed && !error ) {
				for ( let i = 0; i < (later ? allPaths.length : paths.length) && assets.available() > 0; i++ ) {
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
			return values[0] && values[1] && values[2] && values[3] ?
				{
					creation: [ values[4], values[5] ] as (TitleLayout | undefined)[],
					nodes: (values[0] as TitleLayout).controlsByName,
					dockNodes: (values[3] as TitleLayout).controlsByName,
					dockSections: (values[3] as TitleLayout).sections,
					font: values[1] as FontAtlas,
					text: (values[2] as { entries: Record<string, string>; }).entries,
					// Port-only, not native (v1.696 interface, #5118): publish only a complete later set.
					later: !laterFailed && laterText && values[6] && values[7] && values[9] ?
						{
							nodes: (values[6] as TitleLayout).controlsByName,
							dockNodes: (values[7] as TitleLayout).controlsByName,
							dockSections: (values[7] as TitleLayout).sections,
							text: laterText,
							charInfo: values[9] as {
								root: string;
								controls: {
									key: string;
									rect: readonly [number, number, number, number];
									texture: string;
									textKey: string;
								}[];
							}
						} :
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

/*
===========================================================================

res-layout-resources.ts - res_ui layout admission and lifetime

Owns the window layouts' requests and decoding: the native quest list and
its tracker (issue #4245), and the v1.188 Collection Book's two windows
(#4898), which are asked for only while the shard runs the book. The UI
calls step every frame, demand gates admission only, completions are
always collected so a closed window cannot retain the shared asset slots.
Named request/take calls also admit layouts from the v1.696 set, decoded
with the images the caller names (its root and the stems it shares with
v1.150, #5148). Dispose cancels any request this module still owns.

A missing Collection Book layout (a build whose VSRO import never ran) is
not a game error: the book window stays unoffered, and the quest windows
are unaffected. Nor is a missing quest layout (a build from a plain v1.150
client, #7181): the original quest page stands in (questsUnavailable).

===========================================================================
*/

import {
	decodeResLayout,
	RES_LAYOUT_V1696_IMAGE_ROOT,
	resLayoutImages,
	type ResLayout,
	type ResLayoutImages,
	type ResLayoutSet
} from "@/engine/foundation/ui/res-layout";
import type { AssetOwner } from "@/engine/contracts/assets";

// Quest and Collection Book published paths (#4245, #4898). These four live in
// the v1.696 set like every other consumer (#5148): the VSRO-only res-ui set
// has no producer on a shard that does not run the VSRO import, so asking for
// it 404s and the quest windows are never admitted.
const QUEST_LIST_PATH = "/assets/data/res-ui-v1696/questlist.json";
const QUEST_MINI_LIST_PATH = "/assets/data/res-ui-v1696/questminilist.json";
// The Collection Book: CNIFCollectionWnd and CNIFCollectionItemStoryWnd.
const COLLECTION_WINDOW_PATH = "/assets/data/res-ui-v1696/nifcollectionwnd.json";
const COLLECTION_STORY_PATH = "/assets/data/res-ui-v1696/nifcollectionitemstory.json";
// Bound each JSON layout request to one MiB.
const MAX_LAYOUT_BYTES = 1 << 20;
// The quest pair is always admitted; the book pair only on demand.
const QUEST_PATHS = [ QUEST_LIST_PATH, QUEST_MINI_LIST_PATH ] as const;
const COLLECTION_PATHS = [ COLLECTION_WINDOW_PATH, COLLECTION_STORY_PATH ] as const;
// Seed positions follow the ordered quest pair and Collection Book pair.
const COLLECTION_FIRST = QUEST_PATHS.length;
const SEEDED_LAYOUTS = QUEST_PATHS.length + COLLECTION_PATHS.length;
/*
================
Load
================
*/
type Load = { kind: "idle"; } | { kind: "loading"; id: number; } | { kind: "ready"; value: ResLayout; } | {
	kind: "failed";
	message: string;
} | { kind: "disposed"; };
/*
================
LayoutLoads

Mutable state for named layout admission and the quest error line.
================
*/
interface LayoutLoads {
	readonly assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel">;
	readonly base: string;
	readonly paths: string[];
	readonly images: (ResLayoutImages | null)[];
	readonly states: Load[];
	error: string | null;
}
/*
================
collectLayout

Collect one completion, retaining only quest errors for the HUD.
================
*/
function collectLayout( loads: LayoutLoads, i: number ): boolean {
	const state = loads.states[i]!;
	if ( state.kind !== "loading" ) return false;
	const result = loads.assets.take( state.id );
	if ( !result ) return false;
	try {
		if ( result.kind === "error" && result.absent ) {
			loads.states[i] = { kind: "failed", message: result.error };
			return true;
		}
		if ( result.kind !== "bytes" ) throw Error( "Res layout unavailable" );
		const value = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( result.buffer ) );
		loads.states[i] = { kind: "ready", value: decodeResLayout( value, loads.images[i] ) };
	} catch ( e ) {
		loads.states[i] = { kind: "failed", message: String( e ) };
		if ( i < QUEST_PATHS.length ) loads.error = String( e );
	}
	return true;
}
/*
================
admitLayout

Admit only an idle wanted entry while an asset slot is free.
================
*/
function admitLayout( loads: LayoutLoads, i: number, wanted: boolean | undefined ) {
	if ( !wanted || loads.states[i]?.kind !== "idle" || !(loads.assets.available() > 0) ) return;
	loads.states[i] = {
		kind: "loading",
		id: loads.assets.request( new URL( loads.paths[i]!, loads.base ).href, MAX_LAYOUT_BYTES )
	};
}
/*
================
createResLayoutResources
================
*/
export function createResLayoutResources(
	assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel">,
	base: string
) {
	const paths: string[] = [ ...QUEST_PATHS, ...COLLECTION_PATHS ];
	const images: (ResLayoutImages | null)[] = paths.map( () => null );
	const requested: boolean[] = paths.map( () => false );
	const states: Load[] = paths.map( () => ({ kind: "idle" }) );
	const loads: LayoutLoads = { assets, base, paths, images, states, error: null };
	return {
		/*
================
		request

		Port-only, not native (v1.696 interface, #5118): mark named layout
		demand sticky, reusing an existing entry when present. A v1.696
		layout decodes with setImages (the index's shared stems, #5148);
		without them it reads its own root only.
================
		*/
		request( set: ResLayoutSet, name: string, setImages?: ResLayoutImages ) {
			if ( !/^[a-z0-9_]+$/.test( name ) ) throw Error( "Invalid res layout name" );
			const path = `/assets/data/${set}/${name}.json`;
			let i = paths.indexOf( path );
			if ( i < 0 ) {
				i = paths.length;
				paths.push( path );
				images.push( null );
				states.push( { kind: "idle" } );
			}
			images[i] = set === "res-ui" ? null : setImages ?? resLayoutImages( RES_LAYOUT_V1696_IMAGE_ROOT );
			requested[i] = true;
		},
		/*
================
		take

		Read a ready layout without consuming it, unlike AssetOwner.take.
================
		*/
		take( set: ResLayoutSet, name: string ): ResLayout | null {
			if ( !/^[a-z0-9_]+$/.test( name ) ) throw Error( "Invalid res layout name" );
			const state = states[paths.indexOf( `/assets/data/${set}/${name}.json` )];
			return state?.kind === "ready" ? state.value : null;
		},
		/*
================
		step

		needed admits the quest layouts; collectionNeeded admits the book's
		two, only while the shard runs the book. A completion is always
		collected.
================
		*/
		step( needed = true, collectionNeeded = false ) {
			let changed = false;
			for ( let i = 0; i < states.length; i++ ) {
				const s = states[i]!;
				const wanted = (i < QUEST_PATHS.length ? needed : i < SEEDED_LAYOUTS ? collectionNeeded : false) ||
					requested[i];
				if ( s.kind === "loading" ) {
					changed = collectLayout( loads, i ) || changed;
					continue;
				}
				admitLayout( loads, i, wanted );
			}
			return changed;
		},
		/*
================
		data
================
		*/
		data(): { questList: ResLayout; questMiniList: ResLayout; } | null {
			const [list, mini] = states;
			if ( list?.kind !== "ready" || mini?.kind !== "ready" ) return null;
			return { questList: list.value, questMiniList: mini.value };
		},
		/*
================
		questsUnavailable

		Whether a quest layout will never arrive, so the original quest
		page is the quest window.
================
		*/
		questsUnavailable(): boolean {
			return states.slice( 0, QUEST_PATHS.length ).some( state => state.kind === "failed" );
		},
		/*
================
		collection

		The Collection Book's two layouts once both are decoded, or null
		while one is missing (the window is then drawn without them).
================
		*/
		collection(): { window: ResLayout; story: ResLayout; } | null {
			const window = states[COLLECTION_FIRST], story = states[COLLECTION_FIRST + 1];
			if ( window?.kind !== "ready" || story?.kind !== "ready" ) return null;
			return { window: window.value, story: story.value };
		},
		/*
================
		error
================
		*/
		error(): string | null {
			return loads.error;
		},
		/*
================
		dispose
================
		*/
		dispose() {
			for ( const s of states ) if ( s.kind === "loading" ) assets.cancel( s.id );
			states.fill( { kind: "disposed" } );
		}
	};
}

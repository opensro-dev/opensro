/*
===========================================================================

res-layout-resources.ts - res_ui layout admission and lifetime

Owns the window layouts' requests and decoding: the native quest list and
its tracker (issue #4245), and the v1.188 Collection Book's two windows
(#4898), which are asked for only while the shard runs the book. The UI
calls step every frame, demand gates admission only, completions are
always collected so a closed window cannot retain the shared asset slots.
Dispose cancels any request this module still owns.

A missing Collection Book layout (a build whose VSRO import never ran) is
not a game error: the book window stays unoffered, and the quest windows
are unaffected.

===========================================================================
*/

import { decodeResLayout, type ResLayout } from "@/engine/foundation/ui/res-layout";
import type { AssetOwner } from "@/engine/contracts/assets";
const QUEST_LIST_PATH = "/assets/data/res-ui/questlist.json";
const QUEST_MINI_LIST_PATH = "/assets/data/res-ui/questminilist.json";
// The v1.188 Collection Book: CNIFCollectionWnd and
// CNIFCollectionItemStoryWnd (scripts/vsro/import_vsro_res_layouts.py).
const COLLECTION_WINDOW_PATH = "/assets/data/res-ui/nifcollectionwnd.json";
const COLLECTION_STORY_PATH = "/assets/data/res-ui/nifcollectionitemstory.json";
const MAX_LAYOUT_BYTES = 1 << 20;
// The quest pair is always admitted; the book pair only on demand.
const QUEST_PATHS = [ QUEST_LIST_PATH, QUEST_MINI_LIST_PATH ] as const;
const COLLECTION_PATHS = [ COLLECTION_WINDOW_PATH, COLLECTION_STORY_PATH ] as const;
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
createResLayoutResources
================
*/
export function createResLayoutResources(
	assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel">,
	base: string
) {
	const paths = [ ...QUEST_PATHS, ...COLLECTION_PATHS ] as const;
	const states: Load[] = paths.map( () => ({ kind: "idle" }) );
	let error: string | null = null;
	return {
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
				const wanted = i < QUEST_PATHS.length ? needed : collectionNeeded;
				if ( s.kind === "loading" ) {
					const r = assets.take( s.id );
					if ( !r ) continue;
					changed = true;
					try {
						if ( r.kind !== "bytes" ) throw Error( "Res layout unavailable" );
						const value = JSON.parse(
							new TextDecoder( "utf-8", { fatal: true } ).decode( r.buffer )
						);
						states[i] = { kind: "ready", value: decodeResLayout( value ) };
					} catch ( e ) {
						states[i] = { kind: "failed", message: String( e ) };
						// Only the native quest windows feed the HUD's error line;
						// a missing book layout just leaves the book unoffered.
						if ( i < QUEST_PATHS.length ) error = String( e );
					}
				} else if ( wanted && s.kind === "idle" && assets.available() > 0 ) {
					states[i] = {
						kind: "loading",
						id: assets.request( new URL( paths[i]!, base ).href, MAX_LAYOUT_BYTES )
					};
				}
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
		collection

		The Collection Book's two layouts once both are decoded, or null
		while one is missing (the window is then drawn without them).
================
		*/
		collection(): { window: ResLayout; story: ResLayout; } | null {
			const [window, story] = states.slice( QUEST_PATHS.length );
			if ( window?.kind !== "ready" || story?.kind !== "ready" ) return null;
			return { window: window.value, story: story.value };
		},
		/*
================
		error
================
		*/
		error(): string | null {
			return error;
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

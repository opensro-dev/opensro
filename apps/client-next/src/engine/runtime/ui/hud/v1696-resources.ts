/*
===========================================================================
v1696-resources.ts - optional later-interface layout and text admission

Owns v1.696 HUD resinfo layouts, English text and the .2dt index. It requests
them only after the skin first turns on, then collects outstanding work even
after it turns off. Missing files are not game errors: each missing piece
falls back to v1.150. The .2dt layouts pass through res-layout-resources.
===========================================================================
*/
import type { AssetOwner } from "@/engine/contracts/assets";
import { decodeAuthoredLayout, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { nativeWindowSections } from "@/engine/foundation/ui/native-window-sections";
import {
	RES_LAYOUT_V1696_IMAGE_ROOT,
	resLayoutImages,
	type ResLayout,
	type ResLayoutImages,
	type ResLayoutSet
} from "@/engine/foundation/ui/res-layout";

// English UI text used by the later skin.
export const V1696_TEXT_PATH = "/assets/data/v1696-text/textuisystem.json";
// Published index of later .2dt layouts.
export const V1696_RES_UI_INDEX_PATH = "/assets/data/res-ui-v1696/index.json";
// Published later resinfo layouts.
export const V1696_LAYOUT_DIRECTORY = "/assets/cif/layouts-v1696/";
// Text is capped at four MiB and each other resource at one MiB.
const TEXT_BYTES = 4 << 20, LAYOUT_BYTES = 1 << 20;
// Fixed slots precede the append-only HUD layout list.
const TEXT_SLOT = 0, INDEX_SLOT = TEXT_SLOT + 1, FIRST_LAYOUT_SLOT = INDEX_SLOT + 1;
// Without an index every stem reads the v1.696 root, as before #5148.
const UNSHARED_IMAGES = resLayoutImages( RES_LAYOUT_V1696_IMAGE_ROOT );
// Append-only: the H/W briefs append their layouts.
export const V1696_HUD_LAYOUTS = [
	"ginterface",
	"ifplayerminiinfo",
	"ifpetminiinfo",
	"iftargetwindow",
	"iftw_player",
	"iftw_commonenemy",
	"iftw_jobplayer",
	"iftw_specialmob",
	"iftw_jobplayer_trijob2",
	"ifchatviewer",
	"ifextquickslot",
	"ifextquickslotoption",
	"ifextquickslotsecond",
	"ifquickstatewnd",
	"ifquickstatehalfwnd",
	"iftimerwnd",
	"iftimedrivenwnd",
	"ifgngwcrank"
] as const;
// Append-only: the H/W briefs append their res-ui layouts.
export const V1696_HUD_RES_UI = [ "nifundermenubar_title", "minimap" ] as const;
// Append-only: later windows are requested when first drawn.
export const V1696_WINDOW_LAYOUTS = [
	"ifitemmallusepoint",
	"ifitemmallconfirmslot",
	"ifghachaselectwnd",
	"ifcosinfo",
	// Port-only, not native (v1.696 interface, #5118): the later exchange window.
	"ifexchange"
] as const;
export const V1696_WINDOW_RES_UI = [
	"stallnetwork",
	"nifstallnetworkmsgbox",
	// Port-only, not native (v1.696 interface, #5118): summon party layout.
	"nifsummonpartyuserwnd",
	// Port-only, not native (v1.696 interface, #5118): the later party move window.
	"ui_return",
	// Port-only, not native (v1.696 interface, #5118): the later option window.
	"optionwnd"
] as const;
const FIRST_WINDOW_SLOT = FIRST_LAYOUT_SLOT + V1696_HUD_LAYOUTS.length;
/*
================
V1696HudData
================
*/
export interface V1696HudData {
	readonly layouts: Readonly<Record<string, AuthoredLayout>>;
	readonly resUi: Readonly<Record<string, ResLayout>>;
	readonly extended: readonly AuthoredLayout[];
	readonly extendedSecond: readonly AuthoredLayout[];
}
type Load = { kind: "idle"; } | { kind: "loading"; id: number; } | { kind: "ready"; } | { kind: "failed"; } | {
	kind: "disposed";
};
/*
================
v1696WindowSections

The v1.696 variant equals v1.150 until a window brief traces a difference;
this does not alter v1.150 admission.
================
*/
function v1696WindowSections( name: string ) {
	return nativeWindowSections( name );
}
/*
================
V1696Loads

State shared by the admission and completion helpers.
================
*/
interface V1696Loads {
	readonly assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel">;
	readonly base: string;
	readonly resLayouts: {
		request( set: ResLayoutSet, name: string, images?: ResLayoutImages ): void;
		take( set: ResLayoutSet, name: string ): ResLayout | null;
	};
	readonly paths: string[];
	readonly states: Load[];
	readonly layouts: Record<string, AuthoredLayout>;
	readonly windowLayouts: Record<string, AuthoredLayout>;
	readonly resUi: Record<string, ResLayout>;
	lines: Map<string, string>;
	extended?: readonly AuthoredLayout[];
	extendedSecond?: readonly AuthoredLayout[];
	// The index's image roots; null until it decodes.
	images: ResLayoutImages | null;
}
/*
================
decodeText

Retain only English string entries from the flat text table.
================
*/
function decodeText( raw: unknown ): Map<string, string> {
	if ( !raw || typeof raw !== "object" || Array.isArray( raw ) ) throw Error( "Invalid text" );
	return new Map(
		Object.entries( raw ).filter( ( entry ): entry is [string, string] => typeof entry[1] === "string" )
	);
}
/*
================
decodeIndex

Admit only requested HUD .2dt layouts actually listed by the publisher,
each resolving the stems the index shares with v1.150 to the v1.150 file
(#5148). An index without the list (a build before it) shares none.
================
*/
function decodeIndex( loads: V1696Loads, raw: unknown ) {
	if (
		!raw || typeof raw !== "object" || !Array.isArray( (raw as { layouts?: unknown; }).layouts ) ||
		!(raw as { layouts: unknown[]; }).layouts.every( name => typeof name === "string" )
	) throw Error( "Invalid index" );
	const index = raw as { layouts: string[]; shared?: unknown; };
	if ( index.shared !== undefined && !Array.isArray( index.shared ) ) throw Error( "Invalid index shared list" );
	const images = resLayoutImages( RES_LAYOUT_V1696_IMAGE_ROOT, (index.shared ?? []) as string[] );
	loads.images = images;
	for ( const name of V1696_HUD_RES_UI ) {
		if ( index.layouts.includes( name ) ) loads.resLayouts.request( "res-ui-v1696", name, images );
	}
}
/*
================
decodeCompletion

Each named slot has one immutable decoded representation.
================
*/
function decodeCompletion( loads: V1696Loads, i: number, raw: unknown ) {
	if ( i === TEXT_SLOT ) {
		loads.lines = decodeText( raw );
		return;
	}
	if ( i === INDEX_SLOT ) {
		decodeIndex( loads, raw );
		return;
	}
	// Port-only, not native (v1.696 interface, #5118): keep on-demand windows separate from HUD publication.
	if ( i >= FIRST_WINDOW_SLOT ) {
		const name = V1696_WINDOW_LAYOUTS[i - FIRST_WINDOW_SLOT]!;
		loads.windowLayouts[name] = decodeAuthoredLayout( raw, v1696WindowSections( name ) );
		return;
	}
	const name = V1696_HUD_LAYOUTS[i - FIRST_LAYOUT_SLOT]!;
	loads.layouts[name] = decodeAuthoredLayout( raw, v1696WindowSections( name ) );
	// Port-only, not native (v1.696 interface, #5118): admit each alternate bar section separately.
	if ( name === "ifextquickslot" ) {
		loads.extended = [ "Type1", "Type2", "Type3", "Type4", "Option" ].map( section =>
			decodeAuthoredLayout( raw, [ section ] )
		);
	}
	if ( name === "ifextquickslotsecond" ) {
		loads.extendedSecond = [ "SecondType1", "SecondType2", "SecondType3", "SecondType4" ].map( section =>
			decodeAuthoredLayout( raw, [ section ] )
		);
	}
}
/*
================
collectV1696

Collect one completion even when the preview was switched off.
================
*/
function collectV1696( loads: V1696Loads, i: number ): boolean {
	const state = loads.states[i]!;
	if ( state.kind !== "loading" ) return false;
	const result = loads.assets.take( state.id );
	if ( !result ) return false;
	try {
		if ( result.kind !== "bytes" ) throw Error( "Unavailable" );
		const raw: unknown = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( result.buffer ) );
		decodeCompletion( loads, i, raw );
		loads.states[i] = { kind: "ready" };
	} catch {
		loads.states[i] = { kind: "failed" };
	}
	return true;
}
/*
================
admitV1696

Admit an idle slot only while the asset owner has capacity.
================
*/
function admitV1696( loads: V1696Loads, i: number ) {
	if ( loads.states[i]?.kind !== "idle" || !(loads.assets.available() > 0) ) return;
	loads.states[i] = {
		kind: "loading",
		id: loads.assets.request(
			new URL( loads.paths[i]!, loads.base ).href,
			i === TEXT_SLOT ? TEXT_BYTES : LAYOUT_BYTES
		)
	};
}
/*
================
refreshResUi

Capture newly ready shared layouts without consuming them.
================
*/
function refreshResUi( loads: V1696Loads ): boolean {
	let changed = false;
	for ( const name of V1696_HUD_RES_UI ) {
		const value = loads.resLayouts.take( "res-ui-v1696", name );
		if ( !value || loads.resUi[name] === value ) continue;
		loads.resUi[name] = value;
		changed = true;
	}
	return changed;
}
/*
================
settled

HUD publication waits until every directly owned file settled.
================
*/
function settled( states: readonly Load[] ): boolean {
	for ( let i = 0; i < FIRST_WINDOW_SLOT; i++ ) {
		const state = states[i]!;
		if ( state.kind !== "ready" && state.kind !== "failed" ) return false;
	}
	return true;
}
/*
================
createV1696Resources
================
*/
export function createV1696Resources(
	assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel">,
	base: string,
	resLayouts: {
		request( set: ResLayoutSet, name: string, images?: ResLayoutImages ): void;
		take( set: ResLayoutSet, name: string ): ResLayout | null;
	}
) {
	const paths = [
		V1696_TEXT_PATH,
		V1696_RES_UI_INDEX_PATH,
		...V1696_HUD_LAYOUTS.map( name => V1696_LAYOUT_DIRECTORY + name + ".json" ),
		...V1696_WINDOW_LAYOUTS.map( name => V1696_LAYOUT_DIRECTORY + name + ".json" )
	];
	const states: Load[] = paths.map( () => ({ kind: "idle" }) );
	const layouts: Record<string, AuthoredLayout> = {}, resUi: Record<string, ResLayout> = {};
	const windowLayouts: Record<string, AuthoredLayout> = {};
	const demanded = V1696_WINDOW_LAYOUTS.map( () => false );
	let on = false;
	let armed = false, data: V1696HudData | null = null;
	const loads: V1696Loads = {
		assets,
		base,
		resLayouts,
		paths,
		states,
		layouts,
		windowLayouts,
		resUi,
		lines: new Map(),
		images: null
	};
	/*
	================
	images

	The image roots every on-demand .2dt window decodes with: the index's
	shared stems once it decoded, the v1.696 root alone if it failed, and
	null while it is still loading. The layout store reads the roots of the
	last request when it decodes, so a window requested before the index
	would miss the shared list (#5148).
	================
	*/
	function images(): ResLayoutImages | null {
		if ( loads.images ) return loads.images;
		return states[INDEX_SLOT]!.kind === "failed" ? UNSHARED_IMAGES : null;
	}
	return {
		/*
================
		step

		Port-only, not native (v1.696 interface, #5118): arm on demand;
		admission remains sticky and completions are collected while off.
		`borrowed` arms the text, index and shared stems without turning
		the skin on: a later window the default interface opens too (the
		Title window, #5856) reads its art through images() while
		window() and resUiWindow() stay null for every other caller.
================
		*/
		step( wanted: boolean, borrowed = false ): boolean {
			if ( states[TEXT_SLOT]?.kind === "disposed" ) return false;
			on = wanted;
			if ( wanted || borrowed ) armed = true;
			if ( !armed ) return false;
			let changed = false, hudChanged = false;
			for ( let i = 0; i < states.length; i++ ) {
				if ( states[i]!.kind === "loading" ) {
					const collected = collectV1696( loads, i );
					changed = collected || changed;
					hudChanged = hudChanged || (i < FIRST_WINDOW_SLOT && collected);
					continue;
				}
				if ( i < FIRST_WINDOW_SLOT || demanded[i - FIRST_WINDOW_SLOT] ) admitV1696( loads, i );
			}
			if ( refreshResUi( loads ) ) {
				changed = true;
				hudChanged = true;
			}
			if ( settled( states ) && (!data || hudChanged) ) {
				data = {
					layouts: { ...layouts },
					resUi: { ...resUi },
					extended: loads.extended ?? [],
					extendedSecond: loads.extendedSecond ?? []
				};
				changed = true;
			}
			return changed;
		},
		/*
================
		window
================
		*/
		window( name: typeof V1696_WINDOW_LAYOUTS[number] ): AuthoredLayout | null {
			// Port-only, not native (v1.696 interface, #5118): request a window only when drawn.
			if ( !on ) return null;
			demanded[V1696_WINDOW_LAYOUTS.indexOf( name )] = true;
			return windowLayouts[name] ?? null;
		},
		/*
================
		resUiWindow
================
		*/
		resUiWindow( name: typeof V1696_WINDOW_RES_UI[number] ): ResLayout | null {
			// Port-only, not native (v1.696 interface, #5118): defer .2dt windows until drawn.
			const roots = on ? images() : null;
			if ( !roots ) return null;
			resLayouts.request( "res-ui-v1696", name, roots );
			return resLayouts.take( "res-ui-v1696", name );
		},
		/*
================
		laterLayout

		A .2dt window the default interface opens too: the Title window and the
		craft windows, while step() holds the art borrowed for them.
================
		*/
		laterLayout( name: string ): ResLayout | null {
			const roots = images();
			if ( !roots ) return null;
			resLayouts.request( "res-ui-v1696", name, roots );
			return resLayouts.take( "res-ui-v1696", name );
		},
		images,
		/*
================
		hud

		Return cached data once text, index and all HUD layouts settle.
================
		*/
		hud: () => data,
		/*
================
		text

		Return the English line, or null when it is missing.
================
		*/
		text: ( key: string ) => loads.lines.get( key ) ?? null,
		/*
================
		dispose

		Cancel outstanding requests and make every slot terminal.
================
		*/
		dispose() {
			for ( const state of states ) if ( state.kind === "loading" ) assets.cancel( state.id );
			states.fill( { kind: "disposed" } );
			on = false;
		}
	};
}

/*
===========================================================================

under-menu-bar-v1696.ts - optional later underbar and its menu

Owns the menu state and draws the later layout at its bottom-centred origin.

===========================================================================
*/
import { nativeImageFile } from "@/engine/foundation/assets/native-image-path";
import type { UiControl, UiEvent, UiQuad, UiRect } from "@/engine/contracts/ui";
import { createRetainedLayout } from "@/engine/foundation/ui/retained-layout";
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import {
	anchorResLayout,
	resLayoutFramePrefix,
	resLayoutGaugeQuad,
	resLayoutImagePath,
	resLayoutUvRect,
	type ResLayout,
	type ResLayoutControl
} from "@/engine/foundation/ui/res-layout";
import { expPercent, expSegments, MENU_HOTKEYS, MENU_ROWS } from "@/engine/foundation/ui/under-menu-bar";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudView } from "./hud-view";
import type { UnderBarHudDeps } from "./under-bar-hud";
import { ACTIVATION_CLEAN, ACTIVATION_DIRTY, ACTIVATION_NONE } from "./hud-view";

const BAR_HEIGHT = 68; // CNIFUnderMenuBar 0x7ed981
const BAR_WIDTH = 800; // CNIFUnderMenuBar 0x7ed981
const POPUP_LIFT = 104; // 0x80aa6d versus 0x6a0ca9
const MENU_FRAME = 59; // nifundermenubar_title.2dt
const MENU_TILE = 62; // nifundermenubar_title.2dt
const MENU_ICON = 100; // nifundermenubar_title.2dt
const MENU_TEXT = 200; // nifundermenubar_title.2dt
const STALL_ROW = 117; // 0xe38d9d
const STALL_ACTION = 1009; // actionwnddata
const COLLECTION_ROW = 104; // nifundermenubar_title.2dt
const CRAFT_ROW = 115; // nifundermenubar_title.2dt
const FIRST_EXP = 20; // 0xe3626b
const EXP_COUNT = 10; // 0xe3626b
const SP_GAUGE = 5; // 0xe363f1
const MENU_BUTTON = 4; // nifundermenubar_title.2dt
const MENU_SEPARATORS = [ 70, 79, 98 ] as const; // nifundermenubar_title.2dt
const WHITE = [ 1, 1, 1, 1 ] as const;
const DIM = [ 1, 1, 1, 0.5 ] as const;
const BUTTONS = [
	[ 6, "ub-character", "UIIT_STT_TOGGLE_CHARACTER", "Character" ],
	[ 7, "ub-inventory", "UIIT_STT_TOGGLE_INVENTORY", "Inventory" ],
	[ 8, "ub-skill", "UIIT_STT_TOGGLE_SKILL", "Skill" ],
	[ 9, "ub-mall", "UIIT_STT_SILKMALL_SHORT_KEY", "Mall" ],
	[ 19, "hotbar-next", "", "Next quickslot bar" ],
	[ 18, "hotbar-prev", "", "Previous quickslot bar" ],
	[ MENU_BUTTON, "ub-menu", "", "Menu" ]
] as const; // nifundermenubar_title.2dt
const ROUTES: Readonly<Record<string, string>> = {
	"ub-character": "toggle-window:Character",
	"ub-inventory": "toggle-window:Inventory",
	"ub-skill": "toggle-window:Skills",
	"ub-mall": "item-mall"
}; // Port-only, not native (v1.696 interface, #5118): route later buttons to existing windows.

/*
================
child
================
*/
export function child( layout: ResLayout, parent: ResLayoutControl, id: number ): ResLayoutControl | undefined {
	// Frame-path callers resolve children through here (#5424): a mapped
	// copy of the whole child list per lookup was pure churn, so walk the
	// keys in order and stop at the match, as the copy's find did.
	for ( const key of parent.children ) {
		const node = layout.controls[key];
		if ( node?.id === id ) return node;
	}
	return undefined;
}

/*
================
controlRect
================
*/
export function controlRect( layout: ResLayout, node: ResLayoutControl, origin: readonly [number, number] ): UiRect {
	return [
		node.rect[0] - layout.root.rect[0] + origin[0],
		node.rect[1] - layout.root.rect[1] + origin[1],
		node.rect[2],
		node.rect[3]
	];
}

/*
================
createUnderMenuBarV1696
================
*/
export function createUnderMenuBarV1696( deps: UnderBarHudDeps ) {
	let menuOpen = false;
	let cache:
		| ReturnType<
			typeof createRetainedLayout<{ quads: UiQuad[]; controls: UiControl[]; blocks: UiRect[]; paths: string[]; }>
		>
		| null = null;
	/*
	================
	layout
	================
	*/
	function layout( compact: boolean ): ResLayout | null {
		// Port-only, not native (v1.696 interface, #5118): admit the later bar only when its data exists.
		return !compact && deps.skin.v1696() ? deps.v1696.hud()?.resUi.nifundermenubar_title ?? null : null;
	}
	/*
	================
	active
	================
	*/
	function active( compact: boolean ) {
		return layout( compact ) !== null;
	}
	/*
	================
	height
	================
	*/
	function height( compact: boolean ) {
		return active( compact ) ? BAR_HEIGHT : 52;
	}
	/*
	================
	popupLift
	================
	*/
	function popupLift( compact = false ) {
		return active( compact ) ? POPUP_LIFT : 0;
	}
	/*
	================
	paintImage
	================
	*/
	function paintImage(
		frame: UiAuthoredFrame,
		node: ResLayoutControl,
		r: UiRect,
		tint: UiQuad["color"] = WHITE,
		stem = node.texture
	) {
		const path = resLayoutImagePath( stem, deps.v1696.hud()!.resUi.nifundermenubar_title!.images );
		if ( path ) deps.draw.image( frame, r, path, tint, resLayoutUvRect( node.uv ) ?? undefined );
	}
	/*
	================
	paintText
	================
	*/
	function paintText( frame: UiAuthoredFrame, r: UiRect, text: string ) {
		frame.quads.push( ...frame.text.quads( text, r, frame.full, WHITE ) );
	}
	/*
	================
	paintButton
	================
	*/
	function paintButton(
		frame: UiAuthoredFrame,
		node: ResLayoutControl,
		r: UiRect,
		id: string,
		label: string,
		disabled = false
	) {
		const face = disabled ?
			"_disable" :
			frame.pressed === id ?
			"_press" :
			frame.hover === id || frame.focus === id ?
			"_focus" :
			"";
		const stem = node.texture.replace( /\.(ddj|png)$/i, "" ) + face;
		paintImage( frame, node, r, WHITE, stem );
		frame.controls.push( { id, label, kind: "button", rect: r, disabled } );
	}
	/*
	================
	menuLabel

	A row's caption: its hotkey template with the key filled in when the
	later table has one, else the row's own text.
	================
	*/
	function menuLabel( row: typeof MENU_ROWS[number], fallback: string ): string {
		const hotkey = (MENU_HOTKEYS as Readonly<Record<number, readonly [string, string]>>)[row.id];
		const template = hotkey ? deps.skin.text( hotkey[0], "" ) : "";
		return template ? template.replace( "%s", hotkey![1] ) : deps.skin.text( row.textKey, fallback );
	}
	/*
	================
	rowOpens

	Two rows open windows only some shards have.
	================
	*/
	function rowOpens( row: typeof MENU_ROWS[number] ): boolean {
		if ( row.id === COLLECTION_ROW ) return deps.collectionBook();
		if ( row.id === CRAFT_ROW ) return deps.crafting();
		return !!row.target;
	}
	/*
	================
	paintMenuRow
	================
	*/
	function paintMenuRow(
		frame: UiAuthoredFrame,
		layout: ResLayout,
		origin: readonly [number, number],
		parent: ResLayoutControl,
		row: typeof MENU_ROWS[number]
	) {
		const node = child( layout, parent, row.id );
		if ( !node ) return;
		const disabled = !rowOpens( row );
		const icon = child( layout, node, MENU_ICON ), text = child( layout, node, MENU_TEXT );
		const label = menuLabel( row, text?.text || row.textKey );
		paintButton( frame, node, controlRect( layout, node, origin ), "ub-menu:" + row.id, label, disabled );
		if ( icon ) paintImage( frame, icon, controlRect( layout, icon, origin ), disabled ? DIM : WHITE );
		if ( text ) paintText( frame, controlRect( layout, text, origin ), label );
	}
	/*
	================
	paintMenu
	================
	*/
	function paintMenu( frame: UiAuthoredFrame, layout: ResLayout, origin: readonly [number, number] ) {
		const node = child( layout, layout.root, MENU_FRAME );
		if ( !node ) return;
		const rect = controlRect( layout, node, origin ), prefix = resLayoutFramePrefix( node.frame, layout.images );
		const paths = frameParts().map( part => nativeImageFile( prefix + part ) );
		frame.paths.push( ...paths );
		frame.quads.push(
			...frameRing(
				rect,
				frameParts().map( part => nativeImageFile( prefix + part ) ),
				paths.map( path => frame.resources.size( path ) ),
				frame.full
			)
		);
		frame.blocks.push( rect );
		for ( const id of [ MENU_TILE, ...MENU_SEPARATORS ] ) {
			const element = child( layout, node, id );
			if ( element ) {
				paintImage(
					frame,
					element,
					controlRect( layout, element, origin ),
					WHITE,
					element.texture || element.frame
				);
			}
		}
		for ( const row of MENU_ROWS ) paintMenuRow( frame, layout, origin, node, row );
	}
	/*
	================
	paintGauge
	================
	*/
	function paintGauge(
		frame: UiAuthoredFrame,
		layout: ResLayout,
		origin: readonly [number, number],
		id: number,
		ratio: number
	) {
		const node = child( layout, layout.root, id );
		if ( !node ) return;
		const quad = resLayoutGaugeQuad( controlRect( layout, node, origin ), ratio, resLayoutUvRect( node.uv ) );
		if ( quad ) {
			deps.draw.image( frame, quad.rect, resLayoutImagePath( node.texture, layout.images ), WHITE, quad.uv );
		}
	}
	/*
	================
	paintBar
	================
	*/
	function paintBar( frame: UiAuthoredFrame, view: HudView, layout: ResLayout, origin: readonly [number, number] ) {
		const root = layout.root, game = view.game, level = game?.progression?.level ?? 0;
		const percent = expPercent(
			Number( BigInt( game?.progression?.experience ?? 0 ) ),
			Number( BigInt( deps.levels.get( level )?.[0] ?? 0 ) )
		);
		const segments = expSegments( percent );
		paintImage( frame, root, [ origin[0], origin[1], BAR_WIDTH, BAR_HEIGHT ] );
		frame.blocks.push( [ origin[0], origin[1], BAR_WIDTH, BAR_HEIGHT ] );
		// The pet strip (id 16) stays unpainted: what the native bar fills it
		// with is untraced, and an empty strip reads as a broken window.
		for ( const id of [ 2, 3 ] ) {
			const node = child( layout, root, id );
			if ( node ) paintImage( frame, node, controlRect( layout, node, origin ) );
		}
		paintGauge( frame, layout, origin, SP_GAUGE, deps.spGauge.current() );
		for ( let i = 0; i < EXP_COUNT; i++ ) paintGauge( frame, layout, origin, FIRST_EXP + i, segments.fills[i]! );
		for (
			const [id, value] of [
				[ 10, String( segments.full ) ],
				[ 11, deps.skin.text( "UIIT_STT_SKILLPOINT", "Skill point" ) ],
				[ 12, String( game?.progression?.skillPoints ?? 0 ) ],
				[ 13, deps.skin.text( "UIIT_STT_LEVEL_LV", "Lv" ) + ". " + level ],
				[ 14, "EXP" ],
				[ 15, percent.toFixed( 2 ) + " %" ],
				[ 17, segments.segmentPercent + "%" ],
				[ 57, "F" + (view.hotbarPage + 1) ]
			] as const
		) {
			const node = child( layout, root, id );
			if ( node ) paintText( frame, controlRect( layout, node, origin ), value );
		}
		for ( const [id, route, key, fallback] of BUTTONS ) {
			const node = child( layout, root, id );
			if ( node ) {
				paintButton(
					frame,
					node,
					controlRect( layout, node, origin ),
					route,
					key ? deps.skin.text( key, fallback ) : fallback
				);
			}
		}
		if ( menuOpen ) paintMenu( frame, layout, origin );
	}
	/*
	================
	draw
	================
	*/
	function draw( frame: UiAuthoredFrame, view: HudView ) {
		const current = layout( !!view.compact );
		if ( !current ) {
			menuOpen = false;
			return;
		}
		const origin = anchorResLayout( current, "bottomCentre", { width: frame.w, height: frame.h } );
		cache ??= createRetainedLayout();
		deps.draw.retainedHud( frame, cache, [
			current,
			view.layoutResourcesRevision,
			frame.w,
			frame.h,
			frame.hover,
			frame.pressed,
			frame.focus,
			view.game?.progression?.experience,
			view.game?.progression?.level,
			view.game?.progression?.skillExperience,
			view.game?.progression?.skillPoints,
			deps.spGauge.current(),
			view.hotbarPage,
			menuOpen,
			deps.skin.revision(),
			deps.collectionBook(),
			deps.crafting()
		], () => paintBar( frame, view, current, origin ) );
	}
	/*
	================
	activate
	================
	*/
	function activate( id: string ) {
		if ( !active( false ) ) return ACTIVATION_NONE;
		if ( id === "ub-menu" ) {
			menuOpen = !menuOpen;
			return ACTIVATION_DIRTY;
		}
		if ( id.startsWith( "ub-menu:" ) ) {
			const row = MENU_ROWS.find( entry => entry.id === Number( id.slice( 8 ) ) );
			if ( !row || !rowOpens( row ) ) return ACTIVATION_CLEAN;
			menuOpen = false;
			if ( row.id === STALL_ROW ) deps.runAction( STALL_ACTION );
			else deps.route( row.target );
			return ACTIVATION_DIRTY;
		}
		if ( !ROUTES[id] ) return ACTIVATION_NONE;
		deps.route( ROUTES[id]! );
		return ACTIVATION_DIRTY;
	}
	/*
	================
	event
	================
	*/
	function event( event: UiEvent ) {
		// Port-only, not native (v1.696 interface, #5118): a hidden menu never consumes input.
		if ( !active( false ) ) {
			menuOpen = false;
			return false;
		}
		if ( !menuOpen ) return false;
		if ( event.kind === "key" && event.code === "Escape" ) {
			menuOpen = false;
			return true;
		}
		if ( event.kind === "press" && event.id && event.id !== "ub-menu" && !event.id.startsWith( "ub-menu:" ) ) {
			menuOpen = false;
		}
		return false;
	}
	/*
	================
	dismiss
	================
	*/
	function dismiss() {
		menuOpen = false;
	}
	return { layout, active, height, popupLift, draw, activate, event, dismiss };
}

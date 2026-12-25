/*
===========================================================================

quickslot-bar-paint.ts - draw a movable shortcut bar and its options box

The native extended quickslot bar's layouts (ifextquickslot, the four
orientations) and its option box (ifextquickslotoption), drawn for
whichever bar is handed in: the extended bar (extended-quickslot-hud.ts)
and the port-only Click bar (click-bar-hud.ts). The bar's owner keeps its
state; this file owns none. Control ids start with the bar's prefix.

===========================================================================
*/
import type { UiControl, UiRect } from "@/engine/contracts/ui";
import {
	authoredPaintOrder,
	authoredRect,
	type AuthoredControl,
	type AuthoredLayout
} from "@/engine/foundation/ui/authored-layout";
import { nativeImageState } from "@/engine/foundation/assets/native-image-path";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudView } from "./hud-view";
import type { createHudDraw } from "./hud-draw";
import type { InterfaceSkin } from "./interface-skin";
import type { V1696HudData } from "./v1696-resources";

const CHECK_BUTTON = "Media/interface/ifcommon/com_checkbutton.ddj";
// Authored control ids of the bar.
const HEADER_ID = 10;
const FIRST_FRAME_ID = 20;
// First slot proxy ID of the extended bar (548700 fades the proxies, ids 100-109; 548E70 draws the linked under-bar slot on each).
const FIRST_SLOT_ID = 100;
const FIRST_HEADER_BUTTON_ID = 11;
const HEADER_BUTTONS = [ "options", "horizontal", "vertical", "open" ] as const;
export type QuickslotBarPart = typeof HEADER_BUTTONS[number] | "drag";
// The options frame's index among the extended layouts.
const OPTIONS_LAYOUT_INDEX = 4;
// Authored control ids of the options box.
const FIRST_CHECKBOX_ID = 25;
const CHECKBOXES = [
	[ "transparent", "Transparency" ],
	[ "slot-lock", "Lock shortcuts" ],
	[ "position-lock", "Lock position" ],
	[ "double", "Two rows or columns" ]
] as const;
const CONFIRM_BUTTON_ID = 35;
const APPLY_BUTTON_ID = 36;
const LATER_SECOND_LABEL_ID = 37; // v1.696 ifextquickslotoption
const LATER_SECOND_CHECK_ID = 38; // v1.696 ifextquickslotoption
const SECOND_DRAFT_INDEX = 4; // the draft row the v1.696 check edits
const OPTIONS_WIDTH = 290;
const OPTIONS_HEIGHT = 223;
const LATER_OPTIONS_HEIGHT = 256; // v1.696 ifextquickslotoption
// Native 548700 applies alpha 0x6E to the bar's boards.
const BOARD_ALPHA = 0x6e / 0xff;

/*
================
QuickslotBar

A bar as its owner lends it. slot maps a cell, 0-9, to its slot number;
label names a header part for a screen reader.
================
*/
export interface QuickslotBar {
	readonly prefix: "ext" | "click-bar";
	readonly open: boolean;
	readonly vertical: boolean;
	readonly double: boolean;
	readonly transparent: boolean;
	readonly slotLock: boolean;
	readonly positionLock: boolean;
	slot( index: number ): number;
	label( part: QuickslotBarPart ): string;
}

/*
================
QuickslotBarPlace
================
*/
export interface QuickslotBarPlace {
	readonly bar: QuickslotBar;
	readonly layout: AuthoredLayout;
	readonly header: AuthoredControl;
	readonly x: number;
	readonly y: number;
}

/*
================
QuickslotOptionsBox

draft holds the checkboxes in authored order; later asks for the v1.696 box.
================
*/
export interface QuickslotOptionsBox {
	readonly bar: QuickslotBar;
	readonly draft: readonly boolean[];
	readonly later?: boolean;
	readonly header: AuthoredControl;
	readonly x: number;
	readonly y: number;
	readonly title?: string;
}

/*
================
QuickslotBarPaintDeps
================
*/
export interface QuickslotBarPaintDeps {
	draw: ReturnType<typeof createHudDraw>;
	hotbar: {
		quickSlotCell(
			frame: UiAuthoredFrame,
			view: HudView,
			slot: number,
			r: UiRect,
			label: string,
			options?: { locked?: boolean; iconAlpha?: number; }
		): void;
	};
	hudCopy( key: string ): string;
	skin: InterfaceSkin;
	v1696: { hud(): V1696HudData | null; };
}

/*
================
createQuickslotBarPaint
================
*/
export function createQuickslotBarPaint( deps: QuickslotBarPaintDeps ) {
	const { authoredImage, authoredButton, nativeFrame, image, authoredLabeledButton, authoredChrome } = deps.draw;
	/*
	================
	barNode

	Paint one bar child. 548700 sets alpha 0x6E on the bar's own boards and
	on its slot proxies (ids 100-109), but a proxy draws nothing itself:
	548E70 moves the linked under-bar slot onto it and renders that slot
	(A00F20), whose alpha is its own times its real parent's, the opaque
	under-bar (5405D0 reads 53CF20). Icons stay opaque; only the frames fade.
	================
	*/
	function barNode( frame: UiAuthoredFrame, view: HudView, node: AuthoredControl, place: QuickslotBarPlace ): void {
		const { bar, x, y } = place;
		if ( node.id >= FIRST_SLOT_ID ) {
			if ( !bar.open ) return;
			const index = node.id - FIRST_SLOT_ID;
			const r = authoredRect( node, x, y );
			deps.hotbar.quickSlotCell( frame, view, bar.slot( index ), r, String( index + 1 ), {
				locked: bar.slotLock
			} );
			return;
		}
		const firstQuad = frame.quads.length;
		const button = HEADER_BUTTONS[node.id - FIRST_HEADER_BUTTON_ID];
		if ( node.id === HEADER_ID || node.id >= FIRST_FRAME_ID && bar.open ) authoredImage( frame, node, x, y );
		else if ( button ) {
			authoredButton( frame, node, x, y, bar.prefix + "-" + button, bar.label( button ) );
		}
		if ( bar.transparent ) fade( frame, firstQuad );
	}
	/*
	================
	fade
	================
	*/
	function fade( frame: UiAuthoredFrame, firstQuad: number ): void {
		for ( let i = firstQuad; i < frame.quads.length; i++ ) {
			const quad = frame.quads[i]!, [red, green, blue, alpha] = quad.color;
			frame.quads[i] = { ...quad, color: [ red, green, blue, alpha * BOARD_ALPHA ] };
		}
	}
	/*
	================
	bar
	================
	*/
	function bar( frame: UiAuthoredFrame, view: HudView, place: QuickslotBarPlace ): void {
		frame.controls.push( {
			id: place.bar.prefix + "-drag",
			label: place.bar.label( "drag" ),
			kind: "button",
			rect: authoredRect( place.header, place.x, place.y ),
			draggable: !place.bar.positionLock
		} );
		for ( const node of authoredPaintOrder( place.layout ) ) barNode( frame, view, node, place );
	}
	/*
	================
	optionsOrigin

	Beside a vertical bar, above or below a horizontal one, on the side
	with more room.
	================
	*/
	function optionsOrigin(
		frame: UiAuthoredFrame,
		box: QuickslotOptionsBox,
		height: number
	): readonly [number, number] {
		const { bar, header, x, y } = box, [, , headerWidth, headerHeight] = header.rect;
		const beside = x < frame.w / 2 ? x + headerWidth : x - OPTIONS_WIDTH;
		const over = y < frame.h / 2 ? y + headerHeight : y - height;
		return [
			Math.max( 0, Math.min( frame.w - OPTIONS_WIDTH, bar.vertical ? beside : x ) ),
			Math.max( 0, Math.min( frame.h - height, bar.vertical ? y : over ) )
		];
	}
	/*
	================
	check
	================
	*/
	function check( frame: UiAuthoredFrame, r: UiRect, id: string, label: string, selected: boolean ): void {
		image( frame, r, nativeImageState( CHECK_BUTTON, selected ? "_on" : "_off" ) );
		const control: UiControl = { id, label, kind: "button", rect: r, selected };
		frame.controls.push( control );
	}
	/*
	================
	optionNode
	================
	*/
	function optionNode(
		frame: UiAuthoredFrame,
		node: AuthoredControl,
		box: QuickslotOptionsBox,
		origin: readonly [number, number],
		later: boolean
	): void {
		const [x, y] = origin, { prefix } = box.bar, row = CHECKBOXES[node.id - FIRST_CHECKBOX_ID];
		if ( later && node.id === LATER_SECOND_LABEL_ID ) {
			const label = deps.skin.text( "UIIT_STT_ADD_QUICKSLOT_EXSLOT2", "Extended Slot 2" );
			deps.draw.authoredText( frame, node, x, y, label );
			return;
		}
		// Port-only, not native (v1.696 interface, #5118): second-bar option joins the existing draft.
		if ( later && node.id === LATER_SECOND_CHECK_ID ) {
			check(
				frame,
				authoredRect( node, x, y ),
				"ext-second",
				"Extended Slot 2",
				!!box.draft[SECOND_DRAFT_INDEX]
			);
			return;
		}
		if ( row ) {
			const selected = !!box.draft[node.id - FIRST_CHECKBOX_ID];
			check( frame, authoredRect( node, x, y ), prefix + "-" + row[0], row[1], selected );
			return;
		}
		if ( node.id === CONFIRM_BUTTON_ID || node.id === APPLY_BUTTON_ID ) {
			const id = prefix + (node.id === CONFIRM_BUTTON_ID ? "-options-ok" : "-options-apply");
			authoredLabeledButton( frame, node, x, y, id, deps.hudCopy( node.text ) );
			return;
		}
		authoredChrome( frame, node, x, y );
	}
	/*
	================
	options

	Paint the options frame and controls in authored order.
	================
	*/
	function options( frame: UiAuthoredFrame, view: HudView, box: QuickslotOptionsBox ): void {
		const { hudData } = view;
		if ( !hudData ) return;
		const later = box.later ? deps.v1696.hud() : null;
		const layout = later?.layouts.ifextquickslotoption ?? hudData.windows.ifextquickslotoption!;
		const frames = later?.extended[OPTIONS_LAYOUT_INDEX] ?? hudData.extended[OPTIONS_LAYOUT_INDEX]!;
		const frameNode = Object.values( frames )[0]!;
		const origin = optionsOrigin( frame, box, later ? LATER_OPTIONS_HEIGHT : OPTIONS_HEIGHT );
		const title = box.title ?? deps.hudCopy( frameNode.text );
		nativeFrame( frame, frameNode, origin[0], origin[1], title, `${box.bar.prefix}-options-close` );
		for ( const node of authoredPaintOrder( layout ) ) optionNode( frame, node, box, origin, !!later );
	}
	return { bar, options };
}

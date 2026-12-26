/*
===========================================================================

v1696-controls.ts - the parts every later-client page draws the same way

The layout draws a page's art; its owner registers the controls and draws
their words. This module is that second half for the guild, community and
attendance windows: where a control stands, its button face and caption, a
row's child, the race mark and the list scroll bar.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import type { UiFrame } from "../frame/frame-contract";
import { RES_LAYOUT_TYPE_BUTTON, type ResLayoutWindow } from "../res-layout/res-layout";

export const V1696_SCROLL_ARROW = 16; // An authored bar's height includes both 16 px arrows.
const DISABLED_FACE = "_disable"; // The archive's greyed button art (com_mid_button02_disable).
const COUNTRY_EUROPE = 1;

/*
================
V1696View

A page being drawn: its layout, where the layout's root stands and the
owner's text lookup.
================
*/
export interface V1696View {
	readonly frame: UiFrame;
	readonly window: ResLayoutWindow;
	readonly origin: readonly [number, number];
	readonly input: { readonly copy: ( key: string ) => string; };
}

/*
================
V1696ControlState
================
*/
export interface V1696ControlState {
	readonly disabled?: boolean;
	readonly selected?: boolean;
}

/*
================
V1696List

A list's length, the rows its page shows and how far it is scrolled.
================
*/
export interface V1696List {
	readonly total: number;
	readonly visible: number;
	readonly offset: number;
}

/*
================
controlRect
================
*/
export function controlRect( view: V1696View, key: string ): UiRect {
	const r = view.window.control( key )!.rect, root = view.window.layout.root.rect;
	return [ view.origin[0] + r[0] - root[0], view.origin[1] + r[1] - root[1], r[2], r[3] ];
}

/*
================
childKey

Repeated child ids are resolved inside their own row.
================
*/
export function childKey( window: ResLayoutWindow, parent: string, id: number ): string {
	return window.control( parent )!.children.find( key => window.control( key )?.id === id )!;
}

/*
================
kindredMark

The race mark stem v1.150 binds for a model (com_kindred_europe16 or
com_kindred_china16, by the model's country).
================
*/
export function kindredMark( countries: Readonly<Record<number, number>>, model: number ): string {
	return "interface/ifcommon/com_kindred_" + (countries[model] === COUNTRY_EUROPE ? "europe" : "china") + "16.ddj";
}

/*
================
authoredLabel

The words the layout names for a control.
================
*/
export function authoredLabel( view: V1696View, key: string ): string {
	return view.input.copy( view.window.control( key )!.textKey );
}

/*
================
buttonFace

A disabled button draws its archive "_disable" face, as the original does
(org_ss/guild_menu.png greys the commands without a guild); an enabled one
its authored face. Other controls have no such face.
================
*/
export function buttonFace( view: V1696View, key: string, disabled: boolean ) {
	const node = view.window.control( key )!;
	if ( node.type !== RES_LAYOUT_TYPE_BUTTON ) return;
	view.window.setImage( key, disabled ? node.texture.replace( /\.ddj$/i, DISABLED_FACE + ".ddj" ) : "" );
}

/*
================
caption

The layout draws button art without words.
================
*/
export function caption( view: V1696View, key: string, label = authoredLabel( view, key ) ) {
	const frame = view.frame, r = controlRect( view, key );
	frame.quads.push(
		...frame.text.quads( label, r, frame.full, frame.white, { hAlign: 1, vAlign: 1, overflow: "clip" } )
	);
}

/*
================
interaction

The control is registered here, not through the layout's id, so its
disabled and selected states survive the layout's hit box.
================
*/
export function interaction(
	view: V1696View,
	key: string,
	id: string,
	label: string,
	state: V1696ControlState = {}
) {
	const frame = view.frame, hovered = !state.disabled && frame.hover === id;
	frame.controls.push( {
		id,
		label,
		rect: controlRect( view, key ),
		kind: "button",
		disabled: state.disabled,
		selected: state.selected
	} );
	view.window.setStates( key, { focus: hovered, press: hovered && frame.pressed === id } );
	buttonFace( view, key, !!state.disabled );
}

/*
================
button
================
*/
export function button(
	view: V1696View,
	key: string,
	id: string,
	disabled = false,
	label = authoredLabel( view, key )
) {
	interaction( view, key, id, label, { disabled } );
	caption( view, key, label );
}

/*
================
scrollbarArt

The bar's art in place of the layout's own, and the controls it offers for
an owner that takes them.
================
*/
export function scrollbarArt( view: V1696View, key: string, id: string, list: V1696List ) {
	const frame = view.frame, r = controlRect( view, key );
	view.window.hide( key );
	const bar = chatScrollbar(
		id,
		[ r[0], r[1] + V1696_SCROLL_ARROW, r[2], Math.max( 0, r[3] - 2 * V1696_SCROLL_ARROW ) ],
		list.total,
		list.visible,
		Math.max( 0, list.total - list.visible - list.offset ),
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...bar.paths );
	frame.quads.push( ...bar.quads );
	return bar.controls;
}

/*
================
scrollbar
================
*/
export function scrollbar( view: V1696View, key: string, id: string, list: V1696List ) {
	view.frame.controls.push( ...scrollbarArt( view, key, id, list ) );
}

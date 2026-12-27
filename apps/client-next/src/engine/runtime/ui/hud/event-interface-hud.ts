/*
===========================================================================

event-interface-hud.ts - the event windows of the first world entry

CIFEventInterface (547750) rides the mall notice's latch: on the session's
first world entry the gate window (type 0) is created unconditionally and
the PC-room one (type 1) when the player is PC-room eligible (862A80); each
closes with its own button. This module keeps which of the two is up and
draws them; foundation/ui/event-interface.ts reads their layout files.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import {
	EVENT_INTERFACE_HEIGHT,
	EVENT_INTERFACE_WIDTH,
	type EventInterfaceData,
	type EventInterfaceLayout,
	eventInterfaceOrigin,
	eventInterfaceShown
} from "@/engine/foundation/ui/event-interface";
import { textBoxLines } from "@/engine/foundation/ui/text-lines";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";

// ifeventgate.txt's controls.
const PICTURE_ID = 11;
const BUTTON_ID = 12;
const BODY_ID = 13;
const TITLE_ID = 14;

// Each window by its layout file: its close button and its window owner.
const WINDOWS = [
	{ kind: "gate", closeId: "event-interface-close", owner: "event-interface" },
	{ kind: "pcroom", closeId: "event-interface-pcroom-close", owner: "event-interface-pcroom" }
] as const;

type Kind = typeof WINDOWS[number]["kind"];
type Paint = Pick<AuthoredControlPaint, "authoredButton" | "beginWindow" | "endWindow" | "image">;

// One text of a window: where its first line starts, how wide it wraps, the
// height of a line and what the lines are clipped to.
interface TextBlock {
	readonly value: string;
	readonly font: number;
	readonly color: EventInterfaceLayout["textColor"];
	readonly at: readonly [number, number];
	readonly width: number;
	readonly pitch: number;
	readonly clip: UiRect;
}

/*
================
createEventInterfaceHud

A window waits until the first world entry decides it, and stays closed once
its button is used, until the session leaves the world.
================
*/
export function createEventInterfaceHud() {
	const states: Record<Kind, "pending" | "open" | "closed"> = { gate: "pending", pcroom: "pending" };

	/*
	================
	reset
	================
	*/
	function reset() {
		for ( const { kind } of WINDOWS ) states[kind] = "pending";
	}

	/*
	================
	enterWorld

	683B40 creates both windows under one latch; 546B50's Open verdict and
	862A80's eligibility bit decide. Returns whether anything was decided.
	================
	*/
	function enterWorld( layouts: EventInterfaceData, pcRoomEligible: boolean ): boolean {
		const waiting = WINDOWS.filter( ( { kind } ) => states[kind] === "pending" );
		for ( const { kind } of waiting ) {
			const allowed = kind === "gate" || pcRoomEligible;
			states[kind] = allowed && eventInterfaceShown( layouts[kind] ) ? "open" : "closed";
		}
		return waiting.length > 0;
	}

	/*
	================
	close

	Whether id is one of the two close buttons.
	================
	*/
	function close( id: string ): boolean {
		const target = WINDOWS.find( ( { closeId } ) => closeId === id );
		if ( target ) states[target.kind] = "closed";
		return !!target;
	}

	/*
	================
	isOpen
	================
	*/
	function isOpen( kind: Kind ): boolean {
		return states[kind] === "open";
	}

	return { reset, enterWorld, close, isOpen };
}

/*
================
drawText

A text box's lines, wrapped to its width.
================
*/
function drawText( frame: UiAuthoredFrame, { value, font, color, at, width, pitch, clip }: TextBlock ) {
	const lines = textBoxLines( value, width, line => frame.text.run( line, 0, font ).width );
	for ( const [index, line] of lines.entries() ) {
		const r: UiRect = [ at[0], at[1] + index * pitch, width, pitch ];
		frame.quads.push(
			...frame.text.quads( line, r, clip, color, { fontIndex: font, vAlign: 0, overflow: "clip" } )
		);
	}
}

/*
================
drawTexts

The title and the body, from the layout file's texts or the string codes
they resolve through. The body's line pitch is the font's extent plus the
file's TextMargin (the field the native line-spacing setter receives).
================
*/
function drawTexts(
	frame: UiAuthoredFrame,
	layout: EventInterfaceLayout,
	[x, y]: readonly [number, number],
	title: AuthoredControl | undefined,
	body: AuthoredControl | undefined
) {
	const { titleFont, titlePosition, textFont, textPosition } = layout;
	if ( title ) {
		drawText( frame, {
			value: layout.title || frame.copy( layout.titleCode ),
			font: titleFont,
			color: layout.titleColor,
			at: [ x + titlePosition[0], y + titlePosition[1] ],
			width: title.rect[2],
			pitch: frame.text.extentHeight( titleFont ),
			clip: frame.full
		} );
	}
	if ( !body ) return;
	drawText( frame, {
		value: layout.text || frame.copy( layout.textCode ),
		font: textFont,
		color: layout.textColor,
		at: [ x + textPosition[0], y + textPosition[1] ],
		width: body.rect[2],
		pitch: frame.text.extentHeight( textFont ) + layout.textMargin,
		clip: [ x + body.rect[0], y + body.rect[1], body.rect[2], body.rect[3] ]
	} );
}

/*
================
drawWindow

The ifeventgate window with its layout file's texts, positions, background
and close-button pictures.
================
*/
function drawWindow(
	frame: UiAuthoredFrame,
	draw: Paint,
	page: AuthoredLayout,
	layout: EventInterfaceLayout,
	{ closeId, owner }: typeof WINDOWS[number]
) {
	const node = ( id: number ) => Object.values( page ).find( entry => entry.id === id );
	const picture = node( PICTURE_ID ), button = node( BUTTON_ID );
	const mark = draw.beginWindow( frame ), [x, y] = eventInterfaceOrigin( frame.w, frame.h );
	frame.blocks.push( [ x, y, EVENT_INTERFACE_WIDTH, EVENT_INTERFACE_HEIGHT ] );
	if ( picture ) {
		draw.image( frame, { r: authoredRect( picture, x, y ), path: layout.picBg ?? picture.texture } );
	}
	drawTexts( frame, layout, [ x, y ], node( TITLE_ID ), node( BODY_ID ) );
	if ( button ) {
		const shown = {
			...button,
			rect: layout.buttonRect ?? button.rect,
			texture: layout.picButton || button.texture
		};
		draw.authoredButton( frame, { node: shown, ox: x, oy: y, id: closeId, label: "" } );
	}
	draw.endWindow( frame, mark, owner );
}

/*
================
drawEventInterfaces

The windows that are up, the PC-room one over the gate.
================
*/
export function drawEventInterfaces( frame: UiAuthoredFrame, draw: Paint, isOpen: ( kind: Kind ) => boolean ) {
	const page = frame.hud?.windows.ifeventgate, layouts = frame.hud?.eventInterface;
	if ( !page || !layouts ) return;
	for ( const window of WINDOWS ) {
		const layout = layouts[window.kind];
		if ( layout && isOpen( window.kind ) ) drawWindow( frame, draw, page, layout, window );
	}
}

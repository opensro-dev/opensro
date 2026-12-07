/*
===========================================================================

fortress-intro-view.ts - the introduction window as draw operations

Port-only, not native (#5341). Turns the window's state
(hud/fortress-intro-hud.ts) into the Battle Arena windows' op shapes
(hud/battle-arena-view.ts); the renderer (ui.ts) paints them with its
ordinary primitives and owns nothing else of the window. The window
wears the arena family's msgbox2 frame and com_mid_button02 button,
as the cave window does (#5880). Its body is the holding guild's
introduction, broken onto fixed lines; a wide letter can clip at the
line's edge, as the native text board clips.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";

type Color = readonly [number, number, number, number];

/*
================
FortressIntroOp

One draw operation, in screen pixels. Same shapes as the Battle Arena
windows' (hud/battle-arena-view.ts), whose painter ui.ts shares.
================
*/
export type FortressIntroOp =
	| { readonly kind: "tile"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "image"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "frame"; readonly prefix: string; readonly rect: UiRect; }
	| { readonly kind: "rect"; readonly rect: UiRect; readonly color: Color; }
	| {
		readonly kind: "text";
		readonly value: string;
		readonly rect: UiRect;
		readonly color: Color;
		readonly hAlign: number;
		readonly vAlign: number;
	}
	| {
		readonly kind: "button";
		readonly id: string;
		readonly label: string;
		readonly rect: UiRect;
		readonly texture: string;
		readonly color: Color;
		readonly selected: boolean;
	};

export const FORTRESS_INTRO_WIDTH = 360;
export const FORTRESS_INTRO_HEIGHT = 208;
// The window's own UI, the Battle Arena windows' pieces: the msgbox2
// frame (a prefix; the renderer names its ring pieces) over a
// com_bg_tile_b body, the com_mid_button02 push button.
const MESSAGE_FRAME = "Media/interface/messagebox/msgbox2_window_";
const TILE_B = nativeImage( "Media/interface/ifcommon/bg_tile/com_bg_tile_b.ddj" );
const BUTTON = nativeImage( "Media/interface/ifcommon/com_mid_button02.ddj" );
// The window title's rect in the msgbox2 frame, as the arena windows
// carry it (hud/battle-arena-view.ts).
const TITLE_LEFT = 10;
const TITLE_TOP = 11;
const TITLE_HEIGHT = 12;
// The body's lines and the button row, in window pixels.
const BODY_LEFT = 24;
const BODY_TOP = 46;
const ROW_HEIGHT = 22;
const LINE_CHARS = 46;
const LINE_COUNT = 5;
const BUTTON_WIDTH = 120;
const BUTTON_HEIGHT = 24;
const BUTTON_BOTTOM = 20;

const WHITE: Color = [ 1, 1, 1, 1 ];
const DIM: Color = [ .72, .72, .72, 1 ];

/*
================
FortressIntroViewInput
================
*/
export interface FortressIntroViewInput {
	readonly origin: readonly [number, number];
	// The introduction the query answered, or null while it travels.
	readonly text: string | null;
	// The guild master's Edit button arms; the server refuses anyone
	// else's set, so their button never arms.
	readonly canEdit: boolean;
	readonly copy: ( key: string ) => string;
}

/*
================
fortressIntroView

The window: the introduction over the Edit button. Without the
query's answer the body is one waiting line; an unwritten
introduction says so in place of the text.
================
*/
export function fortressIntroView( input: FortressIntroViewInput ): FortressIntroOp[] {
	const [ox, oy] = input.origin, copy = input.copy;
	const ops: FortressIntroOp[] = [
		{ kind: "tile", path: TILE_B, rect: [ ox, oy, FORTRESS_INTRO_WIDTH, FORTRESS_INTRO_HEIGHT ] },
		{ kind: "frame", prefix: MESSAGE_FRAME, rect: [ ox, oy, FORTRESS_INTRO_WIDTH, FORTRESS_INTRO_HEIGHT ] },
		{
			kind: "text",
			value: copy( "UIIT_PORT_FORTRESS_INTRO" ),
			rect: [ ox + TITLE_LEFT, oy + TITLE_TOP, FORTRESS_INTRO_WIDTH - TITLE_LEFT * 2, TITLE_HEIGHT ],
			color: WHITE,
			hAlign: 1,
			vAlign: 1
		}
	];
	const lines = introLines( input );
	lines.forEach( ( line, index ) => {
		ops.push( {
			kind: "text",
			value: line.value,
			rect: [
				ox + BODY_LEFT,
				oy + BODY_TOP + index * ROW_HEIGHT,
				FORTRESS_INTRO_WIDTH - BODY_LEFT * 2,
				ROW_HEIGHT
			],
			color: line.color,
			hAlign: 0,
			vAlign: 1
		} );
	} );
	const buttonTop = oy + FORTRESS_INTRO_HEIGHT - BUTTON_BOTTOM - BUTTON_HEIGHT,
		editLeft = ox + (FORTRESS_INTRO_WIDTH - BUTTON_WIDTH) / 2;
	ops.push( ...introButton( {
		id: "fortress-intro-edit",
		label: copy( "UIIT_PORT_FORTRESS_INTRO_EDIT" ),
		rect: [ editLeft, buttonTop, BUTTON_WIDTH, BUTTON_HEIGHT ],
		armed: input.text !== null && input.canEdit
	} ) );
	return ops;
}

/*
================
introLines

The body's words: one waiting line without the query's answer, the
empty notice for an unwritten introduction, else the text itself
broken onto fixed lines.
================
*/
function introLines( input: FortressIntroViewInput ): { value: string; color: Color; }[] {
	const copy = input.copy;
	if ( input.text === null ) {
		return [ { value: copy( "UIIT_PORT_FORTRESS_INTRO_WAITING" ), color: DIM } ];
	}
	if ( input.text === "" ) {
		return [ { value: copy( "UIIT_PORT_FORTRESS_INTRO_EMPTY" ), color: DIM } ];
	}
	return wrapIntroLines( input.text ).map( value => ({ value, color: WHITE }) );
}

/*
================
wrapIntroLines

Breaks the introduction onto the window's lines: paragraphs keep
their breaks, long runs fold at the line's character count, and
anything past the last line is left off.
================
*/
function wrapIntroLines( text: string ): string[] {
	const lines: string[] = [];
	for ( const paragraph of text.split( "\n" ) ) {
		let rest = paragraph;
		while ( rest ) {
			lines.push( rest.slice( 0, LINE_CHARS ) );
			rest = rest.slice( LINE_CHARS );
			if ( lines.length === LINE_COUNT ) return lines;
		}
		if ( paragraph === "" ) lines.push( "" );
		if ( lines.length === LINE_COUNT ) return lines;
	}
	return lines;
}

/*
================
introButton

An armed button is a control; one that cannot fire is its face and
caption drawn dim, so the window never offers a dead click.
================
*/
function introButton( button: {
	readonly id: string;
	readonly label: string;
	readonly rect: UiRect;
	readonly armed: boolean;
} ): FortressIntroOp[] {
	if ( button.armed ) {
		return [ {
			kind: "button",
			id: button.id,
			label: button.label,
			rect: button.rect,
			texture: BUTTON,
			color: WHITE,
			selected: false
		} ];
	}
	return [
		{ kind: "image", path: BUTTON, rect: button.rect },
		{ kind: "text", value: button.label, rect: button.rect, color: DIM, hAlign: 1, vAlign: 1 }
	];
}

/*
===========================================================================

rebirth-box.ts - the death box, drawn

What a dead player can do (CIFMessageBox kind 3, client 52F460): the
picture, what happened, the question or the fortress war's lines, and the two
buttons. rebirth-dialog.ts places them, rebirth-hud.ts says when it is up.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { type GuideToken, guideTokens } from "@/engine/foundation/ui/guide-content";
import { REBIRTH_TEXT_WIDTH, rebirthDialog } from "@/engine/foundation/ui/rebirth-dialog";
import { CAPTION_MARGIN, narrowFace, textLines } from "@/engine/foundation/ui/text-lines";
import type { AuthoredArtPaint, MessageBoxPaint, UiAuthoredFrame, WindowButtonPaint } from "../frame/frame-contract";

const PICTURE = nativeImage( "Media/interface/messagebox/msgbox_rebirth.ddj" );
const BUTTON_FILE = "Media/interface/messagebox/msgbox_rebirth_button.ddj";
const BUTTON = nativeImage( BUTTON_FILE );
const BUTTON_FOCUS = nativeImageState( BUTTON_FILE, "_focus" );
const BUTTON_PRESS = nativeImageState( BUTTON_FILE, "_press" );
const BUTTON_COLOR: UiQuad["color"] = [ 1, 230 / 255, 176 / 255, 1 ];
// A caption's line inside its button.
const CAPTION_TOP = 6;
const CAPTION_HEIGHT = 18;
const ON_TOP = { vAlign: 0 } as const;
const CENTRED = { hAlign: 1, vAlign: 0 } as const;
const TITLE = "UIIT_STT_CONFIRM_BOX";
const QUESTION = "UIIT_MSG_MSGBOX_ASK_SELF_REBIRTH_2";
const STANDING = "UIIT_MSG_MSGBOX_REBIRTH_STANDING_BUTTON";
// The placement keeps the dragged box under its title's id.
export const REBIRTH_TITLE_ID = "rebirth-drag";

type TextToken = Extract<GuideToken, { kind: "text"; }>;

/*
================
RebirthPaint
================
*/
export type RebirthPaint =
	& Pick<WindowButtonPaint, "windowOrigin">
	& Pick<AuthoredArtPaint, "image">
	& Pick<MessageBoxPaint, "messageChrome">;

/*
================
RebirthView

What the box says: the fortress war's lines instead of the question, whether
a team death stands up where it fell (client 52FF33), and whether the
player's level offers that on the second button.
================
*/
export interface RebirthView {
	readonly warLines: readonly string[] | undefined;
	readonly team: boolean;
	readonly standing: boolean;
}

/*
================
drawWhatHappened

One centred line of coloured pieces.
================
*/
function drawWhatHappened( { copy, quads, text, white }: UiAuthoredFrame, line: UiRect ) {
	const tokens = guideTokens( copy( "UIIT_MSG_MSGBOX_ASK_SELF_REBIRTH_1" ) );
	const pieces = tokens.filter( ( token ): token is TextToken => token.kind === "text" );
	const widths = pieces.map( piece => text.run( piece.value ).width );
	let x = line[0] + Math.floor( (line[2] - widths.reduce( ( sum, width ) => sum + width, 0 )) / 2 );
	for ( const [i, { value, color }] of pieces.entries() ) {
		const width = widths[i]!;
		quads.push( ...text.quads( value, [ x, line[1], width, line[3] ], line, color ?? white, ON_TOP ) );
		x += width;
	}
}

/*
================
drawAnswer
================
*/
function drawAnswer( frame: UiAuthoredFrame, draw: RebirthPaint, id: string, key: string, rect: UiRect ) {
	const { hover, pressed, focus, text } = frame, label = frame.copy( key );
	const down = pressed === id && hover === id, sunk = down ? 1 : 0;
	const path = down ? BUTTON_PRESS : hover === id || focus === id ? BUTTON_FOCUS : BUTTON;
	const line: UiRect = [ rect[0] + sunk, rect[1] + CAPTION_TOP + sunk, rect[2], CAPTION_HEIGHT ];
	frame.controls.push( { id, label, kind: "button", rect } );
	draw.image( frame, { r: rect, path } );
	const measure = ( value: string, face: number ) => text.run( value, 0, face ).width;
	const fontIndex = narrowFace( label, rect[2] - 2 * CAPTION_MARGIN, 0, measure );
	frame.quads.push( ...text.quads( label, line, rect, BUTTON_COLOR, { ...CENTRED, fontIndex } ) );
}

/*
================
drawRebirthBox
================
*/
export function drawRebirthBox( frame: UiAuthoredFrame, draw: RebirthPaint, view: RebirthView ) {
	const { copy, controls, quads, text, full, white } = frame, label = copy( TITLE );
	const rows = ( key: string ) => textLines( copy( key ), REBIRTH_TEXT_WIDTH, value => text.run( value ).width );
	const lines = (view.warLines ?? [ QUESTION ]).flatMap( rows ), warRows = view.warLines ? lines.length : 0;
	const at = controls.length, middle = rebirthDialog( frame.w, frame.h, null, warRows );
	const [x, y] = draw.windowOrigin( frame, { id: REBIRTH_TITLE_ID, name: label, initial: middle.frame } );
	const layout = rebirthDialog( frame.w, frame.h, [ x, y ], warRows );
	// Under the title that windowOrigin just laid.
	controls.splice( at, 0, { id: "rebirth-body", label, kind: "region", rect: layout.frame } );
	frame.blocks.push( layout.frame );
	// The other faces load before the pointer asks for one.
	frame.paths.push( BUTTON_FOCUS, BUTTON_PRESS );
	draw.messageChrome( frame, layout, label );
	for ( const [i, value] of lines.entries() ) {
		quads.push( ...text.quads( value, layout.lines[i]!, full, white, CENTRED ) );
	}
	drawWhatHappened( frame, layout.first );
	draw.image( frame, { r: layout.art, path: PICTURE } );
	const first = view.team ? STANDING : "UIIT_MSG_MSGBOX_REBIRTH_POINT_BUTTON";
	const second = view.standing ? STANDING : "UIIT_MSG_MSGBOX_REBIRTH_HELP_BUTTON";
	drawAnswer( frame, draw, "rebirth-point", first, layout.point );
	drawAnswer( frame, draw, "rebirth-alternate", second, layout.alternate );
}

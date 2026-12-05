/*
===========================================================================

login-fields.ts - the account and password edits

Each edit draws its value (the password masked) clipped to its client
area, and while focused the selection and a blinking caret. While the
login window takes input each is a control the overlay's text input
binds to; a login in flight locks both.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { TitleNode } from "../internal/title-contract";
import { loginRow } from "../later-title";
import { FULL_UV, lineWidth, local, text, type TitleFrame } from "./frame";

export const ACCOUNT_FIELD = { name: "GDR_EDIT_ID", id: "account", caption: "Account", kind: "text" } as const;
export const PASSWORD_FIELD = {
	name: "GDR_EDIT_PASS",
	id: "password",
	caption: "Password",
	kind: "password"
} as const;
// The password shows one mask character per character, up to this many.
const PASSWORD_MASK = "*";
const PASSWORD_MASK_MAX = 24;
// The caret and selection band are the font's record height plus this.
const CARET_LINE_PAD = 5;
// The caret shows for one blink period, then hides for one.
const CARET_BLINK_MS = 500;
const CARET_WIDTH = 1;
const SELECTION_COLOR: UiQuad["color"] = [ .2, .4, .8, .6 ];
const CENTRED = 1;

/*
================
LoginPlace

The login box this frame, its alpha and whether it takes input.
================
*/
export interface LoginPlace {
	readonly box: UiRect;
	readonly alpha: number;
	readonly interactive: boolean;
}

/*
================
LoginField
================
*/
type LoginField = typeof ACCOUNT_FIELD | typeof PASSWORD_FIELD;

/*
================
loginLocal

A login node's rectangle in the box. Port-only, not native (v1.696
interface, #5118): the later box moves its rows (later-title.ts loginRow).
================
*/
export function loginLocal( frame: TitleFrame, box: UiRect, name: string ): UiRect {
	return loginRow( frame.later, frame.nodes!, name, local( frame, name, box ) );
}

/*
================
drawCredentialField
================
*/
export function drawCredentialField( frame: TitleFrame, place: LoginPlace, field: LoginField ) {
	const node = frame.nodes![field.name]!, view = frame.view, input = view.input;
	const value = field.kind === "password" ? view.password : view.account;
	const display = field.kind === "password" ?
		PASSWORD_MASK.repeat( Math.min( value.length, PASSWORD_MASK_MAX ) ) :
		value;
	const row = loginLocal( frame, place.box, field.name ), area = editArea( node, row );
	if ( place.interactive ) {
		frame.controls.push( {
			id: field.id,
			kind: field.kind,
			value,
			label: field.caption,
			rect: row,
			disabled: input.credentialsLocked === true
		} );
	}
	if ( input.focus === field.id ) drawCaret( frame, node, area, display, place.alpha );
	text( frame, display, area, { alpha: place.alpha, hAlign: node.hAlign ?? 0, clip: area, node, overflow: "clip" } );
}

/*
================
editArea

The edit's client area inside its row.
================
*/
function editArea( node: TitleNode, row: UiRect ): UiRect {
	const c = node.clientRect;
	if ( !c ) return row;
	return [
		row[0] + c.x,
		row[1] + c.y,
		Math.max( 0, row[2] - c.x - c.width ),
		Math.max( 0, row[3] - c.y - c.height )
	];
}

/*
================
drawCaret

The selection band and the caret at the selection's start.
================
*/
function drawCaret( frame: TitleFrame, node: TitleNode, area: UiRect, display: string, alpha: number ) {
	const font = frame.data!.font.fonts[String( node.fontIndex ?? 0 )]!, input = frame.view.input;
	const line = font.recordHeight + CARET_LINE_PAD,
		start = Math.min( display.length, input.selection?.[0] ?? display.length ),
		end = Math.min( display.length, input.selection?.[1] ?? start );
	const indent = node.hAlign === CENTRED ? Math.floor( (area[2] - lineWidth( font, display )) / 2 ) : 0;
	const x = area[0] + indent + lineWidth( font, display.slice( 0, start ) ),
		y = area[1] + Math.floor( (area[3] - line) / 2 );
	if ( end > start ) {
		frame.quads.push( {
			rect: [ x, y, lineWidth( font, display.slice( start, end ) ), line ],
			uv: FULL_UV,
			clip: area,
			texture: "",
			color: [ SELECTION_COLOR[0], SELECTION_COLOR[1], SELECTION_COLOR[2], SELECTION_COLOR[3] * alpha ]
		} );
	}
	if ( Math.floor( input.now / CARET_BLINK_MS ) % 2 !== 0 ) return;
	frame.quads.push( {
		rect: [ x, y, CARET_WIDTH, line ],
		uv: FULL_UV,
		clip: area,
		texture: "",
		color: [ 1, 1, 1, alpha ]
	} );
}

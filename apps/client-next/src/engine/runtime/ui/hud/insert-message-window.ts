/*
===========================================================================

insert-message-window.ts - draws the client's one-line input box

MsgBoxInsertMsg (52E4F0 kind 4) as 52C870 places it for one input mode: the
frame, the caption UIIT_STT_INPUT_BOX, the prompt, the edit and the authored
Confirm and Cancel buttons. A stall's title and greeting, a guild's name, a
friend, a pet's name and a blocked name are all typed into this box. The
caller owns the text and what the buttons do.

===========================================================================
*/
import { type AuthoredControl, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { INSERT_MESSAGE_GEOMETRY, type InsertMessageMode } from "@/engine/foundation/ui/insert-message-box";
import { messageBox } from "@/engine/foundation/ui/message-box";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";

// The box's control ids; the edit's frame children and the rest are chrome.
const PROMPT = 10;
const EDIT = 15;
const CONFIRM = 205;
const CANCEL = 206;
const DRAWN_HERE: readonly number[] = [ PROMPT, EDIT, CONFIRM, CANCEL ];

/*
================
InsertMessageView

chrome draws the message box's frame, tile and caption. buttons names the
Confirm and the Cancel control. The prompt names the edit for assistive tech.
================
*/
export interface InsertMessageView {
	readonly mode: InsertMessageMode;
	readonly prompt: string;
	readonly id: string;
	readonly value: string;
	readonly limit: number;
	readonly buttons: readonly [string, string];
	readonly chrome: ( box: ReturnType<typeof messageBox>, caption: string ) => void;
	readonly edit: (
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; value: string; maxLength: number; }
	) => void;
}

/*
================
placedPage

The authored controls where 52C870 moves them for one mode.
================
*/
function placedPage( authored: AuthoredLayout, mode: InsertMessageMode ): AuthoredLayout {
	const { rects, promptColor }: {
		rects: Readonly<Record<number, AuthoredControl["rect"]>>;
		promptColor?: AuthoredControl["color"];
	} = INSERT_MESSAGE_GEOMETRY[mode];
	return Object.fromEntries(
		Object.entries( authored ).map( ( [name, node] ) => {
			const placed = { ...node, rect: rects[node.id] ?? node.rect };
			return [ name, node.id === PROMPT && promptColor ? { ...placed, color: promptColor, hAlign: 1 } : placed ];
		} )
	);
}

/*
================
drawInsertMessage

Draws nothing until the box's layout has loaded.
================
*/
export function drawInsertMessage( frame: UiAuthoredFrame, draw: AuthoredControlPaint, view: InsertMessageView ) {
	const [width, height] = INSERT_MESSAGE_GEOMETRY[view.mode].size;
	const box = messageBox( frame.w, frame.h, width, height ), [px, py] = box.frame;
	const page = placedPage( frame.hud!.stallTextPage, view.mode );
	const nodes = new Map( Object.values( page ).map( node => [ node.id, node ] ) );
	const prompt = nodes.get( PROMPT ),
		edit = nodes.get( EDIT ),
		confirm = nodes.get( CONFIRM ),
		cancel = nodes.get( CANCEL );
	if ( !prompt || !edit || !confirm || !cancel ) return;
	const at = { ox: px, oy: py };
	view.chrome( box, frame.copy( "UIIT_STT_INPUT_BOX" ) );
	draw.nativePage( frame, { layout: page, px, py, exclude: DRAWN_HERE } );
	draw.authoredText( frame, { ...at, node: prompt, value: view.prompt } );
	view.edit( { ...at, node: { ...edit, name: view.prompt }, id: view.id, value: view.value, maxLength: view.limit } );
	draw.authoredLabeledButton( frame, {
		...at,
		node: confirm,
		id: view.buttons[0],
		caption: frame.copy( confirm.text )
	} );
	draw.authoredLabeledButton( frame, {
		...at,
		node: cancel,
		id: view.buttons[1],
		caption: frame.copy( cancel.text )
	} );
}

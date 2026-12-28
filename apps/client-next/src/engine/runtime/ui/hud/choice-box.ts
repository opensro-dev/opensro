/*
===========================================================================

choice-box.ts - the message box that offers a stack of wide buttons

The reverse return box (52F460 types 0x21 and 0x24, 53259C to 5327AE): a
question, one button per choice and the refusal under them. The port's own
questions with more than two answers wear it too: the weapon switch scroll
and the Fellow's evolution. The caller opens and closes the window around it.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { reverseReturnButton, reverseReturnLayout } from "@/engine/foundation/ui/party-proposal";
import type { MessageBoxPaint, UiAuthoredFrame } from "../frame/frame-contract";

const CENTRED = { hAlign: 1, vAlign: 0 } as const;

type ButtonPaint = Pick<MessageBoxPaint, "authoredLabeledButton">;
export type ChoiceBoxPaint = Pick<MessageBoxPaint, "authoredLabeledButton" | "messageChrome">;

interface Choice {
	readonly id: string;
	readonly caption: string;
}

/*
================
ChoiceBox

One frame of the box. leastRows keeps room for more rows than there are.
================
*/
export interface ChoiceBox {
	readonly title: string;
	readonly question?: string;
	readonly rows: readonly Choice[];
	readonly leastRows?: number;
	readonly refuse: Choice;
}

/*
================
drawChoiceButton
================
*/
export function drawChoiceButton(
	frame: UiAuthoredFrame,
	draw: ButtonPaint,
	{ id, caption, r, disabled = false }: Choice & { readonly r: UiRect; readonly disabled?: boolean; }
) {
	draw.authoredLabeledButton( frame, { node: reverseReturnButton( r ), ox: 0, oy: 0, id, caption, disabled } );
}

/*
================
drawChoiceLine
================
*/
export function drawChoiceLine( frame: UiAuthoredFrame, value: string, r: UiRect ) {
	frame.quads.push( ...frame.text.quads( value, r, frame.full, frame.white, CENTRED ) );
}

/*
================
drawChoiceBox

Returns where everything stands, for a caller with lines of its own.
================
*/
export function drawChoiceBox( frame: UiAuthoredFrame, draw: ChoiceBoxPaint, box: ChoiceBox ) {
	const { title, question, rows, leastRows = 1, refuse } = box;
	const at = reverseReturnLayout( frame.w, frame.h, Math.max( rows.length, leastRows ) );
	draw.messageChrome( frame, at, title );
	if ( question ) drawChoiceLine( frame, question, at.question );
	for ( const [i, row] of rows.entries() ) drawChoiceButton( frame, draw, { ...row, r: at.points[i]! } );
	drawChoiceButton( frame, draw, { ...refuse, r: at.refuse } );
	return at;
}

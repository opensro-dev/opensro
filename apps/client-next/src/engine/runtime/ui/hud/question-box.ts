/*
===========================================================================

question-box.ts - draws the client's Yes and No question box

MsgBoxINIF at the places 5C82D0 seeds (guildProposalLayout, 308 x 148): the
frame, a caption, the question and the two answer buttons. The question is
one or two centred lines, or a guide text the text board wraps inside the
box; a question with a heading gets the wide box of headed-question.ts. The
caller owns what is asked and what the answers do.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { guideTokens } from "@/engine/foundation/ui/guide-content";
import type { messageBox } from "@/engine/foundation/ui/message-box";
import { guildProposalLayout, guildQuestionLayout } from "@/engine/foundation/ui/party-proposal";
import { textLines } from "@/engine/foundation/ui/text-lines";
import type { UiAuthoredFrame, UiFrame } from "../frame/frame-contract";
import { drawHeadedQuestion, type HeadedQuestion, type HeadedQuestionPaint } from "./headed-question";

// MsgBoxINIF's lines and buttons are authored centred and top aligned.
const LINE_STYLE = { hAlign: 1, vAlign: 0 } as const;
// The room a line has between the box's borders, and its pitch once wrapped.
const LINE_WIDTH = 284;
const ROW_PITCH = 16;
// The wrapped question's place in the fixed box.
const WRAPPED_X = 4;
const WRAPPED_Y = 48;
const WRAPPED_WIDTH = 300;
const WRAPPED_HEIGHT = 49;
// Room to measure a wrapped question in, taller than any the client asks.
const MEASURE: UiRect = [ 0, 0, WRAPPED_WIDTH, 1000 ];

/*
================
QuestionBoxView

question is the lines as they stand, a wrapped guide text or a headed
question; grows gives the wrapped text's box the text's height (52BCF0). yes
and no are the answers' control ids. chrome draws the message box's frame,
tile and caption.
================
*/
export interface QuestionBoxView {
	readonly caption: string;
	readonly question: { readonly lines: readonly [string, string?]; } | {
		readonly wrapped: string;
		readonly grows?: boolean;
	} | HeadedQuestion;
	readonly yes: string;
	readonly no: string;
	readonly chrome: ( box: ReturnType<typeof messageBox>, caption: string ) => void;
}
export interface QuestionBoxPaint extends HeadedQuestionPaint {
	button( frame: UiFrame, spec: { id: string; value: string; x: number; y: number; width: number; } ): void;
}

/*
================
drawWrapped

The wrapped question's box and text. Returns the box for the buttons.
================
*/
function drawWrapped( frame: UiAuthoredFrame, view: QuestionBoxView, wrapped: string, grows: boolean ) {
	const { text, full, white, resources } = frame, tokens = guideTokens( "<center>" + wrapped + "</center>" );
	const measured = grows ? text.guide( tokens, MEASURE, MEASURE, white, resources.size ).height : 0;
	const box = grows ?
		guildQuestionLayout( frame.w, frame.h, measured, false ) :
		guildProposalLayout( frame.w, frame.h );
	const at: UiRect = grows ?
		box.name :
		[ box.frame[0] + WRAPPED_X, box.frame[1] + WRAPPED_Y, WRAPPED_WIDTH, WRAPPED_HEIGHT ];
	const message = text.guide( tokens, at, full, white, resources.size );
	view.chrome( box, view.caption );
	frame.paths.push( ...message.paths );
	frame.quads.push( ...message.quads );
	return box;
}

/*
================
drawLines

The lines at the client's places. Port-only: with one too long for the box
("Will you designate the place to be returned /resurrected?" passed its
frame), all are wrapped between words and the box grows by the rows they add.
================
*/
function drawLines( frame: UiAuthoredFrame, view: QuestionBoxView, lines: readonly [string, string?] ) {
	const { text, full, white } = frame, [first, second] = lines, measure = ( line: string ) => text.run( line ).width;
	const asked = lines.filter( line => !!line ) as string[];
	const rows = asked.flatMap( line => textLines( line, LINE_WIDTH, measure ) );
	if ( rows.length > asked.length ) return drawRows( frame, view, rows );
	const box = guildProposalLayout( frame.w, frame.h );
	view.chrome( box, view.caption );
	frame.quads.push( ...text.quads( first, box.name, full, white, LINE_STYLE ) );
	if ( second ) frame.quads.push( ...text.quads( second, box.question, full, white, LINE_STYLE ) );
	return box;
}

/*
================
drawRows
================
*/
function drawRows( frame: UiAuthoredFrame, view: QuestionBoxView, rows: readonly string[] ) {
	const box = guildQuestionLayout( frame.w, frame.h, rows.length * ROW_PITCH, false ), [x, y, width] = box.name;
	view.chrome( box, view.caption );
	for ( const [index, row] of rows.entries() ) {
		const at: UiRect = [ x, y + index * ROW_PITCH, width, ROW_PITCH ];
		frame.quads.push( ...frame.text.quads( row, at, frame.full, frame.white, LINE_STYLE ) );
	}
	return box;
}

/*
================
drawQuestionBox
================
*/
export function drawQuestionBox( frame: UiAuthoredFrame, draw: QuestionBoxPaint, view: QuestionBoxView ) {
	const { question, caption, yes, no } = view;
	const { accept, refuse } = "lines" in question ?
		drawLines( frame, view, question.lines ) :
		"wrapped" in question ?
		drawWrapped( frame, view, question.wrapped, !!question.grows ) :
		drawHeadedQuestion( frame, draw, question, box => view.chrome( box, caption ) );
	draw.button( frame, {
		id: yes,
		value: frame.copy( "UIIT_CTL_YES" ),
		x: accept[0],
		y: accept[1],
		width: accept[2]
	} );
	draw.button( frame, { id: no, value: frame.copy( "UIIT_CTL_NO" ), x: refuse[0], y: refuse[1], width: refuse[2] } );
}

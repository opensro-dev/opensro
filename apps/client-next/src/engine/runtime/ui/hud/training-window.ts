/*
===========================================================================
training-window.ts - the box that confirms a skill's or mastery's next rank

The client's practice box (ifskillpracticebox) with this port's picker for
several ranks in place of its description. training-hud.ts owns the request
and its receipts; this file draws them and owns nothing.
===========================================================================
*/
import {
	type AuthoredControl,
	type AuthoredLayout,
	authoredPaintOrder,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { frameRing, nativeFrameParts } from "@/engine/foundation/ui/frame-ring";
import { messageBox } from "@/engine/foundation/ui/message-box";
import { MESSAGE_FRAME } from "@/engine/foundation/ui/party-proposal";
import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredWindowPaint, UiAuthoredFrame, UiFrame } from "../frame/frame-contract";
import type { TrainingSelection } from "./training-hud";

type Ink = readonly [number, number, number, number];
export interface TrainingPaint extends
	Pick<
		AuthoredWindowPaint,
		"beginWindow" | "endWindow" | "windowOrigin" | "authoredText" | "authoredLabeledButton"
	> {
	authoredChrome( frame: UiAuthoredFrame, spec: { node: AuthoredControl; ox: number; oy: number; } ): void;
	label( frame: UiFrame, spec: { value: string; x: number; y: number; color: Ink; } ): void;
	rect( frame: UiFrame, spec: { r: UiRect; color: Ink; textureId?: string; } ): void;
	button(
		frame: UiFrame,
		spec: { id: string; value: string; x: number; y: number; width: number; disabled: boolean; }
	): void;
}

const BOARD_TABS_AND_GAP = 60;
const CHAT_WIDTH = 400, CHAT_HEIGHT = 230;
const BOX_WIDTH = 320, BOX_HEIGHT = 334;
const GOLD = [ 1, 0.84, 0.52, 1 ] as const;
const MINT = [ 0.49, 0.95, 0.81, 1 ] as const;
const ALERT = [ 1, 0.62, 0.52, 1 ] as const;
const TRACK = [ 0.2, 0.22, 0.22, 1 ] as const;
const PICKS = [ [ "one", "Min" ], [ "less", "-1" ], [ "more", "+1" ], [ "five", "+5" ], [ "ten", "+10" ], [
	"max",
	"Max"
] ] as const;
const WIDTH = 264;
const BUTTON_WIDTH = 44;
// 5DE5F8 initializes control 8's opaque fill; authored Color is only editor data.
const FILL: Ink = [ 15 / 255, 15 / 255, 15 / 255, 1 ];
// 5DE657 reserves 20 pixels of CIFEdit width.
const DESCRIPTION_EDGE = 20;

/*
================
TrainingFace

What the box says about the picked skill or mastery. next is the message
that names the rank asked about. A mastery has no rank number or icon; one
the client has no row or price for shows its face without words.
================
*/
interface TrainingWords {
	readonly name: string;
	readonly next: string;
	readonly nextLevel: number;
	readonly cost: number;
}
// description is read only when it is drawn: a skill's text is a search of the
// whole skill list, and the rank picker takes its place.
export type TrainingFace =
	| {
		readonly kind: "skill";
		readonly description: () => string;
		readonly icon: string | null;
		readonly words: TrainingWords | null;
	}
	| { readonly kind: "mastery"; readonly description: () => string; readonly words: TrainingWords | null; };

/*
================
TrainingView

board is the skill page's window, which the box opens beside.
================
*/
export interface TrainingView {
	readonly page: AuthoredLayout;
	readonly run: TrainingSelection;
	readonly face: TrainingFace;
	readonly skillPoints: number;
	readonly board: UiRect;
}

/*
================
drawPicker

Use the authored description inset for the picker. Keep the name, icon,
SP price and native confirmation controls at their usual positions.
================
*/
function drawPicker(
	paint: TrainingPaint,
	frame: UiAuthoredFrame,
	run: TrainingSelection,
	px: number,
	py: number,
	sp: number,
	page: AuthoredLayout
) {
	const x = px + 28, y = py + 108, steps = run.quote.steps;
	const busy = !run.error && (run.pending || run.done > 0);
	const from = (steps[0]?.level ?? 1) - 1;
	const target = steps[run.target - 1];
	const remaining = sp - (target?.total ?? 0) + (steps[run.done - 1]?.total ?? 0);
	const caption = run.error ? "Training stopped" : busy ?
		"Trained " + run.done + " / " + run.target :
		"Level " + from + "  >  " + (target?.level ?? from);
	const right = run.error ?
		run.done + " completed" :
		busy ?
		"Target Lv. " + target?.level :
		"Up to Lv. " + (steps.at( -1 )?.level ?? from);
	paint.label( frame, { value: caption, x, y, color: GOLD } );
	paint.label( frame, { value: right, x: x + 165, y, color: MINT } );
	paint.rect( frame, { r: [ x, y + 23, WIDTH, 4 ], color: TRACK } );
	const width = Math.round(
		WIDTH * (busy || run.error ? run.done / run.target : run.target / Math.max( 1, steps.length ))
	);
	if ( width > 0 ) paint.rect( frame, { r: [ x, y + 23, width, 4 ], color: busy ? MINT : GOLD } );
	if ( !busy && !run.error ) {
		for ( const [i, [key, value]] of PICKS.entries() ) {
			const add = key === "ten" ? 10 : key === "five" ? 5 : 1;
			const disabled = i < 2 ? run.target === 1 : run.target + add > steps.length;
			paint.button( frame, {
				id: "skill-confirm-" + key,
				value,
				x: x + i * BUTTON_WIDTH,
				y: y + 33,
				width: BUTTON_WIDTH,
				disabled
			} );
		}
	} else {
		paint.label( frame, {
			value: run.error || "Stop keeps completed levels.",
			x,
			y: y + 36,
			color: run.error ? ALERT : MINT
		} );
	}
	paint.label( frame, {
		value: run.error ?
			"Check your levels before retrying." :
			busy ?
			"Waiting for server" :
			remaining < 0 ?
			"Not enough SP" :
			remaining.toLocaleString( "en-US" ) + " SP left after training",
		x,
		y: y + 59,
		color: remaining < 0 ? ALERT : MINT
	} );
	paint.label( frame, {
		value: run.error ?
			"" :
			busy ?
			"The current level may still complete." :
			run.quote.limit === "Character level is too low" ?
			"Max follows your character level." :
			run.quote.limit === "Last available rank" ?
			"Max selects the final rank." :
			"Max - " + run.quote.limit,
		x,
		y: y + 79,
		color: GOLD
	} );
	const captionText = run.error ?
		"No further levels will be sent." :
		busy ?
		"Training to level " + target?.level :
		"Train " + run.target + (run.target === 1 ? " level" : " levels") + " to reach Lv. " + target?.level + "?";
	paint.authoredText( frame, { node: page.GDR_SKLPB_NEXTSTATEMSG!, ox: px, oy: py, value: captionText } );
}

/*
================
trainingOrigin

The flexible layer supplies its own handle. In fixed layout add just one
drag region, without capturing the viewport or enabling other windows.
================
*/
function trainingOrigin( paint: TrainingPaint, frame: UiAuthoredFrame, board: UiRect ) {
	const left = board[0] - BOX_WIDTH - BOARD_TABS_AND_GAP, right = board[0] + board[2] + 12;
	const center = Math.floor( (frame.w - BOX_WIDTH) / 2 );
	const x = left >= 0 ? Math.min( center, left ) : right + BOX_WIDTH <= frame.w ? Math.max( center, right ) : center;
	const middle = Math.floor( (frame.h - BOX_HEIGHT) / 2 );
	const y = x < CHAT_WIDTH ? Math.max( 0, Math.min( middle, frame.h - CHAT_HEIGHT - BOX_HEIGHT ) ) : middle;
	const initial: UiRect = [ x, y, BOX_WIDTH, BOX_HEIGHT ];
	return frame.gameWindows ? initial : paint.windowOrigin( frame, { name: "Training", initial } );
}

/*
================
trainingTitle
================
*/
function trainingTitle( frame: UiFrame, x: number, y: number, title: string ) {
	const box = messageBox( frame.w, frame.h, BOX_WIDTH, BOX_HEIGHT, [ x, y ] );
	frame.quads.push( ...frame.text.quads( title, box.title, frame.full, frame.white, { hAlign: 1, vAlign: 0 } ) );
}

/*
================
trainingButtons
================
*/
function trainingButtons(
	paint: TrainingPaint,
	frame: UiAuthoredFrame,
	run: TrainingSelection,
	ox: number,
	oy: number,
	page: AuthoredLayout
) {
	const busy = !run.error && (run.pending || run.done > 0);
	const ok = page.GDR_SKLPB_BTN_PRACTICE!, cancel = page.GDR_SKLPB_BTN_CANCEL!;
	paint.authoredLabeledButton( frame, {
		node: ok,
		ox,
		oy,
		id: "skill-confirm-ok",
		caption: busy ? "Training" : frame.copy( ok.text ),
		disabled: busy || !!run.error
	} );
	paint.authoredLabeledButton( frame, {
		node: cancel,
		ox,
		oy,
		id: "skill-confirm-cancel",
		caption: run.error ? "Close" : busy ? "Stop" : frame.copy( cancel.text )
	} );
}

/*
================
drawFace

The message frame and the page's own panels.

CIFSkillPracticeBox_SetMode (5DDF00) toggles the six controls
CIFSkillPracticeBox_OnCreate (5DE4E0) stores: ids 11-13 and 15 (slot
frame, slot, skill name, level number) for the skill face, ids 16-17
(mastery band and name) for the mastery face. The "Lv" caption (14)
is never stored, so it stays in both faces.
================
*/
function drawFace( paint: TrainingPaint, frame: UiAuthoredFrame, view: TrainingView, ox: number, oy: number ) {
	const { page } = view, parts = nativeFrameParts( MESSAGE_FRAME );
	frame.paths.push( ...parts );
	frame.quads.push(
		...frameRing(
			[ ox, oy, BOX_WIDTH, BOX_HEIGHT ],
			parts,
			parts.map( part => frame.resources.size( part ) ),
			frame.full
		)
	);
	const hidden = view.face.kind === "mastery" ?
		[ page.GDR_SKLPB_SLOTDECO, page.GDR_SKLPB_SLOT, page.GDR_SKLPB_SKILLNAME, page.GDR_SKLPB_SKILLLEV ] :
		[ page.GDR_SKLPB_MASTERYNAME, page.GDR_SKLPB_MNDECO ];
	for ( const node of authoredPaintOrder( page ) ) {
		if ( hidden.includes( node ) || node.type === "CIFButton" ) continue;
		if ( node === page.GDR_SKLPB_FILL_COLOR ) paint.rect( frame, { r: authoredRect( node, ox, oy ), color: FILL } );
		else paint.authoredChrome( frame, { node, ox, oy } );
	}
}

/*
================
drawDescription

Only the box for a single rank has room for it.
================
*/
function drawDescription( frame: UiAuthoredFrame, view: TrainingView, ox: number, oy: number ) {
	const node = view.page.GDR_SKLPB_DESCRIPTION!, clip = authoredRect( node, ox, oy ), [x, y, w, h] = clip;
	const style = { fontIndex: node.fontIndex, hAlign: node.hAlign };
	frame.quads.push(
		...frame.text.box( view.face.description(), [ x, y, w - DESCRIPTION_EDGE, h ], clip, node.color, style )
	);
}

/*
================
drawWords

The name, the rank asked about and its price in skill points. A skill also
shows its rank number and icon. single adds the message the picker replaces.
================
*/
function drawWords(
	paint: TrainingPaint,
	frame: UiAuthoredFrame,
	view: TrainingView,
	{ ox, oy, single }: { ox: number; oy: number; single: boolean; }
) {
	const { page, run, face } = view, { words } = face;
	if ( !words ) return;
	const target = run.quote.steps[run.target - 1], level = String( target?.level ?? words.nextLevel );
	const write = ( node: AuthoredControl, value: string ) => paint.authoredText( frame, { node, ox, oy, value } );
	if ( single ) {
		const message = frame.copy( words.next ).replace( "%s", words.name ).replace( "%d", level );
		write( page.GDR_SKLPB_NEXTSTATEMSG!, message );
	}
	write( face.kind === "mastery" ? page.GDR_SKLPB_MASTERYNAME! : page.GDR_SKLPB_SKILLNAME!, words.name );
	if ( face.kind === "skill" ) write( page.GDR_SKLPB_SKILLLEV!, level );
	write( page.GDR_SKLPB_NEEDSP_AMOUNT!, String( target?.total ?? words.cost ) );
	if ( face.kind !== "skill" || !face.icon ) return;
	frame.paths.push( face.icon );
	if ( !frame.resources.has( face.icon ) ) return;
	paint.rect( frame, { r: authoredRect( page.GDR_SKLPB_SLOT!, ox, oy ), color: frame.white, textureId: face.icon } );
}

/*
================
drawTrainingWindow
================
*/
export function drawTrainingWindow( frame: UiAuthoredFrame, paint: TrainingPaint, view: TrainingView ) {
	const { page, run, face } = view, single = run.quote.steps.length <= 1 && !run.error;
	const mark = paint.beginWindow( frame ), [ox, oy] = trainingOrigin( paint, frame, view.board );
	frame.blocks.push( [ ox, oy, BOX_WIDTH, BOX_HEIGHT ] );
	drawFace( paint, frame, view, ox, oy );
	const title = face.kind === "mastery" ?
		"UIIT_STT_CIRCULATION_PRACTICE_MASTERY_WND" :
		"UIIT_STT_CIRCULATION_PRACTICE_SKILL_WND";
	trainingTitle( frame, ox, oy, frame.copy( title ) );
	if ( single ) drawDescription( frame, view, ox, oy );
	drawWords( paint, frame, view, { ox, oy, single } );
	if ( !single ) drawPicker( paint, frame, run, ox, oy, view.skillPoints, page );
	trainingButtons( paint, frame, run, ox, oy, page );
	paint.endWindow( frame, mark, "skill-confirm" );
}

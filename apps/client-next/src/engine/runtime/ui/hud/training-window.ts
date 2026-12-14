/*
===========================================================================
training-window.ts - target picker inside the native practice box.
===========================================================================
*/
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { messageBox } from "@/engine/foundation/ui/message-box";
import type { UiRect } from "@/engine/contracts/ui";
import type { UiAuthoredFrame, UiFrame } from "../frame/frame-contract";
import type { TrainingSelection } from "./training-hud";

type Ink = readonly [number, number, number, number];
type Origin = { node: AuthoredControl; ox: number; oy: number; };
interface TrainingPaint {
	label( frame: UiFrame, spec: { value: string; x: number; y: number; color: Ink; } ): void;
	rect( frame: UiFrame, spec: { r: UiRect; color: Ink; } ): void;
	button(
		frame: UiFrame,
		spec: { id: string; value: string; x: number; y: number; width: number; disabled: boolean; }
	): void;
	windowOrigin( frame: UiFrame, spec: { name: string; initial: UiRect; } ): UiRect;
	authoredText( frame: UiAuthoredFrame, spec: Origin & { value: string; } ): void;
	authoredLabeledButton(
		frame: UiAuthoredFrame,
		spec: Origin & { id: string; caption: string; disabled?: boolean; }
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

/*
================
drawTrainingWindow

Use the authored description inset for the picker. Keep the name, icon,
SP price and native confirmation controls at their usual positions.
================
*/
export function drawTrainingWindow(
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
export function trainingOrigin( paint: TrainingPaint, frame: UiFrame, flexible: boolean, board: UiRect ) {
	const left = board[0] - BOX_WIDTH - BOARD_TABS_AND_GAP, right = board[0] + board[2] + 12;
	const center = Math.floor( (frame.w - BOX_WIDTH) / 2 );
	const x = left >= 0 ? Math.min( center, left ) : right + BOX_WIDTH <= frame.w ? Math.max( center, right ) : center;
	const middle = Math.floor( (frame.h - BOX_HEIGHT) / 2 );
	const y = x < CHAT_WIDTH ? Math.max( 0, Math.min( middle, frame.h - CHAT_HEIGHT - BOX_HEIGHT ) ) : middle;
	const initial: UiRect = [ x, y, BOX_WIDTH, BOX_HEIGHT ];
	return flexible ? initial : paint.windowOrigin( frame, { name: "Training", initial } );
}

/*
================
trainingTitle
================
*/
export function trainingTitle( frame: UiFrame, x: number, y: number, title: string ) {
	const box = messageBox( frame.w, frame.h, BOX_WIDTH, BOX_HEIGHT, [ x, y ] );
	frame.quads.push( ...frame.text.quads( title, box.title, frame.full, frame.white, { hAlign: 1, vAlign: 0 } ) );
}

/*
================
trainingButtons
================
*/
export function trainingButtons(
	paint: TrainingPaint,
	frame: UiAuthoredFrame,
	run: TrainingSelection,
	ox: number,
	oy: number,
	page: AuthoredLayout,
	copy: ( key: string ) => string
) {
	const busy = !run.error && (run.pending || run.done > 0);
	const ok = page.GDR_SKLPB_BTN_PRACTICE!, cancel = page.GDR_SKLPB_BTN_CANCEL!;
	paint.authoredLabeledButton( frame, {
		node: ok,
		ox,
		oy,
		id: "skill-confirm-ok",
		caption: busy ? "Training" : copy( ok.text ),
		disabled: busy || !!run.error
	} );
	paint.authoredLabeledButton( frame, {
		node: cancel,
		ox,
		oy,
		id: "skill-confirm-cancel",
		caption: run.error ? "Close" : busy ? "Stop" : copy( cancel.text )
	} );
}

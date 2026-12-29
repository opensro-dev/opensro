/*
===========================================================================

academy-judge-window.ts - draws the box in which a graduate rates the Academy

CIFApprenticeShipJudge (6E9990): five horizontal radio buttons at 70 px
spacing (param1 "5,70", wire 4..0), Confirm (30) and Cancel (31).
academy-hud.ts owns the choice.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import type { AuthoredArtPaint, UiAuthoredFrame } from "../frame/frame-contract";
import { ACADEMY_JUDGE_OPTIONS } from "./academy-hud";

// ifapprenticeshipjudge.txt's control ids.
const RADIO_ID = 20, CONFIRM_ID = 30, CANCEL_ID = 31;
const DRAWN_HERE = [ RADIO_ID, CONFIRM_ID, CANCEL_ID ];
const BUTTONS = [ [ CONFIRM_ID, "academy-judge-confirm" ], [ CANCEL_ID, "academy-judge-cancel" ] ] as const;
// One radio button: its step to the next, its circle, its caption from the
// circle's corner and the width that takes the click.
const STEP = 70, CIRCLE = 16, HIT_WIDTH = 68;
const CAPTION: UiRect = [ 20, 2, 50, 12 ];

/*
================
drawOption
================
*/
function drawOption(
	frame: UiAuthoredFrame,
	draw: AuthoredArtPaint,
	{ x, y, option, selected }: {
		x: number;
		y: number;
		option: typeof ACADEMY_JUDGE_OPTIONS[number];
		selected: boolean;
	}
) {
	const { quads, controls, text, full, white } = frame, label = frame.copy( option.labelKey );
	const [dx, dy, width, height] = CAPTION;
	draw.image( frame, { r: [ x, y, CIRCLE, CIRCLE ], path: tickBoxArt( "radio", selected ) } );
	quads.push( ...text.quads( label, [ x + dx, y + dy, width, height ], full, white ) );
	controls.push( {
		id: "academy-judge-select:" + option.satisfaction,
		label,
		rect: [ x, y, HIT_WIDTH, CIRCLE ],
		kind: "button",
		selected
	} );
}

/*
================
drawAcademyJudge

satisfaction is the choice so far.
================
*/
export function drawAcademyJudge( frame: UiAuthoredFrame, draw: AuthoredArtPaint, satisfaction: number ) {
	const page = frame.hud?.windows.ifapprenticeshipjudge, root = frame.hud?.root.GDR_APPRENTICESHIP_JUDGE;
	if ( !page || !root ) return;
	const px = Math.max( 0, (frame.w - root.rect[2]) / 2 ), py = Math.max( 0, (frame.h - root.rect[3]) / 2 );
	const nodes = new Map( Object.values( page ).map( ( node ): [number, AuthoredControl] => [ node.id, node ] ) );
	draw.nativeFrame( frame, { node: root, px, py, caption: frame.copy( root.text ), closeId: "academy-judge-close" } );
	draw.nativePage( frame, { layout: page, px, py, exclude: DRAWN_HERE } );
	const radio = nodes.get( RADIO_ID );
	for ( const option of radio ? ACADEMY_JUDGE_OPTIONS : [] ) {
		const x = px + radio!.rect[0] + option.index * STEP, y = py + radio!.rect[1];
		drawOption( frame, draw, { x, y, option, selected: option.satisfaction === satisfaction } );
	}
	for ( const [nodeId, id] of BUTTONS ) {
		const node = nodes.get( nodeId );
		if ( node ) draw.authoredLabeledButton( frame, { node, ox: px, oy: py, id, caption: frame.copy( node.text ) } );
	}
}

/*
===========================================================================

party-summon-window.ts - the leader's party summon window, drawn

The roster the server answered with (0xB4C6 kind 1, #3918): who may be
summoned, and the entry limits. The v1.150 client has no such window, so the
port draws one in the message box's frame; with the later interface it is
that client's own (party-summon-v1696.ts). Not modal: the party window and
the world stay usable beside it. party-summon-hud.ts knows whether it is open.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { SocialState } from "@/engine/foundation/gameplay/social";
import {
	PARTY_SUMMON_POSSIBLE,
	PARTY_SUMMON_WIDTH,
	partySummonWindowHeight,
	partySummonWindowLayout
} from "@/engine/foundation/ui/party-summon";
import type { ResLayout } from "@/engine/foundation/ui/res-layout";
import type { MessageBoxPaint, UiAuthoredFrame, WindowButtonPaint } from "../frame/frame-contract";
import type { createPartySummonV1696Views, PartySummonRow } from "./party-summon-v1696";

const NAME = "Party summon";
const OWNER = "party-summon";
// Each look keeps its own place: the standard one shows while the later loads.
const DRAG_ID = "window-drag:Party summon";
const LATER_DRAG_ID = DRAG_ID + " later";
const TITLE = "UIIT_PAG_PARTY_SUMMON";
const CLOSE = "UIIT_CTL_LETTER_WINDOWSCLOSE";
const LEFT = { vAlign: 0 } as const;
const SUMMON_WIDTH = 96;
const CLOSE_WIDTH = 76;
const SECONDS_IN_MINUTE = 60;
const POSSIBLE_COLOR = [ 0x02 / 255, 0xda / 255, 0x11 / 255, 1 ] as const;
const ENTERED_COLOR = [ 0x99 / 255, 0x99 / 255, 0x99 / 255, 1 ] as const;
// The later window: its rows and its close control's corner.
const LATER_ROWS = 8;
const LATER_CLOSE_RIGHT = 19;
const LATER_CLOSE_TOP = 2;

/*
================
PartySummonPaint
================
*/
export type PartySummonPaint = WindowButtonPaint & Pick<MessageBoxPaint, "endWindow" | "messageChrome">;

/*
================
PartySummonView

later is the later client's layout once it is loaded, and its views.
================
*/
export interface PartySummonView {
	readonly summon: NonNullable<SocialState["summon"]>;
	readonly members: SocialState["members"];
	readonly copy: ( key: string ) => string;
	readonly later: ResLayout | null;
	readonly views: ReturnType<typeof createPartySummonV1696Views>;
}

/*
================
timeLimit
================
*/
function timeLimit( seconds: number ): string {
	if ( !seconds ) return "-";
	const rest = String( seconds % SECONDS_IN_MINUTE ).padStart( 2, "0" );
	return Math.floor( seconds / SECONDS_IN_MINUTE ) + ":" + rest;
}

/*
================
memberRows

One row a member: a summoned one is grey, one who may come is green.
================
*/
function memberRows( { summon, members, copy }: PartySummonView, white: PartySummonRow["stateColor"] ) {
	return summon.rows.map( ( { gid, eligibility, entered } ): PartySummonRow => {
		const member = members.find( m => m.id === gid ), possible = eligibility === PARTY_SUMMON_POSSIBLE;
		const waiting = possible ? POSSIBLE_COLOR : white;
		return {
			name: member?.name ?? String( gid ),
			state: copy( possible ? "UIIT_CTL_PARTY_SUMMON_POSSILBE" : "UIIT_CTL_PARTY_SUMMON_IMPOSSILBE" ),
			stateColor: entered ? ENTERED_COLOR : waiting,
			level: member ? String( member.level ) : "",
			limit: timeLimit( summon.limitSeconds )
		};
	} );
}

/*
================
placeWindow

Where a window of this size stands; its body takes the clicks.
================
*/
function placeWindow(
	frame: UiAuthoredFrame,
	draw: PartySummonPaint,
	id: string,
	[width, height]: readonly [number, number]
) {
	const centred: UiRect = [ (frame.w - width) / 2, (frame.h - height) / 2, width, height ];
	const at = frame.controls.length;
	const rect = draw.windowOrigin( frame, { id, name: NAME, initial: centred } );
	// Under the title that windowOrigin just laid.
	frame.controls.splice( at, 0, { id: "party-summon-window-body", label: NAME, kind: "region", rect } );
	frame.blocks.push( rect );
	return rect;
}

/*
================
drawLater

The four header lines have no place in the later layout.
================
*/
function drawLater( frame: UiAuthoredFrame, draw: PartySummonPaint, view: PartySummonView, layout: ResLayout ) {
	const [, , width, height] = layout.root.rect;
	const [x, y] = placeWindow( frame, draw, LATER_DRAG_ID, [ width, height ] );
	const rows = memberRows( view, frame.white ).slice( 0, LATER_ROWS );
	view.views.view( layout ).draw( frame, { x, y, copy: view.copy, rows } );
	draw.closeButton( frame, x + width - LATER_CLOSE_RIGHT, y + LATER_CLOSE_TOP, "party-summon-close" );
}

/*
================
drawStandard
================
*/
function drawStandard( frame: UiAuthoredFrame, draw: PartySummonPaint, view: PartySummonView ) {
	const { summon, copy } = view, { quads, text, full, white } = frame;
	const height = partySummonWindowHeight( summon.rows.length );
	const layout = partySummonWindowLayout(
		placeWindow( frame, draw, DRAG_ID, [ PARTY_SUMMON_WIDTH, height ] ),
		summon.rows.length
	);
	const line = ( value: string, rect: UiRect, color = white ) =>
		quads.push( ...text.quads( value, rect, full, color, LEFT ) );
	const remaining = summon.rows[0]?.remaining ?? Math.max( 0, summon.allowed - summon.summoned );
	draw.messageChrome( frame, layout, copy( TITLE ) );
	const headers = [
		copy( "UIIT_STT_PARTY_SUMMON" ).replace( "%d", String( summon.allowed ) ),
		copy( "UIIT_STT_PARTY_SUMMON_PERSONNEL" ).replace( "%d", String( summon.summoned ) ),
		copy( "UIIT_STT_PARTY_SUMMON_LIMIT_TIME" ) + ": " + timeLimit( summon.limitSeconds ),
		copy( "UIIT_STT_PARTY_SUMMON_LIMIT_COUNT" ) + ": " + remaining
	];
	headers.forEach( ( value, i ) => line( value, layout.headers[i]! ) );
	line( copy( "UIIT_STT_PARTY_SUMMON_MEMBER_NAME" ), layout.columns[0] );
	line( copy( "UIIT_STT_PARTY_SUMMON_ENTRANCE" ), layout.columns[1] );
	for ( const [i, row] of memberRows( view, white ).entries() ) {
		line( row.name, layout.rows[i]!.name );
		line( row.state, layout.rows[i]!.state, row.stateColor );
	}
	const button = ( id: string, key: string, [x, y]: UiRect, width: number ) =>
		draw.button( frame, { id, value: copy( key ), x, y, width } );
	button( "party-summon", "UIIT_CTL_PARTY_SUMMON", layout.summon, SUMMON_WIDTH );
	button( "party-summon-close", CLOSE, layout.close, CLOSE_WIDTH );
}

/*
================
drawPartySummonWindow
================
*/
export function drawPartySummonWindow( frame: UiAuthoredFrame, draw: PartySummonPaint, view: PartySummonView ) {
	const mark = draw.beginWindow( frame );
	if ( view.later ) drawLater( frame, draw, view, view.later );
	else drawStandard( frame, draw, view );
	draw.endWindow( frame, mark, OWNER );
}

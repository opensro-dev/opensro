/*
===========================================================================

party-recall-window.ts - the Forgotten World recall roster's window step

The window step of the Forgotten World recall roster (0xB519, #4896): the
v1.188 CNIFSummonPartyUserWnd over its own layout (party-recall-view.ts),
centred, with the title bar's close. The owner (party-recall-hud.ts) holds
the selection and whether Summon is enabled.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import {
	godRecallStatusColor,
	godRecallStatusHelp,
	godRecallStatusLabel,
	godRecallWaitLabel
} from "@/engine/foundation/gameplay/party-recall";
import type { SocialState } from "@/engine/foundation/gameplay/social";
import type { UiFrame } from "../frame/frame-contract";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { PARTY_RECALL_SLOT_COUNT, type PartyRecallInput } from "./party-recall-view";

/*
================
PartyRecallWindowView

The per-layout window the roster draws through.
================
*/
export interface PartyRecallWindowView {
	size(): readonly [number, number];
	draw( frame: UiFrame, input: PartyRecallInput ): void;
}

/*
================
PartyRecallWindowPaint

The one coordinator painter the window lends per draw: the close control.
================
*/
export interface PartyRecallWindowPaint {
	closeButton( x: number, y: number, id: `${string}-close` ): void;
}

/*
================
PartyRecallWindowInput

One frame of the roster: the screen size, the social state, the selection
and Summon rule from the owner, and the text lookup.
================
*/
export interface PartyRecallWindowInput {
	readonly screenWidth: number;
	readonly screenHeight: number;
	readonly social: SocialState;
	readonly selected: number;
	readonly summonEnabled: boolean;
	readonly copy: ( key: string ) => string;
}

/*
================
drawPartyRecallWindow

The roster window: its rows from the social state, its body block and its
close control around the per-layout view.
================
*/
export function drawPartyRecallWindow(
	frame: UiAuthoredFrame,
	paint: PartyRecallWindowPaint,
	view: PartyRecallWindowView,
	input: PartyRecallWindowInput
) {
	const [width, height] = view.size(),
		px = Math.round( (input.screenWidth - width) / 2 ),
		py = Math.round( (input.screenHeight - height) / 2 ),
		rect: UiRect = [ px, py, width, height ],
		rows = (input.social.partyRecall?.rows ?? []).slice( 0, PARTY_RECALL_SLOT_COUNT ).map( row => ({
			gid: row.gid,
			name: input.social.members.find( m => m.id === row.gid )?.name ?? String( row.gid ),
			state: godRecallStatusLabel( row.status, input.copy ),
			stateColor: godRecallStatusColor( row.status ),
			stateHelp: godRecallStatusHelp( row.status, input.copy ),
			level: String( row.level ),
			limit: godRecallWaitLabel( row.cooldownMinutes, input.copy )
		}) );
	frame.controls.push( {
		id: "party-recall-window-body",
		label: input.copy( "UIIT_PAG_PARTY_SUMMON" ),
		kind: "region",
		rect
	} );
	frame.blocks.push( rect );
	view.draw( frame, {
		x: px,
		y: py,
		copy: input.copy,
		rows,
		selected: input.selected,
		summonEnabled: input.summonEnabled
	} );
	paint.closeButton( px + width - 19, py + 2, "party-recall-close" );
}

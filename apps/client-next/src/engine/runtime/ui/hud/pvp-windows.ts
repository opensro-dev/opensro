/*
===========================================================================

pvp-windows.ts - the ranked duel's two windows

Port-only, custom (SRO_PVP_QUEUE): the queue window and the PvP Kings board.
pvp-duel-view.ts lists their shapes; here they get their place on the screen
and their live state, for drawOpsWindow. pvp-duel-hud.ts owns the pages and when to ask again.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { PvpDuelFeed, PvpDuelMode } from "@/engine/contracts/pvp-duel";
import { PVP_KINGS_PANEL, PVP_QUEUE_PANEL } from "@/engine/foundation/gameplay/pvp-duel";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import { partyMembers } from "@/engine/foundation/ui/party-overlay";
import type { OpsWindow, UiFrame } from "../frame/frame-contract";
import { pvpKingsView, pvpPanelRect, pvpQueueView } from "./pvp-duel-view";

export interface PvpQueueWindowView {
	readonly feed: PvpDuelFeed | null;
	readonly rankPages: Readonly<Record<PvpDuelMode, number>>;
	readonly game: GameplayState | null | undefined;
	readonly now: number;
	readonly copy: ( key: string ) => string;
}

export interface PvpKingsWindowView {
	readonly feed: PvpDuelFeed | null;
	readonly mode: PvpDuelMode;
	readonly page: number;
	readonly copy: ( key: string ) => string;
}

/*
================
queueParty

The player's party as the queue sees it; alone is a party of one.
================
*/
function queueParty( game: GameplayState | null | undefined ) {
	const social = game?.social;
	if ( !game || !social?.leader ) return { size: 1, leader: false };
	return { size: partyMembers( game ).length + 1, leader: social.leader === social.self };
}

/*
================
pvpQueueWindow
================
*/
export function pvpQueueWindow( frame: UiFrame, view: PvpQueueWindowView ): OpsWindow {
	const { feed, rankPages, now, copy } = view, party = queueParty( view.game );
	const [left, top, width, height] = pvpPanelRect( "queue", frame.w, frame.h );
	return {
		name: PVP_QUEUE_PANEL,
		place: [ left, top ],
		size: [ width, height ],
		closeId: panelCloseId( PVP_QUEUE_PANEL ),
		view: origin => pvpQueueView( { origin, feed, rankPages, party, now }, copy )
	};
}

/*
================
pvpKingsWindow
================
*/
export function pvpKingsWindow( frame: UiFrame, view: PvpKingsWindowView ): OpsWindow {
	const { feed, mode, page, copy } = view, board = feed?.boards?.[mode] ?? feed?.board ?? null;
	const [left, top, width, height] = pvpPanelRect( "kings", frame.w, frame.h );
	return {
		name: PVP_KINGS_PANEL,
		place: [ left, top ],
		size: [ width, height ],
		closeId: panelCloseId( PVP_KINGS_PANEL ),
		view: origin => pvpKingsView( { origin, board, mode, page }, copy )
	};
}

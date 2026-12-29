/*
===========================================================================

party-matching-panel.ts - draws the Party Matching panel step

The Party Matching panel step: its optional right-click member card (when
the v1.696 interface and social mode are on) and the window view handed to
party-matching-window.ts.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import type { ResLayout } from "@/engine/foundation/ui/res-layout";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createPartyMatchingHud } from "./party-matching-hud";
import { drawPartyMatchingWindow, type PartyMatchingView } from "./party-matching-window";
import type { createPartyMatchCardV1696 } from "./v1696-party-match-card";

type PartyMatchingPaint = Parameters<typeof drawPartyMatchingWindow>[1];
type PartyMatchingCardDraw = ReturnType<typeof createPartyMatchCardV1696>["draw"];

/*
================
PartyMatchingCardView

Port-only (v1.696 interface, SRO_V1696_SOCIAL): a right-click opens the
listing's member card while both are on. request asks for its layout once
the interface's images are there.
================
*/
export interface PartyMatchingCardView {
	request(): void;
	take(): ResLayout | null | undefined;
	readonly draw: PartyMatchingCardDraw;
	readonly masteryIcon: ( id: number ) => string | null;
	readonly levelPrefix: string;
}

/*
================
PartyMatchingPanelView

One frame of the panel step.
================
*/
export interface PartyMatchingPanelView {
	readonly game: GameplayState | null | undefined;
	readonly character: string;
	readonly hud: ReturnType<typeof createPartyMatchingHud>;
	readonly names: ( key: string ) => string;
	readonly paint: PartyMatchingPaint;
	readonly card: PartyMatchingCardView | null;
	readonly edit: PartyMatchingView["edit"];
}

/*
================
drawPartyMatchingPanel
================
*/
export function drawPartyMatchingPanel( frame: UiAuthoredFrame, view: PartyMatchingPanelView ) {
	const { card } = view;
	card?.request();
	const memberCard = card ?
		( anchor: UiRect ) => {
			const layout = card.take(), members = view.game?.partyMatching?.card?.members;
			if ( !layout || !members ) return;
			card.draw( frame, {
				layout,
				members,
				anchor,
				levelPrefix: card.levelPrefix,
				masteryIcon: card.masteryIcon
			} );
		} :
		null;
	drawPartyMatchingWindow( frame, view.paint, {
		game: view.game,
		character: view.character,
		hud: view.hud,
		names: view.names,
		memberCard,
		edit: view.edit
	} );
}

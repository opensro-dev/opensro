/*
===========================================================================

battle-arena-window.ts - the open page of the Battle Arena window

Port-only, not native (#3910): the later client's arena windows, where that
client opens them and in their own msgbox2 frame. battle-arena-view.ts lists
the shapes of each page and battle-arena-hud.ts owns which one is open. Every
page remembers its own place. drawOpsWindow draws the answer.

===========================================================================
*/
import type { BattleArenaHudState } from "@/engine/contracts/battle-arena";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { OpsWindow, UiAuthoredFrame } from "../frame/frame-contract";
import {
	battleArenaGuildMembers,
	battleArenaView,
	battleArenaWindowOrigin,
	battleArenaWindowSize
} from "./battle-arena-view";

const PANEL = "Battle Arena";
// The page whose place is used while none is open.
const FIRST_PAGE = "rule";
// The caption that sets the completion button's width.
const COMPLETION_KEY = "UIIT_CTL_ARENA_JOIN_WINDOW_COMPLETION";

export interface BattleArenaWindowView {
	readonly state: BattleArenaHudState;
	readonly guild: Parameters<typeof battleArenaGuildMembers>[0];
	readonly copy: ( key: string ) => string;
}

/*
================
battleArenaWindow
================
*/
export function battleArenaWindow( frame: UiAuthoredFrame, window: BattleArenaWindowView ): OpsWindow {
	const { state, copy } = window, members = battleArenaGuildMembers( window.guild );
	const measure = ( value: string ) => frame.text.run( value, 0 ).width;
	return {
		name: PANEL + ":" + (state.page ?? FIRST_PAGE),
		place: battleArenaWindowOrigin( state.page, frame.w, frame.h ),
		size: battleArenaWindowSize( state.page ),
		closeId: panelCloseId( PANEL ),
		view: origin =>
			battleArenaView( {
				origin,
				state,
				copy,
				completionWidth: measure( copy( COMPLETION_KEY ) ),
				measure,
				members
			} )
	};
}

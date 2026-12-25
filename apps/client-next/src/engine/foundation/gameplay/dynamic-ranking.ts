/*
===========================================================================

dynamic-ranking.ts - the Dynamic Ranking window's boards (port-only)

Port-only, not native (#4960). The pure half of the Dynamic Ranking
window (dynamic-ranking-hud.ts owns the state, ui.ts the drawing):
the two boards in their tab order and how each reads. Nothing here
knows the wire or the canvas.

===========================================================================
*/
import type { DynamicRankingBoard } from "@/engine/contracts/dynamic-ranking";

/*
================
DYNAMIC_RANKING_BOARDS

The boards in the window's tab order: by level, then by unique kills.
Each label is a text key the HUD's copy resolves.
================
*/
export const DYNAMIC_RANKING_BOARDS = [
	{ board: "level", label: "UIIT_STT_LEVEL" },
	{ board: "uniques", label: "UIIT_PORT_DYNAMIC_RANKING_BOARD_UNIQUES" }
] as const;

/*
================
dynamicRankingBoardLabel

One board's tab caption.
================
*/
export function dynamicRankingBoardLabel( board: DynamicRankingBoard ): string {
	return DYNAMIC_RANKING_BOARDS.find( entry => entry.board === board )!.label;
}

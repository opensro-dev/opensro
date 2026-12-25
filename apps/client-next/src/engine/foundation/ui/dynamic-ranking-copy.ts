/*
===========================================================================

dynamic-ranking-copy.ts - the Dynamic Ranking window's text

Port-only, not native (#4960). The drawer uses v1.150 labels for Rank,
Name and Level; the rest of its words ride UIIT_PORT_DYNAMIC_RANKING_*
keys with their English here.

===========================================================================
*/

// Port key -> its English. tooltipFormat fills the %s arguments in order.
const DYNAMIC_RANKING_COPY = {
	UIIT_PORT_DYNAMIC_RANKING_TITLE: "Dynamic Ranking",
	// The two board tabs: Level reuses the shipped row, Unique kills is here.
	UIIT_PORT_DYNAMIC_RANKING_BOARD_UNIQUES: "Unique kills",
	// The table's last column.
	UIIT_PORT_DYNAMIC_RANKING_COL_UNIQUE_KILLS: "Unique kills",
	// The empty states and the footer.
	UIIT_PORT_DYNAMIC_RANKING_WAITING: "Waiting for the shard's answer - its ranking feed may be off.",
	UIIT_PORT_DYNAMIC_RANKING_EMPTY: "No ranked players yet.",
	UIIT_PORT_DYNAMIC_RANKING_FOOTNOTE: "The shard's top fifty. Re-asked while open."
} as const;

/*
================
dynamicRankingCopy

The text of a Dynamic Ranking key; "" for any other key.
================
*/
export function dynamicRankingCopy( key: string ): string {
	return Object.hasOwn( DYNAMIC_RANKING_COPY, key ) ?
		DYNAMIC_RANKING_COPY[key as keyof typeof DYNAMIC_RANKING_COPY] :
		"";
}

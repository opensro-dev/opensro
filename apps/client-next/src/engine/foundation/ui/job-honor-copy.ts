/*
===========================================================================

job-honor-copy.ts - the Job Honor Rank window's text

Port-only, not native (#3530). The drawer uses v1.150 labels for All,
Thief, Hunter, Gold and Name, and the job standings table's rows for
Trader and Previous. The rest of its words ride UIIT_PORT_JOB_HONOR_*
keys with their English here.

===========================================================================
*/

// Port key -> its English template. tooltipFormat fills the %s arguments
// in order.
const JOB_HONOR_COPY = {
	// The window and its My honor plate.
	UIIT_PORT_JOB_HONOR_TITLE: "Job Honor Rank",
	UIIT_PORT_JOB_HONOR_MY_HONOR: "My Job Honor",
	UIIT_PORT_JOB_HONOR_WAITING: "Waiting for the ranking...",
	UIIT_PORT_JOB_HONOR_NOT_RANKED: "You are not in this ranking.",
	UIIT_PORT_JOB_HONOR_TODAY: "Today %s points - daily cap left %s",
	UIIT_PORT_JOB_HONOR_THIS_MONTH: "This month: %s",
	UIIT_PORT_JOB_HONOR_MONTH_ROW: "%s %s",
	UIIT_PORT_JOB_HONOR_PLACE: "Place #%s (%s)",
	UIIT_PORT_JOB_HONOR_TIER: "Tier %s",
	UIIT_PORT_JOB_HONOR_TIER_NEXT: "Tier %s - %s after tonight · Tiers change 05:00 (%s)",
	UIIT_PORT_JOB_HONOR_TIER_ONLY: "Tier %s · Tiers change 05:00 (%s)",
	// The two periods; the tab words are job-honor.ts's keys.
	UIIT_PORT_JOB_HONOR_CURRENT: "Current",
	// The table's columns and a row's tier step.
	UIIT_PORT_JOB_HONOR_COL_RANK: "#",
	UIIT_PORT_JOB_HONOR_COL_JOB: "Job",
	UIIT_PORT_JOB_HONOR_COL_POINTS: "Points",
	UIIT_PORT_JOB_HONOR_COL_TIER: "Tier",
	UIIT_PORT_JOB_HONOR_TIER_STEP: "%s -> %s",
	// The tier words the shipped catalogue does not hold (Gold is UIIT_STT_GOLD).
	UIIT_PORT_JOB_HONOR_TIER_SILVER: "Silver",
	UIIT_PORT_JOB_HONOR_TIER_KING: "King",
	UIIT_PORT_JOB_HONOR_TIER_NONE: "None",
	// An empty page, the pager and the footnote.
	UIIT_PORT_JOB_HONOR_NO_PREVIOUS: "No previous period yet.",
	UIIT_PORT_JOB_HONOR_NO_RANKINGS: "No rankings yet.",
	UIIT_PORT_JOB_HONOR_PAGE: "Page %s/%s",
	UIIT_PORT_JOB_HONOR_FOOTNOTE: "Points only from verified job events."
} as const;

/*
================
jobHonorCopy

The text of a Job Honor key; "" for any other key.
================
*/
export function jobHonorCopy( key: string ): string {
	return Object.hasOwn( JOB_HONOR_COPY, key ) ?
		JOB_HONOR_COPY[key as keyof typeof JOB_HONOR_COPY] :
		"";
}

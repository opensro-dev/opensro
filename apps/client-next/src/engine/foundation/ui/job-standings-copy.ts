/*
===========================================================================

job-standings-copy.ts - the job guild standings window's text

The drawer uses v1.150 labels for Thief, Hunter, Rank, Job alias and
Grade. This table supplies the remaining captions through portCopy.
Trader is a job here. The native Trader title names a European class.

===========================================================================
*/

// Port key -> its English template. tooltipFormat fills the %s arguments
// in order.
export const JOB_STANDINGS_COPY = {
	// The job without a matching native job label.
	UIIT_PORT_JOB_STANDINGS_JOB_TRADER: "Trader",
	// The metric the two rankings count.
	UIIT_PORT_JOB_STANDINGS_DONATIONS: "Donations",
	UIIT_PORT_JOB_STANDINGS_CONTRIBUTION: "Contribution",
	// The window's title: the job, then the ranking.
	UIIT_PORT_JOB_STANDINGS_TITLE_WEEKLY: "%s  /  Weekly %s",
	UIIT_PORT_JOB_STANDINGS_TITLE: "%s  /  Activity rankings",
	// The personal summary above the results.
	UIIT_PORT_JOB_STANDINGS_YOUR_SCORE: "Your score this week",
	UIIT_PORT_JOB_STANDINGS_ROLE_GUILD: "%s guild",
	UIIT_PORT_JOB_STANDINGS_OWN: "%s   /   Grade %s",
	UIIT_PORT_JOB_STANDINGS_NO_OWN: "No personal entry for this job",
	UIIT_PORT_JOB_STANDINGS_LISTED_PLAYERS: "Listed players",
	// The results heading and its count.
	UIIT_PORT_JOB_STANDINGS_LATEST_WEEKLY: "Latest weekly standings",
	UIIT_PORT_JOB_STANDINGS_LAST_WEEK: "Last week by grade and experience",
	UIIT_PORT_JOB_STANDINGS_ENTRY_ONE: "1 entry",
	UIIT_PORT_JOB_STANDINGS_ENTRIES: "%s entries",
	// The table's columns.
	UIIT_PORT_JOB_STANDINGS_PROGRESS: "Progress",
	UIIT_PORT_JOB_STANDINGS_JOB_TITLE: "Job title",
	// An empty page.
	UIIT_PORT_JOB_STANDINGS_EMPTY_WEEKLY: "No weekly scores published yet.",
	UIIT_PORT_JOB_STANDINGS_EMPTY: "No activity recorded last week."
} as const;

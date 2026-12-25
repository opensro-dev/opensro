/*
===========================================================================

job-honor.ts - the Job Honor window's words and row shaping

Pure shaping for the Job Honor Rank window (port-only, #3530): the
job and tier names, the rows a tab and a period show, and the texts
the My honor panel speaks. The server composes the board (its
BoardRows: points down, alias breaking ties, each row keeping its
own job); the tabs re-run that same composition over one job's rows,
so the in-game order can never disagree with the public board's.

===========================================================================
*/

import type { JobHonorFeed, JobHonorRow } from "@/engine/contracts/job-honor";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";

export type JobHonorTab = "all" | "trader" | "thief";
export type JobHonorPeriod = "current" | "previous";

// The tab labels are text keys: the shipped All and Thief rows, and the
// job standings' Trader row (the native Trader title names a class).
export const JOB_HONOR_TABS = [
	{ id: "all", label: "UIIT_CTL_CHAT_ALL" },
	{ id: "trader", label: "UIIT_PORT_JOB_STANDINGS_JOB_TRADER" },
	{ id: "thief", label: "UIIT_CTL_WNETWORK_THIEF" }
] as const;

// The wire's job numbers (ledger's JobTrader..JobHunter).
export const JOB_TRADER = 1;
export const JOB_THIEF = 2;
export const JOB_HUNTER = 3;

/*
================
jobName

The text key a row's job number speaks; anything else is no job. The
shipped catalogue holds Thief and Hunter; Trader shares the standings'
port row.
================
*/
export function jobName( job: number ): string {
	switch ( job ) {
		case JOB_TRADER:
			return "UIIT_PORT_JOB_STANDINGS_JOB_TRADER";
		case JOB_THIEF:
			return "UIIT_CTL_WNETWORK_THIEF";
		case JOB_HUNTER:
			return "UIIT_CTL_WNETWORK_HUNTER";
		default:
			return "";
	}
}

/*
================
tierName

The text key a tier number speaks (0 none, 1 silver, 2 gold, 3 king).
Gold is the shipped UIIT_STT_GOLD row; the rest are job-honor-copy.ts's.
================
*/
export function tierName( tier: number ): string {
	switch ( tier ) {
		case 1:
			return "UIIT_PORT_JOB_HONOR_TIER_SILVER";
		case 2:
			return "UIIT_STT_GOLD";
		case 3:
			return "UIIT_PORT_JOB_HONOR_TIER_KING";
		default:
			return "UIIT_PORT_JOB_HONOR_TIER_NONE";
	}
}

/*
================
honorRows

The rows one tab of one period shows, in board order: the All tab
keeps the order the server sent; a job tab re-runs the board's
composition (points down, alias breaking ties) over its own rows.
================
*/
export function honorRows( feed: JobHonorFeed, tab: JobHonorTab, period: JobHonorPeriod ): readonly JobHonorRow[] {
	const rows = period === "current" ? feed.current : feed.previous;
	if ( tab === "all" ) return rows;
	const job = tab === "trader" ? JOB_TRADER : JOB_THIEF;
	return rows
		.filter( row => row.job === job )
		.sort( ( a, b ) => b.points - a.points || (a.alias < b.alias ? -1 : a.alias > b.alias ? 1 : 0) );
}

/*
================
honorToday

What the viewer kept today, over every job.
================
*/
export function honorToday( feed: JobHonorFeed ): number {
	const today = feed.own.today;
	return today[0] + today[1] + today[2];
}

/*
================
honorMonthText

The month line: one job's kept points each, in job order. Each row is
its job's word and its count, joined by the middle dot.
================
*/
export function honorMonthText( feed: JobHonorFeed, copy: ( key: string ) => string ): string {
	const month = feed.own.month;
	const jobs = [ JOB_TRADER, JOB_THIEF, JOB_HUNTER ];
	const row = ( job: number, index: number ) =>
		tooltipFormat( copy( "UIIT_PORT_JOB_HONOR_MONTH_ROW" ), copy( jobName( job ) ), month[index] ?? 0 );
	return jobs.map( row ).join( " · " );
}

/*
================
honorCountdownText

How long until the next tier change, as H:MM from the server clock.
================
*/
export function honorCountdownText( feed: JobHonorFeed, serverNowMs: number ): string {
	const left = Math.max( 0, feed.nextChangeMs - serverNowMs );
	const minutes = Math.floor( left / 60_000 );
	return Math.floor( minutes / 60 ) + ":" + String( minutes % 60 ).padStart( 2, "0" );
}

/*
===========================================================================

server-mission.ts - what the Server Mission gauge says (pure)

Port-only, custom (server SRO_SERVER_MISSIONS). The compact gauge shows
one line of the engine's state (contracts/server-mission.ts), chosen by
a fixed priority (owner F47): a running event, then an event in
preparation, then the active mission, then the cooldown. Several
running events show the most recent; the tooltip counts the others. No
rotation. The priority is the gauge's and its tooltip's only: the panel
lists everything (server-mission-panel.ts): the mission or its cooldown,
every live event, and the events this mission unlocked once they end.

The bar is dynamic in every phase (owner F45): the mission and a running
event fill; the preparation and the cooldown count down and empty. Each
phase has its colour; ui draws the mission's with the native gage art.

The hidden-gauge preference is a local book, one entry per character
(owner F49), kept by the platform like the Unique Status notify book.

===========================================================================
*/
import type { ServerMissionCycle, ServerMissionEvent, ServerMissionState } from "@/engine/contracts/server-mission";

export type ServerMissionPhase = "event" | "preparation" | "mission" | "cooldown";

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;

// The fixed text the client has no rows for (owner F48: UIIT_PORT_*
// keys; the mission and event names are the operator file's).
const SERVER_MISSION_COPY = {
	UIIT_PORT_SERVER_MISSION_TITLE: "Server Mission",
	UIIT_PORT_SERVER_MISSION_ACTIVE: "Mission in progress",
	UIIT_PORT_SERVER_MISSION_PREPARATION: "Event starts in %s",
	UIIT_PORT_SERVER_MISSION_EVENT: "Event in progress",
	UIIT_PORT_SERVER_MISSION_COOLDOWN: "Next mission in %s",
	UIIT_PORT_SERVER_MISSION_PROGRESS: "Progress: %s",
	UIIT_PORT_SERVER_MISSION_REMAINING: "Time left: %s",
	UIIT_PORT_SERVER_MISSION_OTHERS: "Other active events: %d",
	UIIT_PORT_SERVER_MISSION_GLOBE: "Open the mission details",
	UIIT_PORT_SERVER_MISSION_CLOSE: "Minimize the gauge",
	UIIT_PORT_SERVER_MISSION_RESTORE: "Show the Server Mission gauge",
	UIIT_PORT_SERVER_MISSION_NONE: "No mission at the moment.",
	// The redesigned panel (owner, 2026-12-21; server-mission-panel.ts).
	UIIT_PORT_SERVER_MISSION_CURRENT: "CURRENT MISSION",
	UIIT_PORT_SERVER_MISSION_LAST: "LAST MISSION",
	UIIT_PORT_SERVER_MISSION_LEFT: "%s left",
	UIIT_PORT_SERVER_MISSION_TIME_LEFT: "Time left",
	UIIT_PORT_SERVER_MISSION_STARTS_IN: "Starts in %s",
	UIIT_PORT_SERVER_MISSION_REWARD: "Success starts a server event for everyone.",
	UIIT_PORT_SERVER_MISSION_TIMES: "Times are server time (%s).",
	UIIT_PORT_SERVER_MISSION_EVENTS_HEADING: "EVENTS",
	UIIT_PORT_SERVER_MISSION_COLLAPSE_ALL: "Collapse all",
	UIIT_PORT_SERVER_MISSION_EXPAND_ALL: "Expand all",
	UIIT_PORT_SERVER_MISSION_SHOW_ON_MAP: "Show on map",
	UIIT_PORT_SERVER_MISSION_FOLD_HINT: "Select an event to fold it.",
	UIIT_PORT_SERVER_MISSION_BADGE_LIVE: "LIVE",
	UIIT_PORT_SERVER_MISSION_BADGE_UPCOMING: "UPCOMING",
	UIIT_PORT_SERVER_MISSION_BADGE_ENDED: "ENDED",
	UIIT_PORT_SERVER_MISSION_BADGE_CANCELLED: "CANCELLED",
	UIIT_PORT_SERVER_MISSION_BADGE_COMPLETED: "COMPLETED",
	UIIT_PORT_SERVER_MISSION_BADGE_FAILED: "FAILED"
} as const;

/*
================
serverMissionCopy

The text of a Server Mission key; "" for any other key.
================
*/
export function serverMissionCopy( key: string ): string {
	return Object.hasOwn( SERVER_MISSION_COPY, key ) ?
		SERVER_MISSION_COPY[key as keyof typeof SERVER_MISSION_COPY] :
		"";
}

/*
================
ServerMissionGauge

The gauge's one line: the bar's fill in [0, 1], its text, and what the
tooltip adds (the name, the remaining time, the other active events).
================
*/
export interface ServerMissionGauge {
	readonly phase: ServerMissionPhase;
	readonly ratio: number;
	readonly text: string;
	readonly name: string;
	// The time left to the phase's deadline; null when it has none.
	readonly remainingMs: number | null;
	// The progress the tooltip names ("2/3"), "" when the phase has none.
	readonly progress: string;
	readonly others: number;
}

/*
================
serverMissionClock

A duration as the gauge prints it: h:mm:ss from an hour, else m:ss;
never negative, a started second counts.
================
*/
export function serverMissionClock( ms: number ): string {
	const total = Math.max( 0, Math.ceil( ms / MS_PER_SECOND ) );
	const hours = Math.floor( total / SECONDS_PER_HOUR );
	const minutes = Math.floor( (total % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE );
	const seconds = total % SECONDS_PER_MINUTE;
	const ss = (seconds < 10 ? "0" : "") + seconds;
	if ( hours === 0 ) return minutes + ":" + ss;
	return hours + ":" + (minutes < 10 ? "0" : "") + minutes + ":" + ss;
}

/*
================
fraction

part of whole, held to [0, 1]; an empty whole is 0.
================
*/
function fraction( part: number, whole: number ): number {
	if ( whole <= 0 ) return 0;
	return Math.min( 1, Math.max( 0, part / whole ) );
}

/*
================
latest

The instance of events with the highest key (ties: the higher instance).
================
*/
function latest(
	events: readonly ServerMissionEvent[],
	key: ( event: ServerMissionEvent ) => number
): ServerMissionEvent | undefined {
	let best: ServerMissionEvent | undefined;
	for ( const event of events ) {
		if ( !best || key( event ) > key( best ) || key( event ) === key( best ) && event.instance > best.instance ) {
			best = event;
		}
	}
	return best;
}

/*
================
eventGauge

A running event: its count when the kind has one, else the time elapsed
to its known end.
================
*/
function eventGauge( event: ServerMissionEvent, now: number, others: number ): ServerMissionGauge {
	if ( event.total > 0 ) {
		const progress = event.done + "/" + event.total;
		const remainingMs = event.endsAtMs > 0 ? event.endsAtMs - now : null;
		return {
			phase: "event",
			ratio: fraction( event.done, event.total ),
			text: progress,
			name: event.name,
			remainingMs,
			progress,
			others
		};
	}
	if ( event.endsAtMs > 0 ) {
		const span = event.endsAtMs - event.startedAtMs;
		return {
			phase: "event",
			ratio: fraction( now - event.startedAtMs, span ),
			text: serverMissionClock( event.endsAtMs - now ),
			name: event.name,
			remainingMs: event.endsAtMs - now,
			progress: "",
			others
		};
	}
	return { phase: "event", ratio: 1, text: "", name: event.name, remainingMs: null, progress: "", others };
}

/*
================
cooldownGauge

A succeeded cycle's cooldown, counting down from the success; null once
it is over (the next mission is due).
================
*/
function cooldownGauge( mission: ServerMissionCycle | null, now: number ): ServerMissionGauge | null {
	if ( !mission || mission.status !== "succeeded" || mission.cooldownUntilMs <= now ) return null;
	const remainingMs = mission.cooldownUntilMs - now;
	return {
		phase: "cooldown",
		ratio: fraction( remainingMs, mission.cooldownUntilMs - mission.endedAtMs ),
		text: serverMissionClock( remainingMs ),
		name: mission.name,
		remainingMs,
		progress: "",
		others: 0
	};
}

/*
================
serverMissionGauge

The gauge's line at the server instant now (owner F47's priority);
null when the engine shows nothing (no mission, no event, no cooldown).
================
*/
export function serverMissionGauge( state: ServerMissionState, now: number ): ServerMissionGauge | null {
	const live = state.events.filter( event => event.status === "running" || event.status === "scheduled" );
	const running = latest( live.filter( event => event.status === "running" ), event => event.startedAtMs );
	if ( running ) return eventGauge( running, now, live.length - 1 );
	const scheduled = latest( live, event => event.scheduledAtMs );
	if ( scheduled ) {
		const remainingMs = scheduled.startAtMs - now;
		return {
			phase: "preparation",
			ratio: fraction( remainingMs, scheduled.startAtMs - scheduled.scheduledAtMs ),
			text: serverMissionClock( remainingMs ),
			name: scheduled.name,
			remainingMs,
			progress: "",
			others: live.length - 1
		};
	}
	const mission = state.mission;
	if ( mission?.status === "active" ) {
		const progress = mission.progress + "/" + mission.target;
		return {
			phase: "mission",
			ratio: fraction( mission.progress, mission.target ),
			text: progress,
			name: mission.name,
			remainingMs: mission.expiresAtMs - now,
			progress,
			others: 0
		};
	}
	return cooldownGauge( mission, now );
}

/*
================
serverMissionTooltip

The gauge's tooltip: the name, the phase, its progress and its time
left, and the other active events.
================
*/
export function serverMissionTooltip( gauge: ServerMissionGauge, copy: ( key: string ) => string ): string {
	const clock = serverMissionClock( gauge.remainingMs ?? 0 );
	const lines = [ gauge.name || copy( "UIIT_PORT_SERVER_MISSION_TITLE" ) ];
	if ( gauge.phase === "mission" ) lines.push( copy( "UIIT_PORT_SERVER_MISSION_ACTIVE" ) );
	if ( gauge.phase === "event" ) lines.push( copy( "UIIT_PORT_SERVER_MISSION_EVENT" ) );
	if ( gauge.phase === "preparation" ) {
		lines.push( copy( "UIIT_PORT_SERVER_MISSION_PREPARATION" ).replace( "%s", clock ) );
	}
	if ( gauge.phase === "cooldown" ) lines.push( copy( "UIIT_PORT_SERVER_MISSION_COOLDOWN" ).replace( "%s", clock ) );
	if ( gauge.progress ) lines.push( copy( "UIIT_PORT_SERVER_MISSION_PROGRESS" ).replace( "%s", gauge.progress ) );
	if ( (gauge.phase === "mission" || gauge.phase === "event") && gauge.remainingMs !== null ) {
		lines.push( copy( "UIIT_PORT_SERVER_MISSION_REMAINING" ).replace( "%s", clock ) );
	}
	if ( gauge.others > 0 ) {
		lines.push( copy( "UIIT_PORT_SERVER_MISSION_OTHERS" ).replace( "%d", String( gauge.others ) ) );
	}
	return lines.join( "\n" );
}

/*
================
serverMissionGaugeBook

The stored hidden-gauge book read back: character name to true while
that character keeps the gauge hidden. Anything else reads as empty.
================
*/
export function serverMissionGaugeBook( value: unknown ): Readonly<Record<string, true>> {
	if ( !value || typeof value !== "object" || Array.isArray( value ) ) return {};
	const out: Record<string, true> = {};
	for ( const [name, hidden] of Object.entries( value as Record<string, unknown> ) ) {
		if ( name && hidden === true ) out[name] = true;
	}
	return out;
}

/*
================
serverMissionGaugeSavedBook

The book after one character's choice joins the book the store holds
now (the unique-notify rule, #4433: another tab may have written since
this one loaded). Visible is the default, so a shown gauge leaves the
book. An empty name changes nothing.
================
*/
export function serverMissionGaugeSavedBook(
	stored: unknown,
	character: string,
	hidden: boolean
): Readonly<Record<string, true>> {
	const book: Record<string, true> = { ...serverMissionGaugeBook( stored ) };
	if ( !character ) return book;
	if ( hidden ) book[character] = true;
	else delete book[character];
	return book;
}

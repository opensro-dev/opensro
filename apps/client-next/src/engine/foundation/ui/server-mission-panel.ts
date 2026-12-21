/*
===========================================================================

server-mission-panel.ts - what the Server Mission panel shows

Port-only, custom (SRO_SERVER_MISSIONS; owner, 2026-12-21). The panel's
model at one server instant, in the Changelog window's shape: the
mission block on top (label, one countdown, counter with its unit and
bar, its description as bullets), then one foldable section per event
(state badge, counter or countdown, the folded summary, bullets, the
kind's facts and its rows that carry a badge or a map zone). Built from
generic fields only (contracts/server-mission.ts): the client never
names a kind. The window draws it (runtime/ui/hud/server-mission-window.ts).

===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";
import type {
	ServerMissionBadgeTone,
	ServerMissionCycle,
	ServerMissionDetail,
	ServerMissionDetailTone,
	ServerMissionEvent,
	ServerMissionState
} from "@/engine/contracts/server-mission";
import { uniqueStatusClock } from "@/engine/foundation/gameplay/unique-status";
import { missionZoneCentre } from "@/engine/foundation/ui/mission-zones";
import { serverMissionClock } from "@/engine/foundation/ui/server-mission";

// A description's bullets: one per line break, at most this many (the
// server's files keep to it, TestShippedPanelCopy).
const BULLETS_MAX = 4;
const LINE_BREAK = "\n";
const MISSION_KEY = "mission";
const EVENT_KEY_PREFIX = "event:";
// The mission's ended states as their badge.
const MISSION_BADGES = { succeeded: "completed", failed: "failed", replaced: "cancelled" } as const;

/*
================
ServerMissionBadge

A section's state tag: the mission's when it ended, an event's always.
================
*/
export type ServerMissionBadge = "live" | "upcoming" | "ended" | "cancelled" | "completed" | "failed";

/*
================
ServerMissionPanelBullet

One description line; accent marks the panel's own closing line (the
mission's reward), drawn in the accent colour.
================
*/
export interface ServerMissionPanelBullet {
	readonly text: string;
	readonly accent: boolean;
}

/*
================
ServerMissionPanelDetail

A detail row as drawn: label left, value right in tone's colour (a
countdown already appended), an optional badge before the label, and
the map pose its "Show on map" opens (null: no button).
================
*/
export interface ServerMissionPanelDetail {
	readonly label: string;
	readonly value: string;
	readonly tone: ServerMissionDetailTone;
	readonly badge: string;
	readonly badgeTone: ServerMissionBadgeTone;
	readonly zone: Pose | null;
}

/*
================
ServerMissionPanelBlock

The mission or one event. key names its fold ("mission", "event:<n>").
counter is "12 / 20" or a countdown ("" for none), unit what it counts;
ratio the bar's fill, null for no bar. facts are the plain detail rows,
rows those with a badge or a zone.
================
*/
export interface ServerMissionPanelBlock {
	readonly key: string;
	readonly name: string;
	readonly badge: ServerMissionBadge | null;
	readonly counter: string;
	readonly unit: string;
	readonly ratio: number | null;
	readonly summary: string;
	readonly bullets: readonly ServerMissionPanelBullet[];
	readonly facts: readonly ServerMissionPanelDetail[];
	readonly rows: readonly ServerMissionPanelDetail[];
}

/*
================
ServerMissionPanelModel

The whole panel: the mission block (null: no mission), its label and
countdown, the events oldest first, and the foot's server-time line.
================
*/
export interface ServerMissionPanelModel {
	readonly mission: ServerMissionPanelBlock | null;
	readonly missionLabel: string;
	readonly clock: string;
	readonly events: readonly ServerMissionPanelBlock[];
	readonly foot: string;
}

type Copy = ( key: string ) => string;

/*
================
bulletsOf

A description's lines as bullets, blank lines dropped.
================
*/
function bulletsOf( description: string ): ServerMissionPanelBullet[] {
	return description.split( LINE_BREAK ).map( line => line.trim() ).filter( line => line !== "" )
		.slice( 0, BULLETS_MAX ).map( text => ({ text, accent: false }) );
}

/*
================
ratioOf
================
*/
function ratioOf( done: number, total: number ): number {
	return Math.min( 1, Math.max( 0, done / total ) );
}

/*
================
detailOf

One detail row at now: its countdown after its value, its zone link
resolved to the event's zone (null past the event's zones).
================
*/
function detailOf( detail: ServerMissionDetail, event: ServerMissionEvent, now: number ): ServerMissionPanelDetail {
	const countdown = detail.untilMs > 0 ? serverMissionClock( detail.untilMs - now ) : "";
	const value = detail.value && countdown ? detail.value + " " + countdown : detail.value || countdown;
	const zone = detail.zone > 0 ? event.zones[detail.zone - 1] : undefined;
	return {
		label: detail.label,
		value,
		tone: detail.tone,
		badge: detail.badge,
		badgeTone: detail.badgeTone,
		zone: zone ? missionZoneCentre( [ zone ] ) : null
	};
}

/*
================
missionBlock

The mission: its counter and bar, its description and, while it runs,
the reward line.
================
*/
function missionBlock( mission: ServerMissionCycle, copy: Copy ): ServerMissionPanelBlock {
	const bullets = bulletsOf( mission.description );
	if ( mission.status === "active" ) {
		bullets.push( { text: copy( "UIIT_PORT_SERVER_MISSION_REWARD" ), accent: true } );
	}
	return {
		key: MISSION_KEY,
		name: mission.name,
		badge: mission.status === "active" ? null : MISSION_BADGES[mission.status],
		counter: mission.progress + " / " + mission.target,
		unit: mission.unit,
		ratio: mission.target > 0 ? ratioOf( mission.progress, mission.target ) : null,
		summary: "",
		bullets,
		facts: [],
		rows: []
	};
}

/*
================
missionClock

The mission's one countdown: its time left while active, the wait for
the next one after a success; "" otherwise.
================
*/
function missionClock( mission: ServerMissionCycle | null, now: number, copy: Copy ): string {
	if ( mission?.status === "active" ) {
		return copy( "UIIT_PORT_SERVER_MISSION_LEFT" ).replace( "%s", serverMissionClock( mission.expiresAtMs - now ) );
	}
	if ( mission?.status === "succeeded" && mission.cooldownUntilMs > now ) {
		return copy( "UIIT_PORT_SERVER_MISSION_COOLDOWN" ).replace(
			"%s",
			serverMissionClock( mission.cooldownUntilMs - now )
		);
	}
	return "";
}

/*
================
runningCounter

A running event's counter: its count when it has one (its time left
then leads the facts), else its time left.
================
*/
function runningCounter( event: ServerMissionEvent, now: number, copy: Copy ) {
	const left = event.endsAtMs > 0 ? serverMissionClock( event.endsAtMs - now ) : "";
	if ( event.total > 0 ) {
		const facts: ServerMissionPanelDetail[] = left ?
			[ {
				label: copy( "UIIT_PORT_SERVER_MISSION_TIME_LEFT" ),
				value: left,
				tone: "",
				badge: "",
				badgeTone: "",
				zone: null
			} ] :
			[];
		return { counter: event.done + " / " + event.total, ratio: ratioOf( event.done, event.total ), facts };
	}
	const counter = left ? copy( "UIIT_PORT_SERVER_MISSION_LEFT" ).replace( "%s", left ) : "";
	return { counter, ratio: null, facts: [] };
}

/*
================
eventBlock

One event by status: running (live, its count, summary and details),
scheduled (upcoming, its countdown) or ended (its badge only).
================
*/
function eventBlock( event: ServerMissionEvent, now: number, copy: Copy ): ServerMissionPanelBlock {
	const block = {
		key: EVENT_KEY_PREFIX + event.instance,
		name: event.name,
		unit: "",
		summary: "",
		bullets: bulletsOf( event.description ),
		facts: [] as ServerMissionPanelDetail[],
		rows: [] as ServerMissionPanelDetail[]
	};
	if ( event.status === "scheduled" ) {
		const counter = copy( "UIIT_PORT_SERVER_MISSION_STARTS_IN" ).replace(
			"%s",
			serverMissionClock( event.startAtMs - now )
		);
		return { ...block, badge: "upcoming", counter, ratio: null };
	}
	if ( event.status !== "running" ) {
		return { ...block, badge: event.status === "finished" ? "ended" : "cancelled", counter: "", ratio: null };
	}
	const running = runningCounter( event, now, copy );
	const details = event.details.map( detail => detailOf( detail, event, now ) );
	return {
		...block,
		badge: "live",
		counter: running.counter,
		ratio: running.ratio,
		unit: event.total > 0 ? event.unit : "",
		summary: event.summary,
		facts: [ ...running.facts, ...details.filter( ( _, i ) => !rowOf( event.details[i]! ) ) ],
		rows: details.filter( ( _, i ) => rowOf( event.details[i]! ) )
	};
}

/*
================
rowOf

Whether a detail stands as its own row (a badge or a map zone) rather
than a fact.
================
*/
function rowOf( detail: ServerMissionDetail ): boolean {
	return detail.badge !== "" || detail.zone > 0;
}

/*
================
serverMissionPanelModel

The panel at the server instant now: the mission (the active one, or the
last one cooling down), every live event and this mission's ended ones
oldest first (spec §7; an older mission's ended events are not shown),
and the server's clock (times are server time, as the Unique Status
window's).
================
*/
export function serverMissionPanelModel( state: ServerMissionState, now: number, copy: Copy ): ServerMissionPanelModel {
	const mission = state.mission;
	const events = state.events
		.filter( event =>
			event.status === "scheduled" || event.status === "running" || event.mission === mission?.instance
		)
		.sort( ( a, b ) => a.scheduledAtMs - b.scheduledAtMs || a.instance - b.instance )
		.map( event => eventBlock( event, now, copy ) );
	return {
		mission: mission ? missionBlock( mission, copy ) : null,
		missionLabel: copy(
			mission?.status === "active" ? "UIIT_PORT_SERVER_MISSION_CURRENT" : "UIIT_PORT_SERVER_MISSION_LAST"
		),
		clock: missionClock( mission, now, copy ),
		events,
		foot: copy( "UIIT_PORT_SERVER_MISSION_TIMES" ).replace( "%s", uniqueStatusClock( now ) )
	};
}

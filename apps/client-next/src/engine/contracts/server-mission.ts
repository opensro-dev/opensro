/*
===========================================================================

server-mission.ts - the Server Mission Engine's state as the client holds it

Port-only, custom (server SRO_SERVER_MISSIONS). The server's view
(game/servermission view.go, opcode 0x3FE3) as the worker keeps it
(server-mission.ts) for the gauge and the panel: the mission cycle, the
event instances the server keeps, and absolute server instants the UI
counts down from serverNowMs (no per-second frame). (generation,
revision) orders the syncs: an older one never replaces a newer one.

===========================================================================
*/

export type ServerMissionStatus = "active" | "succeeded" | "failed" | "replaced";
export type ServerMissionEventStatus = "scheduled" | "running" | "finished" | "cancelled";

/*
================
ServerMissionCycle

A mission and its cooldown; names and descriptions are the operator
file's text, verbatim (owner F48).
================
*/
export interface ServerMissionCycle {
	readonly instance: number;
	readonly name: string;
	readonly description: string;
	readonly status: ServerMissionStatus;
	readonly progress: number;
	readonly target: number;
	readonly startedAtMs: number;
	readonly expiresAtMs: number;
	readonly endedAtMs: number;
	readonly cooldownUntilMs: number;
	// What progress counts ("items"); "" when the file names none.
	readonly unit: string;
}

/*
================
ServerMissionEvent

One event instance, known only once a mission succeeded. done/total is
the kind's count and endsAtMs its known end (0: not shown); details are
the kind's own panel lines while it runs (none otherwise), and buff its
buff-board slot while it runs (absent otherwise, and from a server that
predates it). zones are the kind's world map circles while it runs
(none otherwise, and from a server that predates them).
================
*/
export interface ServerMissionEvent {
	readonly instance: number;
	readonly mission: number;
	readonly name: string;
	readonly description: string;
	readonly status: ServerMissionEventStatus;
	readonly scheduledAtMs: number;
	readonly startAtMs: number;
	readonly startedAtMs: number;
	readonly endedAtMs: number;
	readonly done: number;
	readonly total: number;
	readonly endsAtMs: number;
	readonly details: readonly ServerMissionDetail[];
	readonly zones: readonly ServerMissionZone[];
	// What done counts ("alive") and the folded section's line; "" when
	// the kind sends none.
	readonly unit: string;
	readonly summary: string;
	readonly buff?: ServerMissionBuff;
}

/*
================
ServerMissionZone

Port-only, custom (owner, 2026-12-21): a circle a running event marks on
the world map (server EventProgress.Zones), a hint of where to look.
regionId is an outdoor region, x and z a point in it and radius the
circle's, all in world units (ten to the metre). The client draws it
without knowing the kind. guide names the monster whose hunting ground
the zone stands in (its codename, "" for none): the world page tints that
ground's guide tiles instead of the circle when it can (a "unique" zone
keeps its circle too). tone colours the
zone (a badge tone; "info" blue, else red) and marker "unique" puts the
native unique icon on its ground ("" for none; owner, 2026-12-22).
================
*/
export interface ServerMissionZone {
	readonly regionId: number;
	readonly x: number;
	readonly z: number;
	readonly radius: number;
	readonly guide: string;
	readonly tone: ServerMissionZoneTone;
	readonly marker: ServerMissionZoneMarker;
}

/*
================
ServerMissionZoneMarker

The icon a zone's ground wears: none, the native unique icon, or the
native treasure box.
================
*/
export type ServerMissionZoneMarker = "" | "unique" | "treasure";

/*
================
ServerMissionZoneTone

A zone's colour: a badge tone, or "gold" (a zone's only: the Treasure
Rush's yellow).
================
*/
export type ServerMissionZoneTone = ServerMissionBadgeTone | "gold";

/*
================
ServerMissionBuff

A timed reward buff an event shows on the buff board (server
EventProgress.Buff): one slot per key whatever the number of running
instances naming it, wearing the strongest in force (highest level,
then latest untilMs) with its title, text and a countdown to its
untilMs. icon is a published image path ("v1696/icon/etc/x.ddj"). The
client draws it without knowing the kind, whatever the Experimental
"Server Missions" row says (the row hides the mission UI, never an
effect the player has).
================
*/
export interface ServerMissionBuff {
	readonly key: string;
	readonly icon: string;
	readonly title: string;
	readonly text: string;
	readonly level: number;
	readonly untilMs: number;
}

/*
================
ServerMissionDetail

One line an event kind adds to the panel (server EventProgress.Details):
label on the left, value on the right in its tone, and when untilMs is
set a countdown to that server instant, run on the client's clock. The
client draws it without knowing the kind.
================
*/
export type ServerMissionDetailTone = "" | "good" | "bad" | "muted";
// A badge's tone: a row's, or info (blue), a badge's only.
export type ServerMissionBadgeTone = ServerMissionDetailTone | "info";
export interface ServerMissionDetail {
	readonly label: string;
	readonly value: string;
	readonly tone: ServerMissionDetailTone;
	readonly untilMs: number;
	// A short tag drawn before the label in badgeTone's colour ("STR"),
	// "" for none; zone the 1-based index of the event's zone the row is
	// about (its "Show on map"), 0 for none.
	readonly badge: string;
	readonly badgeTone: ServerMissionBadgeTone;
	readonly zone: number;
}

/*
================
ServerMissionState
================
*/
export interface ServerMissionState {
	readonly generation: number;
	readonly revision: number;
	readonly serverNowMs: number;
	// The worker's frame clock when serverNowMs arrived (the frame that
	// last set it); the buff board counts server time on from it.
	readonly receivedAtMs?: number;
	readonly mission: ServerMissionCycle | null;
	readonly previous: ServerMissionCycle | null;
	readonly events: readonly ServerMissionEvent[];
}

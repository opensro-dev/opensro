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
}

/*
================
ServerMissionEvent

One event instance, known only once a mission succeeded. done/total is
the kind's count and endsAtMs its known end (0: not shown); details are
the kind's own panel lines while it runs (none otherwise).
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
export interface ServerMissionDetail {
	readonly label: string;
	readonly value: string;
	readonly tone: ServerMissionDetailTone;
	readonly untilMs: number;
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
	readonly mission: ServerMissionCycle | null;
	readonly previous: ServerMissionCycle | null;
	readonly events: readonly ServerMissionEvent[];
}

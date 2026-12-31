import type { SessionCommand, SessionState } from "./session";
import type { InputBatch } from "./input";
export const PROTOCOL_VERSION = 4;
export const SIMULATION_STEP_MS = 16;
export type HostMessage = { kind: "world-ack"; sequence: number; } | {
	kind: "session";
	command: SessionCommand;
} | {
	kind: "input";
	batch: InputBatch;
} | {
	kind: "start";
	version: number;
} | {
	kind: "stop";
};
export type WorkerMessage = { kind: "table-voice"; audio: Uint8Array; } | {
	kind: "world";
	batch: import("./world").WorldBatch;
	// Walking paths the port sent as their change from the one it last sent
	// (foundation/gameplay/walking-path-wire.ts); the host restores them
	// before anyone reads the batch.
	walkingPaths?: readonly import("@/engine/foundation/gameplay/walking-path-wire").WalkingPathChange[];
} | {
	kind: "session";
	state: SessionState;
} | {
	kind: "snapshot";
	/** Last completed wake; the publishing wake is still executing. */
	clock?: import("./runtime").ClockSample;
	snapshot: SimulationSnapshot;
} | {
	// The worker's answer to stop: the reports filed before the end were
	// sent (host.ts terminates it on this, or at its grace).
	kind: "stopped";
} | {
	kind: "failure";
	message: string;
} | {
	// The transport's frame journal for bug reports, about once a second.
	kind: "net-journal";
	records: Float64Array;
} | {
	// The replay recorder's event (contracts/replay.ts); a stopped take's
	// buffers ride transferred.
	kind: "replay";
	event: import("./replay").ReplayEvent;
};
/*
================
SimulationSnapshot

The worker's step as the host reads it: four numbers on the snapshot
message. They used to ride a pooled 32-byte buffer the host sent back
after each read, one main-thread postMessage per worker step (294 ms of
a 43.8 s trace, 2026-12-05) to return 32 bytes.
================
*/
export interface SimulationSnapshot {
	readonly sequence: number;
	readonly timeMs: number;
	readonly publishedAtMs: number;
	readonly acceptedInputSequence: number;
}

/*
================
checkSnapshot

Foundation snapshots intentionally contain no fabricated gameplay state.
Throws on a time that is not a finite, non-negative number.
================
*/
export function checkSnapshot( snapshot: SimulationSnapshot ): SimulationSnapshot {
	const { timeMs, publishedAtMs } = snapshot;
	if ( !Number.isFinite( timeMs ) || timeMs < 0 || !Number.isFinite( publishedAtMs ) || publishedAtMs < 0 ) {
		throw new Error( "Invalid simulation time" );
	}
	return snapshot;
}

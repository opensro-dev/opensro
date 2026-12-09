/*
===========================================================================

replay.ts - what the developer replay recorder hands from worker to page

Port-only, custom (Experimental "Replay recorder", #6049). The world
session's tap (session/world/replay-tap.ts) records the server stream from
a Record press to Stop; the page's recorder (runtime/replay/replay.ts)
adds the input and writes the file tools/perf/replay/player.mjs plays.

A take's stream is a run of records, each
[f64 LE ms since startedAt][u32 LE length][u16 LE opcode][payload],
length = 2 + payload bytes, split over chunks that never cut a record.
The snapshot is the OpReplaySnapshot payload as the server sent it:
[u32 LE count] then count times [u32 LE length][u16 LE opcode][payload]
(apps/server/internal/transport/envelope.go).

===========================================================================
*/

// The longest a recording runs before it stops itself and is saved.
export const REPLAY_MAX_MS = 1800000;
// The most stream bytes one recording keeps before it stops itself.
export const REPLAY_MAX_BYTES = 268435456;
// A stream record's header: the f64 time and the u32 length.
export const REPLAY_RECORD_HEADER_BYTES = 12;

/*
================
ReplayTake

One finished recording, its buffers transferred to the page.
================
*/
export interface ReplayTake {
	// Epoch ms (performance.timeOrigin + now) the snapshot arrived: time 0.
	readonly startedAt: number;
	readonly stoppedAt: number;
	// The character recorded, for the file's name.
	readonly character: string;
	readonly snapshot: Uint8Array;
	readonly chunks: readonly ArrayBuffer[];
	// Each chunk's used bytes, in order.
	readonly lengths: readonly number[];
	readonly frames: number;
	// The references file the snapshot's EnterWorld answer names, if any.
	readonly reference?: string;
	// Why the tap stopped itself; absent after Stop.
	readonly limit?: "time" | "bytes" | "connection";
}

/*
================
ReplayEvent
================
*/
export type ReplayEvent =
	| { readonly kind: "started"; readonly at: number; }
	// Once a second while recording: the timer and the bytes so far.
	| { readonly kind: "progress"; readonly seconds: number; readonly bytes: number; }
	| { readonly kind: "failed"; readonly reason: string; }
	| { readonly kind: "stopped"; readonly take: ReplayTake; };

/*
===========================================================================

replay-tap.ts - the replay recorder's copy of one world connection's stream

Port-only, custom (Experimental "Replay recorder", #6049). Nothing is held
before a Record press: the dispatch asks recording() once per frame and
the tap owns no buffer until a snapshot arrives.

Record sends OpReplaySnapshotRequest (world.ts). The server answers on
its next tick with OpReplaySnapshot: the frames a fresh entry would get
now. Its arrival is the recording's time 0, and from then every frame the
dispatch takes (world-inbound.ts receive, after a references load has
let it through, so a re-presented frame is copied once) is copied into
the stream (contracts/replay.ts), stamped on the epoch clock the page's
input is stamped on (performance.timeOrigin + now). Stop, a cap (REPLAY_MAX_MS,
REPLAY_MAX_BYTES) or the connection's end finishes the take; its buffers
go to the page untouched, transferred, never copied again.

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import { ENTER_WORLD_RESULT_OPCODE } from "@/engine/contracts/opcodes";
import {
	REPLAY_MAX_BYTES,
	REPLAY_MAX_MS,
	REPLAY_RECORD_HEADER_BYTES,
	type ReplayEvent,
	type ReplayTake
} from "@/engine/contracts/replay";
import { parseEnterWorldResult, WRAPPER_REFERENCED } from "./entry-answer";

// One stream buffer: a recording allocates one per this many bytes.
const CHUNK_BYTES = 4194304;
// How long a Record press waits for the snapshot. The server answers on
// its next tick; silence means its snapshot is off (SRO_REPLAY_SNAPSHOT)
// or it refused the press (one per 5 s).
const SNAPSHOT_TIMEOUT_MS = 10000;
// A stream record's fields after its f64 time: the u32 length, the opcode.
const TIME_BYTES = 8, OPCODE_BYTES = 2;
// The snapshot's u32 counts and each of its frames' u32 length.
const U32_BYTES = 4;
// The snapshot's header: [u32 count][u32 entry] (transport doc.go 0x0018).
const SNAPSHOT_HEADER_BYTES = 2 * U32_BYTES;
const LITTLE_ENDIAN = true;
const MS_PER_SECOND = 1000;
const NO_SNAPSHOT = "The server sent no replay snapshot: is SRO_REPLAY_SNAPSHOT on?";
const STOPPED_EARLY = "Stopped before the replay snapshot arrived";
const CONNECTION_ENDED = "The connection ended before the replay snapshot arrived";

type Phase = "idle" | "requested" | "recording";

/*
================
epochNow
================
*/
function epochNow(): number {
	return performance.timeOrigin + performance.now();
}

/*
================
referenceOf

The references file the snapshot's EnterWorld answer names, under the
transport base as http.ts referenceSource joins it; undefined when the
answer is inline or absent.
================
*/
function referenceOf( snapshot: Uint8Array, base: string ): string | undefined {
	const view = new DataView( snapshot.buffer, snapshot.byteOffset, snapshot.byteLength );
	const count = snapshot.byteLength >= U32_BYTES ? view.getUint32( 0, LITTLE_ENDIAN ) : 0;
	for ( let i = 0, at = SNAPSHOT_HEADER_BYTES; i < count && at + U32_BYTES <= snapshot.byteLength; i++ ) {
		const length = view.getUint32( at, LITTLE_ENDIAN );
		const opcode = view.getUint16( at + U32_BYTES, LITTLE_ENDIAN );
		const payload = snapshot.subarray( at + U32_BYTES + OPCODE_BYTES, at + U32_BYTES + length );
		if ( opcode === ENTER_WORLD_RESULT_OPCODE ) return referencePath( payload, base );
		at += U32_BYTES + length;
	}
	return undefined;
}

/*
================
referencePath
================
*/
function referencePath( payload: Uint8Array, base: string ): string | undefined {
	const result = parseEnterWorldResult( payload );
	if ( result.refused || result.wrapper.v !== WRAPPER_REFERENCED ) return undefined;
	const path = (result.wrapper.references as { path?: unknown; } | undefined)?.path;
	if ( typeof path !== "string" ) return undefined;
	const url = new URL( base );
	url.pathname = url.pathname.replace( /\/$/, "" ) + path;
	url.search = "";
	url.hash = "";
	return url.href;
}

/*
================
createReplayTap
================
*/
export function createReplayTap( clock: () => number = epochNow ) {
	let phase: Phase = "idle", requestedAt = 0, startedAt = 0, total = 0, frames = 0, used = 0, second = 0;
	let snapshot = new Uint8Array( 0 ), reference: string | undefined, character = "";
	let chunks: ArrayBuffer[] = [], lengths: number[] = [], view: DataView | null = null;
	const events: ReplayEvent[] = [];

	/*
	================
	room

	The buffer the next record of bytes is written to: the current one, or
	a new one when it would not fit (a record is never split).
	================
	*/
	function room( bytes: number ): DataView {
		if ( view && used + bytes <= view.byteLength ) return view;
		if ( view ) lengths.push( used );
		const buffer = new ArrayBuffer( Math.max( CHUNK_BYTES, bytes ) );
		chunks.push( buffer );
		used = 0;
		view = new DataView( buffer );
		return view;
	}

	/*
	================
	reset
	================
	*/
	function reset() {
		phase = "idle";
		chunks = [];
		lengths = [];
		view = null;
		used = 0;
		total = 0;
		frames = 0;
		snapshot = new Uint8Array( 0 );
		reference = undefined;
	}

	/*
	================
	complete

	Hands the take to the page and forgets it.
	================
	*/
	function complete( stoppedAt: number, limit?: ReplayTake["limit"] ) {
		if ( view ) lengths.push( used );
		const take: ReplayTake = {
			startedAt,
			stoppedAt,
			character,
			snapshot,
			chunks,
			lengths,
			frames,
			reference,
			limit
		};
		events.push( { kind: "stopped", take } );
		reset();
	}

	/*
	================
	fail
	================
	*/
	function fail( reason: string ) {
		reset();
		events.push( { kind: "failed", reason } );
	}

	return {
		/*
		================
		recording
		================
		*/
		recording: () => phase === "recording",
		/*
		================
		request

		A Record press; false when one is already waiting or recording.
		================
		*/
		request( name: string ): boolean {
			if ( phase !== "idle" ) return false;
			phase = "requested";
			character = name;
			requestedAt = clock();
			return true;
		},
		/*
		================
		refuse

		A Record press the session cannot serve (no world).
		================
		*/
		refuse( reason: string ) {
			events.push( { kind: "failed", reason } );
		},
		/*
		================
		begin

		The snapshot arrived: time 0. One nobody waits for is dropped.
		================
		*/
		begin( payload: Uint8Array, base: string ) {
			if ( phase !== "requested" ) return;
			phase = "recording";
			startedAt = clock();
			second = 0;
			snapshot = payload.slice();
			reference = referenceOf( snapshot, base );
			events.push( { kind: "started", at: startedAt } );
		},
		/*
		================
		frame
		================
		*/
		frame( frame: WireFrame ) {
			const length = OPCODE_BYTES + frame.payload.byteLength, bytes = REPLAY_RECORD_HEADER_BYTES + length;
			const into = room( bytes );
			into.setFloat64( used, clock() - startedAt, LITTLE_ENDIAN );
			into.setUint32( used + TIME_BYTES, length, LITTLE_ENDIAN );
			into.setUint16( used + REPLAY_RECORD_HEADER_BYTES, frame.opcode, LITTLE_ENDIAN );
			new Uint8Array( into.buffer, used + REPLAY_RECORD_HEADER_BYTES + OPCODE_BYTES ).set( frame.payload );
			used += bytes;
			total += bytes;
			frames++;
		},
		/*
		================
		step

		A press the server never answered fails; a recording past a cap
		stops itself; each new whole second is reported for the timer.
		================
		*/
		step() {
			if ( phase === "idle" ) return;
			const at = clock();
			if ( phase === "requested" && at - requestedAt >= SNAPSHOT_TIMEOUT_MS ) return fail( NO_SNAPSHOT );
			if ( phase !== "recording" ) return;
			if ( at - startedAt >= REPLAY_MAX_MS ) return complete( at, "time" );
			if ( total >= REPLAY_MAX_BYTES ) return complete( at, "bytes" );
			const seconds = Math.floor( (at - startedAt) / MS_PER_SECOND );
			if ( seconds === second ) return;
			second = seconds;
			events.push( { kind: "progress", seconds, bytes: total } );
		},
		/*
		================
		stop
		================
		*/
		stop() {
			if ( phase === "requested" ) return fail( STOPPED_EARLY );
			if ( phase === "recording" ) complete( clock() );
		},
		/*
		================
		end

		The connection ended: a recording covers one connection, since a
		resumed one replays its lost frames behind a new WELCOME.
		================
		*/
		end() {
			if ( phase === "requested" ) return fail( CONNECTION_ENDED );
			if ( phase === "recording" ) complete( clock(), "connection" );
		},
		/*
		================
		take
		================
		*/
		take: (): ReplayEvent | null => events.shift() ?? null
	};
}

/*
===========================================================================

load-progress.ts - the asset worker's progress beat

What the loading screen and the main thread's watchdog hear of the
worker's loads: the files in flight and ready, the bytes read and
received with their speed, the pack store's counters, each load's byte
note and its fetching/decoding mark, and the finished network attempts
(#4580). Publications are coalesced to PROGRESS_INTERVAL_MS. The reads
report through the DownloadMeter this owner implements (download.ts);
the pack reader reports file activity. Split from loader.ts.

===========================================================================
*/

import type { AssetRequestTiming, AssetStoreStats, AssetWorkerMessage } from "@/engine/contracts/assets";
import type { DownloadMeter } from "./internal/loader-contract";

// Loading-screen progress publications are coalesced to this interval.
const PROGRESS_INTERVAL_MS = 150;
// The finished attempts kept for the next beat (timingBacklog).
const TIMING_BACKLOG_MAX = 128;

/*
================
LoadNote

One load's watchdog note: the shared pipe's bytes credited to it, the
last count sent, and whether its primary bytes are in and it is marked
decoding.
================
*/
export interface LoadNote {
	id: number;
	bytes: number;
	sent: number;
	primaryDone: boolean;
	decoding: boolean;
}

/*
================
createLoadProgress

One worker's progress beat. storeStats reads the pack store's counters
at each publication.
================
*/
export function createLoadProgress(
	send: ( result: AssetWorkerMessage, transfer: Transferable[] ) => void,
	storeStats: () => AssetStoreStats
) {
	let closed = false;
	const files = new Map<string, number>(), readyFiles = new Set<string>();
	let bytesRead = 0;
	// The watchdog's per-job notes. Bytes cannot be attributed to one load:
	// packed reads deduplicate shared downloads across co-waiting loads
	// (packs.ts serves manifest, member and block reads from its own
	// lifetime), so movement on the shared pipe is every active load's
	// progress, and every load is credited. The absolute ceiling bounds a
	// load that merely rides its siblings' traffic.
	const jobProgress = new Map<number, LoadNote>();
	// Foreground downloads in flight. The decoding mark waits for the pipe
	// to drain: while a download can still deliver, a load is fetching.
	let activeDownloads = 0;
	// Finished download attempts not yet flushed to the owner (#4580):
	// each record is one HTTP attempt's first byte and duration, so a
	// report can tell a slow link from a stalled request. Bounded: if the
	// progress beat is somehow starved, the oldest records are dropped -
	// the report needs the shape of recent requests, not every one.
	const timingBacklog: AssetRequestTiming[] = [];
	/*
	================
	noteRequestTiming

	Queue one finished attempt for the next progress publication.
	================
	*/
	function noteRequestTiming( record: AssetRequestTiming ) {
		timingBacklog.push( record );
		if ( timingBacklog.length > TIMING_BACKLOG_MAX ) timingBacklog.shift();
		// A stall is exactly when no chunk is left to call progress(): the
		// record itself schedules the beat that flushes it.
		progress();
	}
	let received = 0, lastReceived = 0, lastProgress = performance.now(), speed = 0;
	let progressTimer: ReturnType<typeof setTimeout> | null = null;
	/*
	================
	progress

	Publish installation progress, at most once per PROGRESS_INTERVAL_MS.
	A change inside the interval arms one trailing publication that carries
	the latest state, so a settled queue still reaches the loading screen.
	Publishing every settle instead posted a message per file read (0.8 s of
	worker time in a 17 s streaming trace, plus its main-thread receipt).
	================
	*/
	function progress() {
		const elapsed = performance.now() - lastProgress;
		if ( elapsed >= PROGRESS_INTERVAL_MS ) {
			publishProgress();
			return;
		}
		progressTimer ??= setTimeout( publishProgress, PROGRESS_INTERVAL_MS - elapsed );
	}
	/*
	================
	publishProgress
	================
	*/
	function publishProgress() {
		if ( progressTimer !== null ) clearTimeout( progressTimer );
		progressTimer = null;
		const now = performance.now(), elapsed = now - lastProgress;
		if ( elapsed > 0 ) speed = (received - lastReceived) * 1000 / elapsed;
		lastReceived = received;
		lastProgress = now;
		if ( !closed ) {
			const stats = storeStats();
			send( {
				kind: "progress",
				progress: {
					bytesRead,
					bytesReceived: received,
					bytesPerSecond: speed,
					filesReady: readyFiles.size,
					filesActive: files.size,
					cacheHits: stats.hits,
					currentFile: [ ...files.keys() ].at( -1 ) ?? "",
					store: {
						hits: stats.hits,
						misses: stats.misses,
						writes: stats.writes,
						skipped: stats.skipped,
						errors: stats.errors,
						failures: stats.failures,
						lastFailure: stats.lastFailure,
						evictions: stats.evictions,
						writesStopped: stats.writesStopped,
						resets: stats.resets,
						budget: stats.budget,
						rangeBytes: stats.rangeBytes,
						demandedBytes: stats.demandedBytes
					}
				}
			}, [] );
			// The watchdog's per-job notes ride the same coalesced beat, one
			// per load whose stream moved since the last publication.
			for ( const job of jobProgress.values() ) {
				if ( job.bytes === job.sent ) continue;
				job.sent = job.bytes;
				send( { kind: "job-progress", id: job.id, bytes: job.bytes }, [] );
			}
			// The finished attempts ride it too (#4580): one batched message
			// per beat, never one per request.
			if ( timingBacklog.length ) {
				send( { kind: "request-timings", records: timingBacklog.splice( 0 ) }, [] );
			}
		}
	}
	/*
	================
	markDecoding

	The pipe has drained under every load whose primary bytes are in: what
	remains for them is decode. Sent once per drain; a later download flips
	the load back with markFetching, and the next drain marks it again.
	================
	*/
	function markDecoding() {
		for ( const job of jobProgress.values() ) {
			if ( !job.primaryDone || job.decoding ) continue;
			job.decoding = true;
			if ( !closed ) send( { kind: "job-decoding", id: job.id }, [] );
		}
	}
	/*
	================
	markFetching

	A download started, so marked loads are fetching again, not decoding:
	the watchdog restores their download stall window.
	================
	*/
	function markFetching() {
		for ( const job of jobProgress.values() ) {
			if ( !job.decoding ) continue;
			job.decoding = false;
			if ( !closed ) send( { kind: "job-fetching", id: job.id }, [] );
		}
	}
	/*
	================
	activity

	Track foreground activity so installation cannot compete with an active load.
	================
	*/
	function activity( path: string, event: "start" | "ready" | "end" ) {
		if ( event === "start" ) files.set( path, (files.get( path ) ?? 0) + 1 );
		else if ( event === "ready" ) readyFiles.add( path );
		else {
			const count = (files.get( path ) ?? 1) - 1;
			if ( count ) files.set( path, count );
			else files.delete( path );
		}
		progress();
	}
	const meter: DownloadMeter = {
		/*
		================
		started

		A download started: loads marked decoding are fetching again.
		================
		*/
		started() {
			activeDownloads++;
			markFetching();
		},
		/*
		================
		ended

		A download settled; the last one out marks the drained loads decoding.
		================
		*/
		ended() {
			activeDownloads--;
			if ( activeDownloads === 0 ) markDecoding();
		},
		/*
		================
		read

		One body chunk. The pipe is shared: its movement is every active
		load's progress (packs.ts deduplicates reads across loads). A
		ranged read's bytes are identity bytes, so they count as received.
		================
		*/
		read( size, ranged ) {
			bytesRead += size;
			for ( const job of jobProgress.values() ) job.bytes += size;
			if ( ranged ) received += size;
			progress();
		},
		/*
		================
		transferred

		A whole read's wire bytes, as Resource Timing measured them.
		================
		*/
		transferred( bytes ) {
			received += bytes;
			progress();
		},
		timing: noteRequestTiming
	};
	return {
		meter,
		activity,
		/*
		================
		begin

		A load's note, credited from now on until end.
		================
		*/
		begin( id: number ): LoadNote {
			const job = { id, bytes: 0, sent: 0, primaryDone: false, decoding: false };
			jobProgress.set( id, job );
			return job;
		},
		/*
		================
		primaryDone

		The load's primary bytes are in. The decoding mark still waits for
		the pipe to drain (decode-phase reads flip the job back to fetching
		and re-mark it when they settle): only silence with no download in
		flight is decode, not a slow link.
		================
		*/
		primaryDone( job: LoadNote ) {
			job.primaryDone = true;
			if ( activeDownloads === 0 ) markDecoding();
		},
		/*
		================
		end
		================
		*/
		end( id: number ) {
			jobProgress.delete( id );
		},
		/*
		================
		dispose

		No publication after the worker is disposed, and no pending beat.
		================
		*/
		dispose() {
			closed = true;
			if ( progressTimer !== null ) clearTimeout( progressTimer );
			progressTimer = null;
		}
	};
}

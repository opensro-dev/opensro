/*
===========================================================================

download.ts - the asset worker's HTTP reads

Every byte the asset worker reads from the network passes here: the
pack reader's ranges and manifests, the loose files of unverified
loads and the background installer's list. A read tries the desktop
launcher's local copy first (pack-mirror.ts), then the network with a
bounded retry for transport faults only; an attempt that stalls for
DOWNLOAD_NO_PROGRESS_MS is abandoned and retried, and a retry resumes
after the bytes earlier attempts kept (#3354). Validation of what
arrives stays with the bytes' owners (packs.ts, the decoders).

The loader's progress beat is told through a DownloadMeter: a read
starting and settling, every chunk, a whole read's transfer size and
each attempt's timing (#4580). Split from loader.ts, which schedules
the loads these reads serve.

===========================================================================
*/

import { gunzipBytes, gzipSize, joinChunks, readBytes } from "@/engine/foundation/assets/read-bytes";
import { freeBytes } from "@/engine/foundation/binary/free-bytes";
import { assetFailure, transientAssetFailure } from "@/engine/foundation/assets/asset-recovery";
import type { createPackMirror } from "@/engine/foundation/assets/pack-mirror";
import type { ByteRange, DownloadMeter } from "./internal/loader-contract";

const MAIN_INDEX = "/assets/packs/manifest.json";
const STRONG_VALIDATOR = /^"[\x21\x23-\x7e]{1,128}"$/;
const INDEX_PROBE_MS = 4000;
const DOWNLOAD_RETRY_DELAYS_MS = [ 250, 1000 ] as const;
// A download that receives nothing for this long, waiting for headers or in
// a stalled body, is abandoned as a transport failure and retried. Headers
// and each non-empty chunk restart the window. A request silent from the
// start settles in 46.25 s (three windows plus backoff); one whose headers
// arrive just before the window and whose body then stalls, in about 91 s.
// Both come before the 120 s worker watchdog, so callers see a typed
// transient failure, not a dead worker. Bytes that keep trickling in extend
// a download until navigation's 60 s load deadline (also transient) or the
// watchdog. A retry resumes after the bytes earlier attempts kept
// (PartialRead, #3354), and an attempt that carried the read further than
// any before it spends no retry: a path that delivers in bursts finishes,
// one that never delivers still fails after the three attempts above.
// The window's size is measured, not guessed (report BR-261126-2140-3BE8,
// #4580): that link averaged about 75 KB/s with whole-pipe silences of 30 s
// and 60 s between bursts, while a healthy 1 MiB block on such a link sends
// its first chunk in about a second. 15 s sits far past a healthy gap and
// well inside the pathological silences, so a stuck request dies and is
// retried while a slow one is left alone. On an HTTP/2 connection every
// stream shares the socket: abandoning a stream is what a client can do -
// the browser re-pools the connection for the retry, and if the socket
// itself is dead every stream's window closes together and the attempts
// fail as one transport fault instead of holding the slots for minutes.
const DOWNLOAD_NO_PROGRESS_MS = 15000;
// Only a stalled pack request falls back to smaller byte ranges.
const RECOVERY_RANGE_BYTES = 256 * 1024;
const TRANSIENT_HTTP_STATUS = new Set( [ 408, 429, 500, 502, 503, 504 ] );
// Native client marks (guild and alliance crests) revalidate through the
// browser's HTTP cache. The main index separately checks the live ETag.
const CACHED_MARK_PATH = /\/marks\/[GA][0-9_]+\.crb$/;

/*
================
transientAssetFault

Whether a failure's shape is a transient transport or device fault
rather than a verdict on the content: an error already marked
transient, an allocation the engine refused (a RangeError naming
memory, or the bare "out of memory" string the #2299 incident threw -
the same two shapes the simulation lane names in
isOutOfMemoryFailure), or an I/O DOMException (NetworkError).
Decode-shaped DOMExceptions (InvalidStateError) and cancellation
(AbortError) stay out: those are content and caller facts, not
transport (#2337).
================
*/
export function transientAssetFault( error: unknown ): boolean {
	if ( transientAssetFailure( error ) ) return true;
	if ( error instanceof DOMException ) return error.name === "NetworkError";
	return /^(RangeError: )?(out of memory|array buffer allocation failed)/i.test( String( error ) );
}

/*
================
transientDownloadFault

Whether an attempt's failure is worth another attempt: a network error
(TypeError), a stall, a transient asset fault, or an HTTP status a
server answers when it is briefly overloaded or restarting.
================
*/
function transientDownloadFault( error: unknown ): boolean {
	if ( error instanceof TypeError || error instanceof NoProgressError || transientAssetFault( error ) ) return true;
	return error instanceof Error && "status" in error && TRANSIENT_HTTP_STATUS.has( Number( error.status ) );
}

/*
================
RetryState

One read's retries: the retries spent since the read last moved
further, and the furthest byte any attempt kept.
================
*/
interface RetryState {
	failures: number;
	reached: number;
}

/*
================
createDownloads

One worker's reads: the stall windows of the attempts in flight and the
read entry points the pack reader and the installer are given.
================
*/
export function createDownloads( meter: DownloadMeter, mirror: ReturnType<typeof createPackMirror> ) {
	// Stall windows of the downloads in flight, as their restart calls.
	// A synchronous span (a world decode, a scene pack) parks the
	// worker's loop for its whole length: no download can be read and no
	// stall timer can run while it lasts, so when the span ends every
	// in-flight window restarts (syncWork) - the parked time was never
	// silence a download could have used (#2862).
	const stallWindows = new Set<() => void>();
	/*
	================
	syncWork

	Run one synchronous stretch (a world decode, a scene pack). The
	loop is parked for its whole length, so when it ends every
	in-flight download's stall window restarts: a download whose
	bytes were only queued behind the stretch must not be killed
	for the wait.
	================
	*/
	function syncWork<T>( run: () => T ): T {
		try {
			return run();
		} finally {
			restartStallWindows();
		}
	}
	/*
	================
	restartStallWindows

	Every in-flight download's stall window starts over: the span that
	just ended parked the loop for its whole length, so the silence in
	it was never time a download could have used.
	================
	*/
	function restartStallWindows() {
		for ( const restart of stallWindows ) restart();
	}
	/*
	================
	download

	Read a bounded asset through the shared pack and network owner. Every
	load in flight shares this pipe (packs.ts deduplicates its reads), so
	the download counts toward all of them from its start to its end,
	whichever copy serves it: it flips any decoding-marked load back to
	fetching, and its chunks credit every load's byte note in
	downloadBytes. A read the launcher's copy served once left the count
	raised for the session, and no load was marked decoding again.
	================
	*/
	async function download(
		url: string,
		limit: number,
		signal: AbortSignal,
		range?: ByteRange,
		observeValidator?: ( validator: string | null ) => void
	) {
		meter.started();
		try {
			const read: DownloadRead = { url, limit, signal, range, partial: { chunks: [], size: 0, whole: null } };
			// Without a mirror the network read starts at once: no hop
			// before its fetch, so a load's request leaves in the same turn.
			const mirrored = mirror.url( url );
			const bytes = mirrored === null ? null : await mirroredRead( read, mirrored );
			if ( bytes ) return bytes;
			if (
				!range && observeValidator && url.endsWith( MAIN_INDEX ) && typeof DecompressionStream !== "undefined"
			) {
				const index = await compressedIndex( read, observeValidator );
				if ( index ) return index;
			}
			return await networkRead( read, observeValidator );
		} finally {
			meter.ended();
		}
	}
	/*
	================
	compressedIndex

	Our static host serves the same gzip file under two names. Ask the
	canonical URL which generation is live. Only a matching strong ETag
	allows the raw object, whose offsets survive interrupted downloads.
	The generation in its URL lets the browser reuse it across viewer
	frames without reusing stale bytes after a publish. Range requests
	still bypass HTTP caching. Other hosts retain the canonical read.
	================
	*/
	async function compressedIndex( read: DownloadRead, observe: ( tag: string | null ) => void ) {
		const { url, signal, limit } = read;
		const probe = new AbortController();
		const abort = () => probe.abort();
		signal.addEventListener( "abort", abort, { once: true } );
		const timer = setTimeout( abort, INDEX_PROBE_MS );
		let response: Response;
		try {
			response = await manifestHead( url, probe.signal );
		} catch {
			signal.throwIfAborted();
			return null;
		} finally {
			clearTimeout( timer );
			signal.removeEventListener( "abort", abort );
		}
		const tag = response.headers.get( "etag" );
		const size = Number( response.headers.get( "content-length" ) );
		if (
			!tag || !STRONG_VALIDATOR.test( tag ) || response.headers.get( "content-encoding" ) !== "gzip" ||
			!Number.isSafeInteger( size ) || size <= 0 || size > limit
		) return null;
		const raw: DownloadRead = {
			url: url + ".gz?generation=" + encodeURIComponent( tag ),
			generation: tag,
			signal,
			limit: size,
			partial: { chunks: [], size: 0, whole: null }
		};
		let compressed;
		try {
			compressed = await networkRead( raw );
		} catch ( error ) {
			signal.throwIfAborted();
			if ( transientAssetFailure( error ) ) throw error;
			return null;
		}
		if ( compressed.length !== size ) return null;
		try {
			const bytes = await gunzipBytes( compressed, limit, gzipSize( compressed ) );
			freeBytes( compressed );
			signal.throwIfAborted();
			observe( tag );
			return bytes;
		} catch ( error ) {
			signal.throwIfAborted();
			if ( transientAssetFault( error ) ) throw error;
			return null;
		}
	}
	/*
	================
	mirroredRead

	The desktop launcher's copy first, once and without retries: any
	failure there is the network's read to make (pack-mirror.ts), and
	null sends it there. mirrored is the read's address in the copy. Its bytes are checked by their owners exactly as
	the network's are.
	================
	*/
	async function mirroredRead( read: DownloadRead, mirrored: string ) {
		try {
			return await downloadAttempt( { ...read, url: mirrored }, undefined, false );
		} catch ( error ) {
			read.signal.throwIfAborted();
			mirror.missed( error );
			forgetPartial( read.partial );
			return null;
		}
	}
	/*
	================
	networkRead

	The published origin's copy, attempt after attempt while the failures
	are transport faults (retryAfter).
	================
	*/
	async function networkRead( read: DownloadRead, observeValidator?: ( validator: string | null ) => void ) {
		const retry: RetryState = { failures: 0, reached: 0 };
		let split = false;
		for ( ;; ) {
			read.signal.throwIfAborted();
			try {
				const bytes = await downloadAttempt( split ? { ...read, split } : read, observeValidator );
				if ( !split || !read.range || read.partial.size === read.range.end - read.range.start + 1 ) {
					return bytes;
				}
			} catch ( error ) {
				if ( read.range && error instanceof NoProgressError ) split = true;
				await retryAfter( read, error, retry );
			}
		}
	}
	/*
	================
	retryAfter

	Waits out the backoff before the next attempt, or throws: a failure
	that is not a transport fault, a cancellation, or the last retry. An
	attempt that carried the read further than any before it spends no
	retry. Bytes only a resumable read keeps count as progress; a whole
	read that cannot resume starts over.
	================
	*/
	async function retryAfter( read: DownloadRead, error: unknown, retry: RetryState ) {
		if ( read.signal.aborted || !transientDownloadFault( error ) ) throw error;
		if ( !read.range && !read.partial.whole ) forgetPartial( read.partial );
		if ( read.partial.size > retry.reached ) {
			retry.reached = read.partial.size;
			retry.failures = 0;
		}
		const delay = DOWNLOAD_RETRY_DELAYS_MS[retry.failures++];
		if ( delay === undefined ) throw assetFailure( String( error ), true );
		await retryDownloadAfter( delay, read.signal );
	}
	/*
	================
	retryDownloadAfter

	Keep the existing request slot during backoff. Cancellation releases the
	timer immediately; a disposed worker must never start another download.
	================
	*/
	function retryDownloadAfter( delay: number, signal: AbortSignal ): Promise<void> {
		return new Promise( ( resolve, reject ) => {
			/*
			================
			cancel
			================
			*/
			function cancel() {
				clearTimeout( timer );
				signal.removeEventListener( "abort", cancel );
				reject( signal.reason );
			}
			const timer = setTimeout( () => {
				signal.removeEventListener( "abort", cancel );
				resolve();
			}, delay );
			signal.addEventListener( "abort", cancel, { once: true } );
			if ( signal.aborted ) cancel();
		} );
	}
	/*
	================
	downloadAttempt

	Only transport failures are retried. Range validation and byte limits fail
	immediately; manifest, hash and decoder validation stay with their owners.
	================
	*/
	async function downloadAttempt(
		read: DownloadRead,
		observeValidator?: ( validator: string | null ) => void,
		timed = true
	) {
		const { url, signal } = read;
		// The attempt aborts on the caller's cancellation or on its own stall
		// timer; only the stall becomes NoProgressError (transient). Every
		// received chunk restarts the timer, and so does the end of a
		// synchronous span that parked the loop (syncWork): silence is
		// only ever time the worker could have read in.
		const attempt = new AbortController(), stalled = new NoProgressError( url, DOWNLOAD_NO_PROGRESS_MS );
		const forward = () => attempt.abort( signal.reason );
		signal.addEventListener( "abort", forward, { once: true } );
		// A native fetch can ignore abort before returning headers. Only a
		// deadline frees this wait. User cancellation retains the loader's
		// existing capacity bound until the browser has drained the attempt.
		let expire: () => void;
		const deadline = new Promise<never>( ( _, reject ) => {
			expire = () => {
				attempt.abort( stalled );
				if ( attempt.signal.reason === stalled ) reject( stalled );
			};
		} );
		let timer = setTimeout( expire!, DOWNLOAD_NO_PROGRESS_MS );
		/*
		================
		restart

		Restart the stall window.
		================
		*/
		const restart = () => {
			clearTimeout( timer );
			timer = setTimeout( expire, DOWNLOAD_NO_PROGRESS_MS );
		};
		stallWindows.add( restart );
		// The attempt's own measure for the report (#4580): when its headers
		// landed and how long it ran, kept per attempt so a retried stall
		// stays visible next to the attempt that finally delivered. The
		// caller's own cancellation is the caller's fact, not the link's:
		// those attempts are never recorded.
		const startedAt = performance.now(), keptAtStart = read.partial.size;
		let firstByteAt = -1;
		/*
		================
		recordTiming

		Close the attempt's measure into the report backlog.
		================
		*/
		const recordTiming = ( outcome: "ok" | "stall" | "http" | "error", status?: number ) => {
			// The launcher's local copy is not a network request: it never
			// enters the link's measure.
			if ( !timed ) return;
			meter.timing( {
				path: new URL( url ).pathname,
				startedAtMs: Math.round( performance.timeOrigin + startedAt ),
				firstByteMs: firstByteAt < 0 ? -1 : Math.round( firstByteAt - startedAt ),
				durationMs: Math.round( performance.now() - startedAt ),
				bytes: read.partial.size - keptAtStart,
				outcome,
				...(status === undefined ? {} : { status })
			} );
		};
		/*
		================
		recordFailure

		Closes the measure of an attempt the link ended: its stall, its
		HTTP status, or another transport error.
		================
		*/
		const recordFailure = ( error: unknown ) => {
			const status = error instanceof Error && "status" in error ? Number( error.status ) : NaN;
			if ( attempt.signal.reason === stalled ) recordTiming( "stall" );
			else if ( Number.isFinite( status ) ) recordTiming( "http", status );
			else recordTiming( "error" );
		};
		try {
			const pending = downloadBytes(
				{ ...read, signal: attempt.signal },
				restart,
				observeValidator,
				() => {
					if ( firstByteAt < 0 ) firstByteAt = performance.now();
				}
			);
			const bytes = await Promise.race( [ pending, deadline ] );
			recordTiming( "ok" );
			return bytes;
		} catch ( error ) {
			if ( !signal.aborted ) recordFailure( error );
			// The caller's cancellation wins whatever else ended the attempt: a
			// cancel racing the stall must surface its own reason, not the stall.
			signal.throwIfAborted();
			if ( attempt.signal.reason === stalled ) throw stalled;
			// A browser can interrupt a response body without either signal
			// being cancelled. Retry that transport loss on the same budget.
			if ( error instanceof DOMException && error.name === "AbortError" ) {
				throw assetFailure( String( error ), true );
			}
			throw error;
		} finally {
			stallWindows.delete( restart );
			clearTimeout( timer );
			signal.removeEventListener( "abort", forward );
		}
	}
	/*
	================
	downloadBytes

	One HTTP read under the attempt's signal; progressed runs on the headers
	and on every body chunk, onHeaders once when the headers land (the
	attempt's first byte, #4580).
	================
	*/
	async function downloadBytes(
		read: DownloadRead,
		progressed: () => void,
		observeValidator?: ( validator: string | null ) => void,
		onHeaders?: () => void
	) {
		const { url, limit, signal, range, partial } = read;
		const offset = partial.size;
		// Every byte an earlier attempt kept is already here: a body that
		// ended between its last chunk and its close needs no request.
		if ( offset > 0 && offset === (range ? range.end - range.start + 1 : partial.whole?.total) ) {
			return joinPartial( partial );
		}
		const end = range && read.split ?
			Math.min( range.end, range.start + offset + RECOVERY_RANGE_BYTES - 1 ) :
			range?.end;
		const started = performance.now();
		// Cache Storage owns verified members. Keep partial HTTP responses out
		// of the browser cache: different ranges share the container URL,
		// and a resumed whole read asks for a range too.
		const response = await fetch( url, {
			signal,
			credentials: "omit",
			redirect: "error",
			cache: range || offset > 0 ?
				"no-store" :
				read.generation ?
				"force-cache" :
				CACHED_MARK_PATH.test( new URL( url ).pathname ) ?
				"default" :
				"no-cache",
			headers: range ?
				{ Range: `bytes=${range.start + offset}-${end}` } :
				offset > 0 ?
				{ Range: `bytes=${offset}-` } :
				undefined
		} );
		// A later attempt may own the partial buffer by the time fetch
		// settles. Drop stale headers before touching any shared state.
		if ( signal.aborted ) {
			void response.body?.cancel().catch( () => {} );
			signal.throwIfAborted();
		}
		progressed();
		if ( onHeaders ) onHeaders();
		if (
			read.generation && (response.headers.get( "etag" ) !== read.generation ||
				response.headers.has( "content-encoding" )) &&
			response.ok
		) {
			void response.body?.cancel().catch( () => {} );
			throw Error( "Manifest representation changed" );
		}
		if ( response.ok && observeValidator ) observeValidator( response.headers.get( "etag" ) );
		if ( offset > 0 && response.status === 416 ) {
			// The kept bytes no longer fit the object (it changed under the
			// read): a transport fact, and the next attempt starts over.
			void response.body?.cancel().catch( () => {} );
			forgetPartial( partial );
			throw assetFailure( "Invalid asset range response", true );
		}
		if ( !response.ok || !response.body ) {
			// Cleanup is not awaited: a cancel that never settles must not hold the slot.
			void response.body?.cancel().catch( () => {} );
			throw Object.assign( new Error( `Asset HTTP ${response.status}` ), { status: response.status } );
		}
		if (
			range &&
			(response.status !== 206 ||
				response.headers.get( "content-range" ) !==
					`bytes ${range.start + offset}-${end}/${range.total}`)
		) {
			void response.body.cancel().catch( () => {} );
			// A middlebox that ignores Range - answering 200 with the whole
			// object, or a 206 naming some other range - is a transport
			// fact: the read retries, then enters the bounded recovery
			// marked transient (#2337). What it kept is not trusted.
			forgetPartial( partial );
			throw assetFailure( "Invalid asset range response", true );
		}
		if ( !range && response.status === 200 ) {
			// A whole answer starts the object over, whatever was kept: a
			// server that ignored the resume, or a first attempt.
			forgetPartial( partial );
			partial.whole = resumableWhole( response.headers );
		} else if ( !range && offset > 0 && !resumedWhole( response, partial, offset ) ) {
			void response.body.cancel().catch( () => {} );
			forgetPartial( partial );
			throw assetFailure( "Invalid asset range response", true );
		}
		const prefix = partial.size;
		// At least one byte: a kept prefix at the limit still reports the
		// limit when one more byte arrives.
		const bytes = await readBytes( response.body, Math.max( 1, limit - prefix ), {
			kept: chunk => {
				partial.chunks.push( chunk );
				partial.size += chunk.byteLength;
			},
			received: size => {
				// An empty chunk is not progress.
				if ( size > 0 ) progressed();
				meter.read( size, range !== undefined );
			},
			signal
		} );
		// Even a clean EOF can truncate a 206. Resume at the first missing
		// byte and only assemble the block once the final range arrives.
		if ( read.split && range && end !== undefined ) {
			const expected = end - range.start + 1;
			if ( partial.size > expected ) forgetPartial( partial );
			if ( partial.size !== expected ) throw assetFailure( "Incomplete asset range", true );
			if ( end < range.end ) return bytes;
		}
		// Ranges are identity bytes with no HTTP cache. For other responses,
		// Resource Timing distinguishes compressed transfers from HTTP cache
		// reads; counting decoded stream chunks would invent warm downloads.
		if ( !range ) {
			const timing = performance.getEntriesByName( url, "resource" ).filter( row => row.startTime >= started ).at(
				-1
			) as PerformanceResourceTiming | undefined;
			meter.transferred( timing?.transferSize ?? 0 );
		}
		if ( prefix > 0 ) return joinPartial( partial );
		spendChunks( partial, bytes );
		return bytes;
	}
	/*
	================
	liveManifestValidator

	The live packs manifest's HTTP validator, read with one HEAD so a
	release check compares validators instead of downloading the whole
	15 MB manifest again (#3104). Null when the server answers without
	one (the caller then falls back to hashing the body); a failed read
	throws, so a compare that never ran is never read as "unchanged".
	================
	*/
	async function liveManifestValidator( url: string ): Promise<string | null> {
		return (await manifestHead( url )).headers.get( "etag" );
	}

	async function manifestHead( url: string, signal?: AbortSignal ) {
		const response = await fetch( url, {
			signal,
			method: "HEAD",
			credentials: "omit",
			redirect: "error",
			cache: "no-store"
		} );
		if ( !response.ok ) {
			throw Object.assign( new Error( `Asset HTTP ${response.status}` ), { status: response.status } );
		}
		return response;
	}
	return { download, liveManifestValidator, syncWork, restartStallWindows };
}

/*
================
DownloadRead

One HTTP read under the attempt's signal. The progress callback that
restarts its no-progress window is passed beside it.
================
*/
interface DownloadRead {
	readonly url: string;
	readonly limit: number;
	readonly signal: AbortSignal;
	readonly range?: ByteRange;
	readonly generation?: string;
	readonly partial: PartialRead;
	readonly split?: boolean;
}

/*
================
PartialRead

What one download kept across its attempts (#3354): the chunks received
so far, in order, and their total. A ranged read resumes by narrowing its
range. A whole read resumes only when its full answer named the object
(whole): a strong ETag, its length, byte ranges, and no content coding,
so a stream offset is a file offset. Without that, a retry starts over.
================
*/
interface PartialRead {
	chunks: Uint8Array[];
	size: number;
	whole: { readonly validator: string; readonly total: number; } | null;
}

/*
================
forgetPartial

Drops the kept bytes; a whole read's resume terms go with them.
================
*/
function forgetPartial( partial: PartialRead ) {
	partial.chunks = [];
	partial.size = 0;
	partial.whole = null;
}

/*
================
joinPartial

The kept chunks as one buffer: the finished read's bytes, across its
attempts.
================
*/
function joinPartial( partial: PartialRead ): Uint8Array<ArrayBuffer> {
	const bytes = joinChunks( partial.chunks, partial.size );
	spendChunks( partial, bytes );
	return bytes;
}

/*
================
spendChunks

Frees a finished read's kept chunks. bytes is its answer, which is the
chunk itself when a single one held the whole body.
================
*/
function spendChunks( partial: PartialRead, bytes: Uint8Array ) {
	for ( const chunk of partial.chunks ) if ( chunk.buffer !== bytes.buffer ) freeBytes( chunk );
	partial.chunks = [];
}

/*
================
resumableWhole

A whole answer's resume terms, or null when a later attempt could not
ask for its tail safely. A weak or missing ETag cannot prove the tail
belongs to the same bytes; a content coding makes stream offsets differ
from file offsets; a server that does not announce byte ranges may
answer a resume with the whole object anyway. Headers a cross-origin
server does not expose read as absent, so such a read starts over.
================
*/
function resumableWhole( headers: Headers ): PartialRead["whole"] {
	const validator = headers.get( "etag" ), total = Number( headers.get( "content-length" ) );
	const coding = headers.get( "content-encoding" );
	if ( !validator || validator.startsWith( "W/" ) ) return null;
	if ( coding && coding !== "identity" ) return null;
	if ( headers.get( "accept-ranges" ) !== "bytes" ) return null;
	if ( !Number.isSafeInteger( total ) || total <= 0 ) return null;
	return { validator, total };
}

/*
================
resumedWhole

Whether a whole read's resumed answer is exactly the tail it asked for,
of the same object: 206, the range from offset to the end, and the
validator the first answer named.
================
*/
function resumedWhole( response: Response, partial: PartialRead, offset: number ): boolean {
	const whole = partial.whole;
	return !!whole && response.status === 206 && response.headers.get( "etag" ) === whole.validator &&
		response.headers.get( "content-range" ) === `bytes ${offset}-${whole.total - 1}/${whole.total}`;
}

/*
================
NoProgressError

A download that received nothing for its no-progress window: a transport
failure, retried like a network error and never a validation failure.
================
*/
class NoProgressError extends Error {
	constructor( url: string, ms: number ) {
		super( `No download progress for ${ms} ms: ${url}` );
	}
}

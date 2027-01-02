/*
===========================================================================

assets.ts - the main-thread owner of the asset worker

Every asset request crosses to the asset worker through this owner, which
holds the request slots every runtime owner shares (five: four for the
streams and one the interface lane always has, foundation/assets/
asset-slots.ts), enforces
per-request deadlines and byte budgets, and fails every handle when the
worker dies. install() starts the worker's background install without
using a slot.

A cancelled request keeps its slot until the worker acknowledges it, and the
release can lag when the worker is inside a native decode that AbortSignal
cannot interrupt (model-load.ts and image-load.ts createImageBitmap,
DecompressionStream). A slow release is abandoned, not fatal: its slot
stays reserved and the fault is reported as a degraded incident. Only a
worker holding every stream slot in unacknowledged cancellations is
treated as dead: the world could never load again.

===========================================================================
*/

import { assetRequestBudget } from "@/engine/foundation/assets/asset-budget";
import { ASSET_STREAM_SLOTS, assetSlotsFree } from "@/engine/foundation/assets/asset-slots";
import { createWorldLease } from "./world-lease";
import type {
	AssetLane,
	AssetOwner,
	AssetRequest,
	AssetRequestTiming,
	AssetResult,
	AssetWorkerMessage,
	BackgroundInstallStatus
} from "@/engine/contracts/assets";
import type { Degradation } from "@/engine/contracts/network";
import { texturePreferences } from "@/engine/foundation/ui/experimental-render";
import { storedExperimentalRecord } from "@/engine/foundation/ui/experimental-storage";
import { chooseHdTextureVariant, chooseTextureVariant } from "@/engine/foundation/assets/texture-variants";
import { packMirrorOrigin } from "@/engine/foundation/assets/pack-mirror";
// A load's watchdog is a stall window, not a total budget: the worker notes
// the bytes it reads per job (job-progress), and a job that keeps moving
// bytes may run past any fixed total on a slow link (a trickling route to
// the host measured 40 KB/s in production, where the old flat 120 s cap
// executed healthy loads). Silence is what dies: this long with no byte
// progress while downloading, the shorter decode window once the worker
// marks the primary bytes in (job-decoding; what remains is CPU-bound, and
// a slow phone's decode is measured in seconds), and an absolute ceiling
// that even an endless trickle cannot cross.
const REQUEST_STALL_MS = 120000;
const REQUEST_DECODE_STALL_MS = 60000;
const REQUEST_ABSOLUTE_MS = 600000;
// A cancellation's own acknowledgement window, from the cancel: a request
// cancelled late in its deadline still gets this long of worker silence to
// be released. The worker acknowledges on receipt, but receipt waits
// behind the synchronous work a sibling job is inside - and this same
// watchdog sanctions a decode for REQUEST_DECODE_STALL_MS of silence. A
// shorter window reports that healthy worker as unanswering (#2871), so
// the two windows are one. Like every load in this owner, the window is a
// silence window: a worker audibly working (job notes arriving) has not
// stopped acknowledging, so noteWorkerActivity slides it too - a fixed
// clock fired asset-cancel-unacknowledged on city-scale scene
// preparation while the worker decoded on (21 reports, Nov-Dec 2026).
const CANCEL_ACK_MS = REQUEST_DECODE_STALL_MS;
// Recent finished download attempts kept for the bug report (#4580): at a
// report's scale a few minutes of requests, never a session's whole history.
const REQUEST_TIMINGS_MAX = 128;
// The degraded code an unacknowledged cancellation reports (client AGENTS.md).
const CANCEL_UNACKNOWLEDGED = "asset-cancel-unacknowledged";
const PACKS_CHECK_FAILED = "asset-packs-check-failed";
/*
================
createAssets

Own bounded request slots and fail outstanding handles if the worker becomes unusable.
================
*/
export function createAssets(): AssetOwner & { setPageHidden( hidden: boolean ): void; } {
	const worker = new Worker( new URL( "./worker/entry.ts", import.meta.url ), {
		type: "module",
		name: "sro-assets"
	} );
	// On mobile the entire tab, including the dedicated worker, may be
	// suspended while hidden. Its first visible frame can run before the
	// queued worker messages. Use the same foreground clock for request
	// creation, progress, expiry and cancellation, preserving time already
	// spent. A tab switch cannot reset the absolute foreground ceiling.
	let pausedAt: number | null = null, pausedMs = 0;
	function setPageHidden( hidden: boolean ) {
		const now = performance.now();
		if ( hidden ) {
			pausedAt ??= now;
			return;
		}
		if ( pausedAt !== null ) pausedMs += now - pausedAt;
		pausedAt = null;
	}
	function watchdogNow() {
		return (pausedAt ?? performance.now()) - pausedMs;
	}
	const jobs = new Map<number, {
		startedAt: number;
		deadline: number;
		url: string;
		limit: number;
		decode?: Extract<AssetRequest, { kind: "load"; }>["decode"];
		lane?: AssetLane;
		result: AssetResult | null;
		// Cumulative worker bytes noted for this job, and whether the worker
		// marked its primary bytes in (the decode stall window then applies).
		bytes: number;
		decoding: boolean;
		// Cumulative decoder work units noted for this job: the high-water
		// mark a job-decoding-progress note must pass to slide the decode
		// window. Never reset within a job: the worker counts one job's
		// decode calls into one monotonic total.
		decodeUnits: number;
		cancelled?: boolean;
		// The watchdog expired it: its error result is deliverable, and the
		// worker's late result or release is expected, not a protocol fault.
		// The slot stays the job's until the worker acknowledges (settled),
		// exactly like a cancellation: the worker still counts it against
		// its own capacity, so freeing it early would over-admit.
		expired?: boolean;
		// The worker's execution is finished (late result or release seen):
		// only the consumer's take (or dispose) still collects the job.
		settled?: boolean;
		// The consumer already collected the result through take().
		delivered?: boolean;
		// Its release is overdue: the slot stays reserved, nothing waits on it.
		abandoned?: boolean;
	}>();
	const degradations: Degradation[] = [];
	// The report's recent download attempts (#4580), oldest first; the
	// worker measures them, this ring only keeps the tail.
	const requestTimings: AssetRequestTiming[] = [];
	let progress: import("@/engine/contracts/assets").AssetProgress | null = null;
	let releaseStale = false;
	let nextId = 0, disposed = false, failure: string | null = null;

	/*
	================
	free

	Slots a load of this lane may take. A job holds its slot until it is
	taken, released or abandoned, exactly as the worker counts it.
	================
	*/
	function free( lane?: AssetLane ) {
		return disposed || failure ? 0 : assetSlotsFree( lane, jobs.values() );
	}

	/*
	================
	close

	Release bitmap results that never transfer to a consumer; native arrays are collectible.
	================
	*/
	const close = ( result: AssetResult | AssetWorkerMessage | null ) => {
		if ( result?.kind === "world" ) { for ( const row of result.images ?? [] ) row.image.close(); }
		if ( result?.kind === "image" ) result.image.close();
		if ( result?.kind === "character" ) {
			for ( const image of result.images ) if ( !("kind" in image) ) image.close();
		}
	};

	/*
	================
	send

	A failed worker submission terminates the channel and all outstanding handles.
	================
	*/
	function send( message: AssetRequest ) {
		try {
			worker.postMessage( message );
		} catch ( error ) {
			// An unusable worker channel is terminal, not ordinary backpressure.
			// Fail every owned handle so callers never wait on work not submitted.

			/*
			================
			fail

			Retire the worker and convert every pending handle into an observable error.
			================
			*/
			fail( "Asset worker submission failed: " + String( error ) );
			throw error;
		}
	}
	const fail = ( message: string ) => {
		if ( disposed || failure ) return;
		failure = message;
		worker.terminate();
		for ( const [id, job] of jobs ) {
			close( job.result );
			job.result = { kind: "error", id, error: message };
		}
	};

	/*
	================
	checkDeadline

	Enforce the stall windows of active loads and of cancellation
	acknowledgements. A load dies only of worker silence (no job's bytes
	or decoder work inside its window, the shorter one once decoding) or
	of the absolute ceiling; worker activity slides the windows
	(noteWorkerActivity), so a slow link is slow, never fatal. Expiry is per job: the job takes the same transient error
	the old whole-runtime failure carried, the worker is asked to cancel it,
	and every other job continues. The expired job keeps its slot until the
	worker acknowledges (its late result or release), like a cancellation:
	the worker still counts the job against its own capacity.
	An overdue acknowledgement abandons its job: the slot stays reserved (the
	worker may still be running it) and a degraded fault is recorded. Overdue
	means silent: the acknowledgement window slides on worker activity like
	every other window here, so only a worker that sent nothing for the whole
	window is unanswering. Only when every slot is abandoned has the worker
	stopped answering.
	A stalled network read never reaches it: the loader abandons a download
	after its no-progress window and retries (about 91 s for headers that
	arrive late and a body that then stalls), then answers with a transient
	error. What remains for this watchdog is a worker that stopped answering,
	and a decode that hung without reporting work.
	================
	*/
	function checkDeadline() {
		if ( disposed || failure ) return;
		const now = watchdogNow();
		for ( const [id, job] of jobs ) {
			if ( job.abandoned || job.settled ) continue;
			const path = new URL( job.url ).pathname;
			if ( job.cancelled || job.expired ) {
				if ( now < job.deadline ) continue;
				job.abandoned = true;
				degradations.push( {
					code: CANCEL_UNACKNOWLEDGED,
					message: `Asset worker did not acknowledge cancelling ${path} within ${CANCEL_ACK_MS / 1000} s`
				} );
				continue;
			}
			if ( job.result ) continue;
			if ( now < job.deadline && now - job.startedAt < REQUEST_ABSOLUTE_MS ) continue;
			job.result = {
				kind: "error",
				id,
				error: "Asset worker timed out while loading " + path,
				transient: true
			};
			job.expired = true;
			job.deadline = now + CANCEL_ACK_MS;
			send( { kind: "cancel", id } );
		}
		const abandoned = [ ...jobs.values() ].filter( job => job.abandoned );
		if ( abandoned.length >= ASSET_STREAM_SLOTS ) {
			fail(
				"Asset worker stopped acknowledging cancellations: " +
					abandoned.map( job => new URL( job.url ).pathname ).join( ", " )
			);
		}
	}

	/*
	================
	noteWorkerActivity

	The worker reported work: bytes read for one job, or one decoder's
	work units. The worker is one thread behind one pipe, so work on any
	job is the only liveness every job has - the loader already credits
	one download's bytes to every waiting load for the same reason
	(#4508). Each live job's stall window therefore slides, in the phase
	that job is in - a job awaiting its release (cancelled or expired)
	slides on its acknowledgement window the same way; the absolute
	ceiling in checkDeadline never slides, and a job the busy worker
	never reaches dies of it. A worker serving nothing reports nothing,
	and total silence still expires each job inside its own window.
	================
	*/
	function noteWorkerActivity() {
		const now = watchdogNow();
		for ( const job of jobs.values() ) {
			if ( job.settled ) continue;
			// A job awaiting its release (cancelled or expired) waits on the
			// same worker as a load does: any arriving note proves the
			// worker is still acknowledging, just late, so its window is
			// the cancellation silence window, slid like every other.
			if ( job.cancelled || job.expired ) {
				job.deadline = now + CANCEL_ACK_MS;
				continue;
			}
			if ( job.result ) continue;
			job.deadline = now + (job.decoding ? REQUEST_DECODE_STALL_MS : REQUEST_STALL_MS);
		}
	}

	/*
	================
	noteJobProgress

	The worker read more of a job's stream: its byte count grows, and the
	read is worker activity (noteWorkerActivity), so every live job's
	window slides, each in its own phase. Notes for finished, cancelled
	or unknown jobs are inert (a load's last bytes can race its own
	completion).
	================
	*/
	function noteJobProgress( id: number, bytes: number ) {
		const job = jobs.get( id );
		if ( !job || job.result || job.cancelled || bytes <= job.bytes ) return;
		job.bytes = bytes;
		noteWorkerActivity();
	}

	/*
	================
	noteJobDecoding

	The worker's downloads have drained under a job whose primary bytes are
	in; what remains is decode. The job's window becomes the decode window
	from this mark, because CPU work notes no bytes: silence after it is a
	hung decode, not a slow link.
	================
	*/
	function noteJobDecoding( id: number ) {
		const job = jobs.get( id );
		if ( !job || job.result || job.cancelled || job.decoding ) return;
		job.decoding = true;
		job.deadline = watchdogNow() + REQUEST_DECODE_STALL_MS;
	}

	/*
	================
	noteJobDecodingProgress

	The decoder reported more of its own work: slide the decode window.
	Pure CPU work moves no bytes, so without these notes a city decode
	that outlasts the decode window reads as a hung worker and dies
	mid-decode (#2862). The work is also worker activity
	(noteWorkerActivity): while the one thread decodes, every other
	job's turn waits behind it, so their windows slide too. Only an
	increase inside the decoding phase counts; the worker counts one
	job's decode calls into one monotonic total, so a note at or under
	the high-water mark is a stale echo. The absolute ceiling in
	checkDeadline never slides.
	================
	*/
	function noteJobDecodingProgress( id: number, units: number ) {
		const job = jobs.get( id );
		if ( !job || job.result || job.cancelled || !job.decoding || units <= job.decodeUnits ) return;
		job.decodeUnits = units;
		noteWorkerActivity();
	}

	/*
	================
	noteJobFetching

	A decode-phase read started downloading again (the worker flips the job
	back): the download stall window applies once more. The next drain
	re-marks the job decoding.
	================
	*/
	function noteJobFetching( id: number ) {
		const job = jobs.get( id );
		if ( !job || job.result || job.cancelled || !job.decoding ) return;
		job.decoding = false;
		job.deadline = watchdogNow() + REQUEST_STALL_MS;
	}
	worker.onmessage = ( event: MessageEvent<AssetWorkerMessage> ) => {
		if ( event.data.kind === "progress" ) {
			if ( !disposed && !failure ) progress = event.data.progress;
			return;
		}
		if ( event.data.kind === "job-progress" ) {
			if ( !disposed && !failure ) noteJobProgress( event.data.id, event.data.bytes );
			return;
		}
		if ( event.data.kind === "request-timings" ) {
			// Diagnostics only (#4580): kept for the report's snapshot,
			// never acted on.
			if ( !disposed && !failure ) {
				requestTimings.push( ...event.data.records );
				if ( requestTimings.length > REQUEST_TIMINGS_MAX ) {
					requestTimings.splice( 0, requestTimings.length - REQUEST_TIMINGS_MAX );
				}
			}
			return;
		}
		if ( event.data.kind === "job-decoding" ) {
			if ( !disposed && !failure ) noteJobDecoding( event.data.id );
			return;
		}
		if ( event.data.kind === "job-decoding-progress" ) {
			if ( !disposed && !failure ) noteJobDecodingProgress( event.data.id, event.data.units );
			return;
		}
		if ( event.data.kind === "job-fetching" ) {
			if ( !disposed && !failure ) noteJobFetching( event.data.id );
			return;
		}
		if ( event.data.kind === "install-status" ) {
			// Port-only (#3926): the Experimental row polls this; nothing
			// here acts on it.
			if ( !disposed && !failure ) latestInstallStatus = event.data.status;
			return;
		}
		if ( event.data.kind === "hd-availability" ) {
			if ( !disposed && !failure && event.data.available !== hdSetAvailable ) {
				hdSetAvailable = event.data.available;
				// A saved "on" wakes only now that a set exists to serve.
				if ( lastFeatures ) sendHdTextures( lastFeatures );
			}
			return;
		}
		if ( event.data.kind === "release-stale" ) {
			// A pack this page's manifest names is gone (#3104): the same
			// news a listed file's 404 brings, checked by the release watch.
			if ( !disposed && !failure ) releaseStale = true;
			return;
		}
		if ( event.data.kind === "released" ) {
			const job = jobs.get( event.data.id );
			if ( job?.cancelled ) jobs.delete( event.data.id );
			// An expired job's release is its cancellation acknowledgement:
			// the slot frees only if the consumer already collected the
			// error, else the job settles and the error stays deliverable.
			else if ( job?.expired ) {
				if ( job.delivered ) jobs.delete( event.data.id );
				else job.settled = true;
			} else if ( job && !disposed && !failure ) fail( "Unexpected asset capacity release" );
			return;
		}
		if ( disposed || failure ) {
			close( event.data );
			return;
		}
		const result = event.data, job = jobs.get( result.id );
		if ( result.kind === "error" && result.stale ) releaseStale = true;
		if ( result.kind === "release" && result.packsCheckFailed ) {
			// The manifest compare never ran (#3104): say so once per
			// failure through the degradation channel instead of letting
			// the release check read as "nothing changed".
			degradations.push( {
				code: PACKS_CHECK_FAILED,
				message: "The live packs manifest could not be compared; the update check will retry"
			} );
		}
		if ( job?.cancelled ) {
			close( result );
			jobs.delete( result.id );
			return;
		}
		// An expired job's late completion changes nothing it delivers: the
		// execution is settled (its release follows), and the transient
		// error stays deliverable until the consumer collects it.
		if ( job?.expired ) {
			close( result );
			if ( job.delivered ) jobs.delete( result.id );
			else job.settled = true;
			return;
		}
		if ( !job ) {
			close( result );
			return;
		}
		if ( job.result ) {
			if ( result !== job.result ) close( result );
			fail( "Duplicate asset completion" );
			return;
		}
		if (
			result.kind === "bytes" && (!(result.buffer instanceof ArrayBuffer) || result.buffer.byteLength > job.limit)
		) {
			fail( "Invalid asset worker result" );
			return;
		}
		job.result = result.kind === "world" ?
			{
				kind: "world",
				id: result.id,
				soundTerrain: result.prepared.scene.soundTerrain,
				world: createWorldLease( {
					...result.prepared,
					scene: { ...result.prepared.scene, soundTerrain: undefined }
				} ),
				images: result.images
			} :
			result;
	};
	worker.onerror = () => fail( "Asset worker failed" );
	worker.onmessageerror = () => fail( "Asset worker message could not be decoded" );
	// The desktop launcher's pack copy, if this page runs inside it. Sent
	// first, so the worker knows it before the first pack read.
	send( { kind: "pack-mirror", origin: packMirrorOrigin() } );
	// Port-only: whether a device without BC is served re-encoded textures
	// (texture-variants.ts). The switch is read here because the worker
	// starts before the platform; native texture reads wait for the answer,
	// so with the switch off it is given at once, else when the device knows
	// its features (textureFeatures). The BC7 row (#2060) is read with it:
	// with both switches off the answer is likewise given at once.
	let compressedTextures = false, bc7Textures = false, variantSent = false;
	// Port-only (#2061): the HD set's row, read from the same stored
	// record. Nothing is sent while it is off, so the worker fetches
	// none of the set; when it is on, the format follows the device's
	// features (textureFeatures), and a live toggle re-sends it.
	// Port-only (#2800): whether the published build carries the set at
	// all, told by the worker with the main pack index. Until it does,
	// the saved row is inert: no format is ever sent.
	let hdTexturesEnabled = false, hdSetAvailable = false, lastFeatures: readonly string[] | null = null;
	// Port-only (#3926): the "Download the whole game" row, read from the
	// same stored record; it rides the install message when the install
	// starts, and a live toggle re-sends it. The installer's published
	// state is kept here for the Experimental row to poll.
	let wholeGameInstallEnabled = false, latestInstallStatus: BackgroundInstallStatus | null = null;
	// The list a phone has not started, until its row asks for the whole game.
	let waitingInstallList = "";
	try {
		const options = texturePreferences( storedExperimentalRecord( globalThis.localStorage ) );
		compressedTextures = options.compressedTextures;
		bc7Textures = options.bc7Textures;
		hdTexturesEnabled = options.hdTextures;
		wholeGameInstallEnabled = options.wholeGameInstall;
	} catch {}
	if ( !compressedTextures && !bc7Textures ) {
		send( { kind: "texture-variant", variant: null } );
		variantSent = true;
	}
	/*
	================
	sendHdTextures

	The HD decision as it stands: the chosen format once the device's
	features are known, nothing before (the worker's set is off until
	then, and no texture waits on it - the originals serve).
	================
	*/
	function sendHdTextures( features: readonly string[] ) {
		if ( disposed ) return;
		send( {
			kind: "hd-textures",
			format: hdTexturesEnabled && hdSetAvailable ? chooseHdTextureVariant( new Set( features ), true ) : null
		} );
	}
	return {
		setPageHidden,
		/*
		================
		textureFeatures

		The device's texture features, once: the variant it is served.
		================
		*/
		textureFeatures( features: readonly string[] ) {
			if ( disposed || variantSent ) return;
			variantSent = true;
			lastFeatures = features;
			send( {
				kind: "texture-variant",
				variant: chooseTextureVariant( new Set( features ), compressedTextures, bc7Textures )
			} );
			sendHdTextures( features );
		},
		/*
		================
		hdTextures

		The HD row's live state. The device's features are the owner's to
		remember, so a toggle after they arrive re-sends the decision at
		once; before they arrive it only records the row.
		================
		*/
		hdTextures( enabled: boolean ) {
			if ( disposed ) return;
			hdTexturesEnabled = enabled;
			if ( lastFeatures ) sendHdTextures( lastFeatures );
		},
		/*
		================
		hdAvailable

		Whether the published build carries the HD set (#2800), as the
		worker reported with the main pack index; false until it does, so
		the Experimental row stays hidden and the saved row inert.
		================
		*/
		hdAvailable() {
			return hdSetAvailable;
		},
		/*
		================
		snapshot

		Distinguish worker waits from completed handles a consumer has not collected.
		Exclude URL credentials and query parameters from exported diagnostics.
		================
		*/
		snapshot() {
			const now = watchdogNow();
			return {
				phase: disposed ? "disposed" : failure ? "failed" : "running",
				error: failure,
				available: free(),
				jobs: [ ...jobs ].map( ( [id, job] ) => ({
					id,
					path: new URL( job.url ).pathname,
					decode: job.decode ?? "bytes",
					ageMs: Math.max( 0, now - job.startedAt ),
					lane: job.lane,
					state: job.cancelled ?
						"cancelling" as const :
						job.result ?
						"completed" as const :
						"loading" as const,
					result: job.result?.kind ?? null
				}) ),
				store: progress?.store ?? null,
				requests: requestTimings.slice()
			};
		},
		progress: () => progress,
		health: () => {
			checkDeadline();
			return disposed ?
				{ phase: "disposed" } :
				failure ?
				{ phase: "failed", error: failure } :
				{ phase: "running" };
		},
		available: ( lane?: AssetLane ) => free( lane ),
		takeReleaseStale: () => {
			const stale = releaseStale;
			releaseStale = false;
			return stale;
		},
		takeDegradations: () => degradations.splice( 0 ),

		/*
		================
		request

		Reserve a bounded handle before submitting work to the asset worker.
		================
		*/
		request( value, limit = 16 << 20, decode, options ) {
			if ( disposed || failure ) {
				throw new Error( failure ?? "Assets disposed" );
			}
			const url = new URL( value ).href;
			if (
				free( options?.lane ) === 0 || !Number.isSafeInteger( limit ) || limit < 1 ||
				limit > assetRequestBudget( decode )
			) {
				throw new Error( "Asset request exceeds budget" );
			}
			const id = ++nextId;
			const startedAt = watchdogNow();
			jobs.set( id, {
				startedAt,
				deadline: startedAt + REQUEST_STALL_MS,
				url,
				limit,
				decode,
				lane: options?.lane,
				result: null,
				bytes: 0,
				decoding: false,
				decodeUnits: 0
			} );

			try {
				send( {
					kind: "load",
					id,
					url,
					limit,
					decode,
					...(options?.pickAlpha ? { pickAlpha: true } : {}),
					...(options?.lane ? { lane: options.lane } : {})
				} );
			} catch ( error ) {
				jobs.delete( id );
				throw error;
			}
			return id;
		},

		/*
		================
		take

		Transfer ownership of a completed result and release its request slot.
		================
		*/
		take( id ) {
			const job = jobs.get( id );
			if ( !job?.result || job.cancelled || job.delivered ) {
				return null;
			}
			job.delivered = true;
			// An expired job the worker has not acknowledged keeps its slot
			// (the worker still counts it against its own capacity);
			// deleting here would over-admit a retry the worker must refuse.
			if ( !job.expired || job.settled ) jobs.delete( id );
			return job.result;
		},

		/*
		================
		cancel

		Retain an in-flight slot until the worker acknowledges cancellation.
		================
		*/
		cancel( id ) {
			const job = jobs.get( id );
			if ( !job || job.cancelled ) {
				return;
			}
			if ( job.expired && !job.settled ) {
				// Expiry already asked the worker to cancel; the consumer
				// dropping the handle makes it an ordinary cancellation
				// awaiting the same acknowledgement, slot still reserved.
				job.cancelled = true;
				job.deadline = watchdogNow() + CANCEL_ACK_MS;
				send( { kind: "cancel", id } );
				return;
			}
			close( job.result );
			if ( job.result || failure ) {
				jobs.delete( id );
				return;
			}
			job.cancelled = true;
			// The acknowledgement gets its own window, whatever the request had left.
			job.deadline = watchdogNow() + CANCEL_ACK_MS;
			send( { kind: "cancel", id } );
		},

		/*
		================
		install

		Start background installation without consuming a foreground request slot.
		On request it waits for the whole-game row: a phone's page has no
		memory to spare for files nobody has opened (#4545).
		================
		*/
		install( listUrl, onRequest = false ) {
			if ( disposed || failure ) return;
			waitingInstallList = onRequest && !wholeGameInstallEnabled ? listUrl : "";
			if ( waitingInstallList ) return;
			send( { kind: "install", url: new URL( listUrl ).href, wholeGame: wholeGameInstallEnabled } );
		},

		/*
		================
		wholeGameInstall

		The whole-game row's live state (#3926): sent on to the worker,
		whose installer starts or stops the list's rest tier.
		================
		*/
		wholeGameInstall( enabled: boolean ) {
			if ( disposed ) return;
			wholeGameInstallEnabled = enabled;
			send( { kind: "whole-game-install", enabled } );
			if ( !enabled || !waitingInstallList ) return;
			send( { kind: "install", url: new URL( waitingInstallList ).href, wholeGame: true } );
			waitingInstallList = "";
		},

		/*
		================
		installStatus

		The installer's latest published state (#3926), or null before
		the worker first reports; the Experimental row renders it.
		================
		*/
		installStatus() {
			return latestInstallStatus;
		},

		/*
		================
		dispose

		Detach worker callbacks and release all unclaimed results.
		================
		*/
		dispose() {
			if ( disposed ) {
				return;
			}
			disposed = true;
			worker.onmessage = null;
			worker.onerror = null;
			worker.onmessageerror = null;
			worker.terminate();
			for ( const job of jobs.values() ) close( job.result );
			jobs.clear();
		}
	};
}

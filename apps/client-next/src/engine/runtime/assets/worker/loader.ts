/*
===========================================================================

loader.ts - the asset worker's request dispatcher

Receives load, cancel and install requests from the main thread. Each load
reads verified bytes through the pack reader, decodes them for the
requested kind (image, model, character, world, effects, navigation) and
transfers the result back. Foreground loads hold one of the capacity
slots foundation/assets/asset-slots.ts counts (four for the streams, one
the interface lane always has); the background installer runs only while
none is held.

Demand and execution are separate counts. A cancellation is acknowledged
("released") when it is received: nothing is delivered for the id again
and the main thread may reuse its slot at once. The execution keeps its
capacity slot until its promise settles - a native decode AbortSignal
cannot stop still owns its buffers - and demand that arrives while every
execution slot is held waits, so a load submitted behind a draining
cancellation is admitted as the drain settles, never refused.

The reads are download.ts's, the progress beat load-progress.ts's, and
the decodes of a world, a model and an image world-load.ts's,
model-load.ts's and image-load.ts's: this file owns the job table those
serve.

===========================================================================
*/

import { createJsonDocuments } from "@/engine/foundation/assets/json-documents";
import { freeBytes } from "@/engine/foundation/binary/free-bytes";
import { assetRequestBudget } from "@/engine/foundation/assets/asset-budget";
import { assetSlotsFree } from "@/engine/foundation/assets/asset-slots";
import { createNavigationResources } from "./navigation/navigation";
import { EFFECT_PROGRAM_PREFIX, effectProgramFile } from "@/engine/foundation/assets/effect-programs";
import { createModelDecoder } from "./model/model";
import { AssetAbsentError, createPacks } from "./packs/packs";
import { createPackMirror } from "@/engine/foundation/assets/pack-mirror";
import { browserInstallEnvironment, createBackgroundInstaller } from "./install";
import { pageEntryBundle } from "@/engine/foundation/assets/page-entry";
import type { AssetRequest, AssetWorkerMessage } from "@/engine/contracts/assets";
import type { LoadRequest } from "./internal/loader-contract";
import type { TextureVariant } from "@/engine/foundation/assets/texture-variants";
import { createDownloads, transientAssetFault } from "./download";
import { createLoadProgress } from "./load-progress";
import { createWorldLoads } from "./world-load";
import { createModelLoads } from "./model-load";
import { loadImage } from "./image-load";

// One navigation file a navigation load reads, and their sum with the mesh.
const NAVIGATION_FILE_BYTES = 64 << 20;
const NAVIGATION_TRANSACTION_BYTES = 128 << 20;

type Send = ( result: AssetWorkerMessage, transfer: Transferable[] ) => void;

/*
================
LoadSource

A load's primary bytes. The holder is their only reference, so a world
load can drop them once they are parsed (world-load.ts).
================
*/
interface LoadSource {
	bytes: Uint8Array<ArrayBuffer>;
}

/*
================
listedFileGone

A 404 for a path the manifest listed (an absent path is AssetAbsentError):
the published files belong to a newer release than this page's manifest.
================
*/
function listedFileGone( error: unknown ) {
	return !(error instanceof AssetAbsentError) && error instanceof Error && "status" in error &&
		Number( error.status ) === 404;
}

/*
================
navigationPath

Whether a navigation load may read this dependency: an asset path,
never a climb out of the asset tree.
================
*/
function navigationPath( path: unknown ): path is string {
	return typeof path === "string" && path.startsWith( "/assets/" ) && !path.includes( ".." ) &&
		!path.includes( "\\" );
}

/*
================
createLoader

Own decoders, foreground requests and the background installation scheduler.
================
*/
export function createLoader( send: Send ) {
	const documents = createJsonDocuments();
	const navigation = createNavigationResources( documents );
	const models = createModelDecoder();
	// Demand can be cancelled immediately; execution holds capacity until its
	// promise settles, including native decodes that AbortSignal cannot stop.
	// pending maps every live demand (waiting or executing) to its controller;
	// active maps only the executions holding a capacity slot to their request.
	const pending = new Map<number, AbortController>();
	const active = new Map<AbortController, LoadRequest>();
	// Demand admitted while every execution slot is held. A waiting entry
	// owns nothing but its controller; it starts as an execution settles.
	const waiting: { request: LoadRequest; controller: AbortController; }[] = [];
	let disposed = false;
	const progress = createLoadProgress( send, () => packs.stats() );
	// The desktop launcher's local pack copy, set by the page (pack-mirror.ts).
	const mirror = createPackMirror();
	const downloads = createDownloads( progress.meter, mirror );
	const download = downloads.download;
	/*
	================
	hdAvailability

	The published build's word on the HD set (#2800), as the main pack
	index carries it, posted to the page that lists the row.
	================
	*/
	function hdAvailability( available: boolean ) {
		send( { kind: "hd-availability", available }, [] );
	}
	/*
	================
	packGone

	A pack this page's manifest names answered 404: the release moved
	under the page (#3104). Posted at once, not attached to the job the
	loose recovery may still satisfy.
	================
	*/
	function packGone() {
		send( { kind: "release-stale" }, [] );
	}
	const packs = createPacks( download, progress.activity, hdAvailability, packGone, downloads.liveManifestValidator );
	/*
	================
	characterModel

	A received GLB as a character model. The file and its binary chunk are
	freed: the model's arrays and images are copies.
	================
	*/
	function characterModel( bytes: Uint8Array ) {
		const document = models.decode( bytes );
		freeBytes( bytes );
		const model = models.character( document );
		freeBytes( document.binary );
		return model;
	}
	const worldLoads = createWorldLoads( {
		characterModel,
		packs,
		documents,
		downloads,
		post: message => {
			if ( !disposed ) send( message, [] );
		}
	} );
	const modelLoads = createModelLoads( { characterModel, packs } );
	// The texture variant this device is served (texture-variants.ts): the
	// page answers once its device knows its features; native texture reads
	// wait for the answer.
	let textureVariant: ( variant: TextureVariant | null ) => void = () => {};
	packs.textureVariant(
		new Promise( resolve => {
			textureVariant = resolve;
		} )
	);
	// Background work runs only while no foreground load holds capacity. The
	// last foreground load to settle wakes it: an event, not a poll.
	let idleWaiters: (() => void)[] = [];
	/*
	================
	foregroundIdle

	Wait until no foreground owner holds a request slot.
	================
	*/
	function foregroundIdle(): Promise<void> {
		if ( active.size === 0 || disposed ) return Promise.resolve();
		return new Promise( ( resolve ) => idleWaiters.push( resolve ) );
	}
	/*
	================
	wakeIdleWaiters

	Release installation waiters only after foreground work has settled.
	================
	*/
	function wakeIdleWaiters() {
		const waiters = idleWaiters;
		idleWaiters = [];
		for ( const resolve of waiters ) resolve();
	}
	// The install list describes this release, like the pack index itself.
	// It is a release route rather than a member of the packs it enumerates;
	// each listed asset still passes through packs.install and SHA verification.
	const installer = createBackgroundInstaller(
		{
			read: ( url, limit, signal ) => download( url.href, limit, signal ),
			install: packs.install
		},
		foregroundIdle,
		{
			// Port-only (#3926): the whole-game tier's pause gate reads the
			// device's connection and storage estimate; its state is the
			// Experimental row's progress.
			environment: browserInstallEnvironment(),
			onStatus: status => send( { kind: "install-status", status }, [] )
		}
	);
	/*
	================
	pump

	Start waiting demand while an execution slot is free for its lane
	(foundation/assets/asset-slots.ts, the rule the main thread admits by).
	The oldest admissible waiter goes first, so an interface load passes
	stream loads queued behind a draining cancellation. Called when demand
	arrives and whenever an execution settles; a cancelled waiter is
	dropped (its demand already left with the acknowledgement).
	================
	*/
	function pump() {
		while ( !disposed && waiting.length ) {
			const index = waiting.findIndex( entry =>
				entry.controller.signal.aborted || assetSlotsFree( entry.request.lane, active.values() ) > 0
			);
			if ( index < 0 ) return;
			const next = waiting.splice( index, 1 )[0]!;
			if ( next.controller.signal.aborted ) continue;
			active.set( next.controller, next.request );
			void load( next.request, next.controller );
		}
	}
	/*
	================
	loadNavigation

	A navigation mesh with the files it names, read through the pack
	reader under one transaction budget.
	================
	*/
	async function loadNavigation( url: URL, bytes: Uint8Array, signal: AbortSignal ) {
		let size = bytes.byteLength;
		const product = await navigation.resolve( bytes, Number( url.hash.slice( 1 ) ), async path => {
			if ( !navigationPath( path ) ) throw new Error( "Invalid navigation asset path" );
			const data = await packs.read( new URL( path, url.origin ), NAVIGATION_FILE_BYTES, signal );
			size += data.byteLength;
			if ( size > NAVIGATION_TRANSACTION_BYTES ) throw new Error( "Navigation transaction budget" );
			return data;
		} );
		return product;
	}
	/*
	================
	releaseAnswer

	The live page (fetched no-cache): the entry bundle it names, and
	whether the live packs manifest moved (a data publish keeps the entry,
	so the bundle alone cannot see it, #3104). A compare that could not
	run is its own answer on the result (packsCheckFailed), never a
	silent "unchanged".
	================
	*/
	async function releaseAnswer( request: LoadRequest, url: URL, bytes: Uint8Array ): Promise<AssetWorkerMessage> {
		const html = new TextDecoder( "utf-8" ).decode( bytes );
		let packsChanged = false, packsCheckFailed = false;
		try {
			packsChanged = await packs.liveManifestChanged( url.origin );
		} catch {
			packsCheckFailed = true;
		}
		return {
			kind: "release",
			id: request.id,
			entry: pageEntryBundle( html, url.origin ),
			...(packsChanged ? { packsChanged: true } : {}),
			...(packsCheckFailed ? { packsCheckFailed: true } : {})
		};
	}
	/*
	================
	decode

	One load's primary bytes, decoded for its kind and delivered. live:
	the loader runs, the caller still wants it and the demand is still
	this execution's; open: the first two only.
	================
	*/
	async function decode(
		request: LoadRequest,
		controller: AbortController,
		url: URL,
		source: LoadSource,
		effectPath: string
	) {
		const signal = controller.signal;
		const live = () => !disposed && !signal.aborted && pending.get( request.id ) === controller;
		const open = () => !disposed && !signal.aborted;
		// Send, then retire: a send that throws (a failed transfer) leaves the
		// request pending, so the load's catch still answers it with an error.
		const deliver = ( message: AssetWorkerMessage, transfer: Transferable[] ) => {
			send( message, transfer );
			pending.delete( request.id );
		};
		const kind = request.decode;
		if ( kind === "world" || kind === "frontend-world" ) {
			return worldLoads.load( { request, url, source, signal, live, deliver } );
		}
		const bytes = source.bytes;
		if ( kind === "character" || kind === "effect" ) {
			return modelLoads.load( { request, url, bytes, effectPath, signal, open, deliver } );
		}
		if ( kind === "crest" || kind === "dds" || kind === "png" ) {
			return loadImage( { request, bytes, open, deliver } );
		}
		if ( kind === "navigation" ) {
			const product = await loadNavigation( url, bytes, signal );
			if ( live() ) deliver( { kind: "navigation", id: request.id, product }, [] );
			return;
		}
		if ( kind === "effects" ) {
			const catalog = modelLoads.effectCatalog( bytes );
			freeBytes( bytes );
			return deliver( { kind: "effects", id: request.id, catalog }, [] );
		}
		if ( kind === "glb" ) {
			const model = models.decode( bytes );
			return deliver( { kind: "model", id: request.id, model }, [ model.binary ] );
		}
		if ( kind === "release" ) return deliver( await releaseAnswer( request, url, bytes ), [] );
		deliver( { kind: "bytes", id: request.id, buffer: bytes.buffer }, [ bytes.buffer ] );
	}
	/*
	================
	fail

	A failed load's answer. A refusal past the primary bytes on a read no
	digest vouches for is a transport verdict (the body arrived cut or
	substituted), never a content verdict; AssetAbsentError keeps its own
	meaning either way (#2337). The live-page check is not a manifest
	file; its own 404 is no news.
	================
	*/
	function fail( request: LoadRequest, error: unknown, unverifiedRefusal: boolean ) {
		send( {
			kind: "error",
			id: request.id,
			error: String( error ),
			...(transientAssetFault( error ) || unverifiedRefusal ? { transient: true as const } : {}),
			...(error instanceof AssetAbsentError ? { absent: true as const } : {}),
			...(request.decode !== "release" && listedFileGone( error ) ? { stale: true as const } : {})
		}, [] );
	}
	/*
	================
	load

	Decode a bounded request and transfer resource ownership exactly once.
	================
	*/
	async function load( request: LoadRequest, controller: AbortController ) {
		const job = progress.begin( request.id );
		// Whether the primary bytes carry the pack reader's length-and-digest
		// guarantee. A decoder refusal means broken content only when they do;
		// on unverified bytes it means the body arrived wrong (#2337).
		let primaryVerified = true;
		try {
			const url = new URL( request.url );
			if ( ![ "http:", "https:" ].includes( url.protocol ) || url.username || url.password ) {
				throw new Error( "Invalid asset URL" );
			}
			primaryVerified = url.pathname.startsWith( "/assets/" );
			// An effect is named by its model address; its bytes are its own
			// published file (foundation/assets/effect-programs.ts).
			if ( request.decode === "effect" && !(url.pathname + "#").startsWith( EFFECT_PROGRAM_PREFIX ) ) {
				throw new Error( "Invalid effect program address" );
			}
			const effectPath = request.decode === "effect" ? decodeURIComponent( url.hash.slice( 1 ) ) : "";
			const primary = request.decode === "effect" ? new URL( effectProgramFile( effectPath ), url.origin ) : url;
			const source: LoadSource = {
				bytes: primaryVerified ?
					await packs.read( primary, request.limit, controller.signal ) :
					await download( url.href, request.limit, controller.signal )
			};
			progress.primaryDone( job );
			if ( !disposed && pending.get( request.id ) === controller ) {
				await decode( request, controller, url, source, effectPath );
			}
		} catch ( error ) {
			if ( !disposed && pending.get( request.id ) === controller ) {
				pending.delete( request.id );
				fail( request, error, !primaryVerified && job.primaryDone && !(error instanceof AssetAbsentError) );
			}
		} finally {
			progress.end( request.id );
			active.delete( controller );
			if ( active.size === 0 ) wakeIdleWaiters();
			if ( pending.get( request.id ) === controller ) pending.delete( request.id );
			// The execution slot frees only here. A cancelled execution was
			// already acknowledged when its cancel arrived and sends
			// nothing more; the freed slot admits the next waiting demand.
			pump();
		}
	}
	/*
	================
	cancel

	Drops one demand, waiting or executing. Acknowledged on receipt, not
	on settlement: an execution AbortSignal cannot stop (a native decode)
	may drain long past the caller's acknowledgement window, but it
	delivers nothing more for this id; its slot frees when it settles. A
	cancel read after its execution settled is acknowledged too: the
	result already crossed, and the caller's slot is freed by this
	message - dropping it strands the slot on a healthy worker (#2871).
	The caller ignores an acknowledgement for a job it no longer holds.
	================
	*/
	function cancel( id: number ) {
		const controller = pending.get( id );
		if ( controller ) {
			controller.abort();
			pending.delete( id );
			const queued = waiting.findIndex( entry => entry.request.id === id );
			if ( queued >= 0 ) waiting.splice( queued, 1 );
		}
		send( { kind: "released", id }, [] );
	}
	/*
	================
	setting

	Applies one of the page's settings messages; false for a load.
	================
	*/
	function setting( request: AssetRequest ) {
		if ( request.kind === "install" ) {
			installer.setWholeGame( request.wholeGame );
			installer.start( request.url );
		} else if ( request.kind === "whole-game-install" ) installer.setWholeGame( request.enabled );
		else if ( request.kind === "texture-variant" ) textureVariant( request.variant );
		else if ( request.kind === "hd-textures" ) packs.hdTextures( request.format );
		else if ( request.kind === "pack-mirror" ) mirror.set( request.origin );
		else return false;
		return true;
	}
	return {
		/*
		================
		receive

		Dispatch load, cancellation and installation messages to their owning state.
		================
		*/
		receive( request: AssetRequest ) {
			if ( disposed ) return;
			if ( request.kind === "cancel" ) return cancel( request.id );
			if ( setting( request ) || request.kind !== "load" ) return;
			if (
				pending.has( request.id ) || !Number.isSafeInteger( request.limit ) ||
				request.limit < 1 || request.limit > assetRequestBudget( request.decode )
			) {
				send( { kind: "error", id: request.id, error: "Asset request exceeds budget" }, [] );
				return;
			}
			const controller = new AbortController();
			pending.set( request.id, controller );
			waiting.push( { request, controller } );
			pump();
		},
		/*
		================
		dispose

		Abort requests and release decoder state before terminating the worker.
		================
		*/
		dispose() {
			if ( disposed ) return;
			disposed = true;
			progress.dispose();
			worldLoads.dispose();
			installer.dispose();
			wakeIdleWaiters();
			packs.dispose();
			for ( const controller of pending.values() ) controller.abort();
			pending.clear();
			waiting.length = 0;
		}
	};
}

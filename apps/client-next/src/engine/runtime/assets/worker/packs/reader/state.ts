/*
===========================================================================

state.ts - the pack reader's one state record and its shared checks

Every reader module (manifests, HD set, whole packs, members, reads)
works on this plain record; packs.ts creates one per asset worker from
the modules it owns and is the only owner other modules reach it
through. The small checks every module shares live here too: the
cancellation wait, the counted digest, and the once-per-pack note that a
pack is gone.

===========================================================================
*/

import { sha256Hex } from "@/engine/foundation/assets/sha256";
import type { HdTextureVariant, TextureVariant } from "@/engine/foundation/assets/texture-variants";
import type {
	PackBlockReader,
	PackBytes,
	PackDownload,
	PackEntry,
	PackIndex,
	PackIndexParser,
	PackStore,
	SharedBlockReads
} from "../internal/pack-contract";

// The refusal a read gives once its request or the reader has ended.
export const CANCELLED_MESSAGE = "Asset request cancelled";

/*
================
LoadedPack

A whole small pack in memory and where its member data starts.
================
*/
export type LoadedPack = { bytes: PackBytes; start: number; };

/*
================
Served

The entry a path is served from and the registry that owns it.
================
*/
export type Served = { registry: PackIndex; entry: PackEntry; };

/*
================
PacksDependencies

What packs.ts hands the reader: the download, the loader's activity and
release reports, and the modules it owns.
================
*/
export type PacksDependencies = {
	download: PackDownload;
	activity: ( path: string, event: "start" | "ready" | "end" ) => void;
	hdAvailability: ( available: boolean ) => void;
	packGone: ( packPath: string ) => void;
	liveManifestValidator: ( url: string ) => Promise<string | null>;
	persistent: PackStore;
	parser: PackIndexParser;
	blocks: PackBlockReader;
	shared: SharedBlockReads;
	locks: () => LockManager | null;
	lifetime: AbortController;
	// The identity a pack's preamble opens with (index/index.ts PACK_MAGIC).
	packMagic: string;
};

/*
================
HdState

The HD set (#2061), decided live (hdTextures): null is the native
default, under which nothing is ever fetched. index is the set's own
pack index, learned only once a format is chosen; the install controller
owns the download that follows the choice.
================
*/
export type HdState = {
	decision: HdTextureVariant | null;
	index: Promise<PackIndex | null> | null;
	install: AbortController | null;
	kicked: boolean;
};

/*
================
PacksState
================
*/
export type PacksState = PacksDependencies & {
	origin: string | null;
	index: Promise<PackIndex> | null;
	disposed: boolean;
	// Whole small packs in memory (LRU), their bytes, and their reads in flight.
	resident: Map<string, LoadedPack>;
	residentBytes: number;
	loading: Map<string, Promise<LoadedPack>>;
	// Packs the server answered 404 for: their members are read loose.
	unpacked: Set<string>;
	// Store writes still in flight, by origin and digest (members.ts).
	stores: Map<string, Promise<void>>;
	// Large packs' parsed headers: where their member data starts.
	headers: Map<string, Promise<number>>;
	counters: { storedBytes: number; decodedBytes: number; hashCalls: number; hashBytes: number; };
	// The texture variant this device is served, decided once (textureVariant).
	variant: Promise<TextureVariant | null>;
	hd: HdState;
	// The digest of the admitted packs manifest: this page's client-data
	// generation, compared against the live one by liveManifestChanged.
	// Kept as the hash's promise, so a compare that starts before the hash
	// lands waits for it instead of reading "unchanged".
	manifestDigest: Promise<string> | null;
	// The admitted manifest's HTTP validator (its ETag), observed on the
	// admission download: the cheap live compare (a HEAD, never the 15 MB
	// body again). Null when the server sent none; the digest then serves.
	manifestValidator: string | null;
	// Packs the server answered 404 for, reported once each: the manifest
	// this page holds names files a newer release replaced (#3104). Loose
	// recovery may still serve the member; the release news stands.
	gonePacks: Set<string>;
	// Called when the first manifest read names the origin: a decision made
	// before it starts its download then (packs.ts sets it).
	originKnown: () => void;
};

/*
================
createPacksState
================
*/
export function createPacksState( dependencies: PacksDependencies ): PacksState {
	return {
		download: dependencies.download,
		activity: dependencies.activity,
		hdAvailability: dependencies.hdAvailability,
		packGone: dependencies.packGone,
		liveManifestValidator: dependencies.liveManifestValidator,
		persistent: dependencies.persistent,
		parser: dependencies.parser,
		blocks: dependencies.blocks,
		shared: dependencies.shared,
		locks: dependencies.locks,
		lifetime: dependencies.lifetime,
		packMagic: dependencies.packMagic,
		origin: null,
		index: null,
		disposed: false,
		resident: new Map(),
		residentBytes: 0,
		loading: new Map(),
		unpacked: new Set(),
		stores: new Map(),
		headers: new Map(),
		counters: { storedBytes: 0, decodedBytes: 0, hashCalls: 0, hashBytes: 0 },
		variant: Promise.resolve( null ),
		hd: { decision: null, index: null, install: null, kicked: false },
		manifestDigest: null,
		manifestValidator: null,
		gonePacks: new Set(),
		originKnown: () => {}
	};
}

/*
================
untilCancelled

A shared wait (the manifest, a whole small pack, a large pack's header or
range block, the device's texture variant) seen from one request: it
rejects as soon as the request is cancelled, while the shared work goes on
for its other callers. A cancelled request's execution slot frees only
when the request settles (loader.ts), so a request parked on a slow
shared download held its slot - and the demand queued behind it - for the
whole download: "did not acknowledge cancelling /assets/effects/programs.json" (#2871).
================
*/
export function untilCancelled<T>( work: Promise<T>, signal: AbortSignal ): Promise<T> {
	if ( signal.aborted ) return Promise.reject( new Error( CANCELLED_MESSAGE ) );
	return new Promise<T>( ( resolve, reject ) => {
		const cancel = () => reject( new Error( CANCELLED_MESSAGE ) );
		signal.addEventListener( "abort", cancel, { once: true } );
		work.then(
			value => {
				signal.removeEventListener( "abort", cancel );
				resolve( value );
			},
			error => {
				signal.removeEventListener( "abort", cancel );
				reject( error );
			}
		);
	} );
}

/*
================
assertLive

Refuses a read whose request was cancelled or whose reader is disposed.
================
*/
export function assertLive( state: PacksState, signal: AbortSignal ) {
	if ( state.disposed || signal.aborted ) throw Error( CANCELLED_MESSAGE );
}

/*
================
sha

A member's or pack's digest, counted in the reader's hash stats.
================
*/
export async function sha( state: PacksState, bytes: PackBytes ) {
	state.counters.hashCalls++;
	state.counters.hashBytes += bytes.length;
	return sha256Hex( bytes );
}

/*
================
notePackGone

Reports a pack the server answered 404 for, once.
================
*/
export function notePackGone( state: PacksState, packPath: string ) {
	if ( state.gonePacks.has( packPath ) ) return;
	state.gonePacks.add( packPath );
	state.packGone( packPath );
}

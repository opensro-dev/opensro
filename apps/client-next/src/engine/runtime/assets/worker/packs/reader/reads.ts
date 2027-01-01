/*
===========================================================================

reads.ts - one verified asset read, and the silent install of one file

Every asset the client loads is resolved here through the pack index,
then read from the persistent store, a resident small pack, a large
pack's member or a loose file, in that order, and checked against the
manifest's length and SHA-256 before anyone sees it. install() is the
background half: it makes a file local without delivering it, silently,
so the installer never shows on a loading screen.

===========================================================================
*/

import { freeBytes } from "@/engine/foundation/binary/free-bytes";
import { assetFailure } from "@/engine/foundation/assets/asset-recovery";
import { gunzipBytes, gzipSize } from "@/engine/foundation/assets/read-bytes";
import { textureVariantPath } from "@/engine/foundation/assets/texture-variants";
import type { PackBytes, PackEntry, PackIndex } from "../internal/pack-contract";
import { hdServed } from "./hd-set";
import { manifest } from "./manifests";
import { member } from "./members";
import {
	assertLive,
	CANCELLED_MESSAGE,
	notePackGone,
	type PacksState,
	type Served,
	sha,
	untilCancelled
} from "./state";
import { residentMember, SMALL_PACK_BYTES } from "./whole-packs";

const TEXTURE_SUFFIX = ".texture";
const JSON_SUFFIX = ".json";
// A JSON file published gzip-primary is indexed under this suffix.
const GZIP_SUFFIX = ".gz";
const HTTP_NOT_FOUND = 404;

/*
================
AssetAbsentError

The published manifest has no entry for the path: no retry can find it in
this release. Consumers whose native counterpart falls back on a failed
load (the slot icons' icon_default) read this apart from transient faults.
================
*/
export class AssetAbsentError extends Error {
	constructor( pathname: string ) {
		super( `Asset absent from published manifest: ${pathname}` );
		this.name = "AssetAbsentError";
	}
}

/*
================
ReadTarget

The entry a read is served from, the registry that owns it (the HD
set's own for an HD member, whose pack the default index does not
hold), and whether it is a gzip-primary JSON file read through its .gz.
================
*/
type ReadTarget = { entry: PackEntry; owner: PackIndex; gzip: boolean; };

/*
================
SourceBytes

A read's bytes and where they came from: the persistent store (already
checked), a large pack's member (checked and queued), or neither.
================
*/
type SourceBytes = { bytes: PackBytes; saved: boolean; checked: boolean; };

/*
================
readVerified

One verified asset read. report publishes loading activity; the
background installer reads silently so it never shows on a loading
screen.
================
*/
export async function readVerified(
	state: PacksState,
	url: URL,
	limit: number,
	signal: AbortSignal,
	report: boolean
): Promise<PackBytes> {
	if ( state.disposed || signal.aborted ) throw new Error( CANCELLED_MESSAGE );
	if ( report ) state.activity( url.pathname, "start" );
	try {
		const result = await verifiedBytes( state, url, limit, signal );
		if ( report ) state.activity( url.pathname, "ready" );
		return result;
	} finally {
		if ( report ) state.activity( url.pathname, "end" );
	}
}

/*
================
verifiedBytes
================
*/
async function verifiedBytes( state: PacksState, url: URL, limit: number, signal: AbortSignal ) {
	const target = await readTarget( state, url, signal );
	const entry = target.entry;
	if ( entry.length > limit ) throw new Error( "Asset exceeds byte budget" );
	if ( signal.aborted ) throw new Error( CANCELLED_MESSAGE );
	const { bytes, saved, checked } = await sourceBytes( state, url.origin, target, signal );
	// A short or substituted body again: wrong bytes, marked transient
	// like the pack digest (#2337).
	if ( bytes.length !== entry.length ) throw assetFailure( "Asset length disagrees with manifest", true );
	const fetched = !saved && !checked;
	if ( fetched && await sha( state, bytes ) !== entry.sha256 ) throw assetFailure( "Asset SHA-256 mismatch", true );
	// Persist before honouring a cancellation: these bytes are paid for.
	if ( fetched && !state.disposed && !state.resident.has( entry.packPath ) ) {
		state.persistent.enqueue( url.origin, entry.sha256, bytes );
	}
	assertLive( state, signal );
	const result = target.gzip ? await gunzipBytes( bytes, limit, gzipSize( bytes ) ) : bytes;
	// The store queued its own copy.
	if ( result !== bytes ) freeBytes( bytes );
	assertLive( state, signal );
	return result;
}

/*
================
readTarget

The entry a URL is served from. Manifest paths are filenames; a URL
pathname preserves percent escapes.
================
*/
async function readTarget( state: PacksState, url: URL, signal: AbortSignal ): Promise<ReadTarget> {
	const registry = await untilCancelled( manifest( state, url.origin ), signal );
	const pathname = decodeURIComponent( url.pathname ).toLowerCase();
	const served = await untilCancelled( servedEntry( state, url.origin, registry, pathname ), signal );
	if ( served ) return { entry: served.entry, owner: served.registry, gzip: false };
	const gzipped = pathname.endsWith( JSON_SUFFIX ) ? registry.assets.get( pathname + GZIP_SUFFIX ) : undefined;
	if ( !gzipped ) throw new AssetAbsentError( url.pathname );
	return { entry: gzipped, owner: registry, gzip: true };
}

/*
================
sourceBytes

The read's bytes: persistent store, resident pack, loose file (a pack
known gone), or the pack. Loose deployments have no containers. A
verified member surviving refresh can satisfy demand directly without
probing a known-absent pack again.
================
*/
async function sourceBytes(
	state: PacksState,
	base: string,
	target: ReadTarget,
	signal: AbortSignal
): Promise<SourceBytes> {
	const { entry, owner } = target;
	const resident = state.resident.has( entry.packPath );
	const saved = resident ? null : await savedMember( state, base, entry, signal );
	if ( saved ) return { bytes: saved, saved: true, checked: false };
	if ( state.resident.has( entry.packPath ) ) {
		const bytes = await residentMember( state, base, owner.packs.get( entry.packPath )!, entry, signal );
		return { bytes, saved: false, checked: false };
	}
	if ( state.unpacked.has( entry.packPath ) ) {
		return { bytes: await loose( state, base, entry, signal ), saved: false, checked: false };
	}
	return packedOrLoose( state, base, target, signal );
}

/*
================
savedMember

The entry's bytes from the persistent store when they still check, else
null (a stored copy that does not is removed).
================
*/
async function savedMember( state: PacksState, base: string, entry: PackEntry, signal: AbortSignal ) {
	const saved = await state.persistent.read( base, entry.sha256, entry.length, signal );
	if ( !saved ) return null;
	if ( await sha( state, saved ) === entry.sha256 ) return saved;
	void state.persistent.remove( base, entry.sha256 );
	return null;
}

/*
================
packedOrLoose

The entry from its pack, or loose when the server answers 404 for the
pack. The installed authority supports loose and compact delivery. A
missing container does not remove the manifest's per-file integrity
contract. Never recover from corruption, cancellation or a different
HTTP error.
================
*/
async function packedOrLoose(
	state: PacksState,
	base: string,
	target: ReadTarget,
	signal: AbortSignal
): Promise<SourceBytes> {
	try {
		return await packedBytes( state, base, target, signal );
	} catch ( error ) {
		if ( !(error instanceof Error) || !("status" in error) || error.status !== HTTP_NOT_FOUND ) throw error;
		notePackGone( state, target.entry.packPath );
		state.unpacked.add( target.entry.packPath );
		return { bytes: await loose( state, base, target.entry, signal ), saved: false, checked: false };
	}
}

/*
================
packedBytes

A large pack's member arrives checked and queued (members.ts); a small
pack is read whole.
================
*/
async function packedBytes(
	state: PacksState,
	base: string,
	target: ReadTarget,
	signal: AbortSignal
): Promise<SourceBytes> {
	const descriptor = target.owner.packs.get( target.entry.packPath )!;
	if ( descriptor.bytes > SMALL_PACK_BYTES ) {
		return { bytes: await member( state, base, descriptor, target.entry, signal ), saved: false, checked: true };
	}
	return {
		bytes: await residentMember( state, base, descriptor, target.entry, signal ),
		saved: false,
		checked: false
	};
}

/*
================
loose

The entry's own published file, outside any pack.
================
*/
function loose( state: PacksState, base: string, entry: PackEntry, signal: AbortSignal ) {
	return state.download( base + entry.publicPath, entry.length, signal );
}

/*
================
servedEntry

The manifest entry a path is served from, and the registry that owns
it: with the HD row on, an HD member of the set's own index, ahead of
a native texture's published variant when this device is served one
and the build made it (texture-variants.ts), else the path's own
entry. The retail texture is the fallback at every step: a path the
HD set does not hold serves its original, and no read waits for the
HD decision - it only upgrades what the decision already names.
================
*/
async function servedEntry(
	state: PacksState,
	base: string,
	registry: PackIndex,
	pathname: string
): Promise<Served | undefined> {
	const texture = pathname.endsWith( TEXTURE_SUFFIX );
	const hd = texture ? await hdServed( state, base, pathname ) : undefined;
	if ( hd ) return hd;
	const served = texture ? await state.variant : null;
	const variantPath = served ? textureVariantPath( pathname, served ) : null;
	const entry = (variantPath && registry.assets.get( variantPath )) || registry.assets.get( pathname );
	return entry ? { registry, entry } : undefined;
}

/*
================
installed

True when a read of this entry would be served from the persistent store:
its own verified bytes, or, for a small pack read whole, the pack's. null
when the store cannot answer.
================
*/
async function installed(
	state: PacksState,
	base: string,
	served: Served,
	signal: AbortSignal
): Promise<boolean | null> {
	const own = await state.persistent.has( base, served.entry.sha256, signal );
	if ( own !== false ) return own;
	const descriptor = served.registry.packs.get( served.entry.packPath );
	if ( !descriptor || descriptor.bytes > SMALL_PACK_BYTES ) return false;
	return state.persistent.has( base, descriptor.sha256, signal );
}

/*
================
install

Makes one published file local without delivering it: skipped when it is
already persisted, otherwise read silently and written through before
returning, so the persistence queue never drops it. Returns whether bytes
were fetched. An unanswerable store (suspended, saturated) skips the
file: a fetch could not be stored, and its first play fetches it on
demand anyway. A spare file is answered "full" before it is fetched
when only another file's place could hold it.
================
*/
export async function install(
	state: PacksState,
	url: URL,
	signal: AbortSignal,
	{ report = false, spare = false }: { report?: boolean; spare?: boolean; } = {}
): Promise<boolean | "full"> {
	if ( state.disposed || signal.aborted ) return false;
	const registry = await untilCancelled( manifest( state, url.origin ), signal );
	const pathname = decodeURIComponent( url.pathname ).toLowerCase();
	const served = await untilCancelled( servedEntry( state, url.origin, registry, pathname ), signal );
	if ( !served || await installed( state, url.origin, served, signal ) !== false ) return false;
	if ( spare && !state.persistent.hasSpareRoom( served.entry.length ) ) return "full";
	freeBytes( await readVerified( state, url, served.entry.length, signal, report ) );
	await state.persistent.flush();
	return true;
}

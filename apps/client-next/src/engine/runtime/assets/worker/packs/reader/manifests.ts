/*
===========================================================================

manifests.ts - the pack index this page admitted, and what it names

The packs manifest is read once per origin and shared: in-flight work and
a successful admission are kept, a failure never is. Admission tells the
persistent store which entries are startup entries and the size of every
digest the index names. The admitted copy is later compared against the
live one (liveManifestChanged) to see a data publish the page itself
cannot.

===========================================================================
*/

import { receivedJson } from "@/engine/foundation/assets/received-file";
import { sha256Hex } from "@/engine/foundation/assets/sha256";
import type { PackBytes, PackIndex } from "../internal/pack-contract";
import type { PacksState } from "./state";

// The largest pack index (assets/packs/manifest.json, hd/packs/manifest.json)
// the client reads. The build refuses a bigger index against the same value
// (ASSET_PACK_INDEX_MAX_BYTES, scripts/build/shared/packFormat.mjs). The old
// 16 MiB read cap failed every asset once the Alexandria variant's index
// reached 17.5 MB, while the build saw nothing wrong.
export const PACK_INDEX_LIMIT_BYTES = 64 << 20;
const PACKS_MANIFEST_PATH = "/assets/packs/manifest.json";
// The pack group load the store never evicts.
const STARTUP_LOAD = "startup";
// A world animation manifest is published gzip-primary; its read path is
// the raw name.
const GZIP_SUFFIX = /\.gz$/;

/*
================
storedSizes

The persistent store's size for every digest an index names: a pack is
stored whole at its bytes, a member at its decoded length.
================
*/
export function* storedSizes( index: PackIndex ) {
	for ( const pack of index.packs.values() ) yield [ pack.sha256, pack.bytes ] as const;
	for ( const entry of index.assets.values() ) yield [ entry.sha256, entry.length ] as const;
}

/*
================
parseIndex

A downloaded pack index, freed once parsed and checked under its root.
================
*/
export function parseIndex( state: PacksState, bytes: PackBytes, root?: string ): PackIndex {
	return state.parser.manifest( receivedJson( bytes ), root );
}

/*
================
manifest

The origin's admitted pack index. The first call names the origin; an
origin change during the session is refused.
================
*/
export function manifest( state: PacksState, base: string ): Promise<PackIndex> {
	if ( state.origin !== null && state.origin !== base ) throw new Error( "Asset origin changed during session" );
	state.origin = base;
	// A decision made before the origin was known starts its download
	// here, the first moment it can.
	state.originKnown();
	if ( state.index ) return state.index;
	const operation = state.download(
		base + PACKS_MANIFEST_PATH,
		PACK_INDEX_LIMIT_BYTES,
		state.lifetime.signal,
		undefined,
		validator => {
			state.manifestValidator = validator;
		}
	).then( bytes => admitted( state, base, bytes ) );
	state.index = operation;
	// Share in-flight work and successful admission, never cache a failure.
	void operation.catch( () => {
		if ( state.index === operation ) state.index = null;
	} );
	return operation;
}

/*
================
admitted

The downloaded manifest admitted: its generation digest started, its HD
certification told, its startup entries and sizes given to the store.
================
*/
function admitted( state: PacksState, base: string, bytes: PackBytes ): PackIndex {
	// The generation digest trails admission; a release check that beats
	// it waits on this promise (liveManifestChanged).
	state.manifestDigest = sha256Hex( bytes );
	const index = parseIndex( state, bytes );
	// The published build's HD certification (#2800), told once with the
	// index that carries it.
	state.hdAvailability( index.hd );
	// The startup packs and their members are what eviction keeps.
	state.persistent.setStartup( base, startupDigests( index ) );
	state.persistent.addSizes( base, storedSizes( index ) );
	return index;
}

/*
================
startupDigests

The digests of the startup packs and their members.
================
*/
function startupDigests( index: PackIndex ) {
	return [ ...index.packs.values() ].filter( pack => pack.load === STARTUP_LOAD ).flatMap( pack => [
		pack.sha256,
		...pack.entries.map( entry => entry.sha256 )
	] );
}

/*
================
liveManifestChanged

Whether the live packs manifest differs from the one this page
admitted: the client-data generation moved (a data publish keeps
the same entry bundle, so the page check alone cannot see it).
The admitted copy's HTTP validator answers first - one HEAD
against the live manifest, never the 15 MB body per check - and
only a server that sent no validator falls back to downloading
and hashing it. False while no manifest has been admitted. A
failed compare throws: the caller must hear that the check did
not run, never read silence as "unchanged".
================
*/
export async function liveManifestChanged( state: PacksState, base: string ): Promise<boolean> {
	const url = base + PACKS_MANIFEST_PATH;
	if ( state.manifestValidator !== null ) {
		const live = await state.liveManifestValidator( url );
		if ( live !== null ) return live !== state.manifestValidator;
	}
	if ( state.manifestDigest === null ) return false;
	const bytes = await state.download( url, PACK_INDEX_LIMIT_BYTES, state.lifetime.signal );
	return await sha256Hex( bytes ) !== await state.manifestDigest;
}

/*
================
worldAnimationManifests

The world animation manifests the given animation sources name, in
publication order, by their read paths. An index whose manifests carry
no sources names them all.
================
*/
export async function worldAnimationManifests(
	state: PacksState,
	base: string,
	sources: ReadonlySet<string | undefined>
) {
	const registry = await manifest( state, base );
	const animations = registry.animations;
	const paths = animations ?
		[
			...new Set( [ ...sources ].flatMap( source => source ? animations.get( source.toLowerCase() ) ?? [] : [] ) )
		] :
		registry.animationManifests;
	paths.sort( ( a, b ) => registry.animationOrder.get( a )! - registry.animationOrder.get( b )! );
	return paths.map( path => path.replace( GZIP_SUFFIX, "" ) );
}

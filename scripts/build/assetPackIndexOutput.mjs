/*
===========================================================================

assetPackIndexOutput.mjs - the pack index's baseline, guard and write

The index a build lays its packs out against (layoutBaseline), the guard
that a release never silently drops a path its baseline published
(assertNoBaselineLoss), the HD channel's stamp, the index's write
(published atomically, skipped when only its timestamp would change), and
the soft-archive of every output it no longer references.

===========================================================================
*/
import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { listFiles } from "../lib/fsUtils.mjs";
import { setting } from "../lib/buildSettings.mjs";
import { archiveGeneratedArtifact } from "./artifacts/generatedArtifactArchive.mjs";
import { indexedPaths } from "./assetPackAliases.mjs";
import { livePackFiles } from "./assetPackLiveSet.mjs";
import { publishBytesAtomically } from "./shared/atomicPublish.mjs";
import { readJsonOrUndefined } from "./shared/jsonOut.mjs";
import { assertPackIndexFits } from "./shared/packFormat.mjs";
import { currentClaims, isClaimed } from "./shared/publicationLedger.mjs";
import { compareText } from "./shared/textOrder.mjs";

// The live pack index a release lays its packs out against (build-settings.json).
const PACK_BASELINE_ENV = "SRO_ASSET_PACK_BASELINE";
const INDEX_FORMAT = "sro-asset-pack-index";
// The index that serves /assets: the one the HD stamp and the baseline belong to.
const MAIN_PACK_ROOT = "/assets";
// Lost paths named in the build's failure; every one is logged above it.
const LOSSES_NAMED = 8;
// Nested files under an output root that are pack artifacts (a slot's packs).
const NESTED_PACK_ARTIFACT = /\.bin(?:\.zst)?$/iu;

/*
================
isMainIndex

Whether an output root is the main index's packs folder.
================
*/
export function isMainIndex( root, outputRoot ) {
	return path.resolve( outputRoot ) === path.resolve( root, "assets", "packs" );
}

/*
================
layoutBaseline

The index the pack layout stays stable against (assetPackLayout.mjs): for
the main index, options.baselineIndexPath or SRO_ASSET_PACK_BASELINE (a
release passes the live publication, so unchanged packs keep the URLs
players have cached); otherwise the previous local index. A named baseline
that cannot be read stops the build: silently repacking everything would
re-ship the whole data set. named says a baseline was named (the previous
local index is a layout aid, never a publication to answer to).
================
*/
export async function layoutBaseline( options, root, outputRoot, indexPath ) {
	const named = options.baselineIndexPath ??
		(isMainIndex( root, outputRoot ) ? setting( PACK_BASELINE_ENV ) : undefined);
	if ( !named ) return { index: await readJsonOrUndefined( indexPath ), named: false };
	const baseline = await readJsonOrUndefined( path.resolve( named ) );
	if ( baseline?.format !== INDEX_FORMAT || !Array.isArray( baseline.groups ) ) {
		throw new Error( `Asset pack layout baseline is not a pack index: ${named}` );
	}
	return { index: baseline, named: true };
}

/*
================
unretiredBaselineLosses

The baseline index's paths this index no longer publishes although a
build owner still claims them: silent losses, as opposed to retirements
(a path no owner claims is gone on purpose). publishedPaths and
claimedPaths are injected, so the rule is tested without a tree; a path
still ships when the index carries it or its packed sidecar form.
================
*/
/** @param {{ assets?: { path: string }[] } | undefined} baselineIndex @param {Iterable<string>} publishedPaths @param {Set<string>} claimedPaths */
export function unretiredBaselineLosses( baselineIndex, publishedPaths, claimedPaths ) {
	if ( !Array.isArray( baselineIndex?.assets ) ) return [];
	const published = new Set( [ ...publishedPaths ].map( publicPath => publicPath.toLowerCase() ) );
	const losses = [];
	for ( const publicPath of indexedPaths( baselineIndex ) ) {
		if ( isClaimed( publicPath, published ) ) continue;
		if ( !isClaimed( publicPath, claimedPaths ) ) continue;
		losses.push( publicPath );
	}
	return losses.sort( ( left, right ) => compareText( left, right ) );
}

/*
================
assertNoBaselineLoss

A named baseline is the last publication players hold: the main index
may not lose one of its paths that a build owner still claims, or the
release ships a manifest thinner than the one it replaces and nobody is
told (2026-11-10). A path no owner claims any more was retired and may go.
================
*/
export async function assertNoBaselineLoss( baseline, index ) {
	const losses = unretiredBaselineLosses( baseline, indexedPaths( index ), await currentClaims() );
	if ( losses.length === 0 ) return;
	for ( const lost of losses ) console.warn( `[asset-packs] baseline path lost: ${lost}` );
	throw new Error(
		`Asset pack index lost ${losses.length} path(s) the baseline published and no build owner retired ` +
			"(restore them, or retire them in the owner's publication record; every lost path is listed above): " +
			losses.slice( 0, LOSSES_NAMED ).join( ", " )
	);
}

/*
================
stampHd

The build/server contract for the HD channel (#2800): the main index
certifies that this published tree carries the HD set's own index, so the
client can list the Experimental row without ever fetching /hd. The stamp
names no HD byte and follows what this build published (#2812): the full
build passes its own HD step's outcome as hdPublished, so a first HD build
stamps and a build that skipped the set never does - a stale hd/ tree on
disk certifies nothing. Callers that run no HD step (the standalone
repack) leave it unset, and the tree's already-published HD index
certifies as before.
================
*/
export async function stampHd( index, root, packRoot, hdPublished ) {
	const published = hdPublished ??
		Boolean( await stat( path.join( root, "hd", "packs", "manifest.json" ) ).catch( () => null ) );
	if ( packRoot === MAIN_PACK_ROOT && published ) index.hd = true;
}

/*
================
writeIndex

Publishes the index, minified. Reuses the previous timestamp when nothing
else changed: the written bytes then stay identical, the write is skipped,
and every downstream mtime cache (the web manifest's hashing) holds
across no-op rebuilds.
================
*/
export async function writeIndex( indexPath, index, previousIndex ) {
	if ( previousIndex?.generatedAt ) {
		const candidate = Buffer.from( JSON.stringify( { ...index, generatedAt: previousIndex.generatedAt } ), "utf8" );
		const existing = await readFile( indexPath ).catch( () => undefined );
		if ( existing && existing.equals( candidate ) ) {
			index.generatedAt = previousIndex.generatedAt;
			return;
		}
	}
	await publishIndex( indexPath, Buffer.from( JSON.stringify( index ), "utf8" ) );
}

/*
================
publishIndex

Publish the pack index: write-then-rename, so the previous manifest stays live until the
rename lands and an interrupted run cannot leave packs without an index.

On Windows, rename() over an existing file fails with EPERM while ANY other process holds
the destination open without delete sharing - and manifest.json always has readers here
(dev servers, the Go gateway, the pack integrity check, other agents' test runs), plus
antivirus briefly pins the freshly written .tmp. Losing a multi-minute build to a read
lock on its very last step is the worst outcome, so this retries with backoff and, if the
file stays pinned, falls back to writing the destination in place. The fallback gives up
crash-atomicity for that one write; a torn read by a concurrent reader was already
possible with rename-over on the readers that hit this path.
================
*/
async function publishIndex( indexPath, bytes ) {
	assertPackIndexFits( bytes, indexPath );
	await publishBytesAtomically( indexPath, bytes, { logLabel: "asset-packs" } );
}

/*
================
archiveStaleOutputs

Soft-archive files under the output root that the freshly published
index does not reference: its own direct outputs, and nested pack
artifacts. The live set includes the index's precompressed sidecars;
deleting them forced a pointless recompression of the manifest every
build.
================
*/
export async function archiveStaleOutputs( publicRoot, outputRoot, index, indexPath, packRoot = MAIN_PACK_ROOT ) {
	const keep = livePackFiles( publicRoot, indexPath, index, packRoot );
	const stale = (await listFiles( outputRoot )).filter( ( filename ) =>
		!keep.has( path.resolve( filename ).toLowerCase() ) && ownedOutput( outputRoot, filename )
	);
	for ( const filename of stale ) {
		await archiveGeneratedArtifact( filename, { scopeRoot: publicRoot, reason: "superseded-asset-pack-output" } );
	}
}

/*
================
ownedOutput

A file directly in the output root, or a pack artifact below it.
================
*/
function ownedOutput( outputRoot, filename ) {
	const directOutput = !path.relative( outputRoot, filename ).includes( path.sep );
	return directOutput || NESTED_PACK_ARTIFACT.test( filename );
}

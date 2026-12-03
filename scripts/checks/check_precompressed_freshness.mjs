/*
===========================================================================

check_precompressed_freshness.mjs - the retired sidecar form stays retired

A published .json used to carry a precompressed copy beside it (.json.gz,
.br, .zst) and the packs, the dev server and one stale-manifest incident
(2026-07-24: assets/anim/manifest.json's sidecars sat sixteen days behind
it, serving a manifest with no pick clip to every browser) all taught the
same lesson: two loose forms of one asset WILL drift. So the sidecar form
is retired (#5005): the packs derive each .json.gz member from the raw
file (shared/jsonMemberGzip.mjs), the dev middleware gzips on the fly,
and a build sweep (precompressedSidecars.mjs retireUnownedSidecars)
removes the copies still on disk.

This gate is the form's tombstone: a .json.gz (or .br/.zst) beside an
existing non-gzip-primary base, or a .json.gz with no base at all outside
the gzip-primary roots, fails. Gzip-primary world bundles
(world/constants.mjs isGzipPrimaryJson) are the one legitimate loose
.json.gz: their builder owns that form and no raw file exists beside it.

Run:      pnpm task check:precompressed
Repair:   delete the file (or run any asset build; the sweep retires it)

===========================================================================
*/
import { CLIENT_PUBLIC_ROOT } from "../lib/generatedRoot.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PRECOMPRESSED_ASSET_SUFFIXES } from "../build/shared/compressionUtils.mjs";
import { isGzipPrimaryJson } from "../build/world/constants.mjs";
import { listFilesUnder, statFilesByPath } from "../build/webManifest.mjs";

const scriptDir = path.dirname( fileURLToPath( import.meta.url ) );
const rebuildRoot = path.resolve( scriptDir, "..", ".." );
const publicRoot = CLIENT_PUBLIC_ROOT;

const GZIP_SUFFIX = ".gz";

// The retired-sidecar rule itself, as a pure function over an already-collected stat map, so
// the standalone CLI below and the default-suite gate in
// scripts/test/assets/generatedAssetMembership.test.mjs share one definition instead of two
// copies that can drift. Callers supply the stats because collecting them is the expensive part
// and the test already has a sweep of the same tree in hand. filePaths are absolute; root is
// the public root they live under (the gzip-primary rule speaks public paths).
export function evaluateRetiredSidecars( filePaths, statsByPath, root = publicRoot ) {
	const retired = [];
	const orphans = [];
	let scanned = 0;

	for ( const filePath of filePaths ) {
		const suffix = PRECOMPRESSED_ASSET_SUFFIXES.find( ( candidate ) => filePath.endsWith( candidate ) );
		if ( !suffix ) continue;
		scanned += 1;

		const assetPath = filePath.slice( 0, -suffix.length );
		if ( suffix === GZIP_SUFFIX && assetPath.endsWith( ".json" ) ) {
			const publicPath = "/" + path.relative( root, assetPath ).replaceAll( "\\", "/" );
			if ( isGzipPrimaryJson( publicPath ) ) continue;
		}

		if ( statsByPath.get( path.resolve( assetPath ) ) ) retired.push( filePath );
		else orphans.push( filePath );
	}

	return { scanned, retired, orphans };
}

/**
 * The only paths whose existence this comparison reads: each sidecar and the asset it shadows.
 */
export function retiredSidecarStatTargets( filePaths ) {
	const targets = new Set();
	for ( const filePath of filePaths ) {
		const suffix = PRECOMPRESSED_ASSET_SUFFIXES.find( ( candidate ) => filePath.endsWith( candidate ) );
		if ( !suffix ) continue;
		targets.add( filePath );
		targets.add( filePath.slice( 0, -suffix.length ) );
	}
	return [ ...targets ];
}

export async function findRetiredSidecars( root = publicRoot ) {
	const filePaths = await listFilesUnder( root );
	const statsByPath = await statFilesByPath( retiredSidecarStatTargets( filePaths ) );
	return evaluateRetiredSidecars( filePaths, statsByPath, root );
}

/*
================
main

Reports retired sidecars still on disk; there is no --fix, because the
repair is deletion (a build sweep already does it).
================
*/
export async function main() {
	const { scanned, retired, orphans } = await findRetiredSidecars();
	console.log( `scanned ${scanned} precompressed-suffix file(s) under .generated/client-public` );

	for ( const filePath of retired ) {
		console.log(
			`RETIRED ${
				path.relative( publicRoot, filePath ).replaceAll( "\\", "/" )
			} - a sidecar beside its asset; the asset's raw file is the only published form`
		);
	}
	for ( const orphan of orphans ) {
		console.log(
			`ORPHAN ${
				path.relative( publicRoot, orphan ).replaceAll( "\\", "/" )
			} - no asset behind it and not a gzip-primary bundle`
		);
	}

	if ( retired.length === 0 && orphans.length === 0 ) {
		console.log( "== precompressed sidecar retirement: PASS ==" );
		process.exit( 0 );
	}
	console.log(
		`\n== precompressed sidecar retirement: FAIL == ${retired.length} retired, ${orphans.length} orphan.\n` +
			"The loose sidecar form is retired (#5005): packs derive .json.gz members from the raw\n" +
			".json and the dev middleware gzips on the fly. Delete these copies (any asset build's\n" +
			"sweep retires them too)."
	);
	process.exit( 1 );
}

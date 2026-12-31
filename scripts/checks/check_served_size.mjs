/*
===========================================================================

check_served_size.mjs - the published packs stay under 80% of the original

Measures the packs exactly as the host serves them (servedSize.mjs): each
manifest pack must exist on disk at its recorded size, and the total must
stay under the ceiling. Prints the published size, the startup groups' share,
the bytes of the files each kind of device selects, and every group, largest
first, so a size regression names its owner. Only the published size is held to the
ceiling; the rest is for whoever decides about it (#6782).

--manifest=FILE judges a saved manifest instead, such as a release's
(https://<origin>/assets/packs/manifest.json). Its packs are not on this disk,
so only their recorded sizes are read.

===========================================================================
*/
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

import { SERVED_CEILING_BYTES, ORIGINAL_PK2_BYTES, deviceReach, servedSize } from "../build/shared/servedSize.mjs";
import { publicAssetsRoot } from "../build/world/paths.mjs";

const { values: options } = parseArgs( { options: { manifest: { type: "string" } } } );
const manifestPath = options.manifest ?? path.join( publicAssetsRoot, "packs", "manifest.json" );
const manifest = JSON.parse( await readFile( manifestPath, "utf8" ) );
if ( !options.manifest ) await checkPacksOnDisk();

const size = servedSize( manifest );
console.log(
	`Published packs: ${formatBytes( size.total )} (${percentOfOriginal( size.total )} of the original PK2s)`
);
console.log( `Groups labelled startup: ${formatBytes( size.startup )}` );
console.log( "Files a kind of device selects, one format of each texture:" );
for ( const device of deviceReach( manifest ) ) {
	console.log(
		`  ${device.name.padEnd( 20 )} ${(device.variant ?? "original").padEnd( 8 )} ${
			formatBytes( device.bytes ).padStart( 10 )
		}`
	);
}
console.log( "Published packs by group:" );
for ( const group of [ ...size.groups ].sort( ( a, b ) => b.bytes - a.bytes ) ) {
	console.log(
		`  ${group.name.padEnd( 20 )} ${group.load.padEnd( 8 )} ${formatBytes( group.bytes ).padStart( 10 )}`
	);
}
if ( size.total > SERVED_CEILING_BYTES ) {
	fail( `Published packs ${formatBytes( size.total )} exceed the ceiling ${formatBytes( SERVED_CEILING_BYTES )}` );
}

/*
================
checkPacksOnDisk

Every pack the local manifest names exists at its recorded size.
================
*/
async function checkPacksOnDisk() {
	for ( const pack of (manifest.groups ?? []).flatMap( group => group.packs ?? [] ) ) {
		const packStats = await stat( path.join( publicAssetsRoot, "..", pack.path ) ).catch( () => undefined );
		if ( !packStats?.isFile() || packStats.size !== pack.bytes ) {
			fail( `Pack ${pack.path} is missing or not ${pack.bytes} bytes on disk` );
		}
	}
}

/*
================
percentOfOriginal
================
*/
function percentOfOriginal( bytes ) {
	return ((bytes / ORIGINAL_PK2_BYTES) * 100).toFixed( 1 ) + "%";
}

/*
================
formatBytes
================
*/
function formatBytes( bytes ) {
	return (bytes / 1024 / 1024).toFixed( 1 ) + " MiB";
}

/*
================
fail
================
*/
function fail( message ) {
	console.error( message );
	process.exit( 1 );
}

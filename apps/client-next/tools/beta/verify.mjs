/*
===========================================================================

verify.mjs - prove a beta package, its archive, and what an origin serves

A package is checked against its manifest (policy.mjs); an archive against
the package (archive.mjs). Given an origin, the served release must refuse
every development and source route and every source map, and serve the
application files and the pack manifest byte for byte.

===========================================================================
*/

import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyArchive } from "./archive.mjs";
import { sha, verifyDirectory } from "./policy.mjs";

// Routes a release must never serve: dev server internals, source, secrets.
export const forbiddenRoutes = [
	"/src/bootstrap.ts",
	"/@fs/etc/passwd",
	"/@vite/client",
	"/@id/test",
	"/.env",
	"/.git/config",
	"/private/source.json",
	"/release-sources.json",
	"/execution-map.json",
	"/__client-next-dev-session",
	"/api/development/passive-critical-fixture"
];
const FETCH_TIMEOUT_MS = 30000;
const REFUSED_STATUSES = [ 403, 404 ];
const HTTP_OK = 200;
const PACK_MANIFEST_ROUTE = "/assets/packs/manifest.json";
const APPLICATION_PREFIX = "application/";
const NO_ARCHIVE = "-";

/*
================
fetchFrom
================
*/
function fetchFrom( base, url ) {
	return fetch( new URL( url, base ), { redirect: "manual", signal: AbortSignal.timeout( FETCH_TIMEOUT_MS ) } );
}

/*
================
refusedRouteFailures

Every forbidden route and every script's source map must be refused.
================
*/
async function refusedRouteFailures( manifest, base ) {
	const maps = manifest.routes.filter( route => route.url.endsWith( ".js" ) ).map( route => route.url + ".map" );
	const failures = [];
	for ( const url of [ ...forbiddenRoutes, ...maps ] ) {
		const response = await fetchFrom( base, url );
		if ( !REFUSED_STATUSES.includes( response.status ) ) failures.push( url + ": " + response.status );
		await response.arrayBuffer();
	}
	return failures;
}

/*
================
servedByteFailures

The application files and the pack manifest must come back as packaged.
================
*/
async function servedByteFailures( manifest, base ) {
	const records = new Map( manifest.files.map( entry => [ entry.path, entry ] ) );
	const routes = manifest.routes.filter( route =>
		route.file.startsWith( APPLICATION_PREFIX ) || route.url === PACK_MANIFEST_ROUTE
	);
	const failures = [];
	for ( const route of routes ) {
		const response = await fetchFrom( base, route.url );
		const bytes = Buffer.from( await response.arrayBuffer() );
		if ( response.status !== HTTP_OK || sha( bytes ) !== records.get( route.file ).sha256 ) {
			failures.push( "Served bytes differ: " + route.url );
		}
	}
	return failures;
}

/*
================
verifyServed
================
*/
export async function verifyServed( root, origin ) {
	const manifest = await verifyDirectory( root ), base = new URL( origin );
	if ( base.pathname !== "/" ) throw Error( "Expected release origin" );
	const failures = [
		...await refusedRouteFailures( manifest, base ),
		...await servedByteFailures( manifest, base )
	];
	if ( failures.length ) throw Error( failures.join( "\n" ) );
	return { releaseId: manifest.releaseId, status: "PASS", origin: base.origin };
}

/*
================
main

verify.mjs PACKAGE [ARCHIVE|-] [ORIGIN]
================
*/
async function main() {
	const [root, archive, origin] = process.argv.slice( 2 );
	if ( !root ) throw Error( "Usage: verify.mjs PACKAGE [ARCHIVE|-] [ORIGIN]" );
	const manifest = archive && archive !== NO_ARCHIVE ?
		await verifyArchive( archive, root ) :
		await verifyDirectory( root );
	if ( origin ) {
		console.log( await verifyServed( root, origin ) );
		return;
	}
	console.log( "PASS", manifest.releaseId, manifest.files.length, "files", manifest.routes.length, "routes" );
}

if ( process.argv[1] && path.resolve( process.argv[1] ) === fileURLToPath( import.meta.url ) ) await main();

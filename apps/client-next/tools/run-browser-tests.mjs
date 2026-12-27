/*
===========================================================================

run-browser-tests.mjs - browser tests against their own dev server

	node tools/run-browser-tests.mjs [name...]

Without names it runs tests/browser/source-tests.json: the tests that pass
without a published game asset, a game server or a graphics card, which is
all a hosted runner has (#6900). A name is a file of tests/browser without
its ".test.mjs"; a named test may need any of the three.

The server is this folder's Vite on a free port, so a run never reads
another checkout's pages (a dev server on the usual port may serve any of
them). The files run one after another: each opens its own Chrome.

===========================================================================
*/
import { run } from "node:test";
import { spec } from "node:test/reporters";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const CLIENT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), ".." );
const TESTS = path.join( CLIENT, "tests/browser" );
const SOURCE_LIST = path.join( TESTS, "source-tests.json" );
const TEST_SUFFIX = ".test.mjs";
const HOST = "127.0.0.1";
// What one file may take before it fails: a browser that hangs must not
// hold the files after it.
const FILE_TIMEOUT_MS = 120000;

/*
================
testFiles

The files the names ask for, or the source list's; an unknown name is an
error, never a silent skip.
================
*/
function testFiles( names ) {
	const wanted = names.length ? names : JSON.parse( fs.readFileSync( SOURCE_LIST, "utf8" ) ).tests;
	const files = wanted.map( name => path.join( TESTS, name + TEST_SUFFIX ) );
	const missing = files.filter( file => !fs.existsSync( file ) );
	if ( !files.length || missing.length ) throw Error( `No such browser test: ${missing.join( ", " ) || "(none)"}` );
	return files;
}

/*
================
startServer

This checkout's client on a free port. Its address reaches the tests
through the environment they already read (scripts/lib/probeEndpoints.mjs).
================
*/
async function startServer() {
	const server = await createServer( { root: CLIENT, server: { host: HOST, port: 0 } } );
	await server.listen();
	process.env.SRO_PROBE_CLIENT_NEXT_BASE_URL = `http://${HOST}:${server.httpServer.address().port}`;
	return server;
}

/*
================
runFiles

Every file in turn, reported as they run; false when one failed.
================
*/
function runFiles( files ) {
	return new Promise( ( resolve, reject ) => {
		let passed = true;
		const events = run( { files, concurrency: 1, timeout: FILE_TIMEOUT_MS } );
		events.on( "test:fail", () => {
			passed = false;
		} );
		events.on( "error", reject );
		const report = events.compose( spec );
		report.on( "end", () => resolve( passed ) );
		report.pipe( process.stdout );
	} );
}

const files = testFiles( process.argv.slice( 2 ) ), server = await startServer();
try {
	if ( !await runFiles( files ) ) process.exitCode = 1;
} finally {
	await server.close();
}

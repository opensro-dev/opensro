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
them). The files run one after another: each opens its own Chrome. The page
is loaded once before the first file, so no test's own time limit pays for
the first Chrome start and Vite's first pass over the whole client.

===========================================================================
*/
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { launchProbeBrowser } from "../../../scripts/lib/probeBrowser.mjs";
import { runTestFiles } from "./lib/run-test-files.mjs";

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
loadOnce

Opens the client in a browser and closes it again: Vite keeps what it built
for the first page. On 12-31 that first page took a hosted runner over 30 s.
================
*/
async function loadOnce() {
	const { browser, page } = await launchProbeBrowser();
	try {
		await page.goto( process.env.SRO_PROBE_CLIENT_NEXT_BASE_URL, { timeout: FILE_TIMEOUT_MS } );
	} finally {
		await browser.close();
	}
}

const files = testFiles( process.argv.slice( 2 ) ), server = await startServer();
try {
	await loadOnce();
	const failed = await runTestFiles( files, FILE_TIMEOUT_MS );
	for ( const { name, reason } of failed ) console.error( `FAILED ${name}: ${reason}` );
	console.log( `browser tests: ${files.length - failed.length} of ${files.length} files passed` );
	if ( failed.length ) process.exitCode = 1;
} finally {
	await server.close();
}

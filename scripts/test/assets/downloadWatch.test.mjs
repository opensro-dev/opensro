/*
===========================================================================

downloadWatch.test.mjs - no download is missed or dropped in silence

Requests are driven by hand against a set clock: a slow one outlasts the quiet
time, a size arrives late, and two kinds of failure are kept with a reason.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setImmediate as settled } from "node:timers/promises";
import { downloadsQuiet, pendingPaths, watchDownloads } from "../../lib/downloadWatch.mjs";

const QUIET_MS = 8000;

/*
================
watched

A watch on a hand-driven context whose clock is clock.ms.
================
*/
function watched() {
	const context = new EventEmitter();
	const clock = { ms: 0 };
	return { context, clock, downloads: watchDownloads( context, "/assets/", () => clock.ms ) };
}

/*
================
request
================
*/
function request( path, sizes = async () => ({ responseBodySize: 5 }), failure = null ) {
	return { url: () => `http://host${path}`, sizes, failure: () => failure };
}

test("a download slower than the quiet time is waited for and counted", async () => {
	const { context, clock, downloads } = watched();
	const slow = request( "/assets/packs/a.bin" );
	clock.ms = 7000;
	context.emit( "request", slow );
	clock.ms = 7000 + QUIET_MS * 2;
	assert.equal( downloadsQuiet( downloads, QUIET_MS ), false );
	assert.deepEqual( pendingPaths( downloads ), [ "/assets/packs/a.bin" ] );
	context.emit( "requestfinished", slow );
	await settled();
	assert.equal( downloadsQuiet( downloads, QUIET_MS ), false );
	clock.ms += QUIET_MS;
	assert.equal( downloadsQuiet( downloads, QUIET_MS ), true );
	assert.deepEqual( downloads.finished, [ { pathname: "/assets/packs/a.bin", bytes: 5 } ] );
});

test("a finished download stays pending until its size is known", async () => {
	const { context, clock, downloads } = watched();
	const size = Promise.withResolvers();
	const late = request( "/assets/packs/a.bin", () => size.promise );
	context.emit( "request", late );
	context.emit( "requestfinished", late );
	clock.ms = QUIET_MS * 2;
	await settled();
	assert.equal( downloadsQuiet( downloads, QUIET_MS ), false );
	size.resolve( { responseBodySize: 9 } );
	await settled();
	assert.deepEqual( downloads.finished, [ { pathname: "/assets/packs/a.bin", bytes: 9 } ] );
	assert.deepEqual( pendingPaths( downloads ), [] );
});

test("a failed download and an unknown size are kept with their reasons", async () => {
	const { context, downloads } = watched();
	const cut = request( "/assets/a.bin", undefined, { errorText: "net::ERR_ABORTED" } );
	const unsized = request( "/assets/b.bin", async () => {
		throw Error( "page closed" );
	} );
	context.emit( "request", cut );
	context.emit( "request", unsized );
	context.emit( "requestfailed", cut );
	context.emit( "requestfinished", unsized );
	await settled();
	assert.deepEqual( downloads.failed, [
		{ pathname: "/assets/a.bin", reason: "net::ERR_ABORTED" },
		{ pathname: "/assets/b.bin", reason: "size unknown: page closed" }
	] );
	assert.deepEqual( downloads.finished, [] );
	assert.deepEqual( pendingPaths( downloads ), [] );
});

test("a request outside the prefix neither counts nor holds the watch", async () => {
	const { context, clock, downloads } = watched();
	const api = request( "/v1/status" );
	context.emit( "request", api );
	clock.ms = QUIET_MS;
	assert.equal( downloadsQuiet( downloads, QUIET_MS ), true );
	context.emit( "requestfinished", api );
	await settled();
	assert.deepEqual( downloads.finished, [] );
});

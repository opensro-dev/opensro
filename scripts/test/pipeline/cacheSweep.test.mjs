/*
===========================================================================

cacheSweep.test.mjs - the build caches are swept once a day, not once a build

The full build swept the shared action store as its last step, every
time: 31 s and 55 s in two staging builds to drop nothing (#5204). These
tests pin the daily rule that replaced it: the first build of a tree
sweeps, a build within a day of a sweep reads nothing and says when the
next is due, a build a day later sweeps again, and a sweep that fails is
not marked as done.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { dailySweep } from "../../build/shared/cacheSweep.mjs";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MS_PER_SECOND = 1000;
// What a sweep reports having dropped.
const SWEPT = { records: 2, objects: 5, bytes: 4096 };

/*
================
sweepFixture

A marker path of the test's own, a sweep that counts its runs and a log.
sweptAgo( ms ) dates the marker that long before now.
================
*/
async function sweepFixture( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-cache-sweep-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const marker = path.join( root, "cache-sweep.json" );
	const fixture = { marker, runs: 0, logs: [], now: Date.now() };
	fixture.sweep = async () => {
		fixture.runs += 1;
		return SWEPT;
	};
	fixture.run = ( sweep = fixture.sweep ) =>
		dailySweep( sweep, { marker, now: fixture.now, log: line => fixture.logs.push( line ) } );
	fixture.sweptAgo = ( ms ) => {
		const at = (fixture.now - ms) / MS_PER_SECOND;
		return utimes( marker, at, at );
	};
	return fixture;
}

test("a tree that has never swept sweeps, and the next build within a day reads nothing", async t => {
	const fixture = await sweepFixture( t );
	assert.deepEqual( await fixture.run(), SWEPT );
	assert.deepEqual( await fixture.run(), { skipped: true } );
	assert.equal( fixture.runs, 1 );
	assert.match( fixture.logs.at( -1 ), /swept 0 h ago, next sweep in 24 h/ );
});

test("a sweep is due again once the last one is a day old", async t => {
	const fixture = await sweepFixture( t );
	await fixture.run();
	await fixture.sweptAgo( DAY_MS - HOUR_MS );
	assert.deepEqual( await fixture.run(), { skipped: true }, "23 hours: not yet" );
	assert.match( fixture.logs.at( -1 ), /swept 23 h ago, next sweep in 1 h/ );
	await fixture.sweptAgo( DAY_MS );
	assert.deepEqual( await fixture.run(), SWEPT );
	assert.equal( fixture.runs, 2 );
	assert.deepEqual( await fixture.run(), { skipped: true }, "the second sweep marked itself" );
});

test("a sweep that fails is not marked, so the next build sweeps", async t => {
	const fixture = await sweepFixture( t );
	const failing = async () => {
		throw new Error( "the store is busy" );
	};
	await assert.rejects( fixture.run( failing ), /the store is busy/ );
	assert.deepEqual( await fixture.run(), SWEPT, "no marker was left" );
});

test("a marker dated in the future does not hold the sweep off", async t => {
	// A clock set back, or a tree copied from a machine ahead of this one.
	const fixture = await sweepFixture( t );
	await fixture.run();
	await fixture.sweptAgo( -DAY_MS );
	assert.deepEqual( await fixture.run(), SWEPT );
});

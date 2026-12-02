/*
===========================================================================

laneMemo.test.mjs - a lane replays only while nothing it read has changed

The lane memo (scripts/build/shared/laneMemo.mjs) skips a resource-build
lane on a whole-build fingerprint miss. A replay must return the recorded
result and re-claim the lane's files; any change to its code, to what it
read (a file, a listing, a probe of an absent file) or to one of its
outputs must run it again instead. A lane that starts a child process is
keyed on its whole upstream, as every lane was before reads were recorded.

===========================================================================
*/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { noteRead, trackReads } from "../../build/graph/reads.mjs";
import { codeHash } from "../../build/shared/codeStamp.mjs";
import { createLaneMemo, decodeResult, encodeResult } from "../../build/shared/laneMemo.mjs";
import { rebuildRoot } from "../../build/world/paths.mjs";
import {
	abandonPublication,
	beginPublication,
	claimPublicPaths,
	recordClaims
} from "../../build/shared/publicationLedger.mjs";

const OUTPUT = "/assets/lane-memo-test/out.json";
// A module of this repository a record from before the reach keys could
// have listed for its lane, by the path such a record names it with.
const LEGACY_MODULE = "scripts/build/shared/textOrder.mjs";
// The old keys' entry part: the whole text of resourceBuild.mjs, hashed.
const LEGACY_ENTRY_HASH = "0".repeat( 64 );

/*
================
laneFixture

A temp public root holding the lane's one output, a code module and a
memo root, with a publication open over them; the test that asks for it
abandons the publication and removes the folder when it ends.
================
*/
async function laneFixture( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-lane-memo-" ) );
	const publicRoot = path.join( root, "public" ), memoRoot = path.join( root, "memo" );
	const output = path.join( publicRoot, OUTPUT.slice( 1 ) );
	const module = path.join( root, "step.mjs" );
	await mkdir( path.dirname( output ), { recursive: true } );
	await writeFile( output, "{}" );
	await writeFile( module, "export const step = 1;\n" );
	const logs = [];
	const memo = ( upstream = { data: { extracted: "a" }, startup: "s" } ) =>
		createLaneMemo( { upstream, publicRoot, memoRoot, log: line => logs.push( line ) } );
	beginPublication( "lane-memo-test", { complete: false } );
	t.after( async () => {
		abandonPublication();
		await rm( root, { recursive: true, force: true } );
	} );
	return { memo, module, output, logs, root, memoRoot };
}

/*
================
seedsOf

A lane's code as its memo keys it: the one export of a fixture module,
which is named after the file (step.mjs exports step).
================
*/
function seedsOf( module ) {
	return [ { file: module, names: [ path.basename( module, ".mjs" ) ] } ];
}

/*
================
produce

A lane run that claims its output and returns a result with a Set and a Map.
================
*/
function produce( counter ) {
	return async () => {
		counter.runs++;
		claimPublicPaths( [ OUTPUT ] );
		return { count: 3, files: new Set( [ OUTPUT ] ), byName: new Map( [ [ "a", 1 ] ] ) };
	};
}

/*
================
runLine

The last line that says why a lane ran.
================
*/
function runLine( logs ) {
	return logs.findLast( line => line.includes( ": runs (" ) );
}

/*
================
produceOpaque

produce, after starting a child process: a lane whose reads the scope
cannot see, keyed on its whole upstream.
================
*/
function produceOpaque( counter ) {
	const lane = produce( counter );
	return async () => {
		spawnSync( process.execPath, [ "-e", "" ] );
		return lane();
	};
}

/*
================
produceReading

produce, after reading( ) does the lane's reads.
================
*/
function produceReading( counter, reading ) {
	const lane = produce( counter );
	return async () => {
		reading();
		return lane();
	};
}

test("plain results round-trip with their Maps and Sets; anything else is not recorded", () => {
	const value = { a: 1, list: [ 1, "x" ], set: new Set( [ "y" ] ), map: new Map( [ [ "k", { v: 2 } ] ] ) };
	assert.deepEqual( decodeResult( encodeResult( value ) ), value );
	assert.equal( encodeResult( { run() {} } ), undefined );
	assert.equal( encodeResult( new Date( 0 ) ), undefined );
});

test("an opaque lane replays its result; code, upstream and output changes run it", async t => {
	const { memo, module, output, logs } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const first = memo();
	await first.lane( "lane", inputs, produceOpaque( counter ) );
	await first.commit();
	assert.equal( counter.runs, 1 );

	const replayed = await memo().lane( "lane", inputs, produceOpaque( counter ) );
	assert.equal( counter.runs, 1, "an unchanged lane must not run" );
	assert.deepEqual( replayed, { count: 3, files: new Set( [ OUTPUT ] ), byName: new Map( [ [ "a", 1 ] ] ) } );

	const moved = memo( { data: { extracted: "b" }, startup: "s" } );
	await moved.lane( "lane", inputs, produceOpaque( counter ) );
	assert.equal( counter.runs, 2 );
	assert.match( runLine( logs ), /data extracted changed/ );
	await moved.commit();

	await writeFile( module, "export const step = 2;\n" );
	const edited = memo( { data: { extracted: "b" }, startup: "s" } );
	await edited.lane( "lane", inputs, produceOpaque( counter ) );
	assert.equal( counter.runs, 3 );
	assert.match( runLine( logs ), /code lane changed/ );
	await edited.commit();

	await utimes( output, new Date( 2000, 0, 1 ), new Date( 2000, 0, 1 ) );
	await memo( { data: { extracted: "b" }, startup: "s" } ).lane( "lane", inputs, produceOpaque( counter ) );
	assert.equal( counter.runs, 4 );
	assert.match( runLine( logs ), /output \/assets\/lane-memo-test\/out\.json changed/ );
});

test("a lane keyed on a computed digest replays while it holds and runs when it moves", async t => {
	// The npc lane keys on its server roster exports, not the server's
	// sources: equal exports replay however much Go changed (r204m, #4353).
	const { memo, module, logs } = await laneFixture( t );
	const counter = { runs: 0 };
	let digest = "rosters-a";
	const inputs = { seeds: seedsOf( module ), key: async () => digest };
	const first = memo();
	await first.lane( "lane", inputs, produce( counter ) );
	await first.commit();
	await memo().lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 1, "an unchanged key must not run the lane" );
	digest = "rosters-b";
	await memo().lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 2 );
	assert.match( logs.at( -1 ), /roots changed/ );
});

test("a record written before folder keys replays and learns them; a moved folder then names itself", async t => {
	const { memo, module, logs } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const first = memo( { data: { extracted: "a" }, startup: "s" } );
	await first.lane( "lane", inputs, produceOpaque( counter ) );
	await first.commit();
	assert.equal( counter.runs, 1 );

	// The same root hash, now carrying per-folder keys beside it:
	// keys the record predates are instrumentation, not a change.
	const widened = memo( { data: { extracted: "a", "extracted/A": "f1", "extracted/B": "f2" }, startup: "s" } );
	await widened.lane( "lane", inputs, produceOpaque( counter ) );
	assert.equal( counter.runs, 1, "folder keys a record predates must not rerun the lane" );

	// A folder that actually moves reruns the lane and names itself.
	const movedFolder = memo( {
		data: { extracted: "a", "extracted/A": "f1", "extracted/B": "f3" },
		startup: "s"
	} );
	await movedFolder.lane( "lane", inputs, produceOpaque( counter ) );
	assert.equal( counter.runs, 2 );
	assert.match( runLine( logs ), /data extracted\/B changed/ );
});

test("a data root the record never held reruns the lane; only a recorded root's folder keys are learned", async t => {
	const { memo, module, logs } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const first = memo( { data: { extracted: "a" }, startup: "s" } );
	await first.lane( "lane", inputs, produceOpaque( counter ) );
	await first.commit();

	// A new root, or a folder key under a root the record lacks, is new
	// input the record never covered, not instrumentation.
	await memo( { data: { extracted: "a", textdata: "t" }, startup: "s" } ).lane(
		"lane",
		inputs,
		produceOpaque( counter )
	);
	assert.equal( counter.runs, 2 );
	assert.match( runLine( logs ), /data textdata changed/ );
	// The finished run above is on record (with textdata): a folder key
	// under a root it still lacks.
	await memo( { data: { extracted: "a", textdata: "t", "media/A": "m1" }, startup: "s" } ).lane(
		"lane",
		inputs,
		produceOpaque( counter )
	);
	assert.equal( counter.runs, 3 );
	assert.match( runLine( logs ), /data media\/A changed/ );
});

test("a finished lane is on record before the build commits; a failed one never is", async t => {
	const { memo, module } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	await assert.rejects(
		memo().lane( "lane", inputs, async () => {
			counter.runs++;
			throw new Error( "failed" );
		} )
	);
	await memo().lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 2, "a lane that threw left no record" );
	await memo().lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 2, "a finished lane replays though its build never committed" );
});

test("a build that dies in lane c reuses lanes a and b, their results and their claims", async t => {
	const { memo, logs, root } = await laneFixture( t );
	const modules = {};
	for ( const name of [ "a", "b", "c" ] ) {
		modules[name] = path.join( root, `${name}.mjs` );
		await writeFile( modules[name], `export const ${name} = 1;\n` );
	}
	const counters = { a: { runs: 0 }, b: { runs: 0 }, c: { runs: 0 } };
	const first = memo();
	for ( const name of [ "a", "b", "c" ] ) {
		await first.lane( name, { seeds: seedsOf( modules[name] ) }, produce( counters[name] ) );
	}
	await first.commit();

	// Every lane's code moves; a and b run and finish, c runs and the
	// build dies inside it.
	for ( const name of [ "a", "b", "c" ] ) await writeFile( modules[name], `export const ${name} = 2;\n` );
	const dying = memo();
	await dying.lane( "a", { seeds: seedsOf( modules.a ) }, produce( counters.a ) );
	await dying.lane( "b", { seeds: seedsOf( modules.b ) }, produce( counters.b ) );
	await assert.rejects( dying.lane( "c", { seeds: seedsOf( modules.c ) }, async () => {
		counters.c.runs++;
		throw new Error( "killed" );
	} ) );
	// The process dies here: no commit. c's code moves back, so its old
	// record would match; its marker says its last run never finished.
	await writeFile( modules.c, "export const c = 1;\n" );

	const restart = memo();
	const claims = new Set();
	const results = await recordClaims( claims, async () => [
		await restart.lane( "a", { seeds: seedsOf( modules.a ) }, produce( counters.a ) ),
		await restart.lane( "b", { seeds: seedsOf( modules.b ) }, produce( counters.b ) )
	] );
	await restart.lane( "c", { seeds: seedsOf( modules.c ) }, produce( counters.c ) );
	assert.deepEqual( [ counters.a.runs, counters.b.runs, counters.c.runs ], [ 2, 2, 3 ] );
	assert.equal( runLine( logs ), "[resource-build] lane c: runs (its last run did not finish)" );
	for ( const result of results ) {
		assert.equal( result.count, 3 );
		assert.deepEqual( [ ...result.files ], [ OUTPUT ] );
		assert.equal( result.byName.get( "a" ), 1 );
	}
	assert.deepEqual( [ ...claims ], [ OUTPUT ], "the replays claim the outputs the finished lanes made" );
	await restart.commit();

	const after = memo();
	for ( const name of [ "a", "b", "c" ] ) {
		await after.lane( name, { seeds: seedsOf( modules[name] ) }, produce( counters[name] ) );
	}
	assert.deepEqual( [ counters.a.runs, counters.b.runs, counters.c.runs ], [ 2, 2, 3 ], "no marker is left" );
});

test("a read-keyed lane replays across upstream moves and reruns on the file it read", async t => {
	const { memo, module, logs, root } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const table = path.join( root, "table.txt" ), other = path.join( root, "other.txt" );
	await writeFile( table, "a" );
	await writeFile( other, "x" );
	const lane = () => produceReading( counter, () => readFileSync( table ) );
	const first = memo();
	await first.lane( "lane", inputs, lane() );
	await first.commit();

	await memo( { data: { extracted: "moved" }, startup: "moved" } ).lane( "lane", inputs, lane() );
	assert.equal( counter.runs, 1, "a data root the lane did not read must not rerun it" );
	await writeFile( other, "y" );
	await memo().lane( "lane", inputs, lane() );
	assert.equal( counter.runs, 1, "a file the lane did not read must not rerun it" );

	await writeFile( table, "b" );
	await memo().lane( "lane", inputs, lane() );
	assert.equal( counter.runs, 2 );
	assert.match( logs.at( -1 ), /read .*table\.txt changed/ );
});

test("a listing and a probe of an absent file are inputs of the lane", async t => {
	const { memo, module, logs, root } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const folder = path.join( root, "folder" ), absent = path.join( root, "absent.txt" );
	await mkdir( folder );
	const lane = () => produceReading( counter, () => readdirSync( folder ) && existsSync( absent ) );
	const first = memo();
	await first.lane( "lane", inputs, lane() );
	await first.commit();

	await writeFile( path.join( folder, "new.txt" ), "n" );
	const listed = memo();
	await listed.lane( "lane", inputs, lane() );
	assert.equal( counter.runs, 2 );
	assert.match( logs.at( -1 ), /read list:.*folder changed/ );
	await listed.commit();

	await writeFile( absent, "now here" );
	await memo().lane( "lane", inputs, lane() );
	assert.equal( counter.runs, 3 );
	assert.match( logs.at( -1 ), /read .*absent\.txt changed/ );
});

test("a read an inner scope notes counts for the lane; the fs hooks feed only complete scopes", async t => {
	const { memo, module, logs, root } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const noted = path.join( root, "noted.txt" ), hooked = path.join( root, "hooked.txt" );
	await writeFile( noted, "a" );
	await writeFile( hooked, "a" );
	let inner;
	// One read the action notes, one only the fs hooks see.
	const readBoth = async () => {
		noteRead( noted );
		readFileSync( hooked );
	};
	const lane = () =>
		produceReading( counter, async () => {
			inner = await trackReads( readBoth );
		} );
	const first = memo();
	await first.lane( "lane", inputs, async () => {
		await lane()();
		assert.deepEqual( [ ...inner.reads ], [ path.resolve( noted ) ], "an action sees only what it noted" );
		return { count: 1 };
	} );
	await first.commit();

	await writeFile( noted, "b" );
	await memo().lane( "lane", inputs, lane() );
	assert.match( logs.at( -1 ), /read .*noted\.txt changed/ );
});

/*
================
writtenUnderOldKeys

Rewrites a lane's record as a build before the reach keys wrote it: the
entry part, and one whole-module hash for the listed module (named as such
a record names it, relative to the repository) in place of the lane's
reach key.
================
*/
async function writtenUnderOldKeys( memoRoot, listed, moduleHash ) {
	const file = path.join( memoRoot, "lane.json" );
	const record = JSON.parse( await readFile( file, "utf8" ) );
	record.parts = { ...record.parts, entry: LEGACY_ENTRY_HASH, code: { [listed]: moduleHash } };
	await writeFile( file, JSON.stringify( record ) );
}

test("a record from before the reach keys replays while its modules stand, and learns the new key", async t => {
	const { memo, module, memoRoot, logs } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const first = memo();
	await first.lane( "lane", inputs, produce( counter ) );
	await first.commit();
	// The old key listed the lane's own module: it covered all the lane reaches.
	const listed = path.relative( rebuildRoot, module ).split( path.sep ).join( "/" );
	await writtenUnderOldKeys( memoRoot, listed, await codeHash( module ) );

	await memo().lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 1, "a change of key format reruns nothing" );
	const learned = JSON.parse( await readFile( path.join( memoRoot, "lane.json" ), "utf8" ) ).parts;
	assert.equal( "entry" in learned, false, "the record lost its entry part" );
	assert.deepEqual( Object.keys( learned.code ), [ "lane" ], "and holds the lane's reach key" );

	// Under its new key the record answers a real code change.
	await writeFile( module, "export const step = 2;\n" );
	await memo().lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 2 );
	assert.match( runLine( logs ), /code lane changed/ );
});

test("a record from before the reach keys whose module moved since runs, and says which", async t => {
	const { memo, module, memoRoot, logs } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const first = memo();
	await first.lane( "lane", inputs, produce( counter ) );
	await first.commit();
	await writtenUnderOldKeys( memoRoot, LEGACY_MODULE, "a hash the module no longer has" );

	await memo().lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 2, "the code moved under the old keys: nothing is upgraded on trust" );
	assert.match( runLine( logs ), /code scripts\/build\/shared\/textOrder\.mjs[,)]/ );
});

test("a record from before the reach keys runs when its lane reaches code the old keys never listed", async t => {
	const { memo, module, memoRoot, logs } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const first = memo();
	await first.lane( "lane", inputs, produce( counter ) );
	await first.commit();
	// The listed module stands, but the lane's step was never under it (the
	// world lane's list and its animated objects): nothing vouches for it.
	await writtenUnderOldKeys( memoRoot, LEGACY_MODULE, await codeHash( path.join( rebuildRoot, LEGACY_MODULE ) ) );

	await memo().lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 2, "an unkeyed step is not upgraded on trust" );
	assert.match( runLine( logs ), /step\.mjs \(not under the old keys\)/ );
});

// A build knob with no derived posture (resourceBuildFingerprint.mjs ENV_KNOBS).
const KNOB = "SRO_SOOK_SURVIVAL_ARENA";

/*
================
withKnob

Sets the knob for the rest of the test and restores it after.
================
*/
function withKnob( t, value ) {
	const before = process.env[KNOB];
	t.after( () => {
		if ( before === undefined ) delete process.env[KNOB];
		else process.env[KNOB] = before;
	} );
	process.env[KNOB] = value;
}

test("a read-keyed lane reruns for a knob its code names, and replays across one it does not", async t => {
	const { memo, module, logs, root } = await laneFixture( t );
	withKnob( t, "off" );
	const table = path.join( root, "table.txt" );
	await writeFile( table, "a" );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const lane = () => produceReading( counter, () => readFileSync( table ) );
	const first = memo();
	await first.lane( "lane", inputs, lane() );
	await first.commit();
	process.env[KNOB] = "on";
	await memo().lane( "lane", inputs, lane() );
	assert.equal( counter.runs, 1, "a knob no reached file names must not rerun the lane" );

	await writeFile( module, `export const step = "${KNOB}";\n` );
	const named = memo();
	await named.lane( "lane", inputs, lane() );
	await named.commit();
	assert.equal( counter.runs, 2, "the code moved" );
	process.env[KNOB] = "off";
	await memo().lane( "lane", inputs, lane() );
	assert.equal( counter.runs, 3 );
	assert.match( runLine( logs ), /knobs changed/ );
});

test("a lane that starts a child process reruns for any knob", async t => {
	const { memo, module, logs } = await laneFixture( t );
	withKnob( t, "off" );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const first = memo();
	await first.lane( "lane", inputs, produceOpaque( counter ) );
	await first.commit();
	process.env[KNOB] = "on";
	await memo().lane( "lane", inputs, produceOpaque( counter ) );
	assert.equal( counter.runs, 2, "the child inherits every variable" );
	assert.match( runLine( logs ), /environment changed/ );
});

test("a read-keyed record from before the knobs part replays under the same environment and learns it", async t => {
	const { memo, module, memoRoot, root } = await laneFixture( t );
	withKnob( t, "off" );
	const table = path.join( root, "table.txt" );
	await writeFile( table, "a" );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const lane = () => produceReading( counter, () => readFileSync( table ) );
	const first = memo();
	await first.lane( "lane", inputs, lane() );
	await first.commit();
	const recordFile = path.join( memoRoot, "lane.json" );
	const record = JSON.parse( readFileSync( recordFile, "utf8" ) );
	const { knobs: _knobs, ...older } = record.parts;
	await writeFile( recordFile, JSON.stringify( { ...record, parts: older } ) );

	await memo().lane( "lane", inputs, lane() );
	assert.equal( counter.runs, 1, "the whole environment it was built under still stands" );
	assert.ok( "knobs" in JSON.parse( readFileSync( recordFile, "utf8" ) ).parts, "the record learns the knobs part" );
});

test("a lane that reads knobs by a quoted prefix reruns for any knob it starts", async t => {
	const { memo, module, logs, root } = await laneFixture( t );
	withKnob( t, "off" );
	const table = path.join( root, "table.txt" );
	await writeFile( table, "a" );
	await writeFile( module, 'export const step = [ "SRO_" ];\n' );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const lane = () => produceReading( counter, () => readFileSync( table ) );
	const first = memo();
	await first.lane( "lane", inputs, lane() );
	await first.commit();
	process.env[KNOB] = "on";
	await memo().lane( "lane", inputs, lane() );
	assert.equal( counter.runs, 2, "a prefix scan reads every knob it starts" );
	assert.match( runLine( logs ), /knobs changed/ );
});

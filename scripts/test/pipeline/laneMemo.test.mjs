/*
===========================================================================

laneMemo.test.mjs - a lane replays only while nothing it read has changed

The lane memo (scripts/build/shared/laneMemo.mjs) skips a resource-build
lane on a whole-build fingerprint miss. A replay must return the recorded
result and re-claim the lane's files; any change to its code, to what it
read (a file, a listing, a probe of an absent file) or to one of its
outputs must run it again instead, and so must a setting it was heard
reading. A lane that starts a child process is keyed on its whole
upstream and every setting's answer, as it cannot hear the child.

The suite opens its publications in a temp generated root set before
the ledger module loads, so a run leaves no marker in a real tree.

===========================================================================
*/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The ledger resolves the generated root when its module loads, so the
// test points it at a temp folder before importing the build modules:
// a run writes its dirty marker there, never into a real tree (#5451).
const generatedRoot = await mkdtemp( path.join( os.tmpdir(), "sro-lane-memo-generated-" ) );
process.env.SRO_GENERATED_ROOT = generatedRoot;
const { hearSettings, noteRead, trackReads } = await import( "../../build/graph/reads.mjs" );
const { createLaneMemo, decodeResult, encodeResult } = await import( "../../build/shared/laneMemo.mjs" );
const { switchOn } = await import( "../../lib/buildSettings.mjs" );
const {
	abandonPublication,
	beginPublication,
	claimPublicPaths,
	recordClaims
} = await import( "../../build/shared/publicationLedger.mjs" );

test.after( () => rm( generatedRoot, { recursive: true, force: true } ) );

const OUTPUT = "/assets/lane-memo-test/out.json";
// A module of this repository a record from before the reach keys could
// have listed for its lane, by the path such a record names it with.
const LEGACY_MODULE = "scripts/build/shared/textOrder.mjs";
// The old keys' entry part: the whole text of resourceBuild.mjs, hashed.
const LEGACY_ENTRY_HASH = "0".repeat( 64 );
// Build-only switch rows (scripts/data/build-settings.json): one a lane
// reads, one its code only spells.
const SWITCH = "SRO_PETS";
const SPELLED = "SRO_HD_TEXTURES";
// A variable no row declares.
const UNROWED = "SRO_UNROWED_LANE_VARIABLE";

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
	const memo = ( upstream = { data: { extracted: "a" }, startup: "s" }, options = {} ) =>
		createLaneMemo( { upstream, publicRoot, memoRoot, log: line => logs.push( line ), ...options } );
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

test("the lane keys switch interpretation and the answer, not the test recorder", async t => {
	const { memo, memoRoot } = await laneFixture( t );
	const file = fileURLToPath( new URL( "../../lib/buildSettings.mjs", import.meta.url ) );
	const first = memo();
	await first.lane( "lane", { seeds: [ { file, names: [ "switchOn" ] } ] }, produceOpaque( { runs: 0 } ) );
	await first.commit();
	const record = JSON.parse( await readFile( path.join( memoRoot, "lane.json" ), "utf8" ) );
	const files = record.parts.codeFiles.map( ( [ name ] ) => name );
	assert.ok( files.includes( "scripts/lib/buildSettings.mjs" ) );
	assert.ok( !files.includes( "scripts/lib/settingsResolution.mjs" ) );
	assert.ok( !files.includes( "scripts/data/build-settings.json" ) );
} );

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

test("a lane whose computed key is a path is refused, naming the lane memo", async t => {
	const { memo, module } = await laneFixture( t );
	const counter = { runs: 0 };
	const inputs = { seeds: seedsOf( module ), key: async () => "C:\\builds\\shared-tree" };
	await assert.rejects( memo().lane( "lane", inputs, produce( counter ) ), /laneMemo: key part refused/ );
	assert.equal( counter.runs, 0, "a refused key must not run the lane" );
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
entry part, and one whole-module hash for a listed module in place of
the lane's reach key.
================
*/
async function writtenUnderOldKeys( memoRoot ) {
	const file = path.join( memoRoot, "lane.json" );
	const record = JSON.parse( await readFile( file, "utf8" ) );
	record.parts = { ...record.parts, entry: LEGACY_ENTRY_HASH, code: { [LEGACY_MODULE]: LEGACY_ENTRY_HASH } };
	await writeFile( file, JSON.stringify( record ) );
}

/*
================
TestLegacyRecordRunsOnce

A record from before the reach keys (#5205) is a plain miss: the lane runs
once and says why, and the record it writes under today's keys replays.
================
*/
test("a record from before the reach keys runs once, says why, and replays after", async t => {
	const { memo, module, memoRoot, logs } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const first = memo();
	await first.lane( "lane", inputs, produce( counter ) );
	await first.commit();
	await writtenUnderOldKeys( memoRoot );

	const second = memo();
	await second.lane( "lane", inputs, produce( counter ) );
	await second.commit();
	assert.equal( counter.runs, 2, "an old-keys record is a miss" );
	assert.match( runLine( logs ), /predates the reach keys/ );

	await memo().lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 2, "the record written under today's keys replays" );
});

/*
================
withSetting

Sets one variable for the rest of the test and restores it after.
================
*/
function withSetting( t, name, value ) {
	const before = process.env[name];
	t.after( () => {
		if ( before === undefined ) delete process.env[name];
		else process.env[name] = before;
	} );
	process.env[name] = value;
}

test("a read-keyed lane reruns for a setting it read, never for one its code only spells", async t => {
	const { memo, module, logs, root } = await laneFixture( t );
	withSetting( t, SWITCH, "off" );
	withSetting( t, SPELLED, "off" );
	await writeFile( module, `export const step = "${SPELLED}";\n` );
	const table = path.join( root, "table.txt" );
	await writeFile( table, "a" );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const lane = () => produceReading( counter, () => readFileSync( table ) && switchOn( SWITCH ) );
	const first = memo();
	await first.lane( "lane", inputs, lane() );
	await first.commit();
	process.env[SPELLED] = "on";
	await memo().lane( "lane", inputs, lane() );
	assert.equal( counter.runs, 1, "a setting the lane never read must not rerun it" );

	process.env[SWITCH] = "on";
	await memo().lane( "lane", inputs, lane() );
	assert.equal( counter.runs, 2 );
	assert.match( runLine( logs ), new RegExp( `read setting:flag ${SWITCH} changed` ) );
});

test("a lane that starts a child process reruns for any setting, never for a variable with no row", async t => {
	const { memo, module, logs } = await laneFixture( t );
	withSetting( t, SWITCH, "off" );
	withSetting( t, UNROWED, "a" );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const first = memo();
	await first.lane( "lane", inputs, produceOpaque( counter ) );
	await first.commit();
	process.env[UNROWED] = "b";
	await memo().lane( "lane", inputs, produceOpaque( counter ) );
	assert.equal( counter.runs, 1, "a variable with no row decides nothing" );

	process.env[SWITCH] = "on";
	await memo().lane( "lane", inputs, produceOpaque( counter ) );
	assert.equal( counter.runs, 2, "the child may have read any setting" );
	assert.match( runLine( logs ), /settings changed/ );
});

/*
================
a reads-only memo records only the runs its scope saw whole

The outdoor pass (outdoorBuildRun.mjs) has no upstream roots to key a run
on whose reads it could not see: an opaque run is not recorded and takes
the old record with it, and the next run its scope saw whole records and
then replays.
================
*/
test("a reads-only memo records only the runs its scope saw whole", async t => {
	const { memo, module, logs, memoRoot } = await laneFixture( t );
	const inputs = { seeds: seedsOf( module ) };
	const readsOnly = () => memo( {}, { readsOnly: true } );
	const record = path.join( memoRoot, "lane.json" );
	const counter = { runs: 0 };

	await readsOnly().lane( "lane", inputs, produceOpaque( counter ) );
	assert.equal( existsSync( record ), false, "an opaque run is not recorded" );
	assert.match( logs.at( -1 ), /not recorded \(it started a child process/ );

	await readsOnly().lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 2, "with no record the lane runs" );
	assert.equal( existsSync( record ), true, "a run its scope saw whole is recorded" );
	await readsOnly().lane( "lane", inputs, produce( counter ) );
	assert.equal( counter.runs, 2, "and replays while it holds" );

	await writeFile( module, "export const step = 2;\n" );
	await readsOnly().lane( "lane", inputs, produceOpaque( counter ) );
	assert.equal( counter.runs, 3 );
	assert.equal( existsSync( record ), false, "an opaque run removes the record it could not renew" );
});

test("a replayed lane's setting reads are heard by the build around it (#5659)", async t => {
	const { memo, module } = await laneFixture( t );
	withSetting( t, SWITCH, "off" );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const first = memo();
	await first.lane( "lane", inputs, produceReading( counter, () => switchOn( SWITCH ) ) );
	await first.commit();
	const heard = await hearSettings( () => memo().lane( "lane", inputs, produce( counter ) ) );
	assert.equal( counter.runs, 1, "the lane replayed" );
	assert.deepEqual( heard.settings, [ `flag ${SWITCH}` ] );
	assert.equal( heard.unheard, undefined );
});

test("a replayed lane keyed on every answer leaves the build's account partial (#5659)", async t => {
	const { memo, module } = await laneFixture( t );
	const counter = { runs: 0 }, inputs = { seeds: seedsOf( module ) };
	const first = memo();
	await first.lane( "lane", inputs, produceOpaque( counter ) );
	await first.commit();
	const heard = await hearSettings( () => memo().lane( "lane", inputs, produceOpaque( counter ) ) );
	assert.equal( counter.runs, 1, "the lane replayed" );
	assert.match( heard.unheard, /lane lane replayed a record keyed on every setting/ );
});

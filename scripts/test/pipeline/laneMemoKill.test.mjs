/*
===========================================================================

laneMemoKill.test.mjs - a resource build killed mid-lane or in its pack tail resumes

Real processes, killed for real (SIGKILL: TerminateProcess on Windows). A
child build runs lanes a, b and c through the lane memo
(scripts/build/shared/laneMemo.mjs) with its own generated root
(SRO_GENERATED_ROOT under a temp folder; the shared tree is never
written). Two deaths:

- inside lane c, after c wrote a partial output: the restart replays a
  and b (their results and claimed outputs, unread) and runs c again, so
  the partial bytes are replaced, never accepted;
- in the pack tail, after every lane finished but before commit(): the
  restart replays all three.

The child decides what it may reuse the way the entry script does
(resourceBuildPosture.mjs over the ledger's unfinished marker). It used
to build its memo with no force at all, so it never saw the entry pass
"the last run did not finish" to the lanes as "run everything": the
restart it describes here did not happen in a real build (#5087).

===========================================================================
*/
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const SHARED = path.resolve( import.meta.dirname, "../../build/shared" );
const LIB = path.resolve( import.meta.dirname, "../../lib" );

// The child build. argv: root, mode ("die-in-c", "die-in-pack", "full").
const CHILD = `
import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
const [root, mode] = process.argv.slice( 1 );
const { CLIENT_PUBLIC_ROOT } = await import( ${
	JSON.stringify( pathToFileURL( path.join( LIB, "generatedRoot.mjs" ) ).href )
} );
const { createLaneMemo } = await import( ${
	JSON.stringify( pathToFileURL( path.join( SHARED, "laneMemo.mjs" ) ).href )
} );
const ledger = await import( ${JSON.stringify( pathToFileURL( path.join( SHARED, "publicationLedger.mjs" ) ).href )} );
const { resourceBuildPosture } = await import( ${
	JSON.stringify( pathToFileURL( path.join( SHARED, "resourceBuildPosture.mjs" ) ).href )
} );
// Decided as the entry script decides it (build_sro_resources.mjs): from
// what this owner's last run left in the ledger, before this run begins.
const posture = resourceBuildPosture( process.env, ledger.ownerUnfinished( "lane-kill-test" ) );
console.log( "POSTURE " + JSON.stringify( posture ) );
const memo = createLaneMemo( {
	upstream: { data: { extracted: "a" }, startup: "s" },
	entry: path.join( root, "entry.mjs" ),
	publicRoot: CLIENT_PUBLIC_ROOT,
	memoRoot: path.join( root, "memo" ),
	force: posture.laneMemo.force,
	log: line => console.log( line )
} );
ledger.beginPublication( "lane-kill-test", { complete: false } );
const output = name => path.join( CLIENT_PUBLIC_ROOT, "assets", "lane-kill", name + ".json" );
const write = ( name, text ) => {
	mkdirSync( path.dirname( output( name ) ), { recursive: true } );
	writeFileSync( output( name ), text );
	ledger.claimPublicPaths( [ "/assets/lane-kill/" + name + ".json" ] );
};
const ran = name => appendFileSync( path.join( root, "runs.txt" ), name + "\\n" );
const hang = () => { console.log( "READY" ); return new Promise( () => {} ); };
const results = {};
for ( const name of [ "a", "b", "c" ] ) {
	results[name] = await memo.lane( name, { modules: [ path.join( root, name + ".mjs" ) ] }, async () => {
		ran( name );
		if ( name === "c" && mode === "die-in-c" ) {
			write( name, "partial" );
			await hang();
		}
		write( name, JSON.stringify( { lane: name } ) );
		return { lane: name, files: new Set( [ "/assets/lane-kill/" + name + ".json" ] ) };
	} );
}
if ( mode === "die-in-pack" ) await hang();
await memo.commit();
console.log( "RESULTS " + JSON.stringify( Object.fromEntries( Object.entries( results ).map( ( [k, v] ) => [ k, v.lane ] ) ) ) );
`;

/*
================
build

Runs the child build; with kill, kills it the moment it prints READY.
Resolves to { code, signal, out }.
================
*/
function build( root, mode, kill ) {
	return new Promise( ( resolve, reject ) => {
		const child = spawn( process.execPath, [ "--input-type=module", "-e", CHILD, root, mode ], {
			env: { ...process.env, SRO_GENERATED_ROOT: path.join( root, "generated" ) }
		} );
		let out = "";
		child.stdout.on( "data", chunk => {
			out += chunk;
			if ( kill && out.includes( "READY" ) ) child.kill( "SIGKILL" );
		} );
		child.stderr.on( "data", chunk => out += chunk );
		child.on( "error", reject );
		child.on( "close", ( code, signal ) => resolve( { code, signal, out } ) );
	} );
}

/*
================
fixture
================
*/
async function fixture() {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-lane-kill-" ) );
	await mkdir( path.join( root, "generated" ), { recursive: true } );
	await writeFile( path.join( root, "entry.mjs" ), "// entry\n" );
	for ( const name of [ "a", "b", "c" ] ) {
		await writeFile( path.join( root, `${name}.mjs` ), `export const ${name} = 1;\n` );
	}
	return root;
}

const runs = root => readFileSync( path.join( root, "runs.txt" ), "utf8" ).trim().split( "\n" );
const output = ( root, name ) =>
	readFileSync( path.join( root, "generated", "client-public", "assets", "lane-kill", `${name}.json` ), "utf8" );

test("a build killed inside lane c resumes with a and b replayed and c rerun", async () => {
	const root = await fixture();
	try {
		const killed = await build( root, "die-in-c", true );
		assert.notEqual( killed.code, 0, "the child was killed" );
		assert.equal( output( root, "c" ), "partial" );

		const restart = await build( root, "full", false );
		assert.equal( restart.code, 0, restart.out );
		// The entry's own decision after the kill: the unfinished run costs the
		// whole-build fingerprint, and the lanes are not forced.
		assert.match( restart.out, /POSTURE \{"trustFingerprint":false,"laneMemo":\{"force":false\}\}/ );
		assert.deepEqual( runs( root ), [ "a", "b", "c", "c" ], "a and b ran once; c ran again" );
		assert.match( restart.out, /lane a: unchanged, replayed/ );
		assert.match( restart.out, /lane b: unchanged, replayed/ );
		assert.doesNotMatch( restart.out, /lane c: unchanged, replayed/, "c's partial run was never recorded" );
		assert.match( restart.out, /RESULTS \{"a":"a","b":"b","c":"c"\}/, "the replayed results came back" );
		assert.equal( output( root, "c" ), JSON.stringify( { lane: "c" } ), "the partial output was replaced" );
	} finally {
		await rm( root, { recursive: true, force: true } );
	}
});

test("a build killed in its pack tail resumes with every lane replayed", async () => {
	const root = await fixture();
	try {
		const killed = await build( root, "die-in-pack", true );
		assert.notEqual( killed.code, 0 );
		const restart = await build( root, "full", false );
		assert.equal( restart.code, 0, restart.out );
		assert.deepEqual( runs( root ), [ "a", "b", "c" ], "no lane ran again" );
		for ( const name of [ "a", "b", "c" ] ) {
			assert.match( restart.out, new RegExp( `lane ${name}: unchanged, replayed` ) );
		}
		assert.match( restart.out, /RESULTS \{"a":"a","b":"b","c":"c"\}/ );
	} finally {
		await rm( root, { recursive: true, force: true } );
	}
});

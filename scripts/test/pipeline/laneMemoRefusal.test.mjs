/*
===========================================================================

laneMemoRefusal.test.mjs - a refused kept output reruns the lane that kept it

A lane claims its output and the publication commits its digest; then
another writer changes that file before the lane memo records its
signature. The next build replays the lane (the signature matches) and
the commit refuses the output as not its committed bytes. The refusal
names the output, the memo drops the lane's record, and the build after
that runs the lane again. Before this, a release staging failed the same
commit on every run (the npc manifest after the weather family's rewrite).

The generated root is a temp folder set before the ledger loads, as
publicationLedger.test.mjs does: the commit writes a ledger record.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = await mkdtemp( path.join( os.tmpdir(), "sro-lane-refusal-" ) );
process.env.SRO_GENERATED_ROOT = root;
const { beginPublication, abandonPublication, claimPublicPaths, commitPublication } = await import(
	"../../build/shared/publicationLedger.mjs"
);
const { createLaneMemo } = await import( "../../build/shared/laneMemo.mjs" );

const OWNER = "lane-refusal-test";
const OUTPUT = "/assets/lane-refusal-test/out.json";

test.after( () => rm( root, { recursive: true, force: true } ) );

/*
================
refusalFixture

A public root under the temp generated root holding the lane's output, a
code module for its key and a memo root; memo() opens a memo over them.
================
*/
async function refusalFixture() {
	const publicRoot = path.join( root, "client-public" );
	const memoRoot = path.join( root, "memo" );
	const output = path.join( publicRoot, OUTPUT.slice( 1 ) );
	const module = path.join( root, "step.mjs" );
	await mkdir( path.dirname( output ), { recursive: true } );
	await writeFile( output, "{}" );
	await writeFile( module, "export const step = 1;\n" );
	const logs = [];
	const memo = () =>
		createLaneMemo( {
			upstream: { data: { extracted: "a" }, startup: "s" },
			publicRoot,
			memoRoot,
			log: line => logs.push( line )
		} );
	const inputs = { seeds: [ { file: module, names: [ "step" ] } ] };
	return { memo, inputs, output, memoRoot, logs };
}

test("a kept output the commit refuses drops its lane's record, and the next build runs the lane", async t => {
	t.after( () => abandonPublication() );
	const { memo, inputs, output, memoRoot, logs } = await refusalFixture();
	const counter = { runs: 0 };
	const produce = async () => {
		counter.runs++;
		claimPublicPaths( [ OUTPUT ] );
		return { files: [ OUTPUT ] };
	};

	// The lane runs and its claim commits; another writer then changes the
	// output before the memo records its signature.
	beginPublication( OWNER, { complete: false } );
	const first = memo();
	await first.lane( "lane", inputs, produce );
	await commitPublication();
	await writeFile( output, '{"rewritten":true}' );
	await first.commit();

	// The next build replays the lane and the commit refuses its output.
	beginPublication( OWNER, { complete: false } );
	const second = memo();
	await second.lane( "lane", inputs, produce );
	assert.equal( counter.runs, 1, "the scarred lane replays: its signature matches" );
	const refusal = await commitPublication().then( () => undefined, error => error );
	assert.ok( refusal, "the commit refuses the rewritten output" );
	assert.deepEqual( refusal.refused.map( file => file.toLowerCase() ), [ OUTPUT ] );
	assert.deepEqual( await second.forget( refusal.refused ), [ "lane" ] );
	assert.equal( await stat( path.join( memoRoot, "lane.json" ) ).then( () => true, () => false ), false );
	assert.match( logs.at( -1 ), /lane lane: record dropped/ );
	abandonPublication();

	// The build after that runs the lane, and its fresh claim commits.
	beginPublication( OWNER, { complete: false } );
	const third = memo();
	await third.lane( "lane", inputs, produce );
	assert.equal( counter.runs, 2, "the dropped lane runs again" );
	await commitPublication();
	await third.commit();
});

test("forget leaves a lane that kept none of the refused outputs", async t => {
	t.after( () => abandonPublication() );
	const { memo, inputs } = await refusalFixture();
	const produce = async () => {
		claimPublicPaths( [ OUTPUT ] );
		return { files: [ OUTPUT ] };
	};
	beginPublication( OWNER, { complete: false } );
	const first = memo();
	await first.lane( "other", inputs, produce );
	await commitPublication();
	await first.commit();

	beginPublication( OWNER, { complete: false } );
	const second = memo();
	await second.lane( "other", inputs, produce );
	assert.deepEqual( await second.forget( [ "/assets/somewhere/else.json" ] ), [] );
});

/*
================
A same-size rewrite before a later build failure must run its writer
again on retry, even when the lane memo still matches the file.
================
*/
test( "recovery runs the changed lane before the publication check", async t => {
	t.after( () => abandonPublication() );
	const { memo, inputs, output, logs } = await refusalFixture();
	let runs = 0;
	const produce = async () => {
		runs++;
		claimPublicPaths( [ OUTPUT ] );
		return { files: [ OUTPUT ] };
	};
	beginPublication( OWNER );
	await memo().lane( "recovery", inputs, produce );
	await commitPublication();

	beginPublication( OWNER );
	await writeFile( output, "[]" );
	await memo().lane( "recovery-new", inputs, produce );
	abandonPublication();

	beginPublication( OWNER );
	await memo().lane( "recovery-new", inputs, produce );
	assert.equal( runs, 3 );
	assert.ok( logs.some( line => line.includes( "never committed" ) ) );
	await commitPublication();
} );

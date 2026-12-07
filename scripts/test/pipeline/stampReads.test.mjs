/*
===========================================================================

stampReads.test.mjs - a lane keys what it took from the variant's records, not the files

The variant stamp holds the variant code digest and every setting's
answer beside the arguments the build ran with. Three readers loaded it
whole inside the world lane, so every variant code or setting move reran
the lane (the a7853bdfe rehearsal: "read ...variant-stamp.json changed").
Now:

- the later client the stamp names is a read keyed by that argument
  (stampedVsroRoot): naming another client reruns the lane though both
  trees stayed as they were, and a code move in the stamp does not;
- the archive root is resolved untracked: game reads are keyed by entry
  bytes through the build's tree, so a different root already misses;
- the overlay's producer generation is its content index's root (no
  directory times), falling back to the stamp only while there is none,
  and moving once, never latching, when the first finished index
  appears; a re-settle of the same bytes keeps it.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// The suite opens a publication ("stamp-reads-test"), and the ledger
// resolves the generated root when its module loads: imported
// statically, the run wrote its dirty marker into whatever tree the
// ambient SRO_GENERATED_ROOT named - the real .generated tree on a dev
// box (#5805). Own the root before any build module loads, as
// publicationLedger.test.mjs does; everything else the suite reads
// flows through the fixture's own variant paths.
const GENERATED_ROOT = await mkdtemp( path.join( os.tmpdir(), "sro-stamp-reads-generated-" ) );
process.env.SRO_GENERATED_ROOT = GENERATED_ROOT;
test.after( () => rm( GENERATED_ROOT, { recursive: true, force: true } ) );

const { discoveredName, namedRead, VARIANT_ROOT } = await import( "../../build/graph/action.mjs" );
const { readDigest } = await import( "../../build/graph/readDigests.mjs" );
const { VARIANT_READ, trackReads } = await import( "../../build/graph/reads.mjs" );
const { stampedVsroRoot } = await import( "../../build/shared/laterClientRoot.mjs" );
const { createLaneMemo } = await import( "../../build/shared/laneMemo.mjs" );
const { abandonPublication, beginPublication, claimPublicPaths } = await import(
	"../../build/shared/publicationLedger.mjs"
);
const { ABSENT_GENERATION, variantContentGeneration } = await import( "../../build/shared/treeIdentity.mjs" );
const { resolveGameArchiveRoot } = await import( "../../build/world/paths.mjs" );

// The stamp's format word (variant_stamp.py).
const STAMP_FORMAT = "sro-variant-stamp";
// Two later clients and two variant code digests.
const LATER_X = "E:/later-x";
const LATER_Y = "E:/later-y";
const CODE_A = "a".repeat( 64 );
const CODE_B = "b".repeat( 64 );
// The lane's one output, under the fixture's public root.
const OUTPUT = "/assets/stamp-reads-test/out.json";
// The variant's records beside its tree (treeIdentity.mjs).
const STATE = ".state";
const STAMP = "variant-stamp.json";
const LEDGER = "variant-content";
// The producer's committed index (variant_settle.py, state_document).
const INDEX_FORMAT = "sro-variant-content-index";
const INDEX_VERSION = 2;
// Two content roots, and two directory time sets one settle could record.
const CONTENT_1 = "1".repeat( 64 );
const CONTENT_2 = "2".repeat( 64 );
const TIMES_EARLY = { "Media_extracted": "1000" };
const TIMES_LATE = { "Media_extracted": "2000" };

/*
================
variantFixture

A temp variant tree, a public root holding the lane's output and a memo
root, with a publication open; stamp( fields ) writes the variant's stamp.
================
*/
async function variantFixture( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-stamp-reads-" ) );
	const variant = path.join( root, "variant" ), state = path.join( variant, STATE );
	const publicRoot = path.join( root, "public" ), memoRoot = path.join( root, "memo" );
	const module = path.join( root, "step.mjs" );
	await mkdir( path.join( state, LEDGER ), { recursive: true } );
	await mkdir( path.dirname( path.join( publicRoot, OUTPUT ) ), { recursive: true } );
	await writeFile( path.join( publicRoot, OUTPUT ), "{}" );
	await writeFile( module, "export const step = 1;\n" );
	const logs = [];
	const memo = () => createLaneMemo( { upstream: {}, publicRoot, memoRoot, log: line => logs.push( line ) } );
	const stamp = ( { vsro = LATER_X, code = CODE_A, native } = {} ) =>
		writeFile(
			path.join( state, STAMP ),
			JSON.stringify( { format: STAMP_FORMAT, version: 1, inputs: { code, arguments: { vsro, native } } } )
		);
	const index = ( root, directories = TIMES_EARLY ) =>
		writeFile(
			path.join( state, LEDGER, "index.json" ),
			JSON.stringify( { format: INDEX_FORMAT, version: INDEX_VERSION, index: { root, directories, groups: {} } } )
		);
	beginPublication( "stamp-reads-test", { complete: false } );
	t.after( async () => {
		abandonPublication();
		await rm( root, { recursive: true, force: true } );
	} );
	const seeds = [ { file: module, names: [ "step" ] } ];
	return { variant, state, memo, stamp, index, logs, seeds };
}

/*
================
laneReadingStamp

A lane that takes the later client from the stamp and claims its output.
================
*/
function laneReadingStamp( variant, counter ) {
	return async () => {
		counter.runs++;
		counter.later = stampedVsroRoot( variant );
		claimPublicPaths( [ OUTPUT ] );
		return { later: counter.later };
	};
}

test("a lane reruns when the stamp names another later client, and not for a code move", async t => {
	const f = await variantFixture( t );
	const counter = { runs: 0 };
	await f.stamp( { vsro: LATER_X, code: CODE_A } );
	const first = f.memo();
	await first.lane( "world", { seeds: f.seeds }, laneReadingStamp( f.variant, counter ) );
	await first.commit();

	await f.stamp( { vsro: LATER_X, code: CODE_B } );
	const moved = f.memo();
	await moved.lane( "world", { seeds: f.seeds }, laneReadingStamp( f.variant, counter ) );
	await moved.commit();
	assert.equal( counter.runs, 1, "a variant code move in the stamp must not rerun the lane" );

	await f.stamp( { vsro: LATER_Y, code: CODE_B } );
	await f.memo().lane( "world", { seeds: f.seeds }, laneReadingStamp( f.variant, counter ) );
	assert.equal( counter.runs, 2, "naming another later client reruns the lane" );
	assert.equal( counter.later, LATER_Y );
	assert.match( f.logs.findLast( line => line.includes( ": runs (" ) ), /variant:.*\|argument:vsro changed/ );
});

test("the stamp read names the variant and the argument; the stamp file is no read", async t => {
	const f = await variantFixture( t );
	await f.stamp();
	const { reads, opaque } = await trackReads( async () => stampedVsroRoot( f.variant ), { complete: true } );
	const read = `${VARIANT_READ}${path.resolve( f.variant )}|argument:vsro`;
	assert.deepEqual( [ ...reads ], [ read ] );
	assert.equal( opaque, undefined );
	const before = await readDigest( read );
	await f.stamp( { vsro: LATER_Y } );
	assert.notEqual( await readDigest( read ), before );
	assert.deepEqual( discoveredName( { discoverRoots: {} }, read ), [
		VARIANT_ROOT,
		read.slice( VARIANT_READ.length )
	] );
	assert.equal( namedRead( VARIANT_ROOT, read.slice( VARIANT_READ.length ) ), read );
});

test("the archive root is resolved untracked: the stamp keys nothing", async t => {
	const f = await variantFixture( t );
	await f.stamp( { native: path.join( f.variant, "..", "native", "extracted" ) } );
	const { result, reads } = await trackReads( async () => resolveGameArchiveRoot( f.variant ), { complete: true } );
	assert.equal( result, path.resolve( f.variant, "..", "native" ) );
	assert.deepEqual( [ ...reads ], [] );
});

test("a stamp naming the client itself resolves to it, not its parent", async t => {
	const f = await variantFixture( t );
	const client = path.resolve( f.variant, "..", "native" );
	await mkdir( client, { recursive: true } );
	await writeFile( path.join( client, "Media.pk2" ), "" );
	await f.stamp( { native: client } );
	const { result, reads } = await trackReads( async () => resolveGameArchiveRoot( f.variant ), { complete: true } );
	assert.equal( result, client );
	assert.deepEqual( [ ...reads ], [] );
});

test("the producer generation follows the content index, and the stamp only while there is none", async t => {
	const f = await variantFixture( t );
	assert.equal( variantContentGeneration( f.variant ), ABSENT_GENERATION );

	await f.stamp( { code: CODE_A } );
	const fromStamp = variantContentGeneration( f.variant );
	await f.stamp( { code: CODE_B } );
	assert.notEqual( variantContentGeneration( f.variant ), fromStamp, "without an index the stamp is the generation" );

	await f.index( CONTENT_1 );
	const fromIndex = variantContentGeneration( f.variant );
	assert.notEqual( fromIndex, fromStamp, "the first finished index moves the generation once" );
	await f.stamp( { code: CODE_A } );
	assert.equal( variantContentGeneration( f.variant ), fromIndex, "a code move with the same content keeps it" );
	await f.index( CONTENT_1, TIMES_LATE );
	assert.equal(
		variantContentGeneration( f.variant ),
		fromIndex,
		"a settle that moved only directory times keeps it"
	);
	await f.index( CONTENT_2 );
	assert.notEqual( variantContentGeneration( f.variant ), fromIndex, "new content moves it" );

	await writeFile( path.join( f.state, LEDGER, "pending.json" ), "{}" );
	assert.match( variantContentGeneration( f.variant ), /^stamp:/, "an unfinished commit falls back to the stamp" );
});

/*
================
laneReadingGeneration

A lane that binds to the overlay's producer generation, as the region
ledger does, and claims its output.
================
*/
function laneReadingGeneration( variant, counter ) {
	return async () => {
		counter.runs++;
		const generation = variantContentGeneration( variant );
		claimPublicPaths( [ OUTPUT ] );
		return { generation };
	};
}

test("a lane bound to the generation replays across a re-settle of the same bytes", async t => {
	const f = await variantFixture( t );
	const counter = { runs: 0 };
	await f.stamp( { code: CODE_A } );
	await f.index( CONTENT_1, TIMES_EARLY );
	const first = f.memo();
	await first.lane( "world", { seeds: f.seeds }, laneReadingGeneration( f.variant, counter ) );
	await first.commit();

	// The next release: new variant code, the steps rerun to the same bytes,
	// the settle records new directory times.
	await f.stamp( { code: CODE_B } );
	await f.index( CONTENT_1, TIMES_LATE );
	const settled = f.memo();
	await settled.lane( "world", { seeds: f.seeds }, laneReadingGeneration( f.variant, counter ) );
	await settled.commit();
	assert.equal( counter.runs, 1 );

	await f.index( CONTENT_2, TIMES_LATE );
	await f.memo().lane( "world", { seeds: f.seeds }, laneReadingGeneration( f.variant, counter ) );
	assert.equal( counter.runs, 2, "new content reruns it" );
	assert.match( f.logs.findLast( line => line.includes( ": runs (" ) ), /variant:.*\|generation changed/ );
});

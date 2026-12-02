/*
===========================================================================

imagePassStamp.test.mjs - an unchanged full image pass is skipped whole

The full pass (convertImagesRunner.mjs fullImagePass) with its steps
handed in, and its key (images/imagePassStamp.mjs imagePassKey) with its
sources handed in. A pass runs when nothing vouches for the last one;
after a success the next pass is skipped until the converter's code, its
toolchain, the extracted tree, the converted-image tree's manifests or a
converted image itself moves; a failed pass leaves no stamp;
SRO_FORCE_IMAGE_CONVERT=1 always runs. The converted images' check
(convertedImagesStand) runs over real files.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { convertedImagesStand, IMAGE_PASS_STAMP, imagePassKey } from "../../build/images/imagePassStamp.mjs";
import { fullImagePass } from "../../build/shared/convertImagesRunner.mjs";

const SKIPPED = /unchanged since the last full pass; skipped/;
// The converter's record of its outputs (convert_images.py).
const RECORD_FORMAT = "sro-image-output-digests";
// A time the converter could have recorded, in seconds.
const RECORDED_SECONDS = 1_700_000_000;

/*
================
world

One tree as the pass sees it: the converter's code, its toolchain, the
data roots, whether the converted images stand, and the stamps on disk.
passSteps( world ) are the pass's steps over it; each conversion is
counted, lays the converted images down, and exits with world.status.
================
*/
function world() {
	return {
		code: "code-1",
		toolchain: "python 3.12; pillow 12; ffmpeg 6",
		roots: { extracted: "tree-1", "rebuild-assets": "images-1" },
		imagesStand: true,
		// Whether the converter leaves its record of the images it wrote.
		recordsOutputs: true,
		stamps: new Map(),
		conversions: [],
		logged: [],
		status: 0
	};
}

/*
================
passSteps
================
*/
function passSteps( tree, force = false ) {
	const sources = {
		toolchain: async () => tree.toolchain,
		dataRoots: async () => tree.roots,
		convertedImagesStand: async () => tree.imagesStand
	};
	return {
		codeHash: async () => tree.code,
		passKey: converterHash => imagePassKey( converterHash, sources ),
		stampIsCurrent: async ( name, hash ) => tree.stamps.get( name ) === hash,
		invalidateStamp: async name => tree.stamps.delete( name ),
		writeStamp: async ( name, hash ) => tree.stamps.set( name, hash ),
		convert: async forced => {
			tree.conversions.push( forced );
			tree.imagesStand = tree.status === 0 && tree.recordsOutputs;
			return { status: tree.status };
		},
		force,
		log: line => tree.logged.push( line )
	};
}

test("the first pass runs; the next one, with nothing moved, is skipped whole", async () => {
	const tree = world();
	assert.deepEqual( await fullImagePass( passSteps( tree ) ), { status: 0 } );
	assert.deepEqual( tree.conversions, [ false ] );
	assert.deepEqual( await fullImagePass( passSteps( tree ) ), { status: 0 } );
	assert.deepEqual( tree.conversions, [ false ], "no second conversion" );
	assert.match( tree.logged.at( -1 ), SKIPPED );
});

test("the stamp is keyed on what the pass left, not on what it found", async () => {
	const tree = world();
	const steps = passSteps( tree );
	// The pass converts an image: the converted tree's manifest moves under it.
	steps.convert = async () => {
		tree.conversions.push( false );
		tree.roots = { ...tree.roots, "rebuild-assets": "images-2" };
		return { status: 0 };
	};
	await fullImagePass( steps );
	await fullImagePass( passSteps( tree ) );
	assert.equal( tree.conversions.length, 1, "the pass after it finds its own result and is skipped" );
});

for (
	const [what, move] of [
		[ "the converter's code", tree => tree.code = "code-2" ],
		[ "the toolchain", tree => tree.toolchain = "python 3.12; pillow 13; ffmpeg 6" ],
		[ "the extracted tree", tree => tree.roots = { ...tree.roots, extracted: "tree-2" } ],
		[
			"the converted-image tree's manifests",
			tree => tree.roots = { ...tree.roots, "rebuild-assets": "images-2" }
		],
		[ "a converted image (gone, with the manifests intact)", tree => tree.imagesStand = false ]
	]
) {
	test(`a pass runs again when ${what} moved`, async () => {
		const tree = world();
		await fullImagePass( passSteps( tree ) );
		move( tree );
		await fullImagePass( passSteps( tree ) );
		assert.equal( tree.conversions.length, 2 );
	});
}

test("a failed pass leaves no stamp, so the next pass runs", async () => {
	const tree = world();
	await fullImagePass( passSteps( tree ) );
	tree.roots = { ...tree.roots, extracted: "tree-2" };
	tree.status = 1;
	assert.deepEqual( await fullImagePass( passSteps( tree ) ), { status: 1 } );
	assert.equal( tree.stamps.has( IMAGE_PASS_STAMP ), false );
	tree.status = 0;
	// Back on the tree the first pass stamped: that stamp is gone with the failure.
	tree.roots = { ...tree.roots, extracted: "tree-1" };
	await fullImagePass( passSteps( tree ) );
	assert.equal( tree.conversions.length, 3 );
});

test("a pass that leaves no record of its outputs is never stamped, so every pass after it runs", async () => {
	// A converter that succeeds and leaves no image-output-digests.json (or
	// an empty or foreign one): nothing says its images are on disk.
	const tree = world();
	tree.recordsOutputs = false;
	assert.deepEqual( await fullImagePass( passSteps( tree ) ), { status: 0 } );
	assert.equal( tree.stamps.has( IMAGE_PASS_STAMP ), false, "no stamp for a tree with no key" );
	await fullImagePass( passSteps( tree ) );
	await fullImagePass( passSteps( tree ) );
	assert.equal( tree.conversions.length, 3, "each pass ran" );
	// Once the converter records its outputs again, the pass after it is skipped.
	tree.recordsOutputs = true;
	await fullImagePass( passSteps( tree ) );
	await fullImagePass( passSteps( tree ) );
	assert.equal( tree.conversions.length, 4 );
});

test("images that stop standing after a stamped pass are not skipped over", async () => {
	const tree = world();
	await fullImagePass( passSteps( tree ) );
	tree.imagesStand = false;
	tree.recordsOutputs = false;
	await fullImagePass( passSteps( tree ) );
	await fullImagePass( passSteps( tree ) );
	assert.equal( tree.conversions.length, 3, "the stamped key is never matched by a tree with no key" );
});

test("a process that names no data roots has no key: its pass always runs", async () => {
	// The outdoor pass and the focused publishers until they name them.
	const unnamed = { toolchain: async () => "t", convertedImagesStand: async () => true };
	assert.equal( await imagePassKey( "c", unnamed ), null );
	const tree = world();
	const steps = passSteps( tree );
	steps.passKey = converterHash => imagePassKey( converterHash, unnamed );
	await fullImagePass( steps );
	await fullImagePass( steps );
	assert.equal( tree.conversions.length, 2 );
	assert.equal( tree.stamps.has( IMAGE_PASS_STAMP ), false );
});

test("the key of a tree whose converted images do not stand is null", async () => {
	const sources = stand => ({
		toolchain: async () => "t",
		dataRoots: async () => ({ extracted: "x", "rebuild-assets": "y" }),
		convertedImagesStand: async () => stand
	});
	assert.equal( await imagePassKey( "c", sources( false ) ), null );
	assert.equal( typeof await imagePassKey( "c", sources( true ) ), "string" );
});

test("the force switch runs the pass whatever is stamped, and says so to the converter", async () => {
	const tree = world();
	await fullImagePass( passSteps( tree ) );
	await fullImagePass( passSteps( tree, true ) );
	assert.deepEqual( tree.conversions, [ false, true ] );
});

test("a root the fingerprint does not name never keys as another root's hash", async () => {
	const sources = roots => ({
		toolchain: async () => "t",
		dataRoots: async () => roots,
		convertedImagesStand: async () => true
	});
	const both = await imagePassKey( "c", sources( { extracted: "x", "rebuild-assets": "y" } ) );
	const swapped = await imagePassKey( "c", sources( { extracted: "y", "rebuild-assets": "x" } ) );
	const missing = await imagePassKey( "c", sources( { extracted: "x" } ) );
	assert.equal( new Set( [ both, swapped, missing ] ).size, 3 );
});

/*
================
convertedTree

A converted-image tree of two images under a temp root, with the
converter's record of them as the files stand: { root, record, images,
check }. Removed when the test ends.
================
*/
async function convertedTree( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-image-pass-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const images = path.join( root, "images" ), record = path.join( root, "image-output-digests.json" );
	const entries = {};
	for ( const name of [ "Data_extracted/a.png", "Map_extracted/b.png" ] ) {
		const file = path.join( images, name );
		await mkdir( path.dirname( file ), { recursive: true } );
		await writeFile( file, name );
		await utimes( file, RECORDED_SECONDS, RECORDED_SECONDS );
		const info = await stat( file, { bigint: true } );
		entries[name] = [ Number( info.size ), Number( info.mtimeNs ), "sha" ];
	}
	await writeFile( record, JSON.stringify( { format: RECORD_FORMAT, entries } ) );
	return { root, record, images, check: () => convertedImagesStand( record, images ) };
}

test("converted images stand while each has the size and time the converter recorded", async t => {
	const tree = await convertedTree( t );
	assert.equal( await tree.check(), true );
});

test("a converted image that is gone, rewritten or re-timed does not stand", async t => {
	const gone = await convertedTree( t );
	await rm( path.join( gone.images, "Map_extracted", "b.png" ) );
	assert.equal( await gone.check(), false, "gone" );

	const rewritten = await convertedTree( t );
	const file = path.join( rewritten.images, "Data_extracted", "a.png" );
	await writeFile( file, "another size" );
	await utimes( file, RECORDED_SECONDS, RECORDED_SECONDS );
	assert.equal( await rewritten.check(), false, "another size at the recorded time" );

	const retimed = await convertedTree( t );
	const touched = path.join( retimed.images, "Data_extracted", "a.png" );
	await utimes( touched, RECORDED_SECONDS + 1, RECORDED_SECONDS + 1 );
	assert.equal( await retimed.check(), false, "the same bytes at another time" );
});

test("no record, an empty record or another format stands for nothing", async t => {
	const tree = await convertedTree( t );
	await writeFile( tree.record, JSON.stringify( { format: RECORD_FORMAT, entries: {} } ) );
	assert.equal( await tree.check(), false, "empty" );
	await writeFile( tree.record, JSON.stringify( { format: "something-else", entries: { a: [ 1, 2, "x" ] } } ) );
	assert.equal( await tree.check(), false, "another format" );
	await rm( tree.record );
	assert.equal( await tree.check(), false, "absent" );
});

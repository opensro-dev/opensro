/*
===========================================================================

fontActions.test.mjs - the packaged font repairs replay from the action store

A game tree of temp files stands in for the game's fonts, a temp tree for
the public tree (no game data, no fontTools: the repair is injected). A warm run repairs nothing
and still claims every served font; a changed source byte or a new
fontTools repairs again; a touched source does not; a deleted served font
comes back from the store without a repair. The Windows atlas child
declares the faces and GDI libraries it reads.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// The public tree is resolved when the build modules load: point it at a
// temp tree first, so claims name /assets/fonts/... paths under it.
const scratch = await mkdtemp( path.join( os.tmpdir(), "sro-font-actions-" ) );
process.env.SRO_GENERATED_ROOT = path.join( scratch, "generated" );
const { PACKAGED_FONTS, gdiAtlasReads, repairPackagedFonts } = await import( "../../build/shared/fontResources.mjs" );
const { openStore } = await import( "../../build/graph/store.mjs" );
const { openFileHashCache } = await import( "../../build/shared/fileHashCache.mjs" );
const { abandonPublication, beginPublication, recordClaims } = await import(
	"../../build/shared/publicationLedger.mjs"
);
const { FONT_FOLDER, fontPublicRoot } = await import( "../../build/shared/resourceIo.mjs" );
const { useGameFiles } = await import( "./gameFilesFixture.mjs" );

test.after( () => rm( scratch, { recursive: true, force: true } ) );

/*
================
fixture

The game's fonts as game files, the real public font folder of the temp
generated root, a store of the test's own. repairs counts the repairs;
the fake repair writes the source bytes reversed. source names a font's
game file on disk, for a test to change.
================
*/
async function fixture( t ) {
	const root = await mkdtemp( path.join( scratch, "case-" ) );
	await rm( fontPublicRoot, { recursive: true, force: true } );
	await mkdir( fontPublicRoot, { recursive: true } );
	const game = useGameFiles(
		t,
		Object.fromEntries( PACKAGED_FONTS.map( font => [ `${FONT_FOLDER}/${font.sourceFile}`, font.role ] ) )
	);
	const source = font => path.join( game.root, ...`${FONT_FOLDER}/${font.sourceFile}`.split( "/" ) );
	const store = await openStore( {
		root: path.join( root, "store" ),
		hashCache: await openFileHashCache( path.join( root, "hash-cache.json" ) )
	} );
	t.after( () => store.shutdown() );
	const repairs = [];
	const run = ( toolchain = "fontTools 4.63.0" ) =>
		repairPackagedFonts( fontPublicRoot, {
			store,
			toolchain,
			repair: async ( bytes, target ) => {
				repairs.push( path.basename( target ) );
				await writeFile( target, Buffer.from( bytes ).reverse() );
			}
		} );
	return { source, repairs, run };
}

test("a warm run repairs nothing and still claims every served font", async t => {
	const f = await fixture( t );
	await f.run();
	assert.equal( f.repairs.length, PACKAGED_FONTS.length );
	f.repairs.length = 0;
	const claims = new Set();
	beginPublication( "font-actions-test" );
	try {
		await recordClaims( claims, () => f.run() );
	} finally {
		abandonPublication();
	}
	assert.deepEqual( f.repairs, [] );
	assert.deepEqual( [ ...claims ].sort(), PACKAGED_FONTS.map( font => `/assets/fonts/${font.publicFile}` ).sort() );
});

test("a changed source or a new fontTools repairs again; a touched source does not", async t => {
	const f = await fixture( t );
	await f.run();
	f.repairs.length = 0;
	const [first] = PACKAGED_FONTS;
	const source = f.source( first );
	const later = new Date( Date.now() + 60_000 );
	await utimes( source, later, later );
	await f.run();
	assert.deepEqual( f.repairs, [], "a touch keeps the key" );
	await writeFile( source, "changed" );
	await f.run();
	assert.deepEqual( f.repairs, [ first.publicFile ] );
	assert.equal( await readFile( path.join( fontPublicRoot, first.publicFile ), "utf8" ), "degnahc" );
	f.repairs.length = 0;
	await f.run( "fontTools 4.64.0" );
	assert.equal( f.repairs.length, PACKAGED_FONTS.length );
});

test("a deleted served font comes back from the store without a repair", async t => {
	const f = await fixture( t );
	await f.run();
	f.repairs.length = 0;
	const [first] = PACKAGED_FONTS;
	const served = path.join( fontPublicRoot, first.publicFile );
	const bytes = await readFile( served );
	await rm( served );
	await f.run();
	assert.deepEqual( f.repairs, [] );
	assert.deepEqual( await readFile( served ), bytes );
});

test("the Windows atlas declares the Arial faces and GDI libraries under the named Windows folder", () => {
	const root = path.join( scratch, "windows" );
	const reads = gdiAtlasReads( { SystemRoot: root } );
	assert.ok( reads.every( file => file.startsWith( root ) ), "every read under SystemRoot" );
	assert.ok( reads.some( file => file.toLowerCase().endsWith( "arial.ttf" ) ), "the normal face" );
	assert.ok( reads.some( file => file.toLowerCase().endsWith( "arialbd.ttf" ) ), "the bold face" );
	assert.ok( reads.some( file => file.toLowerCase().endsWith( "seguisym.ttf" ) ), "the star's symbol face" );
	assert.ok( reads.some( file => file.toLowerCase().endsWith( "gdi32.dll" ) ), "the rasterizer" );
	assert.deepEqual( gdiAtlasReads( { windir: root } ), reads, "windir when SystemRoot is unset" );
});

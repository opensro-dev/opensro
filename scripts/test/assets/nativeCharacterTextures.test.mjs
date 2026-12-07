/*
===========================================================================

nativeCharacterTextures.test.mjs - preservation of authored DDS mip blocks

Fixture bytes distinguish authored levels from native-generated suffixes.
Malformed chains must fail before an output can become a published cache.
On Windows a portable cache entry is regenerated once D3DX is available.
The warm-build ledger trusts a verdict only while its entry's bytes stand,
a touched but unchanged source keeps its verdict by digest, and a void
ledger names why (#5204 item 7).

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openFileHashCache } from "../../build/shared/fileHashCache.mjs";
import {
	compressedSource,
	ledgerVoidReason,
	openTextureLedger,
	pendingTextures,
	preserveAuthoredMips,
	pruneUnnamedTextures,
	saveSweep,
	sweepReport,
	sweepSource,
	validateCharacterTexture,
	verdictHolds
} from "../../build/shared/nativeCharacterTextures.mjs";
import { D3DX, PORTABLE } from "../../build/shared/nativeMipGenerator.mjs";
import { buildGameTree } from "../../lib/gameTree.mjs";
import { withGameFiles } from "../pipeline/gameFilesFixture.mjs";

const DXT1 = 0x31545844;
const DXT3 = 0x33545844;
const DXT5 = 0x35545844;
const DDJ_DDS_HEADER = 148;
const NTX_HEADER = 20;

/*
================
fixture

Each 4x4 source has one authored block and needs two smaller mip levels.
The generated base deliberately differs to detect accidental recompression.
================
*/
function fixture( format, levels = 1 ) {
	const blockBytes = format === DXT1 ? 8 : 16;
	const source = Buffer.alloc( DDJ_DDS_HEADER + levels * blockBytes, 0 );
	source.write( "JMXVDDJ 1000", 0, "ascii" );
	source.write( "DDS ", 20, "ascii" );
	source.writeUInt32LE( 124, 24 );
	source.writeUInt32LE( 4, 32 );
	source.writeUInt32LE( 4, 36 );
	source.writeUInt32LE( levels, 48 );
	source.writeUInt32LE( format, 104 );
	source.fill( 0x39, DDJ_DDS_HEADER );
	const generated = Buffer.alloc( NTX_HEADER + 3 * blockBytes, 0x72 );
	generated.writeUInt32LE( 0x3158544e, 0 );
	generated.writeUInt32LE( 4, 4 );
	generated.writeUInt32LE( 4, 8 );
	generated.writeUInt32LE( format, 12 );
	generated.writeUInt32LE( 3, 16 );
	return { source, generated, blockBytes };
}

test("authored BC1/BC2/BC3 blocks survive and only missing mips come from the native loader", () => {
	for ( const format of [ DXT1, DXT3, DXT5 ] ) {
		for ( const levels of [ 1, 3 ] ) {
			const { source, generated, blockBytes } = fixture( format, levels );
			const result = preserveAuthoredMips( source, generated );
			assert.deepEqual(
				result.subarray( NTX_HEADER, NTX_HEADER + levels * blockBytes ),
				source.subarray( DDJ_DDS_HEADER )
			);
			assert.deepEqual(
				result.subarray( NTX_HEADER + levels * blockBytes ),
				generated.subarray( NTX_HEADER + levels * blockBytes )
			);
			assert.equal( generated[NTX_HEADER], 0x72 );
			assert.equal( validateCharacterTexture( source, result ).levels, levels );
		}
	}
});

test("native admission rejects changed formats, missing blocks and corrupt authored output", () => {
	const { source, generated } = fixture( DXT1 );
	assert.throws( () => validateCharacterTexture( source, generated ), /authored mip/ );
	assert.throws( () => preserveAuthoredMips( source.subarray( 0, source.length - 1 ), generated ), /Truncated/ );
	assert.throws( () => preserveAuthoredMips( source, generated.subarray( 0, generated.length - 1 ) ), /Truncated/ );
	const changed = Buffer.from( generated );
	changed.writeUInt32LE( DXT3, 12 );
	assert.throws( () => preserveAuthoredMips( source, changed ), /format/ );
	const unsupported = Buffer.from( source );
	unsupported.writeUInt32LE( 0x32545844, 104 );
	assert.equal( compressedSource( unsupported ), null );
});

test("a surface smaller than one block stays out of native mip generation", () => {
	for ( const [width, height] of [ [ 2, 2 ], [ 4, 2 ], [ 1, 4 ] ] ) {
		const { source } = fixture( DXT5 );
		source.writeUInt32LE( height, 32 );
		source.writeUInt32LE( width, 36 );
		assert.equal( compressedSource( source ), null, `${width}x${height}` );
	}
	assert.equal( compressedSource( fixture( DXT5 ).source ).width, 4 );
});

/*
================
selector

A generator selection that records how often it ran.
================
*/
function selector( kind ) {
	const calls = { count: 0 };
	return {
		calls,
		select: async () => {
			calls.count++;
			if ( kind instanceof Error ) throw kind;
			return kind;
		}
	};
}

test("a Windows build regenerates a portable entry once D3DX is available", async () => {
	const { select } = selector( D3DX );
	const pending = await pendingTextures(
		[ { item: "missing", cached: null }, { item: "portable", cached: PORTABLE } ],
		"win32",
		select
	);
	assert.deepEqual( pending, { kind: D3DX, items: [ "missing", "portable" ] } );
});

test("an opted-in Windows build without D3DX keeps its portable entries", async () => {
	const { select } = selector( PORTABLE );
	assert.equal( await pendingTextures( [ { item: "portable", cached: PORTABLE } ], "win32", select ), null );
});

test("a Windows build that cannot create the device and did not opt in fails", async () => {
	const { select } = selector( Error( "[native-mips] D3DX unavailable (CreateDevice failed)" ) );
	await assert.rejects(
		pendingTextures( [ { item: "portable", cached: PORTABLE } ], "win32", select ),
		/D3DX unavailable/
	);
});

test("other systems keep portable entries without selecting a generator", async () => {
	const { calls, select } = selector( PORTABLE );
	assert.equal( await pendingTextures( [ { item: "portable", cached: PORTABLE } ], "linux", select ), null );
	assert.equal( calls.count, 0 );
});

/*
================
withLedgerRoot

A temp folder holding one cache entry, entry.texture, and a hash cache
that has seen it.
================
*/
async function withLedgerRoot( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-texture-ledger-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const entry = path.join( root, "entry.texture" );
	await writeFile( entry, "entry-bytes" );
	const hashCache = await openFileHashCache( path.join( root, "hash-cache.json" ) );
	const targetSha256 = hashCache.noteFileBytes( entry, await stat( entry ), await readFile( entry ) );
	return { root, entry, hashCache, verdict: { kind: D3DX, target: "entry.texture", targetSha256 } };
}

test("a validated verdict holds while its entry keeps its bytes", async ( t ) => {
	const { root, entry, hashCache, verdict } = await withLedgerRoot( t );
	assert.equal( await verdictHolds( verdict, hashCache, root ), true );
	assert.equal( await verdictHolds( { plain: true }, hashCache, root ), true );
	await writeFile( entry, "other-bytes" );
	assert.equal( await verdictHolds( verdict, hashCache, root ), false, "a rewritten entry was trusted" );
	await rm( entry );
	assert.equal( await verdictHolds( verdict, hashCache, root ), false, "a missing entry was trusted" );
});

test("a portable verdict on Windows is never trusted, since D3DX may replace it", async ( t ) => {
	const { root, hashCache, verdict } = await withLedgerRoot( t );
	const portable = { ...verdict, kind: PORTABLE };
	assert.equal( await verdictHolds( portable, hashCache, root ), process.platform !== "win32" );
});

test("the prune removes unnamed idle entries and keeps named, recent and foreign files", async ( t ) => {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-texture-prune-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const old = new Date( Date.now() - 30 * 24 * 60 * 60 * 1000 );
	for ( const name of [ "named.texture", "stale.texture", "fresh.texture", "notes.txt" ] ) {
		await writeFile( path.join( root, name ), "entry" );
	}
	await utimes( path.join( root, "named.texture" ), old, old );
	await utimes( path.join( root, "stale.texture" ), old, old );
	await utimes( path.join( root, "notes.txt" ), old, old );
	const verdicts = {
		abc: { kind: D3DX, target: "named.texture", targetSha256: "0".repeat( 64 ) },
		def: { plain: true }
	};
	assert.deepEqual( await pruneUnnamedTextures( verdicts, root ), [ "stale.texture" ] );
	await stat( path.join( root, "named.texture" ) );
	await stat( path.join( root, "fresh.texture" ) );
	await stat( path.join( root, "notes.txt" ) );
	await assert.rejects( stat( path.join( root, "stale.texture" ) ) );
});

test("the ledger round-trips and is void under other code or generators", async ( t ) => {
	const { root, hashCache, verdict } = await withLedgerRoot( t );
	const ledgerPath = path.join( root, "ledger.json" );
	await saveSweep( { hashCache, ledgerPath, verdicts: { abc: verdict } } );
	assert.deepEqual( { ...(await openTextureLedger( ledgerPath )) }, { abc: verdict } );
	const saved = JSON.parse( await readFile( ledgerPath, "utf8" ) );
	await writeFile( ledgerPath, JSON.stringify( { ...saved, module: "other" } ) );
	assert.deepEqual( { ...(await openTextureLedger( ledgerPath )) }, {} );
	await writeFile( ledgerPath, JSON.stringify( { ...saved, generators: { ...saved.generators, d3dx: "other" } } ) );
	assert.deepEqual( { ...(await openTextureLedger( ledgerPath )) }, {} );
	assert.deepEqual( { ...(await openTextureLedger( path.join( root, "absent.json" ) )) }, {} );
});

test("an unchanged source keeps its verdict by digest; a changed one does not", async ( t ) => {
	const { root, hashCache, verdict } = await withLedgerRoot( t );
	const source = "Data/source.ddj";
	/*
	================
	sweep

	A fresh sweep over the recorded verdict: the tree's digest of the
	source names the verdict, as the build's sweep (buildNativeCharacterTextures) holds it.
	================
	*/
	await withGameFiles( { [source]: "source-bytes" }, async () => {
		const tree = buildGameTree();
		const digest = await tree.digest( source );
		const sweep = () => ({
			hashCache,
			known: { [digest]: verdict },
			verdicts: {},
			entries: [],
			seen: new Set(),
			root,
			tree
		});
		const warm = sweep();
		assert.equal( await sweepSource( source, warm ), "byDigest" );
		assert.deepEqual( warm.verdicts, { [digest]: verdict } );
		assert.deepEqual( warm.entries, [], "a kept verdict queues nothing to generate" );
	} );
	// New bytes are a new digest with no verdict: classified again (not a DDJ: plain).
	await withGameFiles( { [source]: "other-bytes" }, async () => {
		const tree = buildGameTree();
		const changed = {
			hashCache,
			known: {},
			verdicts: {},
			entries: [],
			seen: new Set(),
			root,
			tree
		};
		assert.equal( await sweepSource( source, changed ), "plain" );
	} );
});

test("a void ledger names why, and the sweep reports its paths", async ( t ) => {
	const { root, hashCache, verdict } = await withLedgerRoot( t );
	const ledgerPath = path.join( root, "ledger.json" );
	await saveSweep( { hashCache, ledgerPath, verdicts: { abc: verdict } } );
	const saved = JSON.parse( await readFile( ledgerPath, "utf8" ) );
	assert.equal( ledgerVoidReason( saved ), null );
	assert.equal( ledgerVoidReason( undefined ), "no ledger" );
	assert.equal( ledgerVoidReason( { ...saved, version: -1 } ), "another ledger format" );
	assert.equal( ledgerVoidReason( { ...saved, module: "other" } ), "this module's code changed" );
	assert.equal(
		ledgerVoidReason( { ...saved, generators: { ...saved.generators, [D3DX]: "other" } } ),
		"generator code changed: " + D3DX
	);
	assert.equal(
		sweepReport( 3, { byDigest: 2, validated: 1 }, null ),
		"Native character textures: 3 sources (2 byDigest, 1 validated); ledger current"
	);
	assert.equal( sweepReport( 0, {}, "no ledger" ), "Native character textures: 0 sources (none); ledger no ledger" );
});

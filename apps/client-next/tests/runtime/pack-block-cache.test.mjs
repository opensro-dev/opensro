/*
===========================================================================

pack-block-cache.test.mjs - the pack reader keeps few blocks in memory

A block only serves the members beside the one that fetched it, and every
demanded member is verified into the persistent store, so the block cache
(packs/blocks.ts) holds 16 MiB, not a scene's worth: on a phone
that memory counts against the tab. A device that reports 4 GiB or more
holds 64 MiB, as a world entry's members are not wanted together. Past the
budget the oldest block is dropped and a later read of it downloads again.

A block is found by where an entry's bytes sit in the pack: an alias, its
member's entry under another path, reads the member's block.

The blocks serve a wave of reads (a world entry, a teleport): once no read
has come for 15 s they are all let go, as the persistent store already
holds every demanded member.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";

const { createPackBlocks } = await import(
	sourceFileUrl( path.join( root, "src/engine/runtime/assets/worker/packs/blocks.ts" ) ).href
);

const MIB = 1 << 20;
const DATA_START = 12;
const PHONE_BLOCKS = 16;
const ROOMY_BLOCKS = 64;
const ROOMY_DEVICE_GIB = 8;
const PHONE_DEVICE_GIB = 2;
const BLOCK_IDLE_MS = 15_000;

/*
================
largePack

A pack of count equal members. At the default size each has its own block.
================
*/
function largePack( count, span = MIB ) {
	const entries = Array.from( { length: count }, ( _, i ) => ({
		publicPath: `/assets/m${i}.bin`,
		path: `m${i}.bin`,
		packPath: "large.pack",
		offset: i * span,
		length: span,
		span: span,
		mime: "application/octet-stream",
		sha256: `member-${i}`
	}) );
	return { path: "/packs/large.pack", bytes: DATA_START + count * span, sha256: "large", assetCount: count, entries };
}

/*
================
assertKeeps

Reads more blocks than kept, then the kept ones again (no download),
then the oldest (downloaded again).
================
*/
async function assertKeeps( kept ) {
	const downloads = [];
	const blocks = createPackBlocks( async ( url, limit, signal, range ) => {
		downloads.push( range.start );
		return new Uint8Array( range.end - range.start + 1 );
	}, new AbortController().signal );
	const pack = largePack( kept + PHONE_BLOCKS );
	const read = entry => blocks.read( "https://assets.test", pack, DATA_START, entry );
	for ( const entry of pack.entries ) await read( entry );
	assert.equal( downloads.length, pack.entries.length );
	for ( const entry of pack.entries.slice( -kept ) ) await read( entry );
	assert.equal( downloads.length, pack.entries.length, `the ${kept} most recent blocks are still in memory` );
	await read( pack.entries[0] );
	assert.equal( downloads.length, pack.entries.length + 1, "an older block was let go and is read again" );
	blocks.dispose();
}

/*
================
withDeviceMemory

The test's run with navigator reporting gib of device memory.
================
*/
async function withDeviceMemory( gib, run ) {
	const before = Object.getOwnPropertyDescriptor( globalThis, "navigator" );
	Object.defineProperty( globalThis, "navigator", { value: { deviceMemory: gib }, configurable: true } );
	try {
		await run();
	} finally {
		if ( before ) Object.defineProperty( globalThis, "navigator", before );
		else Reflect.deleteProperty( globalThis, "navigator" );
	}
}

test("small devices share nearby members without pulling a full MiB of unrelated data", async () => {
	for ( const gib of [ undefined, PHONE_DEVICE_GIB, ROOMY_DEVICE_GIB ] ) {
		await withDeviceMemory( gib, async () => {
			const ranges = [];
			const blocks = createPackBlocks( async ( url, limit, signal, range ) => {
				ranges.push( [ range.start - DATA_START, range.end + 1 - DATA_START ] );
				return new Uint8Array( range.end - range.start + 1 );
			}, new AbortController().signal );
			const pack = largePack( 8, MIB / 8 );
			for ( const entry of pack.entries.slice( 0, 3 ) ) {
				await blocks.read( "https://assets.test", pack, DATA_START, entry );
			}
			blocks.dispose();
			assert.deepEqual(
				ranges,
				gib === ROOMY_DEVICE_GIB ?
					[ [ 0, MIB ] ] :
					[ [ 0, MIB / 4 ], [ MIB / 4, MIB / 2 ] ]
			);
		} );
	}
});

test("the block cache keeps the last 16 blocks and downloads an older one again", async () => {
	await assertKeeps( PHONE_BLOCKS );
});

test("a device that reports 4 GiB or more keeps the last 64 blocks", async () => {
	await withDeviceMemory( ROOMY_DEVICE_GIB, () => assertKeeps( ROOMY_BLOCKS ) );
});

test("a device that reports under 4 GiB keeps the phone's 16", async () => {
	await withDeviceMemory( PHONE_DEVICE_GIB, () => assertKeeps( PHONE_BLOCKS ) );
});

test("an alias reads its member's block: one download, one range, no neighbour of itself", async () => {
	const downloads = [];
	const blocks = createPackBlocks( async ( url, limit, signal, range ) => {
		downloads.push( range.start );
		return new Uint8Array( range.end - range.start + 1 ).fill( 7 );
	}, new AbortController().signal );
	const pack = largePack( 2 );
	const member = pack.entries[1];
	// As the index admits it (packs/index/index.ts): the member under the alias's path.
	const alias = { ...member, path: "alias.bin", publicPath: "/assets/alias.bin" };
	const read = entry => blocks.read( "https://assets.test", pack, DATA_START, entry );
	assert.equal( (await read( alias )).length, MIB );
	assert.equal( (await read( member )).length, MIB );
	assert.deepEqual( downloads, [ DATA_START + MIB ], "the member's block, read once for both" );
	assert.equal(
		blocks.blockName( "https://assets.test", pack, DATA_START, alias ),
		blocks.blockName( "https://assets.test", pack, DATA_START, member ),
		"every window locks the same block for either path"
	);
	assert.deepEqual( blocks.neighbours( "https://assets.test", pack, DATA_START, alias ), [] );
	assert.equal( blocks.stats().demandedBytes, MIB, "the range is demanded once" );
	blocks.dispose();
});

test("the blocks are let go once no read has come for 15 s", async () => {
	mock.timers.enable( { apis: [ "setTimeout" ] } );
	try {
		const downloads = [];
		const blocks = createPackBlocks( async ( url, limit, signal, range ) => {
			downloads.push( range.start );
			return new Uint8Array( range.end - range.start + 1 );
		}, new AbortController().signal );
		const pack = largePack( 2 );
		const read = entry => blocks.read( "https://assets.test", pack, DATA_START, entry );
		await read( pack.entries[0] );
		mock.timers.tick( BLOCK_IDLE_MS - 1 );
		await read( pack.entries[1] );
		mock.timers.tick( BLOCK_IDLE_MS - 1 );
		await read( pack.entries[0] );
		assert.equal( downloads.length, 2, "a read inside the idle spell restarts it: the block is still resident" );
		assert.equal( blocks.neighbours( "https://assets.test", pack, DATA_START, pack.entries[0] ).length, 0 );
		mock.timers.tick( BLOCK_IDLE_MS );
		await read( pack.entries[0] );
		assert.equal( downloads.length, 3, "after the idle spell the block is read again" );
		blocks.dispose();
	} finally {
		mock.timers.reset();
	}
});

test("a block read still in flight keeps the cache past the idle spell", async () => {
	mock.timers.enable( { apis: [ "setTimeout" ] } );
	try {
		const downloads = [];
		const gate = { open: () => {} };
		const held = new Promise( resolve => {
			gate.open = () => resolve( undefined );
		} );
		const blocks = createPackBlocks( async ( url, limit, signal, range ) => {
			downloads.push( range.start );
			if ( downloads.length === 2 ) await held;
			return new Uint8Array( range.end - range.start + 1 );
		}, new AbortController().signal );
		const pack = largePack( 2 );
		const read = entry => blocks.read( "https://assets.test", pack, DATA_START, entry );
		await read( pack.entries[0] );
		const slow = read( pack.entries[1] );
		mock.timers.tick( BLOCK_IDLE_MS );
		await read( pack.entries[0] );
		assert.equal( downloads.length, 2, "the first block stayed while the second was in flight" );
		gate.open();
		await slow;
		blocks.dispose();
	} finally {
		mock.timers.reset();
	}
});

/*
===========================================================================

servedSize.test.mjs - the served-size gate's arithmetic

The full download is every pack's bytes and the startup share is the
startup groups only; a pack without a byte count fails the gate instead of
counting as free.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import {
	ORIGINAL_PK2_BYTES,
	SERVED_CEILING_BYTES,
	deviceDownloads,
	servedSize
} from "../../build/shared/servedSize.mjs";

const manifest = {
	groups: [
		{ name: "native-ui", load: "startup", packs: [ { path: "/assets/packs/a.bin", bytes: 100 } ] },
		{
			name: "game-data",
			load: "startup",
			packs: [ { path: "/assets/packs/b.bin", bytes: 50 }, { path: "/assets/packs/c.bin", bytes: 25 } ]
		},
		{ name: "outdoor-world", load: "manual", packs: [ { path: "/assets/packs/d.bin", bytes: 1000 } ] },
		{ name: "empty", load: "lazy", packs: [] }
	]
};

test("the full download is every pack and startup is the startup groups", () => {
	const size = servedSize( manifest );
	assert.equal( size.total, 1175 );
	assert.equal( size.startup, 175 );
	assert.deepEqual( size.groups.map( group => [ group.name, group.bytes, group.packs ] ), [
		[ "native-ui", 100, 1 ],
		[ "game-data", 75, 2 ],
		[ "outdoor-world", 1000, 1 ],
		[ "empty", 0, 0 ]
	] );
});

test("a pack without a byte count is a broken manifest", () => {
	assert.throws(
		() => servedSize( { groups: [ { name: "x", load: "lazy", packs: [ { path: "/p.bin" } ] } ] } ),
		/no byte count/
	);
	assert.throws(
		() => servedSize( { groups: [ { name: "x", load: "lazy", packs: [ { path: "/p.bin", bytes: -1 } ] } ] } ),
		/no byte count/
	);
	assert.throws( () => servedSize( {} ), /no groups/ );
	assert.throws( () => servedSize( { groups: [ { name: "x", packs: [] } ] } ), /no name or load class/ );
});

test("the ceiling is 80% of the original PK2 payload", () => {
	assert.equal( SERVED_CEILING_BYTES, Math.floor( ORIGINAL_PK2_BYTES * 0.8 ) );
});

test("a device fetches at most one variant set, in place of the originals it re-encodes", () => {
	// /assets/texture-variants/<format>/<rest> replaces /assets/<rest> for a
	// device that samples that set (texture-variants.ts). The images pack
	// holds only the two replaced originals, so an ASTC device never asks
	// for it; the BC7 set holds one of them, so the pack stays (minus that
	// original).
	const withVariants = {
		groups: [
			{ name: "game-images", load: "startup", packs: [ { path: "/p/img.bin", bytes: 1000 } ] },
			{ name: "texture-variants-astc", load: "lazy", packs: [ { path: "/p/astc.bin", bytes: 600 } ] },
			{ name: "texture-variants-bc7", load: "lazy", packs: [ { path: "/p/bc7.bin", bytes: 250 } ] }
		],
		assets: [
			{
				path: "/assets/images/a.texture",
				packPath: "/p/img.bin",
				offset: 0,
				stored: { length: 800 },
				group: "game-images"
			},
			{
				path: "/assets/images/b.texture",
				packPath: "/p/img.bin",
				offset: 800,
				stored: { length: 200 },
				group: "game-images"
			},
			{
				path: "/assets/texture-variants/astc/images/a.texture",
				packPath: "/p/astc.bin",
				offset: 0,
				stored: { length: 500 },
				group: "texture-variants-astc"
			},
			{
				path: "/assets/texture-variants/astc/images/b.texture",
				packPath: "/p/astc.bin",
				offset: 500,
				stored: { length: 100 },
				group: "texture-variants-astc"
			},
			{
				path: "/assets/texture-variants/bc7/images/a.texture",
				packPath: "/p/bc7.bin",
				offset: 0,
				stored: { length: 250 },
				group: "texture-variants-bc7"
			}
		]
	};
	const downloads = deviceDownloads( withVariants );
	assert.equal( downloads.bc, 1000 );
	assert.equal( downloads.astc, 600 );
	assert.equal( downloads.bc7, 450 );
});

test("a stored range is counted once and a shared range stays counted", () => {
	const sharedRanges = {
		groups: [
			{ name: "game-images", load: "startup", packs: [ { path: "/p/img.bin", bytes: 1000 } ] },
			{ name: "texture-variants-astc", load: "lazy", packs: [ { path: "/p/astc.bin", bytes: 300 } ] }
		],
		assets: [
			// Two identical originals share one stored range; both are replaced.
			{
				path: "/assets/images/a.texture",
				packPath: "/p/img.bin",
				offset: 0,
				stored: { length: 300 },
				group: "game-images"
			},
			{
				path: "/assets/images/copy.texture",
				packPath: "/p/img.bin",
				offset: 0,
				stored: { length: 300 },
				group: "game-images"
			},
			// A replaced original whose range a file outside the set also uses.
			{
				path: "/assets/images/b.texture",
				packPath: "/p/img.bin",
				offset: 300,
				stored: { length: 200 },
				group: "game-images"
			},
			{
				path: "/assets/images/keep.texture",
				packPath: "/p/img.bin",
				offset: 300,
				stored: { length: 200 },
				group: "game-images"
			},
			{
				path: "/assets/texture-variants/astc/images/a.texture",
				packPath: "/p/astc.bin",
				offset: 0,
				stored: { length: 100 },
				group: "texture-variants-astc"
			},
			{
				path: "/assets/texture-variants/astc/images/copy.texture",
				packPath: "/p/astc.bin",
				offset: 100,
				stored: { length: 100 },
				group: "texture-variants-astc"
			},
			{
				path: "/assets/texture-variants/astc/images/b.texture",
				packPath: "/p/astc.bin",
				offset: 200,
				stored: { length: 100 },
				group: "texture-variants-astc"
			}
		]
	};
	// The images pack keeps keep.texture, so it stays: 1000 - the shared 300
	// (once) = 700; b's 200 stays counted because keep.texture uses its range.
	assert.equal( deviceDownloads( sharedRanges ).astc, 1000 );
});

test("a variant set the manifest does not publish answers null, and no assets keeps the drop", () => {
	const withoutVariants = {
		groups: [
			{ name: "game-images", load: "startup", packs: [ { path: "/assets/packs/img.bin", bytes: 1000 } ] },
			{ name: "texture-variants-astc", load: "lazy", packs: [] }
		]
	};
	assert.deepEqual( deviceDownloads( withoutVariants ), { bc: 1000, bc7: null, astc: null } );
});

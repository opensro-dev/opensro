/*
===========================================================================

servedSize.test.mjs - the served-size gate's arithmetic

The full download is every pack's bytes and the startup share is the
startup groups only; a pack without a byte count fails the gate instead of
counting as free. A device's reach holds one format of each texture, and an
observed download is counted under the group that owns its pack.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { observedTransfer, OUTSIDE_PACKS } from "../../build/shared/observedTransfer.mjs";
import { deviceReach, ORIGINAL_PK2_BYTES, SERVED_CEILING_BYTES, servedSize } from "../../build/shared/servedSize.mjs";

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

/*
================
reachOf

The bytes one kind of device can ask for among assets.
================
*/
function reachOf( assets, feature, bc7 = false ) {
	const features = feature ? [ `texture-compression-${feature}` ] : [];
	return deviceReach( { assets }, [ { name: "device", features, compressed: true, bc7 } ] )[0].bytes;
}

test("a device can ask for one format of each texture", () => {
	const assets = [
		{ path: "/assets/data/items.json", length: 900, stored: { length: 1, encoding: "gzip" } },
		{ path: "/assets/world/wall.texture", length: 10 },
		{ path: "/assets/world/grass.texture", length: 100 },
		{ path: "/assets/texture-variants/astc/world/wall.texture", length: 1000 },
		{ path: "/assets/texture-variants/bc7/world/grass.texture", length: 10000 }
	];
	assert.equal( reachOf( assets, "bc" ), 111 );
	assert.equal( reachOf( assets, "" ), 111 );
	// The wall comes as ASTC; the grass has no ASTC variant, so its original does.
	assert.equal( reachOf( assets, "astc" ), 1101 );
	assert.equal( reachOf( assets, "bc", true ), 10011 );
});

test("a device's reach refuses a manifest it cannot count", () => {
	assert.throws( () => deviceReach( {} ), /no assets/ );
	assert.throws( () => reachOf( [ { path: "/assets/a.json" } ], "bc" ), /no byte count/ );
});

test("an observed download counts under the group that owns its pack", () => {
	const seen = observedTransfer( manifest, [
		{ pathname: "/assets/packs/manifest.json", bytes: 7 },
		{ pathname: "/assets/packs/b.bin", bytes: 20 },
		{ pathname: "/assets/packs/c.bin", bytes: 5 },
		{ pathname: "/assets/packs/b.bin", bytes: 3 }
	] );
	assert.deepEqual( seen, {
		total: 35,
		requests: 4,
		groups: [ { name: "game-data", bytes: 28 }, { name: OUTSIDE_PACKS, bytes: 7 } ]
	} );
});

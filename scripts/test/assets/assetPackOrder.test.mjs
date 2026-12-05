/*
===========================================================================

assetPackOrder.test.mjs - a group's member order reaches its packs once

The outdoor-world group lays its members out by where a scene uses them
(world/outdoorPackOrder.mjs), so one scene reads a few adjacent pack
blocks instead of most of the group. These cases build real packs in a
temp tree: an ordered group's members sit in rank order and its index
row names the order; a group laid out by path is repacked once when the
order arrives (an unchanged baseline would otherwise keep the old layout
forever) and kept on every build after; and the curve the order ranks
regions by visits every sector once, each step to a neighbour.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { buildAssetPacks } from "../../build/assetPacks.mjs";
import { hilbertRank } from "../../build/world/outdoorPackOrder.mjs";

// Each fixture file's size, and a pack target that holds two of them.
const FILE_BYTES = 600;
const TARGET_BYTES = 1500;
const NAMES = [ "a.glb", "b.glb", "c.glb", "d.glb", "e.glb", "f.glb" ];
// The order under test ranks the names in reverse; "a" is left unranked.
const RANKS = new Map( [ [ "f", 0 ], [ "e", 1 ], [ "d", 2 ], [ "c", 3 ], [ "b", 4 ] ] );
const ORDER = {
	name: "test-reverse-1",
	rank: publicPath => RANKS.get( path.basename( publicPath, ".glb" ) )
};
const GRID = 16;

/*
================
fixture

A temp public tree of NAMES and a build over it, with or without ORDER.
================
*/
async function fixture( t ) {
	const tempRoot = await mkdtemp( path.join( os.tmpdir(), "sro-pack-order-" ) );
	t.after( () => rm( tempRoot, { recursive: true, force: true } ) );
	const publicRoot = path.join( tempRoot, "public" );
	const paths = [];
	for ( const name of NAMES ) {
		const target = path.join( publicRoot, "assets", "models", name );
		await mkdir( path.dirname( target ), { recursive: true } );
		await writeFile( target, name.padEnd( FILE_BYTES, name[0] ) );
		paths.push( `/assets/models/${name}` );
	}
	return ( order ) =>
		buildAssetPacks( {
			publicRoot,
			outputRoot: path.join( publicRoot, "assets", "packs" ),
			hashCachePath: path.join( tempRoot, "hash-cache.json" ),
			memberCacheRoot: path.join( tempRoot, "member-cache" ),
			jsonMemberCacheRoot: path.join( tempRoot, "json-member-cache" ),
			targetBytes: TARGET_BYTES,
			groups: [ { name: "outdoor-world", load: "manual", files: paths, order } ]
		} );
}

/*
================
packOrder

The group's member names in pack order (by pack, then offset).
================
*/
function packOrder( result ) {
	const packs = result.groups[0].packs.map( pack => pack.path );
	return [ ...result.assets ]
		.sort( ( a, b ) => packs.indexOf( a.packPath ) - packs.indexOf( b.packPath ) || a.offset - b.offset )
		.map( asset => path.basename( asset.path, ".glb" ) );
}

test("an ordered group lays its members out by rank and names its order", async ( t ) => {
	const build = await fixture( t );
	const result = await build( ORDER );
	assert.deepEqual( packOrder( result ), [ "f", "e", "d", "c", "b", "a" ], "ranked first, unranked last" );
	assert.equal( result.groups[0].order, ORDER.name );
});

test("a path-laid group is repacked once under a new order, then kept", async ( t ) => {
	const build = await fixture( t );
	const byPath = await build( undefined );
	assert.deepEqual( packOrder( byPath ), [ "a", "b", "c", "d", "e", "f" ] );
	assert.equal( byPath.groups[0].order, undefined );
	const ordered = await build( ORDER );
	assert.equal( ordered.keptPackCount, 0, "the path-laid baseline is dropped" );
	assert.deepEqual( packOrder( ordered ), [ "f", "e", "d", "c", "b", "a" ] );
	const again = await build( ORDER );
	assert.equal( again.keptPackCount, again.groups[0].packs.length, "the ordered layout is kept" );
	assert.equal( again.builtPackCount, 0 );
});

test("the region curve visits every sector once, each step to a neighbour", () => {
	const bySector = new Map();
	for ( let y = 0; y < GRID; y++ ) {
		for ( let x = 0; x < GRID; x++ ) bySector.set( hilbertRank( x, y ), [ x, y ] );
	}
	assert.equal( bySector.size, GRID * GRID, "each sector of the corner has its own rank" );
	const ranks = [ ...bySector.keys() ].sort( ( a, b ) => a - b );
	for ( let i = 1; i < ranks.length; i++ ) {
		const [ax, ay] = bySector.get( ranks[i - 1] ), [bx, by] = bySector.get( ranks[i] );
		assert.equal( Math.abs( ax - bx ) + Math.abs( ay - by ), 1, `step ${ranks[i - 1]} -> ${ranks[i]}` );
	}
});

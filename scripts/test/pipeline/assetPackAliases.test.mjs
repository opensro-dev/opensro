/*
===========================================================================

assetPackAliases.test.mjs - one pack member per content inside a group

#5038: the packs stored every published path as its own member, so the
same bytes under several names were stored several times. A group now
stores each content once and serves its other paths as aliases
(scripts/build/assetPackAliases.mjs). These tests hold the rules a
reader relies on: every path still reads its own bytes, an alias never
leaves its group, and a focused refresh that changes a member's bytes
never leaves an alias naming the new bytes.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { collapseRepeats, resolveIndexRows } from "../../build/assetPackAliases.mjs";
import { validateAssetPackIndex } from "../../build/assetPackIndexValidation.mjs";
import { mergeAssetPackGroupUpdates } from "../../build/assetPackPublication.mjs";
import { buildAssetPacks } from "../../build/assetPacks.mjs";
import { patchAssetPackGroupFromLooseFiles } from "../../build/sparseAssetPackGroupRefresh.mjs";
import { ASSET_SCHEMA } from "../../build/assetSchema.mjs";
import { decodeStoredMember, parsePackHeader, storedMemberBytes } from "../../build/shared/packFormat.mjs";

const sha = bytes => createHash( "sha256" ).update( bytes ).digest( "hex" );

/*
================
publish

Writes each public path's bytes under publicRoot.
================
*/
async function publish( publicRoot, files ) {
	for ( const [publicPath, bytes] of Object.entries( files ) ) {
		const target = path.join( publicRoot, publicPath.slice( 1 ) );
		await mkdir( path.dirname( target ), { recursive: true } );
		await writeFile( target, bytes );
	}
}

/*
================
servedBytes

What a reader gets for a path: its row through resolveIndexRows, then the
member's bytes out of the pack the row names.
================
*/
async function servedBytes( publicRoot, index, publicPath ) {
	const row = resolveIndexRows( index ).get( publicPath.toLowerCase() );
	assert.ok( row, `${publicPath} is served` );
	const packed = await readFile( path.join( publicRoot, row.packPath.slice( 1 ) ) );
	const { dataStart } = parsePackHeader( packed, row.packPath );
	return decodeStoredMember( storedMemberBytes( packed, dataStart, row, row.packPath ), row );
}

/*
================
tempTree
================
*/
async function tempTree( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-pack-aliases-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	return {
		root,
		publicRoot: path.join( root, "public" ),
		outputRoot: path.join( root, "public", "assets", "packs" ),
		hashCachePath: path.join( root, "hash-cache.json" ),
		memberCacheRoot: path.join( root, "member-cache" )
	};
}

test("the lowest path of a content is its member, whatever the listing order", () => {
	const files = [
		{ publicPath: "/assets/c.bin", sha256: "x" },
		{ publicPath: "/assets/a.bin", sha256: "x" },
		{ publicPath: "/assets/b.bin", sha256: "y" }
	];
	for ( const order of [ files, [ ...files ].reverse() ] ) {
		const { members, aliases } = collapseRepeats( order, "g" );
		assert.deepEqual( members.map( file => file.publicPath ).sort(), [ "/assets/a.bin", "/assets/b.bin" ] );
		assert.deepEqual( aliases, [ { path: "/assets/c.bin", of: "/assets/a.bin", group: "g" } ] );
	}
});

test("a group stores each content once and every path reads its bytes; groups never share", async t => {
	const tree = await tempTree( t );
	const same = Buffer.from( "the same bytes under three names" ), other = Buffer.from( "other bytes" );
	await publish( tree.publicRoot, {
		"/assets/world/a.bin": same,
		"/assets/world/b.bin": same,
		"/assets/world/c.bin": other,
		"/assets/models/d.bin": same
	} );
	const built = await buildAssetPacks( {
		publicRoot: tree.publicRoot,
		outputRoot: tree.outputRoot,
		hashCachePath: tree.hashCachePath,
		memberCacheRoot: tree.memberCacheRoot,
		groups: [
			{
				name: "world",
				load: "lazy",
				files: [ "/assets/world/a.bin", "/assets/world/b.bin", "/assets/world/c.bin" ]
			},
			{ name: "models", load: "lazy", files: [ "/assets/models/d.bin" ] }
		]
	} );
	const index = JSON.parse( await readFile( built.outputPath, "utf8" ) );
	assert.equal( index.version, 3 );
	assert.deepEqual( index.aliases, [ { path: "/assets/world/b.bin", of: "/assets/world/a.bin", group: "world" } ] );
	assert.equal( built.assetCount, 3, "a, c and d are members; d's group keeps its own copy" );
	assert.equal( index.groups.find( group => group.name === "world" ).assetCount, 2 );
	for (
		const [publicPath, bytes] of [ [ "/assets/world/a.bin", same ], [ "/assets/world/b.bin", same ], [
			"/assets/world/c.bin",
			other
		], [ "/assets/models/d.bin", same ] ]
	) {
		assert.deepEqual( await servedBytes( tree.publicRoot, index, publicPath ), bytes, publicPath );
	}
});

test("the index refuses an alias that is not a same-group member's second path", () => {
	const row = ( publicPath, group ) => ({
		path: publicPath,
		packPath: "/assets/packs/p.bin",
		offset: publicPath.endsWith( "a.bin" ) ? 0 : 10,
		length: 10,
		mime: "application/octet-stream",
		sha256: "a".repeat( 64 ),
		group
	});
	const index = aliases => ({
		format: "sro-asset-pack-index",
		version: 3,
		groups: [ {
			name: "g",
			assetCount: 2,
			totalBytes: 20,
			packs: [ { path: "/assets/packs/p.bin", bytes: 64, sha256: "b".repeat( 64 ), assetCount: 2 } ]
		}, { name: "h", assetCount: 0, totalBytes: 0, packs: [] } ],
		assets: [ row( "/assets/a.bin", "g" ), row( "/assets/b.bin", "g" ) ],
		aliases
	});
	assert.doesNotThrow( () =>
		validateAssetPackIndex( index( [ { path: "/assets/c.bin", of: "/assets/a.bin", group: "g" } ] ) )
	);
	assert.throws(
		() => validateAssetPackIndex( index( [ { path: "/assets/c.bin", of: "/assets/x.bin", group: "g" } ] ) ),
		/no member row/
	);
	assert.throws(
		() => validateAssetPackIndex( index( [ { path: "/assets/b.bin", of: "/assets/a.bin", group: "g" } ] ) ),
		/serves \/assets\/b\.bin twice/
	);
	assert.throws(
		() =>
			validateAssetPackIndex( index( [
				{ path: "/assets/c.bin", of: "/assets/a.bin", group: "g" },
				{ path: "/assets/d.bin", of: "/assets/c.bin", group: "g" }
			] ) ),
		/no member row/
	);
	assert.throws(
		() => validateAssetPackIndex( index( [ { path: "/assets/c.bin", of: "/assets/a.bin", group: "h" } ] ) ),
		/aliases stay in their group/
	);
	assert.throws(
		() =>
			validateAssetPackIndex( {
				...index( [ { path: "/assets/c.bin", of: "/assets/a.bin", group: "g" } ] ),
				version: 2
			} ),
		/cannot carry aliases/
	);
});

test("a refresh that changes a member's bytes leaves its alias on the old bytes", async t => {
	const tree = await tempTree( t );
	const same = Buffer.from( "bytes a and b share" ), other = Buffer.from( "c's own bytes" );
	const files = { "/assets/world/a.bin": same, "/assets/world/b.bin": same, "/assets/world/c.bin": other };
	await publish( tree.publicRoot, files );
	const cold = await buildAssetPacks( {
		publicRoot: tree.publicRoot,
		outputRoot: tree.outputRoot,
		hashCachePath: tree.hashCachePath,
		memberCacheRoot: tree.memberCacheRoot,
		groups: [ { name: "world", load: "manual", files: Object.keys( files ) } ]
	} );
	const previous = JSON.parse( await readFile( cold.outputPath, "utf8" ) );
	assert.deepEqual( previous.aliases.map( alias => alias.path ), [ "/assets/world/b.bin" ] );

	// Only a's new bytes are loose: b exists only through its alias, so the
	// refresh must recover b's bytes from the old pack.
	for ( const publicPath of Object.keys( files ) ) {
		await rm( path.join( tree.publicRoot, publicPath.slice( 1 ) ), { force: true } );
	}
	const changed = Buffer.from( "a's new bytes" );
	await publish( tree.publicRoot, { "/assets/world/a.bin": changed } );
	const patched = await patchAssetPackGroupFromLooseFiles( {
		publicRoot: tree.publicRoot,
		outputRoot: path.join( tree.outputRoot, "refresh" ),
		previousIndex: previous,
		groupName: "world",
		looseFiles: [ "/assets/world/a.bin" ],
		hashCachePath: tree.hashCachePath
	} );
	const index = { ...previous, groups: patched.groups, assets: patched.assets, aliases: patched.aliases };
	assert.equal( resolveIndexRows( index ).get( "/assets/world/a.bin" ).sha256, sha( changed ) );
	assert.equal( resolveIndexRows( index ).get( "/assets/world/b.bin" ).sha256, sha( same ) );
	assert.deepEqual( await servedBytes( tree.publicRoot, index, "/assets/world/a.bin" ), changed );
	assert.deepEqual( await servedBytes( tree.publicRoot, index, "/assets/world/b.bin" ), same );
	assert.deepEqual( await servedBytes( tree.publicRoot, index, "/assets/world/c.bin" ), other );
	assert.doesNotThrow( () => validateAssetPackIndex( { ...index, version: 3 } ) );
});

test("the merge replaces a refreshed group's aliases and keeps every other group's", () => {
	const previous = {
		format: "sro-asset-pack-index",
		version: 3,
		assetSchema: ASSET_SCHEMA,
		groups: [ { name: "g", packs: [] }, { name: "h", packs: [] } ],
		assets: [],
		aliases: [
			{ path: "/assets/g2.bin", of: "/assets/g1.bin", group: "g" },
			{ path: "/assets/h2.bin", of: "/assets/h1.bin", group: "h" }
		]
	};
	const merged = mergeAssetPackGroupUpdates( previous, [ {
		groups: [ { name: "g", packs: [] } ],
		assets: [],
		aliases: [ { path: "/assets/g3.bin", of: "/assets/g1.bin", group: "g" } ]
	} ] );
	assert.deepEqual( merged.aliases.map( alias => alias.path ), [ "/assets/g3.bin", "/assets/h2.bin" ] );
	const unchanged = mergeAssetPackGroupUpdates( previous, [ {
		groups: [ { name: "g", packs: [] } ],
		assets: [],
		aliases: [ { path: "/assets/g2.bin", of: "/assets/g1.bin", group: "g" } ]
	} ] );
	assert.equal( unchanged, previous, "an update that changes nothing returns the previous index" );
});

test("an index without aliases stays the plain format and carries no list", async t => {
	const tree = await tempTree( t );
	await publish( tree.publicRoot, {
		"/assets/world/a.bin": Buffer.from( "a" ),
		"/assets/world/b.bin": Buffer.from( "b" )
	} );
	const built = await buildAssetPacks( {
		publicRoot: tree.publicRoot,
		outputRoot: tree.outputRoot,
		hashCachePath: tree.hashCachePath,
		memberCacheRoot: tree.memberCacheRoot,
		groups: [ { name: "world", load: "lazy", files: [ "/assets/world/a.bin", "/assets/world/b.bin" ] } ]
	} );
	const index = JSON.parse( await readFile( built.outputPath, "utf8" ) );
	// An older reader admits it, and a build with no repeats changes no byte.
	assert.equal( index.version, 2 );
	assert.equal( Object.hasOwn( index, "aliases" ), false );
	assert.equal( built.aliasCount, 0 );
});

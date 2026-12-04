/*
===========================================================================

assetPackGroupParity.test.mjs - asset-pack group membership and packing

Checks the shared pack-group collector: the canonical group set and sweep
exclusions, where native name filters and mip textures land, that a skipped
outdoor lane leaks nothing, and that the packed mission boot catalog matches
its loose gzip authority byte for byte.

===========================================================================
*/

import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import {
	readPackedAssetBytesSync,
	readPackManifestSync,
	readPublishedAssetBytesSync
} from "../../lib/publishedAsset.mjs";
import {
	collectAssetPackGroups,
	OUTDOOR_WORLD_PACK_TARGET_BYTES,
	VAT_PACK_TARGET_BYTES
} from "../../build/assetPackGroups.mjs";

/*
================
groupFiles

Returns the published files of the named pack group, failing with the group's
name (not a TypeError) when the group is missing.
================
*/
function groupFiles( groups, name ) {
	const group = groups.find( ( candidate ) => candidate.name === name );
	assert.ok( group, `asset pack group ${name} is missing` );
	return group.files;
}

// The canonical pack-group definition for both full pack builds.
//
// The full build and the standalone repack once each carried an inline copy of
// the pack-group list and its sweep exclusions, and they drifted: the
// mission-npc-vat group was added to the pipeline only, so standalone rebuilds
// silently produced packs missing that group. Both now pack through one tail,
// packPublicTree.mjs, which calls the one collector in build/assetPackGroups.mjs;
// scripts/test/pipeline/packPublicTree.test.mjs runs that tail's order. This
// file runs the collector against a fixture tree covering every group and every
// exclusion rule, so editing the shared module cannot silently drop either.
//
// Legitimate per-caller inputs: the full build passes includeOutdoorWorld only
// when its world lane produced an outdoor group, and each caller supplies its
// ui-preload image list and minimap tile list. includeBc7TextureVariants pins
// the BC7 set's presence (a build itself reads the SRO_BC7_TEXTURES setting).
//
// assetCommands.mjs outdoor is deliberately outside this contract:
// it is an incremental refresh that rebuilds only game-data/game-images/
// outdoor-world, takes their membership and load modes from the previous pack
// manifest rather than a fresh sweep, and merges into the manifest the full
// builds wrote. It never defines the canonical group set.

const testDir = path.dirname( fileURLToPath( import.meta.url ) );

test("native name filtering ships through the canonical game-data pack group", async () => {
	const fixture = await mkdtemp( path.join( os.tmpdir(), "sro-name-filter-pack-" ) );
	try {
		for ( const relative of FIXTURE_FILES ) {
			const target = path.join( fixture, relative );
			await mkdir( path.dirname( target ), { recursive: true } );
			await writeFile( target, "fixture" );
		}
		await mkdir( path.join( fixture, "assets/textdata" ), { recursive: true } );
		await writeFile( path.join( fixture, "assets/textdata/abusefilter.txt" ), "native filter fixture" );
		await writeFile(
			path.join( fixture, "assets/textdata/unrelated.txt" ),
			"must not expand the publication surface"
		);
		const groups = await collectAssetPackGroups( {
			publicRoot: fixture,
			uiImagePreloadPaths: [],
			missionMinimapTilePaths: []
		} );
		const files = groupFiles( groups.groups, "game-data" );
		assert.ok( files.includes( "/assets/textdata/abusefilter.txt" ) );
		assert.ok( !files.includes( "/assets/textdata/unrelated.txt" ) );
	} finally {
		await rm( fixture, { recursive: true, force: true } );
	}
});

const FIXTURE_FILES = [
	"assets/textdata/unrelated.txt",
	"assets/ui/preload.png",
	"assets/images/minimap/tile0.png",
	"assets/images/loose.png",
	"assets/images/Media_extracted/icon/skill.png",
	"assets/images/Map_extracted/tile2d/tile.png",
	"assets/images/Particles_extracted/textures/spark.png",
	"assets/world/constantinople/object-textures/wall.texture",
	"assets/texture-variants/astc/world/constantinople/object-textures/wall.texture",
	"assets/texture-variants/bc7/world/constantinople/object-textures/wall.texture",
	// The off-by-default v1.696 interface option's roots (#5148).
	"assets/images/v1696/interface/frame/tile.png",
	"assets/data/res-ui-v1696/index.json",
	"assets/cif/layouts-v1696/ginterface.json",
	"assets/cif/layouts-v1696/ginterface.json.gz",
	"assets/data/v1696-text/textuisystem.json",
	"assets/char/vat/crowd.bin",
	"assets/char/vat/crowd.json",
	"assets/npc/vat/npc.bin",
	"assets/npc/vat/npc.json",
	"assets/npc/animation-catalog.json",
	"assets/npc/animation-catalog.json.gz",
	"assets/world/outdoor/region.json",
	"assets/world/outdoor/region.json.gz",
	"assets/world/outdoor/tex.dds",
	"assets/data/table.json",
	"assets/data/table.json.gz",
	"assets/data/loose.json",
	"assets/manifest.json",
	"assets/manifest.json.gz",
	"assets/anim/clip.ban",
	"assets/models/model.glb",
	"assets/audio/theme.mp3",
	// Pack artifacts must be invisible to every sweep.
	"assets/packs/pack-001.bin",
	"assets/packs/manifest.json"
];

const UI_PRELOAD_PATHS = [ "/assets/ui/preload.png" ];
// The v1.696 group: its image, then its JSON named by its raw source
// (a retired .json.gz twin beside it is never an input), and nothing of
// it in game-images or game-data.
const V1696_INTERFACE_PATHS = [
	"/assets/images/v1696/interface/frame/tile.png",
	"/assets/cif/layouts-v1696/ginterface.json",
	"/assets/data/res-ui-v1696/index.json",
	"/assets/data/v1696-text/textuisystem.json"
];
const MINIMAP_TILE_PATHS = [ "/assets/images/minimap/tile0.png" ];

let fixtureRoot;

after( async () => {
	if ( fixtureRoot ) {
		await rm( fixtureRoot, { recursive: true, force: true } );
	}
} );

async function makeFixtureTree() {
	if ( !fixtureRoot ) {
		fixtureRoot = await mkdtemp( path.join( os.tmpdir(), "sro-pack-group-parity-" ) );
		for ( const relativePath of FIXTURE_FILES ) {
			const absolutePath = path.join( fixtureRoot, relativePath );
			await mkdir( path.dirname( absolutePath ), { recursive: true } );
			await writeFile( absolutePath, `fixture:${relativePath}` );
		}
	}
	return fixtureRoot;
}

function expectedGroups( { outdoorFiles } ) {
	return [
		{ name: "native-ui", load: "startup", files: UI_PRELOAD_PATHS },
		{ name: "game-images", load: "startup", files: [ "/assets/images/loose.png" ] },
		{
			name: "world-textures",
			load: "startup",
			files: [ "/assets/world/constantinople/object-textures/wall.texture" ]
		},
		{ name: "map-tiles", load: "startup", files: [ "/assets/images/Map_extracted/tile2d/tile.png" ] },
		{ name: "ui-icons", load: "startup", files: [ "/assets/images/Media_extracted/icon/skill.png" ] },
		{
			name: "particle-textures",
			load: "startup",
			files: [ "/assets/images/Particles_extracted/textures/spark.png" ]
		},
		{
			name: "texture-variants-astc",
			load: "lazy",
			files: [ "/assets/texture-variants/astc/world/constantinople/object-textures/wall.texture" ]
		},
		{
			name: "texture-variants-bc7",
			load: "lazy",
			files: [ "/assets/texture-variants/bc7/world/constantinople/object-textures/wall.texture" ]
		},
		{ name: "v1696-interface", load: "lazy", files: V1696_INTERFACE_PATHS },
		{
			name: "game-data",
			load: "startup",
			files: [ "/assets/data/loose.json", "/assets/data/table.json", "/assets/anim/clip.ban" ]
		},
		{
			name: "developer-labs",
			load: "manual",
			files: [ "/assets/npc/animation-catalog.json" ]
		},
		{ name: "game-audio", load: "manual", files: [ "/assets/audio/theme.mp3" ] },
		{
			name: "title-crowd-vat",
			load: "lazy",
			targetBytes: VAT_PACK_TARGET_BYTES,
			files: [ "/assets/char/vat/crowd.bin", "/assets/char/vat/crowd.json" ]
		},
		{
			name: "mission-npc-vat",
			load: "lazy",
			targetBytes: VAT_PACK_TARGET_BYTES,
			files: [ "/assets/npc/vat/npc.bin", "/assets/npc/vat/npc.json" ]
		},
		{ name: "mission-minimap", load: "lazy", files: MINIMAP_TILE_PATHS },
		{ name: "game-models", load: "lazy", files: [ "/assets/models/model.glb" ] },
		{
			name: "outdoor-world",
			load: "manual",
			targetBytes: OUTDOOR_WORLD_PACK_TARGET_BYTES,
			files: outdoorFiles
		}
	];
}

test("the shared collector resolves the canonical group set and sweep exclusions", async () => {
	const publicRoot = await makeFixtureTree();
	const collected = await collectAssetPackGroups( {
		publicRoot,
		uiImagePreloadPaths: UI_PRELOAD_PATHS,
		missionMinimapTilePaths: MINIMAP_TILE_PATHS,
		includeBc7TextureVariants: true
	} );

	// Pins the group names, load modes, per-group target bytes and every exclusion:
	// VAT/lab json out of game-data, retired .json.gz twins out of everything
	// (raw JSON packs as the derivation source), the
	// loose web manifest and its sidecars out of everything, outdoor out of the
	// generic groups, pack artifacts invisible everywhere.
	assert.deepEqual(
		collected.groups,
		expectedGroups( { outdoorFiles: [ "/assets/world/outdoor/region.json", "/assets/world/outdoor/tex.dds" ] } )
	);
});

test("a skipped outdoor lane empties the outdoor group without leaking outdoor files", async () => {
	const publicRoot = await makeFixtureTree();
	const collected = await collectAssetPackGroups( {
		publicRoot,
		uiImagePreloadPaths: UI_PRELOAD_PATHS,
		missionMinimapTilePaths: MINIMAP_TILE_PATHS,
		includeOutdoorWorld: false,
		includeBc7TextureVariants: true
	} );

	// The pipeline's legitimate per-caller difference: with the outdoor lane skipped,
	// the outdoor-world group must go empty while the outdoor files on disk STILL stay
	// out of game-images/game-data (the generated-asset membership contract).
	assert.deepEqual( collected.groups, expectedGroups( { outdoorFiles: [] } ) );
});

test("a build that did not opt into the BC7 set packs no BC7 group", async () => {
	const publicRoot = await makeFixtureTree();
	const collected = await collectAssetPackGroups( {
		publicRoot,
		uiImagePreloadPaths: UI_PRELOAD_PATHS,
		missionMinimapTilePaths: MINIMAP_TILE_PATHS,
		includeBc7TextureVariants: false
	} );

	// The rest of the canonical set is untouched; the variant file an
	// earlier build left on disk joins no group, so the pack index names
	// no BC7 group and no BC7 byte.
	const expected = expectedGroups( {
		outdoorFiles: [ "/assets/world/outdoor/region.json", "/assets/world/outdoor/tex.dds" ]
	} ).filter( group => group.name !== "texture-variants-bc7" );
	assert.deepEqual( collected.groups, expected );
	assert.ok(
		!collected.groups.some( group =>
			group.files.includes( "/assets/texture-variants/bc7/world/constantinople/object-textures/wall.texture" )
		)
	);
});

test("the packed mission boot catalog is byte-identical to its current loose gzip authority", () => {
	const assetPath = "/assets/data/ginterface-sections.json.gz";
	const asset = readPackManifestSync().assets.find( ( candidate ) => candidate.path === assetPath );
	assert.ok( asset, `${assetPath} must be packed in the startup game-data group` );

	// The reader prefers a loose file while the build keeps one; the packed
	// read verifies the pack's identity and returns the member alone. Once the
	// loose copy is gone (#5005) both are the member and agree by construction.
	const packedBytes = readPackedAssetBytesSync( assetPath );
	assert.deepEqual(
		packedBytes,
		readPublishedAssetBytesSync( assetPath ),
		"the pack must be rebuilt after the generated catalog or it hides current loose bytes"
	);
	const catalog = JSON.parse( gunzipSync( packedBytes ).toString( "utf8" ) );
	assert.ok(
		catalog.resinfoSections?.["resinfo\\ifnotify.txt"]?.Create?.length > 0,
		"the packed mission authority must contain CIFNotify's synchronous Create section"
	);
});

test("native mip texture containers survive canonical image and outdoor pack collection", async () => {
	const fixture = await mkdtemp( path.join( os.tmpdir(), "sro-native-texture-pack-" ) );
	try {
		for (
			const relative of [
				...FIXTURE_FILES,
				"assets/images/Map_extracted/sun/lens1.texture",
				"assets/world/outdoor/native.texture"
			]
		) {
			const target = path.join( fixture, relative );
			await mkdir( path.dirname( target ), { recursive: true } );
			await writeFile( target, "fixture" );
		}
		const { groups } = await collectAssetPackGroups( {
			publicRoot: fixture,
			uiImagePreloadPaths: [],
			missionMinimapTilePaths: []
		} );
		assert.ok( groupFiles( groups, "game-images" ).includes( "/assets/images/Map_extracted/sun/lens1.texture" ) );
		assert.ok( groupFiles( groups, "outdoor-world" ).includes( "/assets/world/outdoor/native.texture" ) );
		assert.ok( !groupFiles( groups, "game-images" ).includes( "/assets/world/outdoor/native.texture" ) );
	} finally {
		await rm( fixture, { recursive: true, force: true } );
	}
});

/*
===========================================================================

skyImagePublication.test.mjs - the sky publisher ships only consumed formats

The flares bind their native containers (flareTexturePublicPaths) and the
sun disc its PNG, so the flare-only lens PNGs have no consumer: publishing
them packed them into the game-images startup group for nothing (issue
#273, delivery duplicates). Synthetic sources inside the test's own game
tree prove the split (one TGA per sky source: a plain image name prefers
the TGA that shares its stem, textures/gameImages.mjs); the lens build
is injected.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const generatedRoot = await mkdtemp( path.join( os.tmpdir(), "sro-sky-published-" ) );
process.env.SRO_GENERATED_ROOT = generatedRoot;

const { copyReferencedSkyImages, resolveSkyTextures } = await import( "../../build/world/assets/copySkyImages.mjs" );
const { imagePublicRoot } = await import( "../../build/world/paths.mjs" );
const { exists } = await import( "../../build/world/io.mjs" );
const { withGameFiles } = await import( "../pipeline/gameFilesFixture.mjs" );

test.after( () => rm( generatedRoot, { recursive: true, force: true } ) );

const FLARE_ONLY = [ "lens1", "lens3", "lens4", "lens5", "lens6", "lens7", "lens8" ],
	SUN = "lens2",
	SKY = [
		{ role: "sun", sourcePath: "sun/lens2.ddj" },
		...FLARE_ONLY.map( name => ({ role: "flare", sourcePath: `sun/${name}.ddj` }) ),
		{ role: "weather", sourcePath: "weather/rain1.ddj" },
		{ role: "glow", sourcePath: "skybox/glow.ddj" },
		{ role: "cloud", sourcePath: "skybox/cloud1.ddj" },
		{ role: "shadowSphere", sourcePath: "skybox/shadowsphere.ddj" },
		{ role: "moon", sourcePath: "sun/moon01.ddj" }
	];

// One blue pixel as a true-colour TGA (18-byte header, 24-bit BGR).
const TGA_PIXEL = Buffer.from( [
	0,
	0,
	2,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	0,
	1,
	0,
	1,
	0,
	24,
	0x20,
	0xff,
	0,
	0
] );

/*
================
skyGameFiles

Every sky source as the TGA its converted PNG name prefers, laid in the
Map archive's tree.
================
*/
function skyGameFiles() {
	const files = {};
	for ( const texture of SKY ) {
		files[`Map/${texture.sourcePath.replace( /\.ddj$/, ".tga" )}`] = TGA_PIXEL;
	}
	return files;
}

/*
================
lensContainers

The lens build the copy is injected with: one container per lens name,
or none when empty.
================
*/
function lensContainers( names ) {
	return async () => new Map( names.map( name => [ name, Buffer.from( "ntx-fixture" ) ] ) );
}

/*
================
published
================
*/
function published( relative ) {
	return exists( path.join( imagePublicRoot, "Map_extracted", ...relative.split( "/" ) ) );
}

test("a missing native lens container still fails the publication", async () => {
	// Every image exists, but the lens build makes no containers at all:
	// the copy must refuse to publish flares without their native resource.
	await withGameFiles( skyGameFiles(), async () => {
		await assert.rejects(
			() => copyReferencedSkyImages( { textures: SKY }, lensContainers( [] ) ),
			/Native lens generation made no container/
		);
	} );
});

test("the sky publisher ships every consumed format and no flare-only PNG", async () => {
	await withGameFiles( skyGameFiles(), async () => {
		await copyReferencedSkyImages( { textures: SKY }, lensContainers( [ SUN, ...FLARE_ONLY ] ) );

		// The flares bind their containers: those always ship.
		for ( const name of [ SUN, ...FLARE_ONLY ] ) {
			assert.ok( await published( `sun/${name}.texture` ), `${name}.texture must publish` );
		}
		// The sun disc (lens2) keeps its PNG: the renderer binds it directly.
		assert.ok( await published( "sun/lens2.png" ), "the sun disc's PNG must publish" );
		// The flare-only lenses have no PNG consumer: the duplicate never ships.
		for ( const name of FLARE_ONLY ) {
			assert.equal( await published( `sun/${name}.png` ), false, `${name}.png must not publish` );
		}
		// Every other sky texture keeps its authored PNG delivery.
		for (
			const relative of [
				"weather/rain1.png",
				"skybox/glow.png",
				"skybox/cloud1.png",
				"skybox/shadowsphere.png",
				"sun/moon01.png"
			]
		) {
			assert.ok( await published( relative ), `${relative} must publish` );
		}
	} );
});

test("every published sky texture row names a file the publisher ships", () => {
	// A row is data the client and audits read: it must never name the PNG a
	// flare no longer publishes.
	for ( const row of resolveSkyTextures().textures ) {
		if ( row.role === "flare" ) assert.match( row.publicPath, /\/sun\/lens\d\.texture$/, row.sourcePath );
		else assert.match( row.publicPath, /\.png$/, row.sourcePath );
	}
});

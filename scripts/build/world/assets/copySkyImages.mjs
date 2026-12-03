/*
===========================================================================
copySkyImages.mjs - publish sky images and native lens mip resources

Every world producer shares the lens prerequisite, including standalone
region builds that do not pass through the full resource build entry point.
===========================================================================
*/
import { publishConvertedImage } from "../../shared/convertedImages.mjs";
import { writeIntoPublicTree } from "../../shared/publicWrite.mjs";
import { buildNativeSkyStarPrimitive } from "../../../../apps/client-next/src/engine/foundation/rendering/star-construction.ts";
export { buildNativeSkyStarPrimitive };
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { toPublicImagePath } from "../../shared/assetPaths.mjs";
import { imagePublicRoot, normalizeAssetPath } from "../paths.mjs";
import { resolveLoginSkyEnvironment } from "./environment/index.mjs";
import { buildNativeLensResources } from "../../shared/nativeLensResources.mjs";

// Title/login renders the Constantinople city, which belongs to the "동유럽" (E.Europe) zone,
// so its sky uses that zone's town env ("Env8" family, env key 33), derived (not hardcoded)
// from the environment.ifo region->env tree. Unlike the unused authored "로그인" node (env 24 / "Env23":
// cyan, star-less night), Env8 has a violet starry night, a yellow dawn, and no midday stars -
// matching the original night login (bright day/night star field via env track 0x36c). The
// general per-region catalog lives in environment.json; any other map resolves its own key.

// Sun disc binds native MapRenderer+0x297f = the 2nd lens texture (sun\lens2.ddj); the moon
// cycles 29 lunar-phase textures (sun\moon01..29.ddj, phase index 0..28 < 0x1d). 30 phase files
// exist on disk; only 01..29 are reachable by the draw gate.
const NATIVE_SUN_TEXTURE_SOURCE = "sun/lens2.ddj";
const FLARE_TEXTURE_SOURCES = Array.from( { length: 8 }, ( _, index ) => `sun/lens${index + 1}.ddj` );
const NATIVE_MOON_PHASE_COUNT = 29;
const MOON_TEXTURE_SOURCES = Array.from(
	{ length: NATIVE_MOON_PHASE_COUNT },
	( _unused, index ) => `sun/moon${String( index + 1 ).padStart( 2, "0" )}.ddj`
);

const SKYBOX_TEXTURES = [
	...[ "rain1", "rain2", "rain3", "snow1", "snow2" ].map( name => ({
		role: "weather",
		sourcePath: `weather/${name}.ddj`
	}) ),
	{ role: "glow", sourcePath: "skybox/glow.ddj" },
	{ role: "cloud", sourcePath: "skybox/cloud1.ddj" },
	{ role: "shadowSphere", sourcePath: "skybox/shadowsphere.ddj" },
	{ role: "sun", sourcePath: NATIVE_SUN_TEXTURE_SOURCE },
	...FLARE_TEXTURE_SOURCES.filter( sourcePath => sourcePath !== NATIVE_SUN_TEXTURE_SOURCE ).map( sourcePath => ({
		role: "flare",
		sourcePath
	}) ),
	...MOON_TEXTURE_SOURCES.map( ( sourcePath ) => ({ role: "moon", sourcePath }) )
];

/*
================
resolveSkyTextures
================
*/
export function resolveSkyTextures() {
	return {
		nativeSkyDistance: 3500,
		// Each row names the file that ships: a flare publishes only its native
		// container, so its row points there rather than at a PNG it no longer has.
		textures: SKYBOX_TEXTURES.map( ( texture ) => ({
			...texture,
			publicPath: texture.role === "flare" ?
				skyImagePublicPath( texture.sourcePath ).replace( /\.png$/, ".texture" ) :
				skyImagePublicPath( texture.sourcePath )
		}) ),
		glowTexturePublicPath: skyImagePublicPath( "skybox/glow.ddj" ),
		cloudTexturePublicPath: skyImagePublicPath( "skybox/cloud1.ddj" ),
		cloudTextureFactorAlpha: null,
		cloudTextureFactorAlphaByte: null,
		shadowSphereTexturePublicPath: skyImagePublicPath( "skybox/shadowsphere.ddj" ),
		sunTexturePublicPath: skyImagePublicPath( NATIVE_SUN_TEXTURE_SOURCE ),
		flareTexturePublicPaths: FLARE_TEXTURE_SOURCES.map( source =>
			skyImagePublicPath( source ).replace( /\.png$/, ".texture" )
		),
		moonTexturePublicPaths: MOON_TEXTURE_SOURCES.map( ( sourcePath ) => skyImagePublicPath( sourcePath ) ),
		starPrimitive: buildNativeSkyStarPrimitive(),
		environment: resolveLoginSkyEnvironment()
	};
}

/*
================
copyReferencedSkyImages

The lens prerequisite is injectable so isolated tests drive the copy alone.
================
*/
export async function copyReferencedSkyImages( skyTextures, lensBuild = buildNativeLensResources ) {
	const lenses = await lensBuild();
	for ( const texture of skyTextures.textures ) {
		const relativeImagePath = skyImageRelativePath( texture.sourcePath );
		const target = path.join( imagePublicRoot, "Map_extracted", ...relativeImagePath.split( "/" ) );

		// The flares bind their native containers (flareTexturePublicPaths
		// below); their PNG conversions have no consumer, so only the sun
		// disc (lens2, role "sun") publishes a PNG beside its container.
		// Publishing the other seven packed them into the game-images
		// startup group for nothing (issue #273, delivery duplicates).
		if ( texture.role !== "flare" ) {
			await publishConvertedImage( `/assets/images/Map_extracted/${relativeImagePath}` );
		}
		if ( FLARE_TEXTURE_SOURCES.includes( texture.sourcePath ) ) {
			const lens = lenses.get( path.basename( relativeImagePath, ".png" ) );
			if ( !lens ) throw Error( `Native lens generation made no container for ${relativeImagePath}` );
			await writeIntoPublicTree( target.replace( /\.png$/, ".texture" ), lens );
		}
	}
}

/*
================
skyImagePublicPath
================
*/
function skyImagePublicPath( sourcePath ) {
	return toPublicImagePath( "Map_extracted", sourcePath );
}

/*
================
skyImageRelativePath
================
*/
function skyImageRelativePath( sourcePath ) {
	return normalizeAssetPath( sourcePath ).replace( /\.[^.]+$/, ".png" );
}

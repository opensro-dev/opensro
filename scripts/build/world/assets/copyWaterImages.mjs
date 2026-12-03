/*
===========================================================================

copyWaterImages.mjs - native asset compilation

===========================================================================
*/
import { claimPublicFile } from "../../shared/publicationLedger.mjs";
import { publishConvertedImage } from "../../shared/convertedImages.mjs";
import { gameImagePng } from "../../textures/gameImages.mjs";
import { runDeclaredPython } from "../../shared/declaredPython.mjs";
import { rebuildRoot } from "../paths.mjs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { toPublicImagePath } from "../../shared/assetPaths.mjs";
import { WATER_NORMAL_FRAME_COUNT } from "../constants.mjs";
import { imagePublicRoot } from "../paths.mjs";

// The bump map retail derives the reflection DuDv from (0x87E020).
const WATER_BUMP_SOURCE = "Map/skybox/waterbump3.ddj";
// The reflection bump the build draws from it: a PNG (drawn, not archive art).
const WATER_BUMP_PUBLIC_PATH = "/assets/images/Map_extracted/water/reflection-bump.png";

/*
================
resolveWaterTextures
================
*/
export function resolveWaterTextures() {
	return {
		reflectionBumpPublicPath: WATER_BUMP_PUBLIC_PATH,
		normalFramePublicPaths: Array.from(
			{ length: WATER_NORMAL_FRAME_COUNT },
			( _, index ) => waterImagePublicPath( `water1${String( index + 1 ).padStart( 2, "0" )}.ddj` )
		),
		specialTexturePublicPath: waterImagePublicPath( "water201.ddj" ),
		waveTexturePublicPaths: [ 1, 2, 3 ].map( ( index ) => waterImagePublicPath( `wave${index}.ddj` ) )
	};
}

/*
================
copyReferencedWaterImages
================
*/
export async function copyReferencedWaterImages( waterTextures ) {
	const bumpTarget = path.join( imagePublicRoot, WATER_BUMP_PUBLIC_PATH.slice( "/assets/images/".length ) );
	await mkdir( path.dirname( bumpTarget ), { recursive: true } );
	// The script reads the bump source's PNG on stdin; the game tree noted the read.
	await runDeclaredPython(
		[ path.join( rebuildRoot, "scripts/build/world/assets/water_bump.py" ), "-", bumpTarget ],
		{ task: "native water bump conversion", input: await gameImagePng( WATER_BUMP_SOURCE ) },
		{ reads: [] }
	);
	// The Python step writes the bump map; this step owns it.
	claimPublicFile( bumpTarget );
	const publicPaths = [
		...waterTextures.normalFramePublicPaths,
		waterTextures.specialTexturePublicPath,
		...waterTextures.waveTexturePublicPaths
	];

	for ( const publicPath of publicPaths ) {
		await publishConvertedImage( publicPath );
	}
}

/*
================
waterImagePublicPath
================
*/
function waterImagePublicPath( ddjFileName ) {
	return toPublicImagePath( "Map_extracted/water", ddjFileName, { basename: true } );
}

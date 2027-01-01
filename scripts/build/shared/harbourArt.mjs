/*
===========================================================================
harbourArt.mjs - publish validated Blender exports and interaction textures.
===========================================================================
*/
import { CLIENT_PUBLIC_ROOT } from "../../lib/generatedRoot.mjs";
import { containedPublicFile } from "./assetPaths.mjs";
import { writeIntoPublicTreeSync } from "./publicWrite.mjs";

export function publishHarbourArt( name, bytes ) {
	const target = containedPublicFile( CLIENT_PUBLIC_ROOT, "/assets/" + name );
	writeIntoPublicTreeSync( target, bytes );
}

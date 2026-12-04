/*
===========================================================================

petItemIcons.mjs - publish owned pet gear icons and the skill-family atlas

Port-only: original painted gear and skill atlases exported to native UI sizes.
The gear icons publish as .texture, the name the item icon column asks for.
Full CIF builds and the focused pet-loot family share this publication step.

===========================================================================
*/
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runDeclaredPython } from "./declaredPython.mjs";
import { copyIntoPublicTree, writeIntoPublicTree } from "./publicWrite.mjs";
import { publicRoot, rebuildRoot } from "../world/paths.mjs";
import { PORT_ITEMS } from "./portItemRows.mjs";
import { toPublicImagePath } from "./assetPaths.mjs";
import { bgraOf } from "../textures/gameImages.mjs";
import { D3DFMT_A8R8G8B8 } from "../textures/nativeTextureSource.mjs";
import { ntxContainer } from "../textures/textureContainers.mjs";

// pet_item_icons.py draws each icon at this size.
const ICON_SIZE = 32;

// The painted sources pet_item_icons.py opens (pet-gear-<slot>[-10].png).
const PET_ART_ROOT = path.join( rebuildRoot, "docs", "pet-expansion", "assets" );

/*
================
buildPetItemIcons
================
*/
export async function buildPetItemIcons() {
	const script = fileURLToPath( new URL( "./pet_item_icons.py", import.meta.url ) );
	// Every file of the art folder is declared: the script opens some of them.
	const art = (await readdir( PET_ART_ROOT )).map( name => path.join( PET_ART_ROOT, name ) );
	const { stdout } = await runDeclaredPython( [ script ], { task: "Pet gear icon export" }, {
		reads: art,
		listings: [ PET_ART_ROOT ]
	} );
	const icons = JSON.parse( stdout );
	const paths = new Set( PORT_ITEMS.map( item => item.icon ) );
	const files = [];
	for ( const icon of icons ) {
		const degree = String( icon.degree ).padStart( 2, "0" );
		const nativePath = `item\\pet\\${icon.slot}_${degree}.ddj`;
		if ( !paths.delete( nativePath ) ) throw Error( `Unexpected pet icon ${nativePath}` );
		// The path the item icon column names: every archive icon publishes as .texture.
		const publicPath = toPublicImagePath( "Media_extracted", `icon\\${nativePath}` );
		const level = bgraOf( Buffer.from( icon.rgba, "base64" ) );
		const texture = ntxContainer( ICON_SIZE, ICON_SIZE, D3DFMT_A8R8G8B8, [ level ] );
		await writeIntoPublicTree( path.join( publicRoot, publicPath.slice( 1 ) ), texture );
		files.push( publicPath );
	}
	if ( paths.size ) throw Error( "Incomplete pet icon export: " + [ ...paths ].join( ", " ) );
	for ( const name of [ "pet-skills", "pet-skills-1", "pet-skills-2" ] ) {
		const atlas = `/assets/images/Media_extracted/icon/port/${name}.png`;
		await copyIntoPublicTree(
			fileURLToPath( new URL( `../../../docs/pet-expansion/assets/${name}.png`, import.meta.url ) ),
			path.join( publicRoot, atlas.slice( 1 ) )
		);
		files.push( atlas );
	}
	return files;
}

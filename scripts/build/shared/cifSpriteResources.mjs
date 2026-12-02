/*
===========================================================================

cifSpriteResources.mjs - attach published sprites to authored CIF layouts

Both archive versions use the same null-handle rule for missing images.

===========================================================================
*/
import { normalizeAssetPath } from "./resourceIo.mjs";

/*
================
copyCifSectionSprites

Copy a section's authored sprite references in node order.
================
*/
export async function copyCifSectionSprites( section, { spritePaths, copiedImages, expand, copy } ) {
	for ( const node of section.nodes ) {
		if ( !node.ddj ) continue;
		for ( const ddjPath of expand( node ) ) {
			spritePaths.add( ddjPath );
			await copy( ddjPath, copiedImages );
		}
	}
}

/*
================
attachCifSpriteResources

Describe each referenced sprite and attach available resources to their
authored nodes. Missing sprites retain their original null-handle reference.
================
*/
export async function attachCifSpriteResources( layout, ddjPaths, describe ) {
	layout.resourcesByDdjPath = {};
	for ( const ddjPath of ddjPaths ) {
		const resource = await describe( ddjPath );
		if ( resource ) layout.resourcesByDdjPath[normalizeAssetPath( ddjPath )] = resource;
	}
	for ( const section of layout.sections ) {
		attachSectionSprites( section, layout.resourcesByDdjPath );
	}
}

/*
================
attachSectionSprites

Copy each available resource onto its authored node.
================
*/
function attachSectionSprites( section, resources ) {
	for ( const node of section.nodes ) {
		const resource = node.ddj ? resources[normalizeAssetPath( node.ddj.sourcePath )] : undefined;
		if ( resource ) node.ddj = { ...resource };
	}
}

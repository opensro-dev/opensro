/*
===========================================================================

cifSpriteResources.mjs - attach published sprites to authored CIF layouts

Both archive versions use the same null-handle rule for missing images.

===========================================================================
*/
import { normalizeAssetPath } from "./resourceIo.mjs";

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
		for ( const node of section.nodes ) {
			const resource = node.ddj ?
				layout.resourcesByDdjPath[normalizeAssetPath( node.ddj.sourcePath )] :
				undefined;
			if ( resource ) node.ddj = { ...resource };
		}
	}
}

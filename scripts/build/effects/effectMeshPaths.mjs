/*
===========================================================================

effectMeshPaths.mjs - the BMS meshes a parsed effect references

A pure walk over a parsed effect (parseJmxVisualEffect). It sits apart
from the effect program build so the resource audit
(cap110_asset_dependencies.mjs), whose kept outcomes are keyed on its
module closure, holds parsers only: an edit to the build's publication
or path code no longer throws away every kept parse (ops #625).

===========================================================================
*/

import { normalizeAssetPath } from "../shared/assetPaths.mjs";

/*
================
collectMeshPaths

The BMS meshes an effect's object tree and controllers reference.
================
*/
export function collectMeshPaths( effect ) {
	const paths = new Set();
	const visitResource = ( resource ) => {
		for ( const mesh of resource?.meshes ?? [] ) {
			const normalized = normalizeAssetPath( mesh.path ?? "" );
			if ( normalized.endsWith( ".bms" ) ) paths.add( normalized );
		}
	};
	const visit = ( object ) => {
		visitResource( object.resource );
		for ( const controller of object.controllers ?? [] ) visitResource( controller.resource );
		for ( const child of object.children ?? [] ) visit( child );
	};
	visit( effect.root );
	return paths;
}

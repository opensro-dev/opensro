/*
===========================================================================

expandedBuild.mjs - whether the build in use adds content to v1.150

A game root made by scripts/variant/build_alexandria_variant.py carries the manifest
named below. Builds from it add skills, items, portals, effects and sounds to
the native data, so a gate that pins the native catalog byte for byte cannot
hold there; it checks that the native rows survive instead. A native build
has no such manifest and keeps the exact check.

The game root is asked of its one resolver (scripts/build/world/paths.mjs).

A tree can also carry content imports without being the Alexandria variant:
an importer (scripts/*_import.py and its kin) writes an extracted marker
while its switch is on and reaps it when off. CONTENT_IMPORTS names them by
the one marker rule, here, so every reader tells the same tree apart
(#5000); the server bundle builder records them in its manifest, which the
Go data tests read (#4992).

===========================================================================
*/
import fs from "node:fs";
import path from "node:path";
import { extractedRoot, gameRoot } from "../build/world/paths.mjs";
import { PREPARATION_MANIFEST } from "../build/shared/clientInputs.mjs";
import { compareText } from "../build/shared/textOrder.mjs";

export const VARIANT_MANIFEST = ".opensro-alexandria-variant.json";
export const EXPANDED_BUILD = fs.existsSync( path.join( gameRoot, VARIANT_MANIFEST ) );

const CONTENT_IMPORT_MARKER = /^\.opensro-(.+)\.json$/;

/*
================
contentImportName

The content import a file name marks, or undefined: an .opensro-<name>.json
marker. The preparation record shares the prefix but is not an import.
================
*/
export function contentImportName( fileName ) {
	if ( fileName === path.basename( PREPARATION_MANIFEST ) ) {
		return undefined;
	}
	return CONTENT_IMPORT_MARKER.exec( fileName )?.[1];
}

/*
================
contentImportsIn

The content imports an extracted/ root carries, sorted; empty for a
native tree, or for a root no build has made yet.
================
*/
export function contentImportsIn( root ) {
	if ( !fs.existsSync( root ) ) {
		return [];
	}
	return fs.readdirSync( root, { withFileTypes: true } )
		.filter( ( entry ) => entry.isFile() )
		.map( ( entry ) => contentImportName( entry.name ) )
		.filter( Boolean )
		.sort( compareText );
}

/*
================
CONTENT_IMPORTS

The content imports this game root's extraction carries.
================
*/
export const CONTENT_IMPORTS = contentImportsIn( extractedRoot );

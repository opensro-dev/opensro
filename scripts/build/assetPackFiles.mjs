/*
===========================================================================

assetPackFiles.mjs - which public files a pack group lists

A pack group is named by public paths under one admitted subtree (/assets
for the main index, /hd for the HD set's own). This module lists them from
the public tree, filtered by extension and exclusion, and folds repeated
spellings of one path to its first. The packs themselves are never listed.

===========================================================================
*/
import path from "node:path";
import { CLIENT_PUBLIC_ROOT } from "../lib/generatedRoot.mjs";
import { listFiles } from "../lib/fsUtils.mjs";
import { containedPublicFile } from "./shared/assetPaths.mjs";
import {
	normalizePublicAssetPath as normalizePublicPath,
	toPublicPath as toPublicAssetPath
} from "./shared/assetPaths.mjs";
import { compareText } from "./shared/textOrder.mjs";
import { stat } from "node:fs/promises";

// The subtree a listing is admitted under unless the caller names another.
const DEFAULT_ADMISSION = "/assets";
// The packs directory: its files are the build's output, never its input.
const PACKS_PREFIX = "/assets/packs/";

/*
================
listPublicAssetFiles

The public paths under options.roots (each a folder or one file) whose
extension is listed and which are not excluded, sorted.
================
*/
export async function listPublicAssetFiles( options = {} ) {
	const root = path.resolve( options.publicRoot ?? CLIENT_PUBLIC_ROOT );
	// The subtree the listing is admitted under: /assets for the default
	// index, the caller's own root (e.g. /hd) for a separate index.
	const admission = options.root ?? DEFAULT_ADMISSION;
	const roots = options.roots ?? [ DEFAULT_ADMISSION ];
	const extensions = new Set( (options.extensions ?? []).map( ( extension ) => normalizeExtension( extension ) ) );
	const exclude = new Set(
		(options.exclude ?? []).map( ( publicPath ) => normalizePublicPath( publicPath, admission ).toLowerCase() )
	);
	const files = [];
	for ( const rootPublicPath of roots ) {
		const listed = await listRoot( root, rootPublicPath, admission );
		files.push( ...listed.filter( ( publicPath ) => matchesPublicAsset( publicPath, extensions, exclude ) ) );
	}
	return uniquePublicPaths( files, admission ).sort( ( left, right ) => compareText( left, right ) );
}

/*
================
listRoot

One listing root's public paths: the file itself, or every file below the
folder.
================
*/
async function listRoot( root, rootPublicPath, admission ) {
	const absoluteRoot = containedPublicFile( root, rootPublicPath, admission );
	const rootStat = await stat( absoluteRoot );
	if ( rootStat.isFile() ) return [ normalizePublicPath( rootPublicPath, admission ) ];
	return (await listFiles( absoluteRoot )).map( ( absolutePath ) => toPublicAssetPath( absolutePath, root ) );
}

/*
================
uniquePublicPaths

The paths normalized under the admitted root, the first spelling of each
path kept (paths compare without case).
================
*/
export function uniquePublicPaths( paths, packRoot = DEFAULT_ADMISSION ) {
	const seen = new Set();
	const output = [];
	for ( const pathLike of paths ) {
		const publicPath = normalizePublicPath( pathLike, packRoot );
		if ( seen.has( publicPath.toLowerCase() ) ) continue;
		seen.add( publicPath.toLowerCase() );
		output.push( publicPath );
	}
	return output;
}

/*
================
matchesPublicAsset
================
*/
function matchesPublicAsset( publicPath, extensions, exclude ) {
	if ( publicPath.toLowerCase().startsWith( PACKS_PREFIX ) ) return false;
	const listedExtension = extensions.size === 0 || extensions.has( normalizeExtension( path.extname( publicPath ) ) );
	return listedExtension && !exclude.has( publicPath.toLowerCase() );
}

/*
================
normalizeExtension
================
*/
function normalizeExtension( extension ) {
	return extension.startsWith( "." ) ? extension.toLowerCase() : `.${extension.toLowerCase()}`;
}

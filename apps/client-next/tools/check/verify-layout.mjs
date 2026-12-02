/*
===========================================================================

verify-layout.mjs - the client's root folders

Generated output belongs in temp/, and the client root does not grow new
catch-all folders. node_modules is the package manager's and is ignored like
a hidden folder.

===========================================================================
*/

import fs from "node:fs";
import { main, root } from "../project.mjs";

const ALLOWED_FOLDERS = new Set( [ "src", "tests", "tools", "docs", "temp" ] );
const MAX_VISIBLE_FOLDERS = 5;
const PACKAGE_FOLDER = "node_modules";

/*
================
isVisibleFolder
================
*/
function isVisibleFolder( entry ) {
	return entry.isDirectory() && !entry.name.startsWith( "." ) && entry.name !== PACKAGE_FOLDER;
}

/*
================
verifyLayout

One issue per unexpected root folder, and one when there are too many.
================
*/
export function verifyLayout( base = root ) {
	const folders = fs.readdirSync( base, { withFileTypes: true } ).filter( isVisibleFolder );
	const issues = folders.filter( entry => !ALLOWED_FOLDERS.has( entry.name ) ).map( entry =>
		`Unexpected root folder ${entry.name}; use an existing owner or temp/ for generated output`
	);
	if ( folders.length > MAX_VISIBLE_FOLDERS ) {
		issues.push( `Project root has ${folders.length} visible folders; maximum is ${MAX_VISIBLE_FOLDERS}` );
	}
	return issues;
}

if ( process.argv[1] === import.meta.filename ) main( () => verifyLayout() );

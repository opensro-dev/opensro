/*
===========================================================================

fsUtils.mjs - the filesystem helpers every area shares

Is this module the program that was started, list the files under a
folder, and does a path exist. The build, the checks and the client's tools
all need them; this is their one owner (they lived in
scripts/build/shared until the client tools reimplemented each, #5038).

===========================================================================
*/

import { readdirSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { compareText } from "../build/shared/textOrder.mjs";

/*
================
isMainScript

True when the module at importMetaUrl is the process entrypoint.
================
*/
export function isMainScript( importMetaUrl, argvPath = process.argv[1] ) {
	if ( !argvPath || argvPath === "-" ) return false;
	return importMetaUrl === pathToFileURL( path.resolve( argvPath ) ).href;
}

/*
================
listFiles

Every file below root, recursively, in directory order (or text order with
sort). extensions is a case-insensitive suffix allowlist; filter receives
the absolute path and its Dirent. A missing root throws unless missing is
"empty": required asset trees fail loudly by default.
================
*/
/**
 * @param {string} root
 * @param {{
 *   extensions?: string[],
 *   filter?: (filePath: string, entry: import("node:fs").Dirent) => boolean,
 *   missing?: "throw" | "empty",
 *   sort?: boolean
 * }} [options]
 * @returns {Promise<string[]>}
 */
export async function listFiles( root, { extensions, filter, missing = "throw", sort = false } = {} ) {
	const suffixes = extensions?.map( extension => String( extension ).toLowerCase() );
	const files = [];

	async function walk( directory ) {
		let entries;
		try {
			entries = await readdir( directory, { withFileTypes: true } );
		} catch ( error ) {
			if ( error?.code === "ENOENT" && missing === "empty" ) return;
			throw error;
		}
		for ( const entry of entries ) {
			const fullPath = path.join( directory, entry.name );
			if ( entry.isDirectory() ) {
				await walk( fullPath );
				continue;
			}
			const wanted = entry.isFile() &&
				(!suffixes || suffixes.some( suffix => entry.name.toLowerCase().endsWith( suffix ) )) &&
				(!filter || filter( fullPath, entry ));
			if ( wanted ) files.push( fullPath );
		}
	}

	await walk( root );
	return sort ? files.sort( ( left, right ) => compareText( left, right ) ) : files;
}

/*
================
listFilesSync

listFiles for a synchronous caller (a cache key computed inside a
synchronous API), always in text order: a key must not depend on the
order the filesystem returns entries in. missing as listFiles.
================
*/
/**
 * @param {string} root
 * @param {{ extensions?: string[], missing?: "throw" | "empty" }} [options]
 * @returns {string[]}
 */
export function listFilesSync( root, { extensions, missing = "throw" } = {} ) {
	const suffixes = extensions?.map( extension => String( extension ).toLowerCase() );
	const files = [];
	const walk = directory => {
		let entries;
		try {
			entries = readdirSync( directory, { withFileTypes: true } );
		} catch ( error ) {
			if ( error?.code === "ENOENT" && missing === "empty" ) return;
			throw error;
		}
		for ( const entry of entries ) {
			const fullPath = path.join( directory, entry.name );
			if ( entry.isDirectory() ) walk( fullPath );
			else if (
				entry.isFile() && (!suffixes || suffixes.some( suffix => entry.name.toLowerCase().endsWith( suffix ) ))
			) {
				files.push( fullPath );
			}
		}
	};
	walk( root );
	return files.sort( ( left, right ) => compareText( left, right ) );
}

/*
================
pathExists

False only for a missing path; permission and I/O failures surface.
================
*/
export async function pathExists( targetPath ) {
	try {
		await stat( targetPath );
		return true;
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return false;
		throw error;
	}
}

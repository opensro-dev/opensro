/*
===========================================================================

trackedSource.mjs - the tracked files a check gate reads

`git ls-files` lists the index, so a file deleted from the working tree is
still listed until the deletion is staged. A gate skips such a file: a
deleted file cannot hide a join or a reader. Any other read fault (a
permission error, a transient I/O failure) is thrown, never treated as a
clean pass.

===========================================================================
*/
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const rebuildRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", ".." );

/*
================
trackedFiles

Every tracked file under the pathspecs, by its repository-relative path.
================
*/
export function trackedFiles( pathspecs ) {
	return execFileSync( "git", [ "ls-files", "-z", "--", ...pathspecs ], { cwd: rebuildRoot, encoding: "utf8" } )
		.split( "\0" )
		.filter( file => file !== "" );
}

/*
================
sourceOrGone

The file's text from `read`, or undefined when the file is gone from the
working tree (ENOENT). Any other error propagates.
================
*/
export function sourceOrGone( read, file ) {
	try {
		return read( file );
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return undefined;
		throw error;
	}
}

/*
================
sourceTexts

The listed files with their text, as [ file, text ], without the files gone
from the working tree. One text is held at a time: the tree is tens of
megabytes and a gate needs one file at once.
================
*/
export function* sourceTexts( listed, read = file => readFileSync( path.join( rebuildRoot, file ), "utf8" ) ) {
	for ( const file of listed ) {
		const text = sourceOrGone( read, file );
		if ( text !== undefined ) yield [ file, text ];
	}
}

/*
================
filesWhere

The listed files whose text matches( text, file ), sorted.
================
*/
export function filesWhere( listed, matches, read ) {
	const found = [];
	for ( const [file, text] of sourceTexts( listed, read ) ) {
		if ( matches( text, file ) ) found.push( file );
	}
	return found.sort();
}

/*
===========================================================================

check_python_imports.mjs - the scripts tree's Python imports from one root

Every Python file under scripts/ imports from scripts/ (#5038): a root
module by name (import sro_paths), a subfolder one by package (from build
import loot_sql_pages). A run puts scripts/ on the path once: Python
itself for a root script, pythonRun.mjs pythonEnvironment for every
launcher, script_paths.py for the tests.

A file that edits sys.path itself brings back what that replaced: 32
hand-written inserts, each of a different folder, so a module imported
one way from one entry and another way from the next (and loaded twice,
with two memos). This gate refuses a sys.path edit in a tracked Python
file under scripts/ outside its test tree, where script_paths.py owns the
path and a test may put a scratch fixture on it.

===========================================================================
*/
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rebuildRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", ".." );
const TEST_TREE = "scripts/test/";
const PATH_EDIT = /^\s*sys\.path(?:\.(?:insert|append|extend)\s*\(|\s*(?:\+?=)(?!=))/;

/*
================
findPathEdits

The lines of a Python source that edit sys.path, as { line, text }.
================
*/
export function findPathEdits( text ) {
	const hits = [];
	const lines = text.split( "\n" );
	for ( let index = 0; index < lines.length; index++ ) {
		if ( PATH_EDIT.test( lines[index] ) ) hits.push( { line: index + 1, text: lines[index].trim() } );
	}
	return hits;
}

/*
================
trackedPython
================
*/
function trackedPython() {
	return execFileSync( "git", [ "ls-files", "-z", "--", "scripts/*.py", "scripts/**/*.py" ], {
		cwd: rebuildRoot,
		encoding: "utf8"
	} )
		.split( "\0" )
		.filter( file => file && !file.startsWith( TEST_TREE ) );
}

/*
================
main
================
*/
function main() {
	const violations = [];
	for ( const file of trackedPython() ) {
		let text;
		try {
			text = readFileSync( path.join( rebuildRoot, file ), "utf8" );
		} catch {
			continue; // listed but deleted in the working tree
		}
		for ( const hit of findPathEdits( text ) ) violations.push( `${file}:${hit.line}: ${hit.text}` );
	}
	if ( violations.length ) {
		console.error( "python-imports: these edit sys.path. Import from scripts/ instead: a root module by name," );
		console.error( "a subfolder one by package (from build import x); launchers pass pythonEnvironment():" );
		for ( const violation of violations ) console.error( "  " + violation );
		process.exit( 1 );
	}
	console.log( "python-imports: every scripts Python file imports from scripts/" );
}

if ( process.argv[1] && path.resolve( process.argv[1] ) === fileURLToPath( import.meta.url ) ) main();

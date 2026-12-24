/*
===========================================================================

check_python_imports.mjs - the scripts tree's Python imports from one root

Every Python file under scripts/ imports from scripts/ (#5038), each
module by its package (from core import sro_paths, from build import
loot_sql_pages). A run puts scripts/ on the path once: pythonRun.mjs
pythonEnvironment for every launcher, the release tooling's PYTHONPATH
(release:manifest pythonPath), script_paths.py for the tests. No Python
file sits directly in scripts/: a root module is imported by bare name,
the second way this tree left.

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
import { sourceOrGone } from "./trackedSource.mjs";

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
rootPython

The tracked Python files directly in scripts/, which must be none.
================
*/
export function rootPython( files ) {
	return files.filter( file => /^scripts\/[^/]+\.py$/.test( file ) );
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
pythonImportViolations

The violations among `files`. A file gone from the working tree (ENOENT)
is skipped: it cannot hide a path edit. Any other read fault is an error,
never a clean pass.
================
*/
export function pythonImportViolations(
	files,
	read = file => readFileSync( path.join( rebuildRoot, file ), "utf8" )
) {
	const violations = [];
	for ( const file of files ) {
		const text = sourceOrGone( read, file );
		if ( text === undefined ) continue;
		for ( const hit of findPathEdits( text ) ) violations.push( `${file}:${hit.line}: ${hit.text}` );
	}
	return violations;
}

/*
================
main
================
*/
export function main() {
	const files = trackedPython();
	const violations = pythonImportViolations( files );
	for ( const file of rootPython( files ) ) {
		violations.push( `${file}: a Python file directly in scripts/; put it in its package` );
	}
	if ( violations.length ) {
		console.error( "python-imports: import from scripts/ by package (from core import sro_paths), never by" );
		console.error(
			"editing sys.path, and keep no Python file in scripts/ itself; launchers pass pythonEnvironment():"
		);
		for ( const violation of violations ) console.error( "  " + violation );
		process.exit( 1 );
	}
	console.log( "python-imports: every scripts Python file imports from scripts/" );
}

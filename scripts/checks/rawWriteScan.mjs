/*
===========================================================================

rawWriteScan.mjs - the scan both write gates share

check:variant-writes (the Python importers) and check:build-writes (the
JS build) refuse the same thing in two languages: a file written around
its one writer. Each gate owns its rules, its comment syntax and its
stated exceptions; the scan over tracked files, the rule match and the
rule that an exception leaves with the write it excused live here once.

===========================================================================
*/
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const rebuildRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", ".." );

/*
================
trackedSources

Every tracked file under roots that accept(file) takes, with its text,
keyed by its repository-relative path. A file listed but deleted in the
working tree is skipped.
================
*/
export function trackedSources( roots, accept ) {
	const listed = execFileSync( "git", [ "ls-files", "-z", "--", ...roots ], { cwd: rebuildRoot, encoding: "utf8" } )
		.split( "\0" )
		.filter( accept );
	const files = new Map();
	for ( const file of listed ) {
		const text = readOrNull( path.join( rebuildRoot, file ) );
		if ( text !== null ) files.set( file, text );
	}
	return files;
}

/*
================
readOrNull
================
*/
function readOrNull( file ) {
	try {
		return readFileSync( file, "utf8" );
	} catch {
		return null;
	}
}

/*
================
ruleHits

The code lines ({ line, text }) that break a rule this file is not
excused from, each with the rule's why.
================
*/
export function ruleHits( lines, rules, lifted ) {
	const hits = [];
	for ( const { line, text } of lines ) {
		const rule = rules.find( candidate => !lifted.includes( candidate.why ) && candidate.pattern.test( text ) );
		if ( rule ) hits.push( { line, text: text.trim(), why: rule.why } );
	}
	return hits;
}

/*
================
staleExceptions

The exceptions whose file no longer breaks the rule they lift: a list
of exceptions only shrinks, so an entry leaves with the write it
excused. codeOf(text) gives a file's code lines.
================
*/
export function staleExceptions( files, exceptions, rules, codeOf ) {
	const stale = [];
	for ( const [file, lifted] of Object.entries( exceptions ) ) {
		const code = codeOf( files.get( file ) || "" ).map( entry => entry.text );
		for ( const why of Object.keys( lifted ) ) {
			const rule = rules.find( candidate => candidate.why === why );
			if ( !rule || !code.some( line => rule.pattern.test( line ) ) ) stale.push( `${file}: ${why}` );
		}
	}
	return stale;
}

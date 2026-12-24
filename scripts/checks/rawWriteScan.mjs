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
import { sourceOrGone } from "./trackedSource.mjs";

export const rebuildRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", ".." );

/*
================
trackedSources

Every tracked file under roots that accept(file) takes, with its text,
keyed by its repository-relative path.
================
*/
export function trackedSources( roots, accept ) {
	const listed = execFileSync( "git", [ "ls-files", "-z", "--", ...roots ], { cwd: rebuildRoot, encoding: "utf8" } )
		.split( "\0" )
		.filter( accept );
	return sourceTexts( listed );
}

/*
================
sourceTexts

The listed files' text keyed by its repository-relative path. A file gone
from the working tree (ENOENT) is skipped: it cannot hide a raw write. Any
other read fault is an error, never a clean pass.
================
*/
export function sourceTexts( listed, read = file => readFileSync( path.join( rebuildRoot, file ), "utf8" ) ) {
	const files = new Map();
	for ( const file of listed ) {
		const text = sourceOrGone( read, file );
		if ( text !== undefined ) files.set( file, text );
	}
	return files;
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

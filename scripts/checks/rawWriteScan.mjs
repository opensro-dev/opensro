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
import { sourceTexts, trackedFiles } from "./trackedSource.mjs";

/*
================
trackedSources

Every tracked file under roots that accept(file) takes, with its text,
keyed by its repository-relative path.
================
*/
export function trackedSources( roots, accept ) {
	return new Map( sourceTexts( trackedFiles( roots ).filter( accept ) ) );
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

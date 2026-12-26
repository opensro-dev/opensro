/*
===========================================================================

check_doc_links.mjs - every documentation link a reader can follow lands

Three rules, all about links a person or an agent clicks:

1. A relative link in a tracked Markdown file names a file or folder that
   exists in the checkout (an anchor after `#` is not checked).
2. The community files GitHub shows on the repository's home page
   (.github/CONTRIBUTING.md, SECURITY.md, SUPPORT.md, CODE_OF_CONDUCT.md)
   use absolute links. The home page's tabs resolve a relative link against
   the repository root without the branch, so `../docs/native/RIZIN.md`
   became /blob/docs/native/RIZIN.md there: a 404 every new contributor
   met first, while the same file opened from the tree worked.
3. A page under docs/ (*.html) links into the code with full addresses on
   main, because it is also read outside the repository. The path in each
   such address exists in the checkout, so moving a file fails here until
   the page follows.

Fenced code blocks are skipped: their text is an example, not a link.

===========================================================================
*/

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "../.." );
export const REPO_BLOB = "https://github.com/opensro-dev/opensro/blob/main/";
export const HOME_PAGE_FILES = Object.freeze( [
	".github/CONTRIBUTING.md",
	".github/SECURITY.md",
	".github/SUPPORT.md",
	".github/CODE_OF_CONDUCT.md"
] );
const REPO_ADDRESS = /https:\/\/github\.com\/opensro-dev\/opensro\/(?:blob|tree)\/main\/([^"'\s<>#?]*)/g;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/*
================
markdownLinks

The inline link targets of one Markdown text, outside fenced blocks, with
their 1-based line numbers.
================
*/
export function markdownLinks( text ) {
	const links = [];
	let fenced = false;
	text.split( "\n" ).forEach( ( line, index ) => {
		if ( /^\s*(```|~~~)/.test( line ) ) {
			fenced = !fenced;
			return;
		}
		if ( fenced ) return;
		for ( const match of line.matchAll( /\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g ) ) {
			links.push( { target: match[1], line: index + 1 } );
		}
	} );
	return links;
}

/*
================
linkProblems

The problems in one file's links. `exists` answers whether a repo-relative
path exists, so a test can supply its own tree.
================
*/
export function linkProblems( file, text, exists ) {
	const problems = [];
	const homePage = HOME_PAGE_FILES.includes( file );
	for ( const { target, line } of markdownLinks( text ) ) {
		if ( target.startsWith( "#" ) || SCHEME.test( target ) ) continue;
		if ( homePage ) {
			problems.push(
				`${file}:${line}: ${target} is relative; the home page resolves it without the branch (use ${REPO_BLOB}...)`
			);
			continue;
		}
		const pathPart = decodeURIComponent( target.split( "#" )[0] );
		const resolved = pathPart.startsWith( "/" ) ?
			pathPart.slice( 1 ) :
			path.posix.normalize( path.posix.join( path.posix.dirname( file ), pathPart ) );
		if ( resolved.startsWith( "../" ) || !exists( resolved ) ) {
			problems.push( `${file}:${line}: ${target} does not exist (${resolved})` );
		}
	}
	return problems;
}

/*
================
pageProblems

The addresses on main in one HTML page whose path is gone. `exists` is the
same question linkProblems asks.
================
*/
export function pageProblems( file, text, exists ) {
	const problems = [];
	text.split( "\n" ).forEach( ( line, index ) => {
		for ( const [, target] of line.matchAll( REPO_ADDRESS ) ) {
			if ( exists( decodeURIComponent( target ) ) ) continue;
			problems.push( `${file}:${index + 1}: ${target} does not exist on main's tree` );
		}
	} );
	return problems;
}

/*
================
trackedFiles
================
*/
function trackedFiles( pattern ) {
	return execFileSync( "git", [ "ls-files", "-z", "--", pattern ], { cwd: REPO_ROOT, encoding: "utf8" } )
		.split( "\0" )
		.filter( Boolean );
}

/*
================
main
================
*/
export function main() {
	const files = trackedFiles( "*.md" );
	const pages = trackedFiles( "docs/*.html" );
	const read = ( file ) => readFileSync( path.join( REPO_ROOT, file ), "utf8" );
	const exists = ( relative ) => existsSync( path.join( REPO_ROOT, relative ) );
	const problems = [
		...files.flatMap( ( file ) => linkProblems( file, read( file ), exists ) ),
		...pages.flatMap( ( file ) => pageProblems( file, read( file ), exists ) )
	];
	if ( problems.length > 0 ) {
		console.error( problems.join( "\n" ) );
		console.error(
			`doc links: ${problems.length} broken link(s) in ${files.length} Markdown file(s) and ${pages.length} page(s)`
		);
		process.exit( 1 );
	}
	console.log( `doc links: ${files.length} Markdown file(s) and ${pages.length} page(s), every link lands` );
}

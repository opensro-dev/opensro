/*
===========================================================================

check_generated_root.mjs - one owner for where the built asset tree lives

The repository-root generated tree (client-public, intermediate,
observatory) is resolved by scripts/lib/generatedRoot.mjs, its Python twin
scripts/core/sro_paths.py and its Go test twin testsupport/clientdata. They resolve
the main checkout's tree (or SRO_GENERATED_ROOT), so a worktree reads the
shared build without a junction. A path built anywhere else ("../../.generated/client-public",
path.join( root, ".generated", "client-public" )) would ignore that and
bring the junctions back, so this gate refuses it.

The server's module-local apps/server/.generated and per-package .generated
folders are separate trees and do not match: the patterns require
client-public, intermediate or observatory right after .generated.

The same goes for the root variables themselves (SRO_GENERATED_ROOT,
SRO_SERVER_GAME_DATA_ROOT, SRO_GAME_ROOT): only the owners read them. A tool
that reads one directly resolves its own idea of the tree - a worktree's
empty copy, a stale junction - which is how a build worked on one machine
and failed on the next. Deployment scripts that set a variable for the
process they start are not readers.

A .state path is the same: every entry of a .state folder is listed in
scripts/lib/state-layout.json under one of five role folders and named
through statePath / buildStatePath / checkoutStatePath / mainStatePath
(state_layout.py and sro_paths.py in Python). A path built by hand
(path.join( root, ".state", "lane-memo" ), REPO_ROOT / ".state" / "x")
would put a new entry back at the top, so this gate refuses it outside the
owners. The Go server's apps/server/.state is its own tree and does not
count.

===========================================================================
*/
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sourceOrGone } from "./trackedSource.mjs";

const rebuildRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", ".." );

// The owners themselves, and fixtures that test path handling on literals.
const ALLOWED = new Set( [
	"scripts/lib/generatedRoot.mjs",
	"scripts/core/sro_paths.py",
	"apps/server/internal/testsupport/clientdata/clientdata.go",
	"scripts/checks/check_generated_root.mjs",
	"scripts/test/pipeline/generatedRoot.test.mjs",
	// gameRelativePath() turns an absolute path into a game-relative one; its
	// fixture spells a generated path as data, not as a location to read.
	"scripts/test/pipeline/gameRelativePath.test.mjs"
] );

const SOURCE = /\.(?:mjs|cjs|js|ts|py|go|ps1)$/;

// The owners that read the root variables: the JS, Python and Go resolvers.
// Everything else asks them.
const ROOT_VARIABLE_OWNERS = new Set( [
	"scripts/lib/generatedRoot.mjs",
	"scripts/build/world/paths.mjs",
	"scripts/core/sro_paths.py",
	"apps/server/internal/testsupport/clientdata/clientdata.go",
	"apps/server/internal/gamedata/resolve.go",
	"scripts/checks/check_generated_root.mjs"
] );
const ROOT_VARIABLE = "SRO_(?:GENERATED_ROOT|SERVER_GAME_DATA_ROOT|GAME_ROOT|SHARED_CACHE_ROOT|RUN_TEMP_ROOT)";
const ROOT_VARIABLE_READS = [
	// process.env.SRO_GENERATED_ROOT, env[ "SRO_GAME_ROOT" ], process.env?.SRO_...
	new RegExp( "\\benv\\??\\.?\\s*(?:\\.\\s*|\\[\\s*[\"'`])" + ROOT_VARIABLE + "\\b" ),
	// Python: os.environ["SRO_..."], os.environ.get("SRO_..."), os.getenv("SRO_...")
	new RegExp( "\\bos\\.(?:environ(?:\\.get)?|getenv)\\s*[\\(\\[]\\s*[\"']" + ROOT_VARIABLE + "[\"']" ),
	// Go: os.Getenv("SRO_..."), os.LookupEnv("SRO_...")
	new RegExp( '\\bos\\.(?:Getenv|LookupEnv)\\(\\s*"' + ROOT_VARIABLE + '"' )
];

// The tree's own sub-roots: what a hard-coded root path always names next.
const SUBTREE = "(?:client-public|intermediate|observatory)";
const PATTERNS = [
	// "../../.generated/client-public/...", '.generated/intermediate'
	new RegExp( "[\"'`](?:\\.{1,2}/)*\\.generated/" + SUBTREE ),
	// path.join( root, ".generated", "client-public" ), filepath.Join(..., ".generated", "client-public")
	new RegExp( "[\"'`]\\.generated[\"'`]\\s*,\\s*[\"'`]" + SUBTREE + "[\"'`]" ),
	// Python: REPO_ROOT / ".generated" / "client-public"
	new RegExp( "/\\s*[\"']\\.generated[\"']\\s*/\\s*[\"']" + SUBTREE + "[\"']" )
];

// The owners of the .state layout, and the local runner's paths into the
// Go server's own apps/server/.state (a separate tree).
const STATE_OWNERS = new Set( [
	"scripts/lib/stateLayout.mjs",
	"scripts/lib/generatedRoot.mjs",
	"scripts/core/state_layout.py",
	"scripts/core/sro_paths.py",
	"scripts/checks/check_generated_root.mjs",
	"scripts/local/run.mjs",
	"scripts/local/worldRoot.mjs"
] );
const STATE_PATTERNS = [
	// path.join( root, ".state", ... ), Path( root, ".state" )
	/["'`]\.state["'`]\s*[,)]/,
	// ".state/locks", "../../.state/water"
	/["'`](?:\.{1,2}\/)*\.state\//,
	// Python: REPO_ROOT / ".state"
	/\/\s*["']\.state["']/
];

/*
================
findStatePaths

The lines of one source file that build a .state path themselves.
================
*/
export function findStatePaths( text ) {
	return findLines( text, STATE_PATTERNS );
}

/*
================
findLines

The non-comment lines of text that match any of patterns.
================
*/
function findLines( text, patterns ) {
	const hits = [];
	const lines = text.split( "\n" );
	for ( let i = 0; i < lines.length; i++ ) {
		const line = lines[i];
		if ( /^\s*(?:\/\/|\/\*|\*|#)/.test( line ) ) continue;
		if ( patterns.some( pattern => pattern.test( line ) ) ) hits.push( { line: i + 1, text: line.trim() } );
	}
	return hits;
}

/*
================
findGeneratedPaths

The lines of one source file that build a generated-tree path themselves.
Comment lines are prose and do not count.
================
*/
export function findGeneratedPaths( text ) {
	return findLines( text, PATTERNS );
}

/*
================
findRootVariableReads

The lines of one source file that read a root variable directly.
================
*/
export function findRootVariableReads( text ) {
	return findLines( text, ROOT_VARIABLE_READS );
}

/*
================
trackedSources
================
*/
function trackedSources() {
	return execFileSync( "git", [ "ls-files", "-z", "--", "apps", "scripts" ], { cwd: rebuildRoot, encoding: "utf8" } )
		.split( "\0" )
		.filter( file => file && SOURCE.test( file ) && !ALLOWED.has( file ) );
}

/*
================
generatedRootViolations

The violations among `files`. A file gone from the working tree (ENOENT)
is skipped: it cannot hide a path. Any other read fault is an error, never
a clean pass.
================
*/
export function generatedRootViolations(
	files,
	read = file => readFileSync( path.join( rebuildRoot, file ), "utf8" )
) {
	const violations = [];
	for ( const file of files ) {
		const text = sourceOrGone( read, file );
		if ( text === undefined ) continue;
		for ( const hit of findGeneratedPaths( text ) ) violations.push( `${file}:${hit.line}: ${hit.text}` );
		const test = file.includes( "/test/" ) || file.includes( "/tests/" ) || /(?:^|\/)test_|\.test\./.test( file );
		if ( !STATE_OWNERS.has( file ) && !file.startsWith( "apps/server/" ) && !test ) {
			for ( const hit of findStatePaths( text ) ) {
				violations.push( `${file}:${hit.line}: builds a .state path by hand: ${hit.text}` );
			}
		}
		if ( !ROOT_VARIABLE_OWNERS.has( file ) && !file.includes( "/test/" ) && !file.includes( "/tests/" ) ) {
			for ( const hit of findRootVariableReads( text ) ) {
				violations.push( `${file}:${hit.line}: reads a root variable: ${hit.text}` );
			}
		}
	}
	return violations;
}

/*
================
main
================
*/
export function main() {
	const violations = generatedRootViolations( trackedSources() );
	if ( violations.length ) {
		console.error( "generated-root: these build a generated-tree path or read a root variable outside its owner." );
		console.error(
			"Use scripts/lib/generatedRoot.mjs (JS), sro_paths.py (Python) or clientdata.ClientPublicRoot (Go); " +
				"a .state entry goes in scripts/lib/state-layout.json and through statePath / checkoutStatePath:"
		);
		for ( const violation of violations ) console.error( "  " + violation );
		process.exit( 1 );
	}
	console.log( "generated-root: every generated-tree path resolves through its owner" );
}

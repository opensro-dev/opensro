/*
===========================================================================

check_data_build_go.mjs - every script that runs Go is named, with what keys it

The release's data steps key the server's Go code on what the data build
reads of it (serverDataKey.mjs: the sro-evidence exports' bytes and the
shard registry), not on its sources (opensro-ops #597, #598). That holds
only while those exports are the build's one way into Go. A build script
that started running another Go program would change data that the key
never sees, and a release would ship last time's data for it.

So every script under scripts/ that spawns `go` is listed here with its
role: an exporter whose output the data key hashes, or a program outside
the data build. A new one fails this gate until it is listed, and a data
build use must first join serverDataKey.mjs. The scan reads a script's
code, its comments removed (codeOf), for a spawn whose program is the
literal "go", the form every caller uses (goEnvironment.mjs supplies only
flags and env). A comment that quotes such a spawn, as this header did,
runs nothing.

===========================================================================
*/

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", ".." );

// The scanned sources: scripts/ code, without the tests.
const SOURCE_PATTERN = /\.(mjs|cjs|js|py)$/;
const TEST_PATTERN = /^scripts\/test\/|\.test\.mjs$/;

// A spawn whose program is the literal "go": a JS spawn or exec call, or a
// Python argv list whose first word is go.
const GO_SPAWN = /(?:spawnSync|spawn|execFileSync|execFile|execSync)\(\s*["'`]go["'`\s]|\[\s*["']go["']\s*,/;

// Comments: a JS block comment, and a whole-line JS or Python comment.
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
const LINE_COMMENT = /^\s*(?:\/\/|#).*$/gm;

// Every script that runs Go, and why the data key is right about it.
const GO_RUNNERS = new Map( [
	[ "scripts/build/char/npcModelRoster.mjs", "data export: the sro-evidence rosters (serverDataKey)" ],
	[ "scripts/build/data/buildUniqueNestsAsset.mjs", "data export: sro-evidence unique-nests (serverDataKey)" ],
	[ "scripts/build/catalogue/buildCatalogue.mjs", "catalogue step: keyed on the freeze, not a data step" ],
	[ "scripts/lib/goEnvironment.mjs", "reads go env for the flags; runs no program" ],
	[ "scripts/checks/check_go_server.mjs", "the Go server gate" ],
	[ "scripts/local/run.mjs", "the local cluster's server build" ],
	[ "scripts/analysis/compare_cap110.py", "analysis tool, not a build step" ]
] );

/*
================
codeOf

A script's text without its comments: block comments (JS) and whole-line
comments (JS and Python). A Python file has no block comments, so only
its line comments go.
================
*/
export function codeOf( file, text ) {
	const code = file.endsWith( ".py" ) ? text : text.replace( BLOCK_COMMENT, "" );
	return code.replace( LINE_COMMENT, "" );
}

/*
================
goRunners

The tracked scripts whose code spawns go.
================
*/
export function goRunners( root = repositoryRoot ) {
	const files = execFileSync( "git", [ "-C", root, "ls-files", "scripts" ], { encoding: "utf8" } ).split( "\n" );
	return files.filter( ( file ) => SOURCE_PATTERN.test( file ) && !TEST_PATTERN.test( file ) )
		.filter( ( file ) => GO_SPAWN.test( codeOf( file, readFileSync( path.join( root, file ), "utf8" ) ) ) );
}

/*
================
unlistedRunners

What the gate refuses: a runner not listed, and a listed file that no
longer runs go (a stale row would vouch for nothing).
================
*/
export function unlistedRunners( found, listed = GO_RUNNERS ) {
	const problems = found.filter( ( file ) => !listed.has( file ) )
		.map( ( file ) => `${file} runs go but is not listed in check_data_build_go.mjs` );
	for ( const file of listed.keys() ) {
		if ( !found.includes( file ) ) problems.push( `${file} is listed but runs no go: drop its row` );
	}
	return problems;
}

/*
================
main
================
*/
export function main() {
	const problems = unlistedRunners( goRunners() );
	if ( problems.length > 0 ) {
		process.stderr.write(
			`${problems.join( "\n" )}\n` +
				"A data build program joins serverDataKey.mjs first (opensro-ops #597); see this file's header.\n"
		);
		process.exit( 1 );
	}
	process.stdout.write( `data-build-go: ${GO_RUNNERS.size} scripts run go, each listed with its key\n` );
}

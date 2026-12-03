/*
===========================================================================

check_build_settings.mjs - the build's settings are read through one owner

A build setting is a variable whose value decides what the build writes:
a row of the shard registry (apps/server shardsettings.go) or of the
build-only table (scripts/data/build-settings.json). The build resolves
them once (scripts/core/build_env.py; Node asks it through
scripts/lib/buildSettings.mjs), and every read is heard where it is
keyed: a variant step, a lane, an action. So a setting moves only the
steps that read it, and nothing else of the environment keys anything.

For years the environment itself was the key, and six cache owners each
guessed after the fact which variables mattered (an ignore list, a speed
list, a spelling scan of the code, a knob list, a prefix hash). Each
incident added a row to one list; r204l reran 910 client tests for a
worker count, a release reran 55 of 55 variant steps for a path spelling,
and a teleport switch reran the audio lane. The guesses are gone; this
gate keeps the one door shut behind them. It refuses, in the product
code under ROOTS (tests set variables, they read none):

	a raw read of a setting's name (os.environ, os.getenv, process.env,
	or an env mapping, by literal or by a same-file constant): it would
	be heard by no step, and a flip would rerun nothing;
	a reader called at module level or inside a cached function: the
	read would happen once, outside the step that depends on it;
	a build-only row that no product file names, or that lacks its kind,
	reason or (for a value) its default;
	a Python process pool whose call does not pass
	initializer=build_env.pool_worker: no step hears a worker's read.

Comment lines and docstrings are prose and do not count.

===========================================================================
*/
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildSettings } from "../lib/buildSettings.mjs";
import { rebuildRoot, trackedSources } from "./rawWriteScan.mjs";

// The product code that may read the environment.
const ROOTS = [ "scripts/", "apps/client-next/tools/" ];
const SOURCE_SUFFIXES = [ ".py", ".mjs", ".js" ];
// Not product code: tests set the variables a case needs, and the
// archive holds retired probes.
const NOT_PRODUCT = [ /\/test\//, /\.test\.mjs$/, /(^|\/)test_[^/]*\.py$/, /^scripts\/archive\// ];
// The owners: the resolver and the two Node modules that read its document.
const OWNERS = new Set( [
	"scripts/core/build_env.py",
	"scripts/lib/buildSettings.mjs",
	"scripts/lib/heardSettings.mjs"
] );
const ROWS_FILE = "scripts/data/build-settings.json";
const ROW_KINDS = [ "value", "source" ];
const VALUE_KIND = "value";
// The settings document names every row in its answers as "flag NAME".
const FLAG_ANSWER = "flag ";

// A read of the environment: an env mapping or process.env, then the name
// as a member, an index or a call argument (literal in group 1-3, a
// same-file constant in group 4).
const ENV_READ =
	/(?:\bos\.environ(?:\.get)?|\bos\.getenv|\benviron\.get|\benv\.get|\bprocess\.env|\benv)\s*(?:\.\s*(SRO_[A-Z0-9_]+)|\[\s*["'`](SRO_[A-Z0-9_]+)["'`]\s*\]|\(\s*["'](SRO_[A-Z0-9_]+)["']|[[(]\s*([A-Z][A-Z0-9_]*)\s*[\]),])/g;
// After a match: an assignment or deletion is a write, not a read.
const ENV_WRITE_AFTER = /^\s*(?:=(?!=)|\?\?=)/;
const ENV_DELETE_BEFORE = /\bdelete\s+$/;
// A same-file constant holding a setting's name: NAME = "SRO_X".
const NAME_CONSTANT = /^\s*(?:export\s+)?(?:const\s+)?([A-Z][A-Z0-9_]*)\s*=\s*["'](SRO_[A-Z0-9_]+)["']/gm;
// The reader calls, per language. JS readers are recognised only in a
// module that imports buildSettings.mjs.
const PYTHON_READER =
	/\bbuild_env\.(?:setting|switch|deployed_switch|path_setting|require_path|v1696_input_root|settings|resolve)\s*\(/;
const JS_READER = /\b(?:setting|switchOn|deployedSwitchOn|deployedWord|settingsDigest|buildSettings|readAnswer)\s*\(/;
const JS_IMPORTS_READER = /from\s+["'][^"']*buildSettings\.mjs["']/;
// A top-level line that only declares: a function, a class, an import.
const DECLARATION = /^(?:export\s+)?(?:async\s+)?(?:function|class|def|import|from)\b/;
// A Python cache decorator: the function it wraps runs once per argument.
const PYTHON_CACHE = /^\s*@(?:functools\.)?(?:cache|lru_cache)\b/;
const PYTHON_DEF = /^(\s*)(?:async\s+)?def\s/;
// A Python process pool's call, and the initializer its call must pass.
const PROCESS_POOL = /\b(?:Pool|ProcessPoolExecutor)\s*\(/;
const POOL_REFUSAL = "build_env.pool_worker";
// A quoted setting name, for a row's use.
const QUOTED_NAME = /["'`](SRO_[A-Z0-9_]+)["'`]/g;

/*
================
isProductSource
================
*/
export function isProductSource( file ) {
	return SOURCE_SUFFIXES.some( suffix => file.endsWith( suffix ) ) &&
		!NOT_PRODUCT.some( pattern => pattern.test( file ) );
}

/*
================
codeLines

The lines of one source file that are code, numbered from 1: comment
lines, the JSDoc and banner blocks of JavaScript and the triple-quoted
blocks of Python are prose.
================
*/
export function codeLines( text ) {
	const lines = [];
	let closing = null;
	text.split( "\n" ).forEach( ( line, index ) => {
		const trimmed = line.trim();
		if ( closing ) {
			closing = trimmed.includes( closing ) ? null : closing;
			return;
		}
		closing = proseOpening( trimmed );
		if ( closing || isCommentLine( trimmed ) ) return;
		lines.push( { line: index + 1, text: line } );
	} );
	return lines;
}

/*
================
proseOpening

The text that closes a prose block a line opens, or null: a Python
triple quote left open, or a JavaScript block comment left open.
================
*/
function proseOpening( trimmed ) {
	const quote = trimmed.match( /^(?:[rbuf]{0,2})("""|''')/i );
	if ( quote ) return trimmed.slice( quote[0].length ).includes( quote[1] ) ? null : quote[1];
	if ( trimmed.startsWith( "/*" ) && !trimmed.includes( "*/" ) ) return "*/";
	return null;
}

/*
================
isCommentLine
================
*/
function isCommentLine( trimmed ) {
	return trimmed.startsWith( "#" ) || trimmed.startsWith( "//" ) || trimmed.startsWith( "/*" );
}

/*
================
findRawReads

The lines of one file that read a setting's name from the environment
around the owner: { line, name, text }.
================
*/
export function findRawReads( text, names ) {
	const constants = new Map( [ ...text.matchAll( NAME_CONSTANT ) ].map( match => [ match[1], match[2] ] ) );
	const hits = [];
	for ( const { line, text: code } of codeLines( text ) ) {
		const read = settingReads( code, constants ).filter( name => names.has( name ) );
		hits.push( ...read.map( name => ({ line, name, text: code.trim() }) ) );
	}
	return hits;
}

/*
================
settingReads

The names one code line reads from the environment, by literal or by a
same-file constant; an assignment or deletion is no read.
================
*/
function settingReads( code, constants ) {
	return [ ...code.matchAll( ENV_READ ) ].filter( match => !isWrite( code, match ) ).map( match =>
		match[1] ?? match[2] ?? match[3] ?? constants.get( match[4] )
	);
}

/*
================
isWrite

Whether a matched env access is an assignment or a deletion.
================
*/
function isWrite( code, match ) {
	const after = code.slice( match.index + match[0].length );
	return ENV_WRITE_AFTER.test( after ) || ENV_DELETE_BEFORE.test( code.slice( 0, match.index ) );
}

/*
================
findEarlyReads

The lines of one file that call a settings reader where no step hears
it: at module level, or inside a Python function the cache decorators
wrap. A top-level statement is judged by its first line.
================
*/
export function findEarlyReads( file, text ) {
	const reader = file.endsWith( ".py" ) ? PYTHON_READER : JS_IMPORTS_READER.test( text ) ? JS_READER : null;
	if ( reader === null ) return [];
	const hits = [];
	let cached = null;
	for ( const { line, text: code } of codeLines( text ) ) {
		cached = cachedScope( cached, code );
		const why = earlyReason( code, reader, cached );
		if ( why ) hits.push( { line, why, text: code.trim() } );
	}
	return hits;
}

/*
================
cachedScope

The indent of the cached Python function a line sits in, carried from
the line before: "armed" after a cache decorator, the def's indent once
its body starts, null outside.
================
*/
function cachedScope( cached, code ) {
	if ( PYTHON_CACHE.test( code ) ) return "armed";
	const def = PYTHON_DEF.exec( code );
	if ( cached === "armed" && def ) return def[1].length;
	if ( typeof cached !== "number" || !code.trim() ) return cached;
	return code.length - code.trimStart().length > cached ? cached : null;
}

/*
================
earlyReason
================
*/
function earlyReason( code, reader, cached ) {
	if ( !reader.test( code ) ) return null;
	if ( typeof cached === "number" ) return "a reader inside a cached function";
	const topLevel = code.length > 0 && !/^\s/.test( code );
	if ( topLevel && !DECLARATION.test( code ) ) return "a reader at module level";
	return null;
}

/*
================
findOpenPools

The lines of one Python file that start a process pool without
initializer=build_env.pool_worker on the call's line.
================
*/
export function findOpenPools( file, text ) {
	if ( !file.endsWith( ".py" ) ) return [];
	return codeLines( text ).filter( ( { text: code } ) => PROCESS_POOL.test( code ) && !code.includes( POOL_REFUSAL ) )
		.map( ( { line, text: code } ) => ({ line, text: code.trim() }) );
}

/*
================
rowProblems

What is wrong with the build-only rows: a row with no kind, reason or
(for a value) default, and a row no product file names.
================
*/
export function rowProblems( rows, files ) {
	const named = new Set();
	for ( const [file, text] of files ) {
		if ( file === ROWS_FILE ) continue;
		for ( const match of text.matchAll( QUOTED_NAME ) ) named.add( match[1] );
	}
	const problems = [];
	for ( const [name, row] of Object.entries( rows ) ) {
		if ( !ROW_KINDS.includes( row.kind ) ) {
			problems.push( `${name}: kind must be one of ${ROW_KINDS.join( ", " )}` );
		}
		if ( !row.why?.trim() ) problems.push( `${name}: no reason (why)` );
		if ( row.kind === VALUE_KIND && typeof row.default !== "string" ) {
			problems.push( `${name}: a value needs a default` );
		}
		if ( !named.has( name ) ) problems.push( `${name}: no product file names it; remove the row` );
	}
	return problems;
}

/*
================
settingNames

Every row's name, from the one resolution (its "flag NAME" answers).
================
*/
function settingNames() {
	const answers = Object.keys( buildSettings().answers );
	return new Set(
		answers.filter( read => read.startsWith( FLAG_ANSWER ) ).map( read => read.slice( FLAG_ANSWER.length ) )
	);
}

/*
================
report
================
*/
function report( title, advice, entries ) {
	if ( entries.length === 0 ) return;
	console.error( `build-settings: ${title}` );
	console.error( advice );
	for ( const entry of entries ) console.error( "  " + entry );
}

/*
================
main
================
*/
export function main() {
	const names = settingNames();
	const files = trackedSources( ROOTS, isProductSource );
	const raw = [];
	const early = [];
	const pools = [];
	for ( const [file, text] of files ) {
		if ( OWNERS.has( file ) ) continue;
		raw.push( ...findRawReads( text, names ).map( hit => `${file}:${hit.line}: ${hit.name}: ${hit.text}` ) );
		early.push( ...findEarlyReads( file, text ).map( hit => `${file}:${hit.line}: ${hit.why}: ${hit.text}` ) );
		pools.push( ...findOpenPools( file, text ).map( hit => `${file}:${hit.line}: ${hit.text}` ) );
	}
	const rows = JSON.parse( readFileSync( path.join( rebuildRoot, ROWS_FILE ), "utf8" ) ).rows;
	const problems = rowProblems( rows, files );
	report(
		"these read a setting around its owner.",
		"Read it through build_env (Python) or lib/buildSettings.mjs (Node): a raw read is heard by no step.",
		raw
	);
	report(
		"these read a setting where no step hears it.",
		"Call the reader inside the function that needs the value, uncached.",
		early
	);
	report( `${ROWS_FILE} rows are incomplete or unused.`, "Every row says its kind and why, and is read.", problems );
	report(
		"these process pools let their workers read settings.",
		`Pass initializer=${POOL_REFUSAL} on the call's line, and the values with the jobs.`,
		pools
	);
	if ( raw.length || early.length || problems.length || pools.length ) process.exit( 1 );
	console.log(
		`build-settings: ${names.size} settings, ${files.size} product files read them through their owner`
	);
}

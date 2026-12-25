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
	or an env mapping, by literal, member, or a constant of this or any
	product file): it would be heard by no step, and a flip would rerun
	nothing;
	a read of an SRO_* name with no row: every name is declared, either
	a setting (rows, or the shard registry) or a variable that steers
	how the build runs and keys nothing (the table's run block). The
	static spelling scan this replaced keyed every spelled name; this
	keeps its one true job, that no read goes unseen, without keying;
	a read by a computed name (a variable, an f-string) outside the
	files the table's readers block declares. A reader's row says how
	its names are given: the helpers whose every call, in any product
	file, names the variable (calls), and the constants that list them
	(lists, "path#NAME" for another file's). The gate reads each call
	and list as a read of its names, and refuses a call that gives none;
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
import { trackedSources } from "./rawWriteScan.mjs";
import { rebuildRoot } from "./trackedSource.mjs";

// The product code that may read the environment.
const ROOTS = [ "scripts/", "apps/client-next/tools/" ];
const SOURCE_SUFFIXES = [ ".py", ".mjs", ".js" ];
// Not product code: tests set the variables a case needs, and the
// archive holds retired probes.
const NOT_PRODUCT = [ /\/test\//, /\.test\.mjs$/, /(^|\/)test_[^/]*\.py$/, /^scripts\/archive\// ];
// The owners: the resolver and the Node modules that read its document.
const OWNERS = new Set( [
	"scripts/core/build_env.py",
	"scripts/lib/buildSettings.mjs",
	"scripts/lib/settingsResolution.mjs",
	"scripts/lib/heardSettings.mjs"
] );
const ROWS_FILE = "scripts/data/build-settings.json";
const ROW_KINDS = [ "value", "source" ];
// The table's blocks beside rows: the variables that steer how the build
// runs (name -> why), and the files that read by a computed name.
const RUN_BLOCK = "run";
const READERS_BLOCK = "readers";
// Every name the gate classes starts so; other variables (PATH, GOOS)
// are the toolchain's.
const SETTING_PREFIX = "SRO_";
const VALUE_KIND = "value";
// The settings document names every row in its answers as "flag NAME".
const FLAG_ANSWER = "flag ";

// A read of the environment: an env mapping or process.env (never
// import.meta.env, a compiler define), then its key as a member (group
// 1), a quoted name (group 2) or an expression up to the bracket's close
// (group 3). A membership test ("SRO_X" in os.environ) reads it too.
const ENV_READ =
	/(?:\bos\.environ(?:\.get)?|\bos\.getenv|\benviron\.get|(?<![.\w$])env\.get|\bprocess\.env|(?<![.\w$])env)\s*(?:\.\s*([A-Za-z_][A-Za-z0-9_]*)|[[(]\s*["'`]([^"'`]+)["'`]\s*[\]),]|[[(]\s*([^\]),]+?)\s*[\]),])/g;
const ENV_MEMBERSHIP = /(?:["'`]([A-Za-z_][A-Za-z0-9_]*)["'`]|([\w.]+))\s+in\s+(?:os\.environ|process\.env)\b/g;
// A key expression that names a constant, here or in another module
// (module.NAME): its last part.
const CONSTANT_KEY = /^(?:[A-Za-z_][\w]*\.)*([A-Z][A-Z0-9_]*)$/;
// Inside a reader's call or list: a quoted name, and an identifier that
// may be a constant holding one.
const QUOTED_KEY = /["'`]([A-Za-z_][A-Za-z0-9_]*)["'`]/g;
const IDENTIFIER = /\b([A-Z][A-Z0-9_]*)\b/g;
// A list a reader row names in another file: "path#NAME".
const LIST_FILE_SEPARATOR = "#";
// A call entry whose calls may give no name ("resolveProbeCharacter?").
const OPTIONAL_NAMES = "?";
// What opens and closes a call's or a list's span.
const OPENERS = "([{";
const CLOSERS = ")]}";
const QUOTES = "\"'`";
// After a match: an assignment or deletion is a write, not a read.
const ENV_WRITE_AFTER = /^\s*(?:=(?!=)|\?\?=)/;
const ENV_DELETE_BEFORE = /\bdelete\s+$/;
// A constant holding a variable's name: NAME = "SRO_X" (or "PATH").
const NAME_CONSTANT =
	/^\s*(?:export\s+)?(?:const\s+)?([A-Z][A-Z0-9_]*)\s*=\s*["']([A-Za-z_][A-Za-z0-9_]*)["']\s*;?\s*$/gm;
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
fileConstants

One file's constants that hold a variable's name: NAME -> "SRO_X".
================
*/
export function fileConstants( text ) {
	return new Map( [ ...text.matchAll( NAME_CONSTANT ) ].map( match => [ match[1], match[2] ] ) );
}

/*
================
sharedConstants

Every product file's name constants, for a read through another module's
constant (variant_settle.VERIFY_ENV). A name two files bind differently
is ambiguous (null), so a read through it counts as computed.
================
*/
export function sharedConstants( files ) {
	const shared = new Map();
	for ( const text of files.values() ) {
		for ( const [constant, name] of fileConstants( text ) ) {
			shared.set( constant, shared.has( constant ) && shared.get( constant ) !== name ? null : name );
		}
	}
	return shared;
}

/*
================
findEnvReads

Every read of the environment one file makes, outside its prose:
{ line, name, text }, name null when the gate cannot resolve the key
(a computed one). A write or deletion is no read.
================
*/
export function findEnvReads( text, shared = new Map() ) {
	const constants = fileConstants( text );
	const hits = [];
	for ( const { line, text: code } of codeLines( text ) ) {
		const names = lineReads( code, constants, shared );
		hits.push( ...names.map( name => ({ line, name, text: code.trim() }) ) );
	}
	return hits;
}

/*
================
lineReads

The names one code line reads: by member, quoted name, constant or
membership; null for a key the gate cannot resolve.
================
*/
function lineReads( code, constants, shared ) {
	const read = [ ...code.matchAll( ENV_READ ) ].filter( match => !isWrite( code, match ) ).map( match =>
		match[1] ?? match[2] ?? keyName( match[3], constants, shared )
	);
	const tested = [ ...code.matchAll( ENV_MEMBERSHIP ) ].map( match =>
		match[1] ?? keyName( match[2], constants, shared )
	);
	return [ ...read, ...tested ];
}

/*
================
keyName

The variable a key expression names: a constant's value (this file's
first, then the product's), else null.
================
*/
function keyName( key, constants, shared ) {
	const constant = CONSTANT_KEY.exec( key.trim() );
	if ( !constant ) return null;
	return constants.get( constant[1] ) ?? shared.get( constant[1] ) ?? null;
}

/*
================
declaredReads

The reads the readers block makes visible, by the file they happen in:
each call of a reader's helper (calls) in any product file reads the
names its arguments give, and each of its name lists (lists) reads its
items. A call that gives no name the gate can resolve is a computed
read at the call; a list that holds none is reported by runProblems.
================
*/
export function declaredReads( files, table, shared ) {
	const declared = new Map();
	const add = ( file, hits ) => declared.set( file, [ ...(declared.get( file ) ?? []), ...hits ] );
	const calls = table.readerRows.flatMap( ( [, row] ) => row.calls ?? [] );
	for ( const [file, text] of files ) {
		const code = prose( text );
		add( file, calls.flatMap( call => callReads( code, call, text, shared ) ) );
	}
	for ( const [file, row] of table.readerRows ) {
		add( file, (row.lists ?? []).flatMap( list => listReads( files, file, list, shared ) ) );
	}
	return declared;
}

/*
================
callReads

The reads one helper's calls in one file give. A call entry ending in
OPTIONAL_NAMES may give none: the helper reads its own list then.
================
*/
function callReads( code, call, text, shared ) {
	const optional = call.endsWith( OPTIONAL_NAMES );
	const name = optional ? call.slice( 0, -OPTIONAL_NAMES.length ) : call;
	const hits = spanReads( code, callStarts( code, name ), text, shared );
	return optional ? hits.filter( hit => hit.name !== null ) : hits;
}

/*
================
listReads

The reads one named list gives: its items' names, at its own line in
its own file (a "path#NAME" list lives in that file).
================
*/
function listReads( files, file, list, shared ) {
	const [owner, name] = list.includes( LIST_FILE_SEPARATOR ) ? list.split( LIST_FILE_SEPARATOR ) : [ file, list ];
	const text = files.get( owner ) ?? "";
	const scalar = fileConstants( text ).get( name );
	if ( scalar ) return [ { line: 0, name: scalar, list, text: `${name} = "${scalar}"` } ];
	const code = prose( text );
	const start = new RegExp( `^\\s*(?:export\\s+)?(?:const\\s+)?${name}\\s*=`, "m" ).exec( code );
	if ( !start ) return [ { line: 0, name: null, list, text: `${list}: no such list` } ];
	const hits = spanReads( code, [ start.index + start[0].length ], text, shared );
	return hits.map( hit => ({ ...hit, list }) );
}

/*
================
callStarts

Where each call of a helper begins in one file (its definition is no
call).
================
*/
function callStarts( text, call ) {
	const pattern = new RegExp( `(?<![\\w.$])${call}\\s*\\(`, "g" );
	return [ ...text.matchAll( pattern ) ].filter( match =>
		!/(?:function|def)\s+$/.test( text.slice( 0, match.index ) )
	)
		.map( match => match.index + match[0].length - 1 );
}

/*
================
spanReads

The names each span starting at one of starts gives: { line, name,
text }, one null name for a span that gives none.
================
*/
function spanReads( code, starts, text, shared ) {
	const constants = fileConstants( text );
	return starts.flatMap( start => {
		const span = spanAt( code, start );
		if ( span === null ) return [];
		const line = code.slice( 0, start ).split( "\n" ).length;
		const names = spanNames( span, constants, shared );
		const shown = span.split( "\n" )[0].trim();
		return (names.length ? names : [ null ]).map( name => ({ line, name, text: shown }) );
	} );
}

/*
================
spanAt

The text of the bracketed span that opens at or after start, quotes
honoured; null when start sits in prose (blanked) or never opens.
================
*/
function spanAt( code, start ) {
	const open = [ ...code.slice( start ) ].findIndex( char => OPENERS.includes( char ) );
	if ( open < 0 ) return null;
	let depth = 0;
	let quote = null;
	for ( let index = start + open; index < code.length; index++ ) {
		const char = code[index];
		quote = quoteAfter( quote, char, code[index - 1] );
		if ( quote || QUOTES.includes( char ) ) continue;
		depth += OPENERS.includes( char ) ? 1 : CLOSERS.includes( char ) ? -1 : 0;
		if ( depth === 0 ) return code.slice( start + open, index + 1 );
	}
	return null;
}

/*
================
quoteAfter

The quote a span is inside after char: opened, closed or carried.
================
*/
function quoteAfter( quote, char, previous ) {
	if ( !QUOTES.includes( char ) || previous === "\\" ) return quote;
	if ( quote === null ) return char;
	return quote === char ? null : quote;
}

/*
================
spanNames

The SRO_* names one span gives: quoted, or through a constant of its
file or the product.
================
*/
function spanNames( span, constants, shared ) {
	const quoted = [ ...span.matchAll( QUOTED_KEY ) ].map( match => match[1] );
	const named = [ ...span.matchAll( IDENTIFIER ) ].map( match =>
		constants.get( match[1] ) ?? shared.get( match[1] ) ?? null
	);
	return [ ...new Set( [ ...quoted, ...named ] ) ].filter( name => name !== null );
}

/*
================
prose

One file's text with its prose lines blanked to spaces, every offset
kept, so a call in a comment or docstring is no call.
================
*/
function prose( text ) {
	const lines = text.split( "\n" ).map( line => " ".repeat( line.length ) );
	for ( const { line, text: code } of codeLines( text ) ) lines[line - 1] = code;
	return lines.join( "\n" );
}

/*
================
readProblems

One file's reads against the table: { raw, unrowed, computed }, each a
list of hits. A setting read raw is heard by no step; a name with no
row is read unseen; a computed key outside a declared reader names
nothing the gate can check.
================
*/
export function readProblems( file, hits, table ) {
	const problems = { raw: [], unrowed: [], computed: [] };
	for ( const hit of hits ) {
		const kind = readKind( file, hit.name, table );
		if ( kind ) problems[kind].push( hit );
	}
	return problems;
}

/*
================
readKind
================
*/
function readKind( file, name, table ) {
	if ( name === null ) return table.readers.has( file ) ? null : "computed";
	if ( !name.startsWith( SETTING_PREFIX ) || table.run.has( name ) ) return null;
	return table.settings.has( name ) ? "raw" : "unrowed";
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
runProblems

What is wrong with the run and readers blocks: a name that is a setting
too, a row with no reason or that no product file reads any more, a
reader that is gone or no longer reads by a computed name.
================
*/
export function runProblems( table, reads ) {
	const readNames = new Set( [ ...reads.values() ].flat().map( hit => hit.name ) );
	const computing = new Set(
		[ ...reads ].filter( ( [, hits] ) => hits.some( hit => hit.name === null ) ).map(
			( [file] ) => file
		)
	);
	const problems = [];
	for ( const [name, why] of table.runRows ) {
		if ( table.settings.has( name ) ) problems.push( `${name}: a setting cannot also be a run variable` );
		if ( !String( why ).trim() ) problems.push( `${name}: no reason (why)` );
		if ( !readNames.has( name ) ) problems.push( `${name}: no product file reads it; remove the row` );
	}
	for ( const [file, row] of table.readerRows ) {
		if ( !String( row.why ?? "" ).trim() ) problems.push( `${file}: no reason (why)` );
		if ( !computing.has( file ) ) problems.push( `${file}: reads by no computed name; remove the row` );
	}
	const empty = [ ...reads.values() ].flat().filter( hit => hit.list && hit.name === null );
	return [ ...problems, ...empty.map( hit => `${hit.list}: names no variable (${hit.text})` ) ];
}

/*
================
readTable

The table check:build-settings holds reads to: the settings (every
resolved row), the run variables and the declared readers.
================
*/
function readTable() {
	const table = JSON.parse( readFileSync( path.join( rebuildRoot, ROWS_FILE ), "utf8" ) );
	const runRows = Object.entries( table[RUN_BLOCK] ?? {} );
	const readerRows = Object.entries( table[READERS_BLOCK] ?? {} );
	return {
		rows: table.rows,
		settings: settingNames(),
		run: new Set( runRows.map( ( [name] ) => name ) ),
		readers: new Set( readerRows.map( ( [file] ) => file ) ),
		runRows,
		readerRows
	};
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
located

One hit as a report line.
================
*/
function located( file, hit, what = hit.name ) {
	return `${file}:${hit.line}: ${what}: ${hit.text}`;
}

/*
================
main
================
*/
export function main() {
	const table = readTable();
	const files = trackedSources( ROOTS, isProductSource );
	const shared = sharedConstants( files );
	const declared = declaredReads( files, table, shared );
	const reads = new Map();
	const found = { raw: [], unrowed: [], computed: [], early: [], pools: [] };
	for ( const [file, text] of files ) {
		if ( OWNERS.has( file ) ) continue;
		const hits = [ ...findEnvReads( text, shared ), ...(declared.get( file ) ?? []).filter( hit => !hit.list ) ];
		reads.set( file, hits );
		const problems = readProblems( file, hits, table );
		found.raw.push( ...problems.raw.map( hit => located( file, hit ) ) );
		found.unrowed.push( ...problems.unrowed.map( hit => located( file, hit ) ) );
		found.computed.push( ...problems.computed.map( hit => located( file, hit, "computed name" ) ) );
		found.early.push( ...findEarlyReads( file, text ).map( hit => located( file, hit, hit.why ) ) );
		found.pools.push( ...findOpenPools( file, text ).map( hit => located( file, hit, "pool" ) ) );
	}
	for ( const [file, hits] of declared ) {
		const listed = hits.filter( hit => hit.list );
		if ( listed.length ) reads.set( file, [ ...(reads.get( file ) ?? []), ...listed ] );
		const named = listed.filter( hit => hit.name !== null );
		const listedProblems = readProblems( file, named, table );
		found.unrowed.push( ...listedProblems.unrowed.map( hit => located( file, hit ) ) );
		found.raw.push( ...listedProblems.raw.map( hit => located( file, hit ) ) );
	}
	const problems = [ ...rowProblems( table.rows, files ), ...runProblems( table, reads ) ];
	report(
		"these read a setting around its owner.",
		"Read it through build_env (Python) or lib/buildSettings.mjs (Node): a raw read is heard by no step.",
		found.raw
	);
	report(
		"these read a variable that has no row.",
		`Add it to ${ROWS_FILE}: under rows if its value decides what the build writes (then read it through ` +
			`the owner), under ${RUN_BLOCK} with its reason if it only steers how the build runs.`,
		found.unrowed
	);
	report(
		"these read the environment by a name the gate cannot resolve.",
		`Name it with a literal or a NAME = "SRO_X" constant, or declare the file under ${READERS_BLOCK} ` +
			"with the names it reads.",
		found.computed
	);
	report(
		"these read a setting where no step hears it.",
		"Call the reader inside the function that needs the value, uncached.",
		found.early
	);
	report( `${ROWS_FILE} rows are incomplete or unused.`, "Every row says its kind and why, and is read.", problems );
	report(
		"these process pools let their workers read settings.",
		`Pass initializer=${POOL_REFUSAL} on the call's line, and the values with the jobs.`,
		found.pools
	);
	if ( Object.values( found ).some( list => list.length ) || problems.length ) process.exit( 1 );
	console.log(
		`build-settings: ${table.settings.size} settings and ${table.run.size} run variables declared; ` +
			`${files.size} product files read them through their owner`
	);
}

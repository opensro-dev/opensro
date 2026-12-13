/*
===========================================================================

facts.mjs - what the type checker says about each source file, cached per file

computeExecutionFlow (flow.mjs) asks the checker one kind of
question: per-file facts of the value flow - which symbol an identifier
names, which declaration a call resolves to. Measured 2026-11-18 on the
client: 41 of the analysis' 45 s were those checker queries, 1.2 s the
global fixed point. And the graph was cached only whole, keyed on every
source file, so every edit paid the 45 s (103 s under a release's load).

So the facts are extracted per file and cached in the shared warm store
(warm-cache.mjs), keyed by the file and every file it transitively
imports: its type closure, the only sources the checker reads to answer
for it. An edit re-extracts only the files whose closure holds it, split
over worker threads when there are many; the fixed point always runs over
every file's facts, so the graph is the same graph a cold run computes.

Every key in the facts is a string, so facts cross threads and runs:

  N:<file>:<pos>:<end>:<kind>      a syntax node
  S:<first declaration>:<name>     a symbol; S#<name>:<flags> without one
  O:<node key>                     the object an object literal or Map makes
  F:<function id>                  a function value
  R:<function id>                  what a function returns
  P:<node key>#<name>              a property slot of an object

Distinct checker symbols with one first declaration share a key. The
analysis is a conservative union, so that can only add flow, never drop it.

===========================================================================
*/
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { importClosure, sourceImports, ts, tsConfig } from "../project.mjs";
import { sharedWarmCacheRoot } from "../warm-cache.mjs";
import { isIdle } from "../../../../scripts/build/shared/cacheRetention.mjs";
import { writeStateFileSync } from "../../../../scripts/build/shared/stateFile.mjs";

// Array methods that run their callback synchronously, before the method
// returns. A callback handed to any of them is the same execution, so
// functionName names them all for the family (callback:array:<argument>),
// never by the receiving method's spelling: `.map( cb )` and `.every( cb )`
// must not key the execution contract differently (#4878). The frame
// closure in check/verify-execution.mjs follows the same table.
export const SYNCHRONOUS_ARRAY_METHODS = new Set( [
	"map",
	"forEach",
	"filter",
	"some",
	"every",
	"sort",
	"reduce",
	"find",
	"flatMap"
] );

// 4: facts stored by content (keys/ and facts/).
// 5: object destructuring reads its properties (#6090).
const FACTS_VERSION = 5;
const THIS_FILE = fileURLToPath( import.meta.url );
// Below this many misses one in-process program is faster than starting
// workers, each of which builds its own program first (about 2 s).
const WORKER_THRESHOLD = 48;
// Each worker holds a whole program (~0.5 GB); more than this fights the
// rest of a release build for memory and cores.
const MAX_WORKERS = 6;
// The argument that makes this module the extraction child (extractInChild).
const CHILD_FLAG = "--execution-facts-child";
// The store's layout: keys/<key> holds the digest of the facts it names,
// facts/<digest>.json holds them once.
const KEYS_FOLDER = "keys";
const FACTS_FOLDER = "facts";
// A facts entry's suffix, and a writer's temporary file's (stateFile.mjs).
const FACTS_SUFFIX = ".json";
const TEMP_SUFFIX = ".tmp";
// The store's byte budget. One full set of the client's facts is about
// 300 MB (2026-11-26: 920 sources), so this keeps six or seven distinct
// sets; with only the age rule, a week of edits across worktrees reached
// 46,000 entries and 14.8 GB.
export const MAX_STORE_BYTES = 2 * 1024 ** 3;
// A module that augments a global or another module (factKeys).
const AUGMENTATION = /^\s*declare\s+(global\b|module\s+["'])/m;
// A quoted property name's quotes ({ "a": 1 }).
const QUOTES = /^['"]|['"]$/g;
// The declared calls the facts follow through: a native Map, whose values
// they track, and Object.freeze, which returns its argument.
const MAP_CONSTRUCTOR = "MapConstructor";
const OBJECT_FREEZE = "Object.freeze";

/*
================
readProject

The client's tsconfig and its sources: the src/ files, sorted by file name
as computeExecutionFlow has always ordered them.
================
*/
export function readProject( base ) {
	const parsed = tsConfig( base );
	const prefix = base.replaceAll( "\\", "/" ) + "/src/";
	const sources = parsed.fileNames
		.filter( file => !file.endsWith( ".d.ts" ) && file.replaceAll( "\\", "/" ).startsWith( prefix ) )
		.map( file => file.replaceAll( "\\", "/" ) )
		.sort( ( a, b ) => a.localeCompare( b ) );
	return { parsed, sources };
}

// ============================================================================
// Extraction (the checker side)
// ============================================================================

/*
================
nodeKey
================
*/
function nodeKey( ctx, n ) {
	return `N:${
		path.relative( ctx.base, n.getSourceFile().fileName ).replaceAll( "\\", "/" )
	}:${n.pos}:${n.end}:${n.kind}`;
}

/*
================
symbolKey
================
*/
function symbolKey( ctx, s ) {
	const declaration = s.declarations?.[0] ?? s.valueDeclaration;
	return declaration ?
		`S:${nodeKey( ctx, declaration ).slice( 2 )}:${s.escapedName}` :
		`S#${s.escapedName}:${s.flags}`;
}

/*
================
symbolOf

The key of the symbol a node names, through an alias; the node's own key
when it names none.
================
*/
function symbolOf( ctx, n ) {
	let s = ctx.checker.getSymbolAtLocation( n );
	if ( s?.flags & ts.SymbolFlags.Alias ) s = ctx.checker.getAliasedSymbol( s );
	return s ? symbolKey( ctx, s ) : nodeKey( ctx, n );
}

/*
================
syntax
================
*/
function syntax( ctx, n ) {
	return ctx.printer.printNode( ts.EmitHint.Unspecified, n, n.getSourceFile() );
}

/*
================
lineOf
================
*/
function lineOf( n ) {
	return n.getSourceFile().getLineAndCharacterOfPosition( n.getStart() ).line + 1;
}

/*
================
propertyKey
================
*/
function propertyKey( objectKey, name ) {
	return `P:${objectKey}#${name}`;
}

/*
================
calleeName

The name a callback's callee goes by: a member's, an identifier's, or
"call". A synchronous array method (SYNCHRONOUS_ARRAY_METHODS) is named
for the family, not the spelling, so the execution contract keys the
callback the same however it is handed over (#4878).
================
*/
function calleeName( callee ) {
	if ( ts.isPropertyAccessExpression( callee ) ) {
		return SYNCHRONOUS_ARRAY_METHODS.has( callee.name.text ) ? "array" : callee.name.text;
	}
	return ts.isIdentifier( callee ) ? callee.text : "call";
}

/*
================
functionName

A function's own name, the name it is bound to, or where it is passed
as a callback.
================
*/
function functionName( ctx, n ) {
	if ( n.name ) return syntax( ctx, n.name );
	const parent = n.parent;
	if ( ts.isVariableDeclaration( parent ) || ts.isPropertyAssignment( parent ) ) return syntax( ctx, parent.name );
	if ( ts.isCallExpression( parent ) || ts.isNewExpression( parent ) ) {
		return `callback:${calleeName( parent.expression )}:${parent.arguments.indexOf( n )}`;
	}
	if ( ts.isBinaryExpression( parent ) && parent.right === n ) return `callback:${syntax( ctx, parent.left )}`;
	return "callback";
}

/*
================
callDeclarations

The declarations a call can reach. A callee whose type is a union of two
or more callable members reaches every member's signatures: the checker's
resolved signature names only the first member by its internal type
order, which depends on what it checked first, so it differed between
one program and a worker's (the UI's
`for ( const owner of [ ... ] ) owner.dispose()`). A union with one
callable member (an optional chain's `f | undefined`) keeps the signature
the checker resolved, overloads and all. Sorted by key.
================
*/
function callDeclarations( ctx, n, resolved ) {
	const callee = ctx.checker.getTypeAtLocation( n.expression );
	const kind = ts.isNewExpression( n ) ? ts.SignatureKind.Construct : ts.SignatureKind.Call;
	const callable = callee.isUnion() ?
		callee.types.filter( member => ctx.checker.getSignaturesOfType( member, kind ).length > 0 ) :
		[];
	if ( callable.length < 2 ) return resolved ? [ resolved ] : [];
	const signatures = callable.flatMap( member => ctx.checker.getSignaturesOfType( member, kind ) );
	const found = new Map();
	for ( const signature of signatures.filter( s => s.declaration ) ) {
		found.set( nodeKey( ctx, signature.declaration ), signature.declaration );
	}
	if ( found.size === 0 && resolved ) found.set( nodeKey( ctx, resolved ), resolved );
	return [ ...found.entries() ].sort( ( a, b ) => a[0].localeCompare( b[0] ) ).map( entry => entry[1] );
}

/*
================
inDeclarationFile

A call is a declared boundary when it can reach no src function body and
a declaration file declares it: for one resolved signature, exactly
"resolved in a .d.ts", the rule before unions were expanded.
================
*/
function inDeclarationFile( d ) {
	return d.getSourceFile().isDeclarationFile;
}

/*
================
hasBody
================
*/
function hasBody( d ) {
	return ts.isFunctionLike( d ) && !!d.body;
}

/*
================
edge
================
*/
function edge( f, from, to ) {
	f.facts.edges.push( [ from, to ] );
}

/*
================
put
================
*/
function put( f, key, value ) {
	f.facts.puts.push( [ key, value ] );
}

/*
================
addFunction

Records a function with a body under owner; returns its id, unique in
the file (a repeated name gets ~2, ~3, ...).
================
*/
function addFunction( f, n, owner ) {
	const { ctx } = f;
	const name = functionName( ctx, n );
	const key = `${owner ?? f.file + "#module"}/${name}`;
	const occurrence = (f.identities.get( key ) ?? 0) + 1;
	f.identities.set( key, occurrence );
	const id = occurrence === 1 ? key : `${key}~${occurrence}`;
	f.ids.set( n, id );
	f.facts.functions.push( {
		node: nodeKey( ctx, n ),
		id,
		name,
		line: lineOf( n ),
		async: !!n.modifiers?.some( m => m.kind === ts.SyntaxKind.AsyncKeyword ),
		params: n.parameters.map( p => symbolOf( ctx, p.name ) )
	} );
	put( f, nodeKey( ctx, n ), `F:${id}` );
	if ( n.name && ts.isFunctionDeclaration( n ) ) edge( f, nodeKey( ctx, n ), symbolOf( ctx, n.name ) );
	return id;
}

/*
================
scan

The first pass: every function's id and every node's owning function,
and the object literals.
================
*/
function scan( f, n, owner ) {
	const own = ts.isFunctionLike( n ) && n.body ? addFunction( f, n, owner ) : owner;
	f.parents.set( n, own );
	if ( ts.isObjectLiteralExpression( n ) ) {
		f.facts.objects.push( nodeKey( f.ctx, n ) );
		put( f, nodeKey( f.ctx, n ), `O:${nodeKey( f.ctx, n )}` );
	}
	ts.forEachChild( n, child => scan( f, child, own ) );
}

/*
================
buildValueFlow

Where a value flows unchanged: a name's use, an initializer, a wrapper
expression, a conditional's branches.
================
*/
function buildValueFlow( f, n, key ) {
	const { ctx } = f;
	if ( ts.isIdentifier( n ) ) edge( f, symbolOf( ctx, n ), key );
	if ( (ts.isVariableDeclaration( n ) || ts.isParameter( n )) && n.initializer ) {
		edge( f, nodeKey( ctx, n.initializer ), symbolOf( ctx, n.name ) );
	}
	if (
		ts.isParenthesizedExpression( n ) || ts.isNonNullExpression( n ) || ts.isAsExpression( n ) ||
		ts.isTypeAssertionExpression( n ) || ts.isSatisfiesExpression( n )
	) edge( f, nodeKey( ctx, n.expression ), key );
	if ( ts.isConditionalExpression( n ) ) {
		edge( f, nodeKey( ctx, n.whenTrue ), key );
		edge( f, nodeKey( ctx, n.whenFalse ), key );
	}
}

/*
================
buildBinary

An assignment flows its right side into its target and its value; any
other binary expression flows both sides into its value.
================
*/
function buildBinary( f, n, key ) {
	if ( !ts.isBinaryExpression( n ) ) return;
	const { ctx } = f;
	if ( n.operatorToken.kind !== ts.SyntaxKind.EqualsToken ) {
		edge( f, nodeKey( ctx, n.left ), key );
		edge( f, nodeKey( ctx, n.right ), key );
		return;
	}
	if ( ts.isIdentifier( n.left ) ) edge( f, nodeKey( ctx, n.right ), symbolOf( ctx, n.left ) );
	else if ( ts.isPropertyAccessExpression( n.left ) ) {
		f.facts.properties.push( {
			object: nodeKey( ctx, n.left.expression ),
			name: n.left.name.text,
			value: nodeKey( ctx, n.right ),
			write: true
		} );
	}
	edge( f, nodeKey( ctx, n.right ), key );
}

/*
================
buildObjectLiteral

Each property's value flows into the object's property slot.
================
*/
function buildObjectLiteral( f, n, key ) {
	if ( !ts.isObjectLiteralExpression( n ) ) return;
	const { ctx } = f;
	for ( const p of n.properties ) {
		if ( ts.isPropertyAssignment( p ) ) {
			edge( f, nodeKey( ctx, p.initializer ), propertyKey( key, p.name.getText().replace( QUOTES, "" ) ) );
		} else if ( ts.isShorthandPropertyAssignment( p ) ) {
			const value = ctx.checker.getShorthandAssignmentValueSymbol( p );
			edge( f, value ? symbolKey( ctx, value ) : symbolOf( ctx, p.name ), propertyKey( key, p.name.text ) );
		} else if ( ts.isMethodDeclaration( p ) ) {
			edge( f, nodeKey( ctx, p ), propertyKey( key, p.name.getText() ) );
		}
	}
}

/*
================
buildAccess

Property reads by name, and what a function returns.
================
*/
function buildAccess( f, n, key ) {
	const { ctx } = f;
	if ( ts.isPropertyAccessExpression( n ) ) {
		f.facts.properties.push( {
			object: nodeKey( ctx, n.expression ),
			name: n.name.text,
			value: key,
			write: false
		} );
	}
	if ( ts.isElementAccessExpression( n ) && ts.isStringLiteralLike( n.argumentExpression ) ) {
		f.facts.properties.push( {
			object: nodeKey( ctx, n.expression ),
			name: n.argumentExpression.text,
			value: key,
			write: false
		} );
	}
	if ( ts.isReturnStatement( n ) && n.expression && f.parents.get( n ) ) {
		edge( f, nodeKey( ctx, n.expression ), `R:${f.parents.get( n )}` );
	}
	if ( ts.isArrowFunction( n ) && !ts.isBlock( n.body ) ) edge( f, nodeKey( ctx, n.body ), `R:${f.ids.get( n )}` );
}

/*
================
buildBinding

Object destructuring is a property read per element: `const { renderer } =
ports` reads ports.renderer into renderer, as `ports.renderer` would. The
pattern's own key holds the object, both for a declaration (its initializer
flows there, buildValueFlow) and for a parameter (the arguments do,
addFunction). A nested pattern is the element's value and reads in turn; a
default flows into the element; a rest element and a computed name read no
one property.
================
*/
function buildBinding( f, n, key ) {
	if ( !ts.isObjectBindingPattern( n ) ) return;
	const { ctx } = f;
	for ( const element of n.elements ) {
		const property = element.propertyName ?? element.name;
		if ( element.dotDotDotToken || !(ts.isIdentifier( property ) || ts.isStringLiteralLike( property )) ) continue;
		const value = symbolOf( ctx, element.name );
		f.facts.properties.push( { object: key, name: property.text, value, write: false } );
		if ( element.initializer ) edge( f, nodeKey( ctx, element.initializer ), value );
	}
}

/*
================
buildCall

One call: its src declarations, or the declared boundary it stops at.
A native Map's values are tracked conservatively (keys are unioned), so
capabilities stored in owned job tables stay visible to the gate;
Object.freeze returns its argument, so it hides no capability value.
================
*/
function buildCall( f, n, key ) {
	if ( !ts.isCallExpression( n ) && !ts.isNewExpression( n ) ) return;
	const { ctx } = f;
	const declaration = ctx.checker.getResolvedSignature( n )?.declaration;
	const candidates = callDeclarations( ctx, n, declaration );
	const declared = candidates.filter( inDeclarationFile );
	const external = declared.length > 0 && !candidates.some( d => !inDeclarationFile( d ) && hasBody( d ) );
	const label = external ? declared[0] : null;
	const call = {
		node: key,
		expr: nodeKey( ctx, n.expression ),
		owner: f.parents.get( n ) ?? null,
		args: (n.arguments ?? []).map( argument => nodeKey( ctx, argument ) ),
		line: lineOf( n ),
		expression: syntax( ctx, n.expression ),
		text: n.expression.getText(),
		external: label ?
			`${path.basename( label.getSourceFile().fileName )}:${label.name?.getText() ?? "signature"}` :
			null,
		// The src declarations: the functions they are, when they are ones,
		// are known only once every file's facts are in.
		declarations: candidates.filter( d => !inDeclarationFile( d ) ).map( d => nodeKey( ctx, d ) )
	};
	if ( external && ts.isPropertyAccessExpression( n.expression ) ) {
		call.receiver = nodeKey( ctx, n.expression.expression );
		call.member = n.expression.name.text;
	}
	f.facts.calls.push( call );
	if ( ts.isNewExpression( n ) && external && declaration.parent?.name?.getText() === MAP_CONSTRUCTOR ) {
		f.facts.objects.push( key );
		f.facts.maps.push( key );
		put( f, key, `O:${key}` );
	}
	if ( n.expression.getText() === OBJECT_FREEZE && n.arguments?.[0] ) edge( f, nodeKey( ctx, n.arguments[0] ), key );
}

/*
================
build

The second pass: every node's value flow, in tree order.
================
*/
function build( f, n ) {
	const key = nodeKey( f.ctx, n );
	buildValueFlow( f, n, key );
	buildBinary( f, n, key );
	buildObjectLiteral( f, n, key );
	buildAccess( f, n, key );
	buildBinding( f, n, key );
	buildCall( f, n, key );
	ts.forEachChild( n, child => build( f, child ) );
}

/*
================
fileFacts
================
*/
function fileFacts( ctx, source ) {
	const file = path.relative( ctx.base, source.fileName ).replaceAll( "\\", "/" );
	const f = {
		ctx,
		file,
		facts: { file, functions: [], objects: [], maps: [], edges: [], puts: [], properties: [], calls: [] },
		ids: new Map(),
		parents: new Map(),
		identities: new Map()
	};
	scan( f, source, null );
	build( f, source );
	return f.facts;
}

/*
================
extractFacts

One program over the whole project, and the facts of the named sources
in their order. The rules are the analysis' own, moved here unchanged
from computeExecutionFlow's scan and build passes.
================
*/
export function extractFacts( base, files ) {
	const { parsed } = readProject( base );
	const program = ts.createProgram( parsed.fileNames, parsed.options );
	const ctx = { base, checker: program.getTypeChecker(), printer: ts.createPrinter( { removeComments: true } ) };
	return files.map( file => {
		const source = program.getSourceFile( file );
		if ( !source ) throw new Error( `execution facts: ${file} is not in the program` );
		return fileFacts( ctx, source );
	} );
}

// ============================================================================
// Keys (the type closure of each file)
// ============================================================================

/*
================
sha256
================
*/
function sha256( ...parts ) {
	const hash = createHash( "sha256" );
	for ( const part of parts ) {
		hash.update( part );
		hash.update( "\0" );
	}
	return hash.digest( "hex" );
}

/*
================
factKeys

{ source file -> key }. A file's key hashes, in order: what every file
shares (this tool, the TypeScript version, the tsconfig, the lockfile
that pins the declaration packages, every .d.ts and global script the
program includes, and every module that augments a global or another
module), then each file in its import closure with its bytes. A file
outside every closure that changed leaves the key as it was.

An augmentation (declare global, declare module "x") changes the types of
files that never import it: telemetry.ts adds window.sroDebug for every
file. Its bytes are therefore shared, as a global script's are.
================
*/
export function factKeys( base, project ) {
	const { parsed, sources } = project;
	const relative = file => path.relative( base, file ).replaceAll( "\\", "/" );
	const bytes = new Map();
	const read = file => {
		if ( !bytes.has( file ) ) bytes.set( file, fs.readFileSync( file ) );
		return bytes.get( file );
	};
	const shared = [ String( FACTS_VERSION ), ts.version, fs.readFileSync( THIS_FILE ) ];
	shared.push( fs.readFileSync( path.join( base, "tsconfig.json" ) ) );
	const lockfile = path.resolve( base, "..", "..", "pnpm-lock.yaml" );
	if ( fs.existsSync( lockfile ) ) shared.push( fs.readFileSync( lockfile ) );
	for ( const file of [ ...parsed.fileNames ].sort() ) {
		const text = read( file ), source = text.toString( "utf8" );
		const globalScript = !/^\s*(import|export)\b/m.test( source );
		const augments = AUGMENTATION.test( source );
		if ( file.endsWith( ".d.ts" ) || globalScript || augments ) shared.push( relative( file ), text );
	}
	const sharedKey = sha256( ...shared );

	// The import graph of every non-package file the sources reach.
	const importsOf = sourceImports( base, parsed, read );
	const keys = new Map();
	for ( const source of sources ) {
		const closure = importClosure( [ source ], importsOf );
		const parts = [ sharedKey, relative( source ) ];
		for ( const file of [ ...closure ].sort() ) parts.push( relative( file ), read( file ) );
		keys.set( source, sha256( ...parts ) );
	}
	return keys;
}

// ============================================================================
// Store and workers
// ============================================================================

/*
================
factsStore
================
*/
function factsStore() {
	return path.join( sharedWarmCacheRoot(), "execution-facts" );
}

/*
================
readStored

The stored entry for a key, or null on a miss or an unreadable entry. A
hit is a use of both the key and its entry: the prune rules evict by last
use, not first write, so what every run reads is the last to go. With a
file, the entry answers only for that file (a facts entry names it); the
execution graph store (flow.mjs) reads without one.
================
*/
/** @param {string} store @param {string} key @param {string} [file] */
export function readStored( store, key, file ) {
	try {
		const pointer = path.join( store, KEYS_FOLDER, key );
		const digest = fs.readFileSync( pointer, "utf8" );
		const entry = path.join( store, FACTS_FOLDER, digest + FACTS_SUFFIX );
		const facts = JSON.parse( fs.readFileSync( entry, "utf8" ) );
		if ( file !== undefined && facts?.file !== file ) return null;
		const now = new Date();
		fs.utimesSync( pointer, now, now );
		fs.utimesSync( entry, now, now );
		return facts;
	} catch {
		return null;
	}
}

/*
================
writeStored

Stores facts by their content and points the key at them. A key is the
file's whole type closure, so an edit anywhere in the closure makes a new
key whose facts are usually the same bytes as before: content addressing
stores those once (2026-12-02: 359 of 1,605 entries, 44 MB, were byte
copies of another). Concurrent checks may store the same entry at once;
stateFile.mjs replaces each file whole.
================
*/
export function writeStored( store, key, facts ) {
	try {
		const text = JSON.stringify( facts );
		const digest = sha256( text );
		const entry = path.join( store, FACTS_FOLDER, digest + FACTS_SUFFIX );
		if ( !fs.existsSync( entry ) ) writeStateFileSync( entry, text );
		writeStateFileSync( path.join( store, KEYS_FOLDER, key ), digest );
	} catch ( error ) {
		console.error( `execution facts: store skipped (${error.message})` );
	}
}

/*
================
listFolder

Every entry of one folder of a store ("" for its root) with its size and
last use. An entry gone between the listing and its stat is left out.
================
*/
function listFolder( store, folder ) {
	const dir = path.join( store, folder );
	if ( !fs.existsSync( dir ) ) return [];
	const entries = fs.readdirSync( dir ).map( name => {
		const file = path.join( dir, name );
		const info = fs.statSync( file, { throwIfNoEntry: false } );
		return info && { name, file, size: info.size, mtimeMs: info.mtimeMs };
	} );
	return entries.filter( Boolean );
}

/*
================
storedEntries

The key pointers and the facts files of a store, with their sizes, last
use and (for a pointer) the digest it names; its dead entries: anything
else at the root (the flat <key>.json entries of a store before version
4, which no reader reads) and non-facts junk under facts/; and its
temporary files, at the root or under keys/ or facts/. Unreadable
entries are left out: a later prune or write settles them.
================
*/
function storedEntries( store ) {
	const pointers = listFolder( store, KEYS_FOLDER ), entries = listFolder( store, FACTS_FOLDER );
	const keys = pointers.filter( entry => !entry.name.endsWith( TEMP_SUFFIX ) );
	for ( const key of keys ) key.digest = fs.readFileSync( key.file, "utf8" );
	const facts = entries.filter( entry => entry.name.endsWith( FACTS_SUFFIX ) );
	const root = listFolder( store, "" ).filter( entry => entry.name !== KEYS_FOLDER && entry.name !== FACTS_FOLDER );
	const dead = [
		...root.filter( entry => !entry.name.endsWith( TEMP_SUFFIX ) ),
		...entries.filter( entry => !entry.name.endsWith( FACTS_SUFFIX ) && !entry.name.endsWith( TEMP_SUFFIX ) )
	];
	const temps = [
		...root.filter( entry => entry.name.endsWith( TEMP_SUFFIX ) ),
		...pointers.filter( entry => entry.name.endsWith( TEMP_SUFFIX ) ),
		...entries.filter( entry => entry.name.endsWith( TEMP_SUFFIX ) )
	];
	return { keys, facts, dead, temps };
}

/*
================
dropStrays

Removes the store's dead entries and its idle temporary files; returns
the bytes of the temporary files that stay. A dead entry goes at once:
no reader reads the root, so an older checkout sharing the store sees a
cache miss, never wrong facts. A temporary file goes only once idle
past the shared retention: a fresh one may be a write in flight, or a
running extraction's request or reply (extractInChild). One that stays
still occupies the store, so its bytes count against the budget (#5067).
================
*/
function dropStrays( { dead, temps }, now ) {
	for ( const entry of dead ) fs.rmSync( entry.file, { recursive: true, force: true } );
	let bytes = 0;
	for ( const entry of temps ) {
		if ( isIdle( entry.mtimeMs, now ) ) fs.rmSync( entry.file, { recursive: true, force: true } );
		else bytes += entry.size;
	}
	return bytes;
}

/*
================
removeIdle

Removes the unused keys idle past the shared retention; returns the
keys that stay.
================
*/
function removeIdle( { keys }, used, now ) {
	const idle = key => !used.has( key.name ) && isIdle( key.mtimeMs, now );
	for ( const key of keys.filter( idle ) ) fs.rmSync( key.file, { force: true } );
	return keys.filter( key => !idle( key ) );
}

/*
================
sizeFacts

Removes the facts no live key names; returns the rest by digest and
their total bytes.
================
*/
function sizeFacts( facts, references ) {
	const sizes = new Map();
	let bytes = 0;
	for ( const entry of facts ) {
		const digest = entry.name.slice( 0, -FACTS_SUFFIX.length );
		if ( !references.has( digest ) ) {
			fs.rmSync( entry.file, { force: true } );
			continue;
		}
		sizes.set( digest, entry );
		bytes += entry.size;
	}
	return { sizes, bytes };
}

/*
================
evictKey

Removes one key, and its facts when no other key names them; returns the
bytes freed.
================
*/
function evictKey( key, references, sizes ) {
	fs.rmSync( key.file, { force: true } );
	const left = references.get( key.digest ) - 1;
	references.set( key.digest, left );
	const entry = sizes.get( key.digest );
	if ( left !== 0 || !entry ) return 0;
	fs.rmSync( entry.file, { force: true } );
	return entry.size;
}

/*
================
pruneEntries
================
*/
function pruneEntries( stored, used, maxBytes, now ) {
	const strayBytes = dropStrays( stored, now );
	const live = removeIdle( stored, used, now );
	const references = new Map();
	for ( const key of live ) references.set( key.digest, (references.get( key.digest ) ?? 0) + 1 );
	let { sizes, bytes } = sizeFacts( stored.facts, references );
	bytes += strayBytes;
	const evictable = live.filter( key => !used.has( key.name ) ).sort( ( a, b ) => a.mtimeMs - b.mtimeMs );
	for ( const key of evictable ) {
		if ( bytes <= maxBytes ) break;
		bytes -= evictKey( key, references, sizes );
	}
}

/*
================
pruneStore

Keeps this run's keys and their facts. The store's dead entries go at
once; other keys and its temporary files go once idle past the shared
cache retention (cacheRetention.mjs isIdle), then, while the facts and
the temporary files that stay still exceed maxBytes, the least recently
used keys. Facts no remaining key names go with them. A cache, never an
input: failures only warn.
================
*/
export function pruneStore( store, used, maxBytes = MAX_STORE_BYTES, now = Date.now() ) {
	try {
		pruneEntries( storedEntries( store ), used, maxBytes, now );
	} catch ( error ) {
		console.error( `execution facts: prune skipped (${error.message})` );
	}
}

/*
================
extractInChild

The missing files' facts from a child process that runs a pool of worker
threads. executionFlow() is synchronous, and its callers (the gate, the map,
the architecture tests) use it so; a worker cannot start while its parent
thread is blocked, so the blocking wait is a spawnSync on a process whose
own event loop is free. Any worker failure fails the child, and the child's
exit code fails this call: a failed extraction never hangs or half-answers.
================
*/
function extractInChild( base, files, store ) {
	fs.mkdirSync( store, { recursive: true } );
	const request = path.join( store, `request-${process.pid}${TEMP_SUFFIX}` ),
		reply = path.join( store, `reply-${process.pid}${TEMP_SUFFIX}` );
	fs.writeFileSync( request, JSON.stringify( { base, files } ) );
	try {
		const child = spawnSync( process.execPath, [ THIS_FILE, CHILD_FLAG, request, reply ], {
			stdio: [ "ignore", "inherit", "inherit" ],
			windowsHide: true
		} );
		if ( child.status !== 0 ) {
			throw new Error( `execution facts: extraction failed (${child.error?.message ?? `exit ${child.status}`})` );
		}
		return JSON.parse( fs.readFileSync( reply, "utf8" ) );
	} finally {
		fs.rmSync( request, { force: true } );
		fs.rmSync( reply, { force: true } );
	}
}

/*
================
runPool

The child's job: split the files into contiguous runs of the sorted list
(neighbouring files share most of their closures), one worker thread each,
and write their facts in order. Rejects on any worker error or bad exit.
================
*/
async function runPool( request, reply ) {
	const { base, files } = JSON.parse( fs.readFileSync( request, "utf8" ) );
	const count = Math.max(
		1,
		Math.min( MAX_WORKERS, os.availableParallelism() - 1, Math.ceil( files.length / WORKER_THRESHOLD ) )
	);
	const size = Math.ceil( files.length / count );
	const parts = [];
	for ( let i = 0; i < files.length; i += size ) parts.push( files.slice( i, i + size ) );
	const results = await Promise.all( parts.map( part => runWorker( base, part ) ) );
	fs.writeFileSync( reply, JSON.stringify( results.flat() ) );
}

/*
================
runWorker

One worker thread's facts for files; rejects on its error or a bad exit.
================
*/
function runWorker( base, files ) {
	return new Promise( ( resolve, reject ) => {
		let facts = null;
		const worker = new Worker( THIS_FILE, { workerData: { executionFacts: true, base, files } } );
		worker.once( "message", message => facts = message );
		worker.once( "error", reject );
		worker.once(
			"exit",
			code =>
				code === 0 && facts ?
					resolve( facts ) :
					reject( new Error( `execution facts worker exited with ${code}` ) )
		);
	} );
}

/*
================
loadFacts

Every source's facts, in source order: stored ones as they are, the rest
extracted (in a child's worker pool when there are many) and stored. useStore is false
for a scratch tree (the tests' fixtures), which extracts in process and
leaves the shared store alone.
================
*/
export function loadFacts( base, useStore = true ) {
	const project = readProject( base );
	if ( !useStore ) return extractFacts( base, project.sources );
	const store = factsStore();
	const keys = factKeys( base, project );
	const relative = file => path.relative( base, file ).replaceAll( "\\", "/" );
	const found = new Map(), missing = [];
	for ( const source of project.sources ) {
		const facts = readStored( store, keys.get( source ), relative( source ) );
		if ( facts ) found.set( source, facts );
		else missing.push( source );
	}
	if ( missing.length > 0 ) {
		const extracted = missing.length < WORKER_THRESHOLD ?
			extractFacts( base, missing ) :
			extractInChild( base, missing, store );
		missing.forEach( ( source, i ) => {
			found.set( source, extracted[i] );
			writeStored( store, keys.get( source ), extracted[i] );
		} );
		console.error(
			`execution facts: ${project.sources.length - missing.length} stored, ${missing.length} extracted`
		);
	}
	pruneStore( store, new Set( keys.values() ) );
	return project.sources.map( source => found.get( source ) );
}

if ( !isMainThread && workerData?.executionFacts ) {
	parentPort.postMessage( extractFacts( workerData.base, workerData.files ) );
} else if ( isMainThread && process.argv[2] === CHILD_FLAG ) {
	await runPool( process.argv[3], process.argv[4] );
}

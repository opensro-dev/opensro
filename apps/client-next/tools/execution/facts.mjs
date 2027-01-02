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
(warm-cache.mjs; entries by content, facts-store.mjs), keyed by the file and every file it transitively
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
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { importClosure, sourceImports, ts, tsConfig } from "../project.mjs";
import { withRebuildLock } from "../../../../scripts/lib/rebuildLock.mjs";
import { sharedWarmCacheRoot } from "../warm-cache.mjs";
import { pruneStore, readStored, sha256, TEMP_SUFFIX, writeStored } from "./facts-store.mjs";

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
// One extraction at a time per checkout, and how often a waiting one looks.
const EXTRACTION_LOCK = "execution-facts";
const EXTRACTION_LOCK_POLL_MS = 1000;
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
// Loading (the store's place, the worker pool, loadFacts)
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
extractInChild

The missing files' facts from a child process that runs a pool of worker
threads, which also stores them. executionFlow() is synchronous, and its
callers (the gate, the map, the architecture tests) use it so; a worker
cannot start while its parent thread is blocked, so the blocking wait is a
spawnSync on a process whose own event loop is free. Any worker failure
fails the child, and the child's exit code fails this call: a failed
extraction never hangs or half-answers.
================
*/
function extractInChild( base, rows, store ) {
	fs.mkdirSync( store, { recursive: true } );
	const request = path.join( store, `request-${process.pid}${TEMP_SUFFIX}` ),
		reply = path.join( store, `reply-${process.pid}${TEMP_SUFFIX}` );
	fs.writeFileSync( request, JSON.stringify( { base, store, rows } ) );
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
answerRequest

The child's job: the requested rows' facts, written as one reply. Two checks
that start on a cold store would each build every program at once (about
3 GB each, 2027-01-02), so one extracts and the other waits for its facts.
================
*/
async function answerRequest( request, reply ) {
	const { base, store, rows } = JSON.parse( fs.readFileSync( request, "utf8" ) );
	const answer = await withRebuildLock(
		{ name: EXTRACTION_LOCK, label: "execution facts", pollMs: EXTRACTION_LOCK_POLL_MS },
		() => extractRows( base, store, rows )
	);
	fs.writeFileSync( reply, JSON.stringify( answer ) );
}

/*
================
extractRows

Under the extraction lock: what an earlier holder stored is read back, and
only the rest is extracted and stored.
================
*/
async function extractRows( base, store, rows ) {
	const facts = rows.map( row => readStored( store, row.key, row.name ) );
	const missing = [ ...rows.keys() ].filter( i => !facts[i] );
	const extracted = await runPool( base, missing.map( i => rows[i].source ) );
	missing.forEach( ( row, i ) => {
		facts[row] = extracted[i];
		writeStored( store, rows[row].key, extracted[i] );
	} );
	return { facts, extracted: missing.length };
}

/*
================
runPool

Splits the files into contiguous runs of the sorted list (neighbouring files
share most of their closures), one worker thread each; their facts in order.
Rejects on any worker error or bad exit.
================
*/
async function runPool( base, files ) {
	const count = Math.max(
		1,
		Math.min( MAX_WORKERS, os.availableParallelism() - 1, Math.ceil( files.length / WORKER_THRESHOLD ) )
	);
	const size = Math.ceil( files.length / count );
	const parts = [];
	for ( let i = 0; i < files.length; i += size ) parts.push( files.slice( i, i + size ) );
	const results = await Promise.all( parts.map( part => runWorker( base, part ) ) );
	return results.flat();
}

/*
================
extractHere

A few files' facts, extracted in this process and stored.
================
*/
function extractHere( base, rows, store ) {
	const facts = extractFacts( base, rows.map( row => row.source ) );
	rows.forEach( ( row, i ) => writeStored( store, row.key, facts[i] ) );
	return { facts, extracted: rows.length };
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
		const row = { source, key: keys.get( source ), name: relative( source ) };
		const facts = readStored( store, row.key, row.name );
		if ( facts ) found.set( source, facts );
		else missing.push( row );
	}
	if ( missing.length > 0 ) {
		const extract = missing.length < WORKER_THRESHOLD ? extractHere : extractInChild;
		const { facts, extracted } = extract( base, missing, store );
		missing.forEach( ( row, i ) => found.set( row.source, facts[i] ) );
		console.error( `execution facts: ${project.sources.length - extracted} stored, ${extracted} extracted` );
	}
	pruneStore( store, new Set( keys.values() ) );
	return project.sources.map( source => found.get( source ) );
}

if ( !isMainThread && workerData?.executionFacts ) {
	parentPort.postMessage( extractFacts( workerData.base, workerData.files ) );
} else if ( isMainThread && process.argv[2] === CHILD_FLAG ) {
	await answerRequest( process.argv[3], process.argv[4] );
}

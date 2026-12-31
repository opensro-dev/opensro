/*
===========================================================================

flow.mjs - the client's resolved execution graph, computed and cached

Resolves which function calls which, which capability each module holds
and which timers and callbacks it stores, from the type checker's per-file
facts (facts.mjs) and a fixed point over all of them. map.mjs checks the
graph against execution-contract.json; the architecture tests read it too.

The real client's graph is cached once for every checkout, in the shared
store <main checkout>/.state/client-warm-cache/execution-flow, keyed by
every input and stored by content (facts-store.mjs readStored / writeStored /
pruneStore). Until 2026-12-02 each checkout kept its own copy under
temp/cache/execution-flow (18 MB a graph; five worktrees held 74 MB of
byte copies under different keys). A scratch tree (the tests' fixtures)
is computed fresh.

===========================================================================
*/

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { root, ts } from "../project.mjs";
import { loadFacts } from "./facts.mjs";
import { pruneStore, readStored, writeStored } from "./facts-store.mjs";
import { createSolver, FUNCTION_VALUE } from "./flow-solver.mjs";
import { sharedWarmCacheRoot } from "../warm-cache.mjs";
import { listFilesSync } from "../../../../scripts/lib/fsUtils.mjs";

// The analysis tools whose text keys the graph: a change to any of them
// can change the graph it computes.
const ANALYSIS_TOOLS = [ "flow.mjs", "flow-solver.mjs", "facts.mjs", "../project.mjs" ];
// The graph store's byte budget. One graph is about 18 MB (2026-12-02), so
// this keeps a dozen distinct graphs: every open worktree's, and a few
// recent states of each.
const MAX_GRAPH_STORE_BYTES = 256 * 1024 ** 2;
// The store's folder in the shared warm cache.
const GRAPH_STORE_DIR = "execution-flow";
// The ownership manifest: the entry point and the workers.
const OWNERSHIP_FILE = "src/engine/ownership.json";
// The configuration the key hashes besides the tools and the sources.
const KEY_FILES = [ "tsconfig.json", OWNERSHIP_FILE ];
const SOURCE_DIR = "src";
// Separates the key's fields, so no two inputs hash alike.
const KEY_SEPARATOR = "\0";
// The graph's format, which map.mjs and the tests read.
const GRAPH_VERSION = 2;
const ANALYSIS_NOTE =
	"Conservative fixed-point function/object value flow; external APIs are declared boundaries, not JavaScript execution proofs.";

/*
================
executionFlow

The resolved execution graph for a client tree. For the real client (the
common case: `verify:execution` and the architecture tests both ask for it)
the graph is cached in the shared store, keyed by a hash of everything it
is computed from: the TypeScript version, tsconfig.json, the ownership
manifest, these analysis tools and every source file. Any change to an input
changes the key, so a stale graph can never be returned. Graphs are stored by
content: a key whose graph is byte-identical to another's (an edit that
changes no flow) adds a pointer, not a second copy.
================
*/
export function executionFlow( base = root ) {
	if ( path.resolve( base ) !== path.resolve( root ) ) return computeExecutionFlow( base );
	const store = graphStore();
	const key = executionFlowKey( base );
	let graph = readStored( store, key );
	if ( !graph ) {
		graph = computeExecutionFlow( base );
		writeStored( store, key, graph );
	}
	pruneStore( store, new Set( [ key ] ), MAX_GRAPH_STORE_BYTES );
	return graph;
}

/*
================
graphStore

The one execution graph store every checkout shares.
================
*/
function graphStore() {
	return path.join( sharedWarmCacheRoot(), GRAPH_STORE_DIR );
}

/*
================
hashFile

file's path from base and its bytes, into hash.
================
*/
function hashFile( hash, base, file ) {
	hash.update( path.relative( base, file ).replaceAll( "\\", "/" ) );
	hash.update( KEY_SEPARATOR );
	hash.update( fs.readFileSync( file ) );
	hash.update( KEY_SEPARATOR );
}

/*
================
executionFlowKey
================
*/
function executionFlowKey( base ) {
	const hash = createHash( "sha256" );
	hash.update( ts.version );
	for ( const file of KEY_FILES ) hashFile( hash, base, path.join( base, file ) );
	for ( const file of ANALYSIS_TOOLS ) hashFile( hash, base, path.join( import.meta.dirname, file ) );
	for ( const file of listFilesSync( path.join( base, SOURCE_DIR ) ) ) hashFile( hash, base, file );
	return hash.digest( "hex" );
}

// ============================================================================

/*
================
declareFile

file's functions, object and Map allocations into program.
================
*/
function declareFile( program, file ) {
	for ( const fn of file.functions ) {
		program.definitions.set( fn.id, { id: fn.id, file: file.file, name: fn.name, line: fn.line, async: fn.async } );
		program.parameters.set( fn.id, fn.params );
		program.functionByNode.set( fn.node, fn.id );
	}
	for ( const key of file.objects ) program.objects.add( key );
	for ( const key of file.maps ) program.maps.add( key );
}

/*
================
linkCall

Call c of file into program; a callee the checker resolved to a declared
function holds that function from the start.
================
*/
function linkCall( program, file, c ) {
	program.calls.push( { ...c, file, targets: new Set() } );
	for ( const declaration of c.declarations ) {
		const target = program.functionByNode.get( declaration );
		if ( target ) program.puts.push( [ c.expr, `${FUNCTION_VALUE}${target}` ] );
	}
}

/*
================
linkFile

file's initial values, constraints, property accesses and calls into
program. Every file is declared first: a call names functions of any file.
================
*/
function linkFile( program, file ) {
	for ( const put of file.puts ) program.puts.push( put );
	for ( const pair of file.edges ) program.constraints.push( pair );
	for ( const p of file.properties ) program.properties.push( { ...p, file: file.file } );
	for ( const c of file.calls ) linkCall( program, file.file, c );
}

/*
================
loadProgram

The whole client's facts as one program for the solver.
================
*/
function loadProgram( facts ) {
	const program = {
		definitions: new Map(),
		parameters: new Map(),
		functionByNode: new Map(),
		objects: new Set(),
		maps: new Set(),
		puts: [],
		constraints: [],
		properties: [],
		calls: []
	};
	for ( const file of facts ) declareFile( program, file );
	for ( const file of facts ) linkFile( program, file );
	return program;
}

// ============================================================================

/*
================
functionsIn

The declared functions slot key may hold, sorted: the output must not
depend on the order the worklist happened to reach them in.
================
*/
function functionsIn( solver, definitions, key ) {
	const ids = [];
	for ( const value of solver.valuesOf( key ) ) {
		const id = value.startsWith( FUNCTION_VALUE ) ? value.slice( FUNCTION_VALUE.length ) : null;
		if ( id && definitions.has( id ) ) ids.push( id );
	}
	return ids.sort();
}

/*
================
graphEvents

Every function stored into a property: a callback a module keeps.
================
*/
function graphEvents( program, solver ) {
	const events = [];
	for ( const p of program.properties ) {
		if ( !p.write ) continue;
		for ( const id of functionsIn( solver, program.definitions, p.value ) ) {
			events.push( { file: p.file, event: p.name, target: id } );
		}
	}
	return events;
}

/*
================
graphCall

Call c as the graph lists it: its targets and the functions each argument
may pass. A call with no target that is no declared external boundary is
an issue.
================
*/
function graphCall( program, solver, c, issues ) {
	const targets = [ ...c.targets ].sort(), callbacks = [];
	if ( !targets.length && !c.external ) issues.push( `${c.file}:${c.line}: unresolved execution ${c.text}` );
	for ( let argument = 0; argument < c.args.length; argument++ ) {
		for ( const target of functionsIn( solver, program.definitions, c.args[argument] ) ) {
			callbacks.push( { argument, target } );
		}
	}
	return {
		file: c.file,
		line: c.line,
		caller: c.owner,
		expression: c.expression,
		targets,
		external: c.external,
		callbacks
	};
}

/*
================
computeExecutionFlow

The facts (facts.mjs: per file, cached by type closure; the real client
uses the shared store, a scratch tree extracts in process) solved to a
fixed point (flow-solver.mjs), then read out as the graph.
================
*/
function computeExecutionFlow( base ) {
	const facts = loadFacts( base, path.resolve( base ) === path.resolve( root ) );
	const program = loadProgram( facts ), solver = createSolver( program );
	for ( const [key, value] of program.puts ) solver.put( key, value );
	solver.solve( program.constraints );
	const issues = [];
	const calls = program.calls.map( c => graphCall( program, solver, c, issues ) );
	const ownership = JSON.parse( fs.readFileSync( path.join( base, OWNERSHIP_FILE ), "utf8" ) );
	return {
		version: GRAPH_VERSION,
		analysis: ANALYSIS_NOTE,
		entry: ownership.bootstrap,
		workers: Object.entries( ownership.workers ).map( ( [entry, parent] ) => ({ entry, parent }) ),
		functions: [ ...program.definitions.values() ],
		calls,
		events: graphEvents( program, solver ),
		issues
	};
}

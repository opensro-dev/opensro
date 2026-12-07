/*
===========================================================================

map.mjs - resolve and verify the runtime execution flow (pnpm verify:execution)

execution-contract.json is the reviewed source of truth: parent-issued
capabilities, frame order and disposal order. This tool resolves the actual
call flow from src/ and verifies it against that contract. With --map it
also writes the resolved graph to temp/artifacts/execution/execution-map.json
for inspection.

The resolved graph is a derived artifact, not a committed file: it runs to
megabytes, its diffs cannot be reviewed, and the contract check is what
fails a change. Until 2026-12-02 every run (verify:quick included) wrote
it, so every worktree held a 21 MB file nobody had asked for; now only a
person who wants to read it asks (`node tools/execution/map.mjs --map`).

===========================================================================
*/

import fs from "node:fs";
import path from "node:path";
import { isMainScript } from "../../../../scripts/lib/fsUtils.mjs";
import { executionFlow } from "./flow.mjs";
import { root } from "../project.mjs";
import { verifyExecution } from "../check/verify-execution.mjs";

const ARTIFACT_PATH = path.join( root, "temp", "artifacts", "execution", "execution-map.json" );
// The argument that writes the resolved map for a person to read.
const MAP_FLAG = "--map";

/*
================
serializeExecutionMap

Source line numbers belong in live diagnostics, not in the semantic graph:
moving code without changing its flow must serialize identically.
================
*/
export function serializeExecutionMap( graph ) {
	const { issues, ...semantic } = graph;
	return JSON.stringify(
		{
			...semantic,
			version: 3,
			functions: graph.functions.map( ( { line, ...fn } ) => fn ),
			calls: graph.calls.map( ( { line, ...call } ) => call )
		},
		null,
		2
	) + "\n";
}

/*
================
executionMap
================
*/
export function executionMap( base = root ) {
	return serializeExecutionMap( executionFlow( base ) );
}

/*
================
main
================
*/
function main() {
	const graph = executionFlow();
	const issues = verifyExecution( root, graph );

	const writeMap = process.argv.includes( MAP_FLAG );
	if ( writeMap ) {
		fs.mkdirSync( path.dirname( ARTIFACT_PATH ), { recursive: true } );
		fs.writeFileSync( ARTIFACT_PATH, serializeExecutionMap( graph ) );
	}

	if ( issues.length > 0 ) {
		console.error( issues.join( "\n" ) );
		process.exitCode = 1;
		return;
	}
	const where = writeMap ?
		`map: ${path.relative( root, ARTIFACT_PATH ).split( path.sep ).join( "/" )}` :
		`${MAP_FLAG} writes the map`;
	console.log( `Resolved execution/capability flow PASS (${where})` );
}

if ( isMainScript( import.meta.url ) ) main();

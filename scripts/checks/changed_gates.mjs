/*
===========================================================================

changed_gates.mjs - which CI gates a pull request's changed files reach

	gh api .../pulls/N/files --jq '.[].filename' | node scripts/checks/changed_gates.mjs

Prints `client=true|false` and `server=true|false`, one per line, for
$GITHUB_OUTPUT. A gate runs when a changed file is in its input set
(scripts/data/input-sets.json, the list run_if_changed.mjs and the release
graph key on), or in the inputs every gate shares (the workflows and the
task runner). CI used to keep its own narrower pattern: a pull request that
changed only scripts/lib or scripts/build, which the client tests import,
skipped the client jobs.

===========================================================================
*/

import { readFileSync } from "node:fs";
import { inputSet, inputSetTouched } from "../lib/inputSets.mjs";
import { isMainScript } from "../build/shared/fsUtils.mjs";

// The gates CI decides, each named by its input set.
const GATES = [ "client", "server" ];
// What every gate runs through: the workflows that start it, the task
// runner that drives it and the workspace's package manifests.
const SHARED_INPUTS = [ ".github", "scripts/tasks", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml" ];

/*
================
changedGates
================
*/
export function changedGates( changedFiles, setOf = inputSet ) {
	const shared = inputSetTouched( SHARED_INPUTS, changedFiles );
	return Object.fromEntries(
		GATES.map( ( gate ) => [ gate, shared || inputSetTouched( setOf( gate ), changedFiles ) ] )
	);
}

/*
================
main
================
*/
function main() {
	const changedFiles = readFileSync( 0, "utf8" ).split( /\r?\n/ ).map( ( line ) => line.trim() ).filter( Boolean );
	for ( const [gate, touched] of Object.entries( changedGates( changedFiles ) ) ) {
		process.stdout.write( `${gate}=${touched}\n` );
	}
}

if ( isMainScript( import.meta.url ) ) {
	main();
}

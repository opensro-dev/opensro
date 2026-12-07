/*
===========================================================================

publicActions.mjs - build lanes as actions that write the public tree

A lane leaving the lane memo (plan B5) becomes one or more actions
(graph/action.mjs) whose outputs are files players download. Two things
every such lane needs, and this module owns:

	runPublicActions  runs the actions from the store and claims every
	                  declared output in the open publication: a hit is
	                  laid down by materialize, which does not claim, and a
	                  file nobody claimed is refused as a local leftover
	                  (publicationLedger.mjs)

The Python toolchain a step keys on is pythonRun.mjs pythonToolchain.

===========================================================================
*/
import { outputPath } from "../graph/action.mjs";
import { runGraph } from "../graph/graph.mjs";
import { openStore } from "../graph/store.mjs";
import { claimPublicFile } from "./publicationLedger.mjs";

/*
================
runPublicActions

Runs actions from the store (options.store, else the default one, shut
down after) and claims every declared output. label names the lane in
its summary line. Returns runGraph's results by action name.
================
*/
export async function runPublicActions( label, actions, options = {} ) {
	const store = options.store ?? (await openStore());
	try {
		const results = await runGraph( actions, { store, env: {} } );
		for ( const action of actions ) {
			for ( const name of action.outputs ) claimPublicFile( outputPath( action, name ) );
		}
		const hits = Object.values( results ).filter( result => result.hit ).length;
		console.log(
			`[${label}-actions] ${actions.length} actions: ${hits} from the store, ${actions.length - hits} run`
		);
		return results;
	} finally {
		if ( !options.store ) await store.shutdown();
	}
}

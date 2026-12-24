/*
===========================================================================

fullCheckAssetGates.test.mjs - the asset-only gates run in the full check

check:precompressed and assets:check:served were registered but named by no
pipeline, so the precompressed freshness and served-size ceiling checks ran
only when someone invoked them by hand. The full check builds the assets and
runs them beside the other asset gates.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { CHECK_PIPELINES } from "../../tasks/checks.mjs";

/*
================
fullCheckTasks

What the full check pipeline runs, by entry id.
================
*/
function fullCheckTasks() {
	return new Map( CHECK_PIPELINES.full.map( entry => [ entry.id, entry ] ) );
}

test("the full check runs the precompressed and served-size asset gates after the build", () => {
	const tasks = fullCheckTasks();
	const expected = {
		precompressed: "check:precompressed",
		"served-size": "assets:check:served"
	};
	for ( const [id, task] of Object.entries( expected ) ) {
		const entry = tasks.get( id );
		assert.ok( entry, `${task} has an entry in the full check` );
		assert.equal( entry.task, task );
		assert.deepEqual( entry.after, [ "build-resources" ] );
	}
});

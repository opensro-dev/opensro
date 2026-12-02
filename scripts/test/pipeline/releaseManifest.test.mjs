/*
===========================================================================

releaseManifest.test.mjs - the release manifest names what the checkout holds

The ops release tooling runs and hashes the files release:manifest names,
from whatever game commit it builds. A path left behind by a move would
send a release after a file that is not there, so every named path must be
a tracked file, every input pathspec must match one, and the task's stdout
must be the manifest alone (ops parses it whole).

===========================================================================
*/

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { RELEASE_MANIFEST, RELEASE_MANIFEST_FORMAT } from "../../tasks/release.mjs";

const REPO_ROOT = fileURLToPath( new URL( "../../../", import.meta.url ) );
const TASK_SCRIPT = fileURLToPath( new URL( "../../tasks/release.mjs", import.meta.url ) );
const RUN_MAIN = fileURLToPath( new URL( "../../lib/runMain.mjs", import.meta.url ) );

/*
================
trackedFiles

The files git tracks under the pathspecs given, repository-relative.
================
*/
function trackedFiles( pathspecs ) {
	const listed = execFileSync( "git", [ "ls-files", "--", ...pathspecs ], { cwd: REPO_ROOT } ).toString();
	return listed.split( "\n" ).filter( Boolean );
}

test("every manifest path is a tracked file of this checkout", () => {
	for ( const [name, relative] of Object.entries( RELEASE_MANIFEST.paths ) ) {
		assert.deepEqual( trackedFiles( [ relative ] ), [ relative ], name );
	}
});

test("every release input pathspec matches a tracked file", () => {
	for ( const [component, pathspecs] of Object.entries( RELEASE_MANIFEST.inputs ) ) {
		for ( const pathspec of pathspecs ) {
			assert.ok( trackedFiles( [ pathspec ] ).length > 0, `${component}: ${pathspec}` );
		}
	}
});

test("the manifest task prints the manifest and nothing else", () => {
	const printed = JSON.parse(
		execFileSync( process.execPath, [ RUN_MAIN, TASK_SCRIPT ], { cwd: REPO_ROOT } ).toString()
	);
	assert.equal( printed.format, RELEASE_MANIFEST_FORMAT );
	assert.deepEqual( printed, JSON.parse( JSON.stringify( RELEASE_MANIFEST ) ) );
});

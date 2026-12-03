/*
===========================================================================

serverGameDataTasks.test.mjs - the release task keeps the archive, local skips it

opensro-ops release.py stages the server.srogz that
`pnpm task build server-game-data` produces, so neither the release
series nor its bundle step may ever pass --archive off. Local consumers
(the check pipelines, the dev doctor) only read the projection
directory, so they run the :local pair, which skips the 80 MB re-zip
(#5029). A wiring change here either way is silent until a release or
a slow local build shows it; the table is asserted instead.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { CHECK_PIPELINES } from "../../tasks/checks.mjs";
import { getTask } from "../../tasks/registry.mjs";

/*
================
archiveOff

Whether a task's args turn the bundle archive off.
================
*/
function archiveOff( name ) {
	const task = getTask( name );
	assert.ok( task, `task ${name} exists` );
	const args = task.run.args ?? [];
	const at = args.indexOf( "--archive" );
	return at !== -1 && args[at + 1] === "off";
}

test("the release-facing game-data tasks always build the archive", () => {
	assert.deepEqual( getTask( "build:server-game-data" ).run.tasks, [ "build:server-game-data:bundle" ] );
	assert.equal( archiveOff( "build:server-game-data:bundle" ), false );
});

test("the local game-data tasks skip the archive, and the check pipelines use them", () => {
	assert.deepEqual( getTask( "build:server-game-data:local" ).run.tasks, [ "build:server-game-data:bundle:local" ] );
	assert.equal( archiveOff( "build:server-game-data:bundle:local" ), true );
	for ( const pipeline of Object.values( CHECK_PIPELINES ) ) {
		for ( const entry of pipeline ) {
			if ( entry.id === "server-game-data" ) {
				assert.equal( entry.task, "build:server-game-data:local" );
			}
		}
	}
});

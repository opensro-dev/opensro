/*
===========================================================================

build.mjs - build tasks

Resource and workspace builds, the server game-data projection (with the
dashboard item catalog that reads it) and the release workspace.

===========================================================================
*/
import { commandTask, seriesTask } from "./define.mjs";

export const BUILD_TASKS = [
	seriesTask( {
		name: "build",
		description: "Build resources, then every workspace package",
		kind: "build",
		ci: true,
		requires: [ "client-extraction" ],
		timeoutClass: "long",
		tasks: [ "assets:build", "workspace:build" ]
	} ),
	commandTask( {
		name: "workspace:build",
		description: "Build every non-root workspace package",
		kind: "internal",
		ci: true,
		requires: [],
		timeoutClass: "long",
		command: "pnpm",
		args: [ "-r", "--filter=!sro-browser-rebuild", "build" ]
	} ),
	seriesTask( {
		name: "build:server-game-data",
		description: "Build the server game-data projection and bundle",
		kind: "build",
		ci: false,
		requires: [ "server-data" ],
		timeoutClass: "long",
		tasks: [ "build:server-game-data:bundle" ]
	} ),
	commandTask( {
		name: "build:server-game-data:bundle",
		description: "Build the server game-data projection and bundle",
		kind: "internal",
		ci: false,
		requires: [ "server-data" ],
		timeoutClass: "long",
		command: "node",
		// The release stages this task's server.srogz (opensro-ops
		// release.py data_commands), so it always builds the archive.
		// Local consumers use build:server-game-data:local instead.
		args: [ "scripts/build/server/buildServerGameDataBundle.mjs" ]
	} ),
	seriesTask( {
		name: "build:server-game-data:local",
		description: "Build the server game-data projection for local use (no release archive)",
		kind: "build",
		ci: false,
		requires: [ "server-data" ],
		timeoutClass: "long",
		tasks: [ "build:server-game-data:bundle:local" ]
	} ),
	commandTask( {
		name: "build:server-game-data:bundle:local",
		description: "Build the server game-data projection and bundle, without the release archive",
		kind: "internal",
		ci: false,
		requires: [ "server-data" ],
		timeoutClass: "long",
		command: "node",
		// Local builds read the projection directory, never its archive:
		// --archive off skips the 80 MB re-zip (and removes a stale one).
		args: [ "scripts/build/server/buildServerGameDataBundle.mjs", "--archive", "off" ]
	} ),
	commandTask( {
		name: "build:catalogue",
		description: "Export the website's game catalogue (items, skills, quests, monsters, NPCs, atlas)",
		kind: "build",
		ci: false,
		requires: [ "server-data", "generated-assets" ],
		timeoutClass: "medium",
		command: "node",
		args: [ "scripts/build/catalogue/buildCatalogue.mjs" ]
	} ),
	commandTask( {
		name: "release",
		description: "Prepare a clean release workspace using the repository release tool",
		kind: "release",
		ci: false,
		requires: [ "release-workspace" ],
		timeoutClass: "long",
		command: "node",
		args: [ "scripts/build/clean_release_workspace.mjs" ]
	} )
];

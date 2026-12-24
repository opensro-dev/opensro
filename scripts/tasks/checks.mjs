/*
===========================================================================

checks.mjs - repository check tasks and pipelines

CHECK_TASKS registers each gate with the task runner. CHECK_PIPELINES orders
them: "source" runs the gates that need no game data (CI and pre-push),
"full" adds the asset build, the focused publishers, the server projection
and every suite that reads them.

===========================================================================
*/

import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkoutStatePath } from "../lib/generatedRoot.mjs";
import { commandTask, pipelineTask, seriesTask } from "./define.mjs";

const repositoryRoot = fileURLToPath( new URL( "../../", import.meta.url ) );

/*
================
tscBuildInfo

Where an incremental tsc check keeps its build info: the checkout's own
cache, relative to the repository the task runs in.
================
*/
function tscBuildInfo( name ) {
	return path.relative( repositoryRoot, checkoutStatePath( repositoryRoot, "tsc", name ) );
}

export const CHECK_TASKS = [
	commandTask( {
		name: "check:loot-catalog",
		description: "Verify generated loot against committed versioned evidence",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "python",
		args: [ "-B", "scripts/build/generate_loot_catalog.py", "--check" ]
	} ),
	commandTask( {
		name: "check:compiled-quests",
		description: "Verify the compiled quest catalog against its committed evidence",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "python",
		args: [ "-B", "scripts/build/generate_compiled_quests.py", "--check" ]
	} ),
	commandTask( {
		name: "check:forgotten-world-quests",
		description: "Verify the Forgotten World quest catalog against its committed evidence",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "python",
		args: [ "-B", "scripts/build/generate_forgotten_world_quests.py", "--check" ]
	} ),
	commandTask( {
		name: "check:pet-design",
		description: "Verify the client's pet design module matches the server's design JSON",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "python",
		args: [ "-B", "scripts/tools/pet_design_export.py", "--check" ]
	} ),
	commandTask( {
		name: "check:client-preparation",
		description:
			"Run the scripts Python suite (the PK2 reader, the client preparation tool and the rest), sharded across processes",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "python",
		// The suite shards by file across processes (python_shard_run.py);
		// the serial discover it ran before measured 176 s of the gate.
		args: [ "-B", "scripts/test/python_shard_run.py" ]
	} ),
	commandTask( {
		name: "check:pipeline-contracts",
		description: "Run the asset pipeline's ordering contracts with stub steps (no game data)",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		// A hung test fails by name in two minutes instead of stalling the
		// job silently until CI kills it (the slowest passes in ~10 s).
		args: [ "--test", "--test-timeout=120000", "scripts/test/pipeline/*.test.mjs" ]
	} ),
	commandTask( {
		name: "check:release",
		description: "Hold the client build to the release declaration (compatibility.json)",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_release.mjs" ]
	} ),
	pipelineTask( {
		name: "check",
		description: "Run the complete concurrent repository check pipeline",
		kind: "check",
		ci: true,
		requires: [ "client-extraction" ],
		timeoutClass: "long",
		pipeline: "full"
	} ),
	pipelineTask( {
		name: "check:source",
		description: "Run the source-only repository policy pipeline",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "long",
		pipeline: "source"
	} ),
	pipelineTask( {
		name: "check:source-portable",
		description: "Run the source pipeline without the Go gate (CI runs that on Linux)",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "long",
		pipeline: "source-portable"
	} ),
	commandTask( {
		name: "check:source-size",
		description: "Enforce source-file size policy",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_source_file_size.mjs" ]
	} ),
	commandTask( {
		name: "check:generated-root",
		description: "Refuse generated-tree paths built outside scripts/lib/generatedRoot.mjs and its twins",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_generated_root.mjs" ]
	} ),
	commandTask( {
		name: "check:python-imports",
		description: "Refuse sys.path edits in the scripts tree's Python: it imports from scripts/",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_python_imports.mjs" ]
	} ),
	commandTask( {
		name: "check:later-table-reads",
		description:
			"Refuse later-client textdata reads outside scripts/content/later_tables.py (an index read as rows drops them)",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_later_table_reads.mjs" ]
	} ),
	commandTask( {
		name: "check:variant-writes",
		description:
			"Refuse importer file writes outside write_atomically (a raw write is read back and copied by the variant runner)",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_variant_writes.mjs" ]
	} ),
	commandTask( {
		name: "check:build-settings",
		description:
			"Refuse a build setting read around build_env.py / buildSettings.mjs (a raw read is heard by no step, so a flip reruns nothing)",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_build_settings.mjs" ]
	} ),
	commandTask( {
		name: "check:build-writes",
		description:
			"Refuse build file writes in place outside the rename writers (a write in place goes through every hard link)",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_build_writes.mjs" ]
	} ),
	commandTask( {
		name: "check:native-images",
		description: "Refuse an archive image published as PNG (it ships as its NTX .texture container)",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_native_images.mjs" ]
	} ),
	commandTask( {
		name: "check:world-space",
		description: "Refuse open-coded * 1920 sector math and raw 0x8000 region-bit tests outside world-space.ts",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_world_space.mjs" ]
	} ),
	commandTask( {
		name: "check:plane-branches",
		description: "Refuse new dungeon region-bit branches outside the server's plane owner (#1646)",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_plane_branches.mjs" ]
	} ),
	commandTask( {
		name: "check:server-citations",
		description: "Refuse new reference-server class and function names in the server's Go (#1701)",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_server_citations.mjs" ]
	} ),
	commandTask( {
		name: "check:doc-links",
		description: "Every relative Markdown link lands; home-page community files link absolutely",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_doc_links.mjs" ]
	} ),
	commandTask( {
		name: "check:doc-commands",
		description: "Every pnpm command a tracked Markdown file names exists",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_doc_commands.mjs" ]
	} ),
	commandTask( {
		name: "check:published-reads",
		description: "Code outside the asset build reads the published tree through scripts/lib/publishedAsset.mjs",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_published_reads.mjs" ]
	} ),
	commandTask( {
		name: "check:game-reads",
		description: "Code reads game files through the game tree, not by joining a game root",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_game_reads.mjs" ]
	} ),
	commandTask( {
		name: "check:source-encoding",
		description: "Enforce UTF-8 without BOM and LF line endings on maintained source",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_source_encoding.mjs" ]
	} ),
	commandTask( {
		name: "check:shared-fixtures",
		description: "Keep the Go server's copies of shared native captures identical to the client's canonical files",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_shared_fixtures.mjs" ]
	} ),
	commandTask( {
		name: "check:data-build-go",
		description:
			"Name every script that runs Go and what keys it: the release's data key reads Go through its exports",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_data_build_go.mjs" ]
	} ),
	commandTask( {
		name: "check:format",
		description: "Enforce dprint (id Software style) formatting outside the shrinking baseline ledger",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_formatting.mjs" ]
	} ),
	commandTask( {
		name: "check:precompressed",
		description: "Validate the precompressed sidecar retirement (no loose sidecar beside its asset)",
		kind: "check",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "medium",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_precompressed_freshness.mjs" ]
	} ),
	commandTask( {
		name: "check:scripts",
		description: "Typecheck the scripts core allowlist",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "long",
		command: "pnpm",
		args: [
			"exec",
			"tsc",
			"--noEmit",
			"-p",
			"scripts/config/tsconfig.scripts.json",
			"--pretty",
			"false",
			"--incremental",
			"--tsBuildInfoFile",
			tscBuildInfo( "scripts.tsbuildinfo" )
		]
	} ),
	commandTask( {
		name: "check:scripts-tests",
		description: "Typecheck the scripts test allowlist",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "long",
		command: "pnpm",
		args: [
			"exec",
			"tsc",
			"--noEmit",
			"-p",
			"scripts/config/tsconfig.scripts.tests.json",
			"--pretty",
			"false",
			"--incremental",
			"--tsBuildInfoFile",
			tscBuildInfo( "scripts-tests.tsbuildinfo" )
		]
	} ),
	commandTask( {
		name: "check:server",
		description: "Run Go server checks",
		kind: "check",
		ci: true,
		requires: [ "go" ],
		timeoutClass: "long",
		command: "node",
		// Skipped when nothing it reads changed since its last pass (run_if_changed.mjs).
		args: [
			"scripts/lib/runMain.mjs",
			"scripts/checks/run_if_changed.mjs",
			// Its inputs are the "server" set (scripts/data/input-sets.json).
			"server",
			"--",
			"node",
			"scripts/checks/check_go_server.mjs"
		]
	} ),
	commandTask( {
		name: "check:server:long",
		description: "Run the Go long-tier tests (evidence sweeps); every release freeze runs it",
		kind: "check",
		ci: false,
		requires: [ "go" ],
		timeoutClass: "long",
		command: "node",
		// Go's test cache keeps unchanged packages free, so it always runs.
		args: [ "scripts/checks/check_go_server.mjs", "--long" ]
	} ),
	commandTask( {
		name: "check:server:changed",
		description: "Run CI's Go server checks on the packages this branch changes (pre-push; no heavy slot)",
		kind: "check",
		ci: false,
		requires: [ "go" ],
		timeoutClass: "long",
		command: "node",
		// Never stamps: a scoped pass is no evidence for the full gate.
		args: [ "scripts/checks/check_go_server.mjs", "--changed" ]
	} ),
	commandTask( {
		name: "typecheck",
		description: "Typecheck every non-root workspace package",
		kind: "check",
		ci: true,
		requires: [],
		timeoutClass: "long",
		command: "pnpm",
		args: [ "-r", "--filter=!sro-browser-rebuild", "typecheck" ]
	} ),
	commandTask( {
		name: "workspace:check",
		description: "Run each non-root workspace package check script",
		kind: "internal",
		ci: true,
		requires: [],
		timeoutClass: "long",
		command: "pnpm",
		args: [ "-r", "--filter=!sro-browser-rebuild", "check" ]
	} )
];

const sourceTasks = [
	"check:release",
	"check:loot-catalog",
	"check:compiled-quests",
	"check:forgotten-world-quests",
	"check:pet-design",
	"check:client-preparation",
	"check:pipeline-contracts",
	"check:source-size",
	"check:source-encoding",
	"check:doc-links",
	"check:doc-commands",
	"check:published-reads",
	"check:game-reads",
	"check:generated-root",
	"check:python-imports",
	"check:later-table-reads",
	"check:variant-writes",
	"check:build-settings",
	"check:build-writes",
	"check:native-images",
	"check:world-space",
	"check:plane-branches",
	"check:server-citations",
	"check:shared-fixtures",
	"check:data-build-go",
	"check:format",
	"check:scripts",
	"check:scripts-tests",
	"typecheck",
	"check:server"
];

export const CHECK_PIPELINES = Object.freeze( {
	// The source gates are independent, so they all start at once; the Go
	// gate is the critical path and the rest finish inside it.
	source: sourceTasks.map( ( task ) => ({
		id: task.replaceAll( ":", "-" ),
		task,
		after: []
	}) ),
	// CI's Windows job: the Go gate runs once, on the faster Linux runner
	// (source-linux.yml), with a GOOS=windows vet for the Windows build.
	"source-portable": sourceTasks.filter( ( task ) => task !== "check:server" ).map( ( task ) => ({
		id: task.replaceAll( ":", "-" ),
		task,
		after: []
	}) ),
	tests: [
		{ id: "build-resources", task: "assets:build:full", after: [] },
		// The full build publishes every family too (families/looseFamilies.mjs),
		// so every reader of the published tree waits for it, never a half-built one.
		{ id: "server-game-data", task: "build:server-game-data:local", after: [ "build-resources" ] },
		{ id: "test-assets", task: "test:assets", after: [ "build-resources" ] },
		{ id: "test-cif", task: "test:cif", after: [ "build-resources" ] },
		{ id: "test-world", task: "test:world", after: [ "build-resources" ] },
		{ id: "test-region", task: "test:region", after: [ "build-resources" ] }
	],
	full: [
		{ id: "release", task: "check:release", after: [] },
		{ id: "loot-catalog", task: "check:loot-catalog", after: [] },
		{ id: "compiled-quests", task: "check:compiled-quests", after: [] },
		{ id: "forgotten-world-quests", task: "check:forgotten-world-quests", after: [] },
		{ id: "pet-design", task: "check:pet-design", after: [] },
		{ id: "client-preparation", task: "check:client-preparation", after: [] },
		{ id: "pipeline-contracts", task: "check:pipeline-contracts", after: [] },
		{ id: "source-size", task: "check:source-size", after: [] },
		{ id: "source-encoding", task: "check:source-encoding", after: [] },
		{ id: "doc-links", task: "check:doc-links", after: [] },
		{ id: "doc-commands", task: "check:doc-commands", after: [] },
		{ id: "published-reads", task: "check:published-reads", after: [] },
		{ id: "game-reads", task: "check:game-reads", after: [] },
		{ id: "generated-root", task: "check:generated-root", after: [] },
		{ id: "python-imports", task: "check:python-imports", after: [] },
		{ id: "later-table-reads", task: "check:later-table-reads", after: [] },
		{ id: "variant-writes", task: "check:variant-writes", after: [] },
		{ id: "build-settings", task: "check:build-settings", after: [] },
		{ id: "build-writes", task: "check:build-writes", after: [] },
		{ id: "native-images", task: "check:native-images", after: [] },
		{ id: "world-space", task: "check:world-space", after: [] },
		{ id: "plane-branches", task: "check:plane-branches", after: [] },
		{ id: "server-citations", task: "check:server-citations", after: [] },
		{ id: "shared-fixtures", task: "check:shared-fixtures", after: [] },
		{ id: "data-build-go", task: "check:data-build-go", after: [] },
		{ id: "format", task: "check:format", after: [] },
		{ id: "typecheck-scripts", task: "check:scripts", after: [] },
		{ id: "typecheck-scripts-tests", task: "check:scripts-tests", after: [] },
		{ id: "build-resources", task: "assets:build:full", after: [] },
		// The full build publishes every family too (families/looseFamilies.mjs),
		// so every reader of the published tree waits for it, never a half-built one.
		{ id: "server-game-data", task: "build:server-game-data:local", after: [ "build-resources" ] },
		// The Go tests and the package checks read the server projection.
		{ id: "server", task: "check:server", after: [ "server-game-data" ] },
		{ id: "typecheck-packages", task: "workspace:check", after: [ "server-game-data" ] },
		{ id: "test-assets", task: "test:assets", after: [ "build-resources" ] },
		{ id: "asset-pack-integrity", task: "assets:check:integrity", after: [ "build-resources" ] },
		// The two asset checks that were registered but ran in no pipeline:
		// precompressed sidecar freshness and the served-size ceiling.
		{ id: "precompressed", task: "check:precompressed", after: [ "build-resources" ] },
		{ id: "served-size", task: "assets:check:served", after: [ "build-resources" ] },
		// Measured once everything that writes the generated tree and its
		// build state has run, so a new copy or cache is seen (#5005).
		{
			id: "build-footprint",
			task: "assets:check:footprint",
			after: [ "build-resources", "server-game-data", "test-assets" ]
		},
		{ id: "test-cif", task: "test:cif", after: [ "build-resources" ] },
		{ id: "test-world", task: "test:world", after: [ "build-resources" ] },
		{ id: "test-region", task: "test:region", after: [ "build-resources" ] }
	]
} );

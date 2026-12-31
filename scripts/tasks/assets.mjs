/*
===========================================================================

assets.mjs - asset pipeline tasks

`pnpm assets <verb> [<family>]`: prepare and check a client
(prepare, doctor), build (build, build full, build world-outdoor), publish
and refresh pack families, and the maintenance tools. A
first build is `assets prepare`, `assets doctor`, then `assets build full`.

===========================================================================
*/
import { commandTask, seriesTask } from "./define.mjs";

// The outdoor world pass's heap ceiling. With every kept path detached from
// its region's text (detachedString, #3422) the full forced pass peaks at
// 510 MB resident with 2 jobs and 533 MB with the default 15 on 16 cores: a
// region builder holds little past its own bundle, so the heap barely grows
// with the jobs. It once held every bundle's text and needed 8 GB. The
// ceiling keeps the build inside a 4 GB machine's budget.
const OUTDOOR_WORLD_HEAP_MB = 1024;

/*
================
familyTask

Re-publish one pack family into an existing generated tree.
================
*/
/**
 * @param {"refresh"|"publish"} kind @param {string} family @param {string[]} args @param {string} description
 */
function familyTask( kind, family, args, description ) {
	return commandTask( {
		name: `assets:${kind}:${family}`,
		description,
		kind: "assets",
		ci: false,
		requires: [ "client-extraction", "generated-assets" ],
		timeoutClass: "long",
		command: "node",
		args
	} );
}

// The rows of scripts/build/families/looseFamilies.mjs, run by
// scripts/build/assetCommands.mjs family (assetFamilyTasks.test.mjs keeps the lists equal).
export const REFRESH_FAMILIES = [
	"character-info",
	"effect",
	"entity-bsr",
	"footprint",
	"fortress-map",
	"guide",
	"item-mall",
	"native-audio",
	"native-window",
	"overlay",
	"pet-loot",
	"quick-status",
	"quickslot",
	"restriction-text",
	"return-scroll",
	"slot-effect",
	"unique-nests",
	"world-map-markers"
];

// The publish rows of the same table (kind: "publish"), run by the same runner.
// Monster material variants are published by the full build (group game-models).
export const PUBLISH_FAMILIES = [
	"hunting-portraits",
	"dungeon-worlds",
	"flares",
	"minimap-coverage",
	"skill-ui",
	"star-rng",
	"weather-assets"
];

export const ASSET_TASKS = [
	...REFRESH_FAMILIES.map( ( family ) =>
		familyTask(
			"refresh",
			family,
			[ "scripts/build/assetCommands.mjs", "family", family ],
			`Refresh ${family} asset packs`
		)
	),
	...PUBLISH_FAMILIES.map( ( family ) =>
		familyTask(
			"publish",
			family,
			[ "scripts/build/assetCommands.mjs", "family", family ],
			`Publish ${family} assets outside the full build`
		)
	),
	commandTask( {
		name: "assets:refresh:delivery",
		description: "Regenerate the web manifest and stale precompressed sidecars from the installed packs",
		kind: "assets",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "medium",
		command: "node",
		args: [ "scripts/build/assetCommands.mjs", "delivery" ]
	} ),
	commandTask( {
		name: "assets:refresh:files",
		description: "Repack the named published files into the groups that hold them (no full repack)",
		kind: "assets",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "medium",
		command: "node",
		args: [ "scripts/build/assetCommands.mjs", "files" ]
	} ),
	commandTask( {
		name: "assets:step",
		description: "Run one producer of the full build by its RESOURCE_BUILD_STEPS name",
		kind: "assets",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "medium",
		command: "node",
		args: [ "scripts/build/assetCommands.mjs", "step" ]
	} ),
	commandTask( {
		name: "assets:repack",
		description: "Rebuild every asset pack from the published loose tree",
		kind: "assets",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "long",
		command: "node",
		args: [ "scripts/build/assetCommands.mjs", "repack" ]
	} ),
	commandTask( {
		name: "assets:prepare",
		description: "Convert your v1.150 client's music (Music.pk2 OGG) to MP3 for the build",
		kind: "assets",
		ci: false,
		requires: [ "client-install" ],
		timeoutClass: "long",
		command: "python",
		args: [ "-B", "scripts/core/prepare_client_music.py" ]
	} ),
	commandTask( {
		name: "assets:doctor",
		description: "Check the game root, the extraction and the build tools before building",
		kind: "assets",
		ci: false,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/build/assets_doctor.mjs" ]
	} ),
	commandTask( {
		name: "assets:build",
		description: "Build the browser projection of SRO resources",
		kind: "assets",
		ci: true,
		requires: [ "client-extraction" ],
		timeoutClass: "long",
		command: "node",
		args: [ "scripts/build/build_sro_resources.mjs" ]
	} ),
	commandTask( {
		name: "assets:refresh:fonts",
		description: "Refresh native font asset packs",
		kind: "assets",
		ci: false,
		requires: [ "client-extraction" ],
		timeoutClass: "long",
		command: "node",
		args: [ "scripts/build/assetCommands.mjs", "fonts" ]
	} ),
	commandTask( {
		name: "assets:refresh:title-crowd",
		description: "Refresh title-crowd VAT and reconcile startup game-data asset packs",
		kind: "assets",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "long",
		command: "node",
		args: [ "scripts/build/assetCommands.mjs", "title-crowd" ]
	} ),
	commandTask( {
		name: "assets:build:world-outdoor",
		description: "Build outdoor world resources",
		kind: "assets",
		ci: false,
		requires: [ "client-extraction" ],
		timeoutClass: "long",
		command: "node",
		args: [ `--max-old-space-size=${OUTDOOR_WORLD_HEAP_MB}`, "scripts/build/build_outdoor_world_resources.mjs" ]
	} ),
	seriesTask( {
		name: "assets:build:full",
		description: "Build the complete browser resource projection, including every outdoor region",
		kind: "assets",
		ci: true,
		requires: [ "client-extraction" ],
		timeoutClass: "long",
		tasks: [ "assets:build:world-outdoor", "assets:build" ]
	} ),
	commandTask( {
		name: "assets:refresh:outdoor",
		description: "Refresh outdoor world asset packs",
		kind: "assets",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "long",
		command: "node",
		args: [ "scripts/build/assetCommands.mjs", "outdoor" ]
	} ),
	commandTask( {
		name: "assets:refresh:world-map",
		description: "Refresh world-map asset packs",
		kind: "assets",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "long",
		command: "node",
		args: [ "scripts/build/assetCommands.mjs", "world-map" ]
	} ),
	commandTask( {
		name: "assets:gc",
		description: "Soft-archive asset-pack outputs the published index no longer uses (--apply)",
		kind: "assets",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/build/assetCommands.mjs", "gc" ]
	} ),
	commandTask( {
		name: "assets:ledger",
		description: "Report packed assets no build owner claims (read-only; see docs/architecture/ASSET_DELIVERY.md)",
		kind: "assets",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/build/assetCommands.mjs", "ledger" ]
	} ),
	commandTask( {
		name: "assets:lock",
		description: "Show the generated-asset rebuild lock owner",
		kind: "assets",
		ci: false,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/rebuildLock.mjs", "--status", "--name", "generated-assets" ]
	} ),
	commandTask( {
		name: "assets:optimize:cif-layouts",
		description: "Compress generated CIF layout data",
		kind: "assets",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "medium",
		command: "node",
		args: [ "scripts/build/cifLayoutCompression.mjs" ]
	} ),
	commandTask( {
		name: "assets:optimize:json",
		description: "Compress generated JSON assets",
		kind: "assets",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "medium",
		command: "node",
		args: [ "scripts/build/jsonAssetCompression.mjs" ]
	} ),
	commandTask( {
		name: "assets:check:served",
		description: "Measure the served packs against the 80%-of-PK2 ceiling",
		kind: "check",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/checks/check_served_size.mjs" ]
	} ),
	commandTask( {
		name: "assets:observe:served",
		description: "Measure what a browser downloads from a running client before login",
		kind: "check",
		ci: false,
		requires: [],
		timeoutClass: "medium",
		command: "node",
		args: [ "scripts/checks/observe_served_transfer.mjs" ]
	} ),
	commandTask( {
		name: "assets:check:footprint",
		description: "What the generated tree and build state keep beside the packs may not grow (#5005)",
		kind: "check",
		ci: false,
		requires: [ "generated-assets" ],
		timeoutClass: "medium",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/checks/check_build_footprint.mjs" ]
	} ),
	commandTask( {
		name: "assets:check:integrity",
		description: "Validate generated asset-pack manifests and artifacts",
		kind: "check",
		ci: true,
		requires: [ "generated-assets" ],
		timeoutClass: "medium",
		command: "node",
		args: [ "scripts/checks/check_asset_pack_integrity.mjs" ]
	} )
];

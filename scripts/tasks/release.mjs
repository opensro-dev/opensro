/*
===========================================================================

release.mjs - what the release tooling reads of the game checkout

The ops repository builds releases from game commits, frozen or current.
It used to hold every game path it touches as its own constant, so moving
a game script broke the release of every later commit. The game now names
those paths here, and ops asks for them by task:

  node <package.json scripts.task> release:manifest       the JSON below
  node <package.json scripts.task> release:extracted-root  one path line

Ops still runs each script itself (its interpreter, `-B`, its env probe
around the import, its code-closure key), only from the path the manifest
gives. A checkout without these tasks predates the contract, and ops
falls back to its old constants for it. A path here moves in the same
change as its file; release.test.mjs refuses a manifest path that is not
in the checkout.

===========================================================================
*/

import { commandTask } from "./define.mjs";

export const RELEASE_MANIFEST_FORMAT = "sro-release-manifest";
export const RELEASE_MANIFEST_VERSION = 1;

/*
================
RELEASE_MANIFEST

Repository-relative, forward slashes. `paths` are files ops reads or runs;
`inputs` are the git pathspecs whose change supersedes a component's
tested candidate (ops plan.py require_current). The variant's tools are
named by package, so a new importer is an input the day it lands; the old
name patterns (alexandria_*, cap110_*, import_vsro_*) missed every other
importer the variant runs. Two of ops' old client inputs matched nothing
and are gone: .npmrc was never tracked here, and apps/server/ops/release
left the tree in #2492.

`pythonPath` is the folder a Python run puts first on PYTHONPATH: the
scripts tree imports by package from there (#5038), so a script run by
its path (python scripts/vsro/import_vsro_alexandria.py) finds its
packages only with it set.
================
*/
export const RELEASE_MANIFEST = Object.freeze( {
	format: RELEASE_MANIFEST_FORMAT,
	version: RELEASE_MANIFEST_VERSION,
	pythonPath: "scripts",
	paths: Object.freeze( {
		variantImport: "scripts/vsro/import_vsro_alexandria.py",
		variantBuild: "scripts/variant/build_alexandria_variant.py",
		archivePins: "scripts/data/vsro_archive_pins.json",
		codeStamp: "scripts/build/shared/codeStamp.mjs",
		pinIdentities: "scripts/core/pin_published_identities.py",
		publishedIdentities: "scripts/data/published-identities.json",
		inputSets: "scripts/data/input-sets.json",
		serverGameDataBundle: "scripts/build/server/buildServerGameDataBundle.mjs"
	} ),
	inputs: Object.freeze( {
		client: Object.freeze( [
			"apps/client-next",
			"scripts/build",
			"scripts/lib",
			"package.json",
			"pnpm-lock.yaml",
			"pnpm-workspace.yaml",
			"scripts/core",
			"scripts/variant",
			"scripts/vsro",
			"scripts/cap110",
			"scripts/content",
			"scripts/avatars",
			"scripts/data"
		] ),
		server: Object.freeze( [ "apps/server" ] )
	} )
} );

// sro_paths is the one owner of the game root and its overlay folder's
// name; a warning it raises goes to stderr, so stdout carries the path
// alone. The overlay is the extraction the release tooling reads until
// it retires (#5300); no build step reads game paths under it any more
// (#5204 lane G took the root constant away).
const EXTRACTED_ROOT_QUERY =
	"from core.sro_paths import EXTRACTED_FOLDER, GAME_ROOT; print(GAME_ROOT / EXTRACTED_FOLDER)";

export const RELEASE_TASKS = [
	commandTask( {
		name: "release:manifest",
		description: "Print the game paths and release inputs the release tooling reads, as JSON",
		kind: "release",
		ci: false,
		requires: [],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/lib/runMain.mjs", "scripts/tasks/release.mjs" ]
	} ),
	commandTask( {
		name: "release:extracted-root",
		description:
			"Print the game root's overlay folder, extracted/ (sro_paths GAME_ROOT / EXTRACTED_FOLDER), as one line",
		kind: "release",
		ci: false,
		requires: [],
		timeoutClass: "short",
		command: "python",
		args: [ "-B", "-c", EXTRACTED_ROOT_QUERY ]
	} )
];

/*
================
main

Prints the manifest, alone on stdout (release:manifest).
================
*/
export function main() {
	process.stdout.write( JSON.stringify( RELEASE_MANIFEST, null, "\t" ) + "\n" );
}

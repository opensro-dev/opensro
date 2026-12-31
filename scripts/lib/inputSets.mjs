/*
===========================================================================

inputSets.mjs - the named lists of what a gate or build step reads

scripts/data/input-sets.json names each set once: the client check's inputs,
the Go server gate's inputs. run_if_changed.mjs fingerprints a set to skip
a gate whose inputs did not change, and the release graph (opensro-ops
release_data.py) keys its steps on the same sets read from the freeze, so
a release reruns only the steps whose inputs moved, and CI runs a pull
request's client and server jobs only when a changed file is in their set
(changed_gates.mjs). A path is a git pathspec: a file or directory of the
checkout, or git's own exclusion (`:(exclude,glob)` magic, as the data set
uses for Go test files), which every reader hands to git unchanged so git
alone decides what matches.
`@cmd,arg` is a command whose output counts (a toolchain version); `!path`
is a git-ignored file that still counts (a generated manifest).

The "data" set is what the release's data steps read (opensro-ops #598):
the variant import and root, the asset build and the server data bundle.
It is the build's code minus test sources, so a change to tests alone
reruns none of them. Test folders are not excluded whole: a build imports
from them (buildCatalogue.mjs loads tests/helpers/native-source-loader.mjs).
The server's Go sources are out of it too: the data build reads that code
only through what serverDataKey.mjs keys (the sro-evidence exports' bytes
and the shard registry), so a Go change that moves no exported byte is a
server-only release (opensro-ops #597). The release runs that command in
the checkout at the freeze, under the data steps' env.
Only the final, revision-keyed variant-server step reads the archive and
projection helpers. Keep those exact files out of the upstream key. Never
exclude server/ as a directory. Fortress art reads structureZones.mjs.

===========================================================================
*/

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const INPUT_SETS_FORMAT = "opensro-input-sets-v1";
export const INPUT_SETS_PATH = path.resolve(
	path.dirname( fileURLToPath( import.meta.url ) ),
	"..",
	"data",
	"input-sets.json"
);

/*
================
inputSet

The inputs of one named set. An unknown name or a file in another format
is refused: a gate fingerprinting nothing would always be "up to date".
================
*/
export function inputSet( name, file = INPUT_SETS_PATH ) {
	const document = JSON.parse( readFileSync( file, "utf8" ) );
	if ( document.format !== INPUT_SETS_FORMAT ) {
		throw new Error( `${file} is not a ${INPUT_SETS_FORMAT} document` );
	}
	const inputs = document.sets?.[name];
	if ( !Array.isArray( inputs ) || inputs.length === 0 ) {
		throw new Error( `${file} names no input set "${name}"` );
	}
	return inputs;
}

/*
================
inputSetTouched

Whether any changed file (repository-relative, forward slashes) is one of
the set's paths or lies under one. Commands (@) have no file, and an
ignored input (!) is never in a diff, so neither matches. A pathspec with
magic (:) is not matched here: an exclusion then still counts as touched,
which runs a job more often, never less.
================
*/
export function inputSetTouched( inputs, changedFiles ) {
	const paths = inputs.filter( ( input ) => !/^[@!:]/.test( input ) );
	return changedFiles.some( ( file ) => paths.some( ( input ) => file === input || file.startsWith( `${input}/` ) ) );
}

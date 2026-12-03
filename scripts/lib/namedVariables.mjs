/*
===========================================================================

namedVariables.mjs - the SRO_* variables checked-in code can read

A cache key that hashes the SRO_* environment hashes only the variables
some checked-in file spells. A variable no code names cannot change what a
build or a test produces, and hashing every SRO_* variable let each new
operator-machine variable (the workflow home, the dev-environment folder,
none of them read here) start a cold key: the client test cache held 21
key files, 413 MB, six of them a full record set under a key that differed
only in such a variable (#5038).

The names come from one git grep over the tracked and untracked,
not-ignored files, Markdown left out (prose is not code). Outside a git
checkout there is no list, and callers keep every SRO_* variable: a
cold key, never a wrong reuse. scripts/core/named_variables.py is the Python
twin for the variant stamp; both run the same command.

===========================================================================
*/
import { spawnSync } from "node:child_process";

// Every literal SRO_* name; a name built at run time ("SRO_" + x) does not
// exist in this tree (the prefix filters are the cache keys themselves).
const NAME_PATTERN = "SRO_[A-Z0-9_]+";
const GREP_ARGS = [ "grep", "-h", "-o", "-w", "-I", "-E", "--untracked", NAME_PATTERN, "--", ":!*.md" ];
// git grep exits 1 when nothing matches: an empty list, not a failure.
const GREP_NO_MATCH = 1;
const GREP_MAX_BUFFER = 64 << 20;

const memo = new Map();

/*
================
namedVariables

The set of SRO_* names spelled in the checkout at repoRoot, or null when
it is not a git checkout. One grep per process and root.
================
*/
export function namedVariables( repoRoot ) {
	if ( memo.has( repoRoot ) ) return memo.get( repoRoot );
	const run = spawnSync( "git", GREP_ARGS, { cwd: repoRoot, encoding: "utf8", maxBuffer: GREP_MAX_BUFFER } );
	let names = null;
	if ( run.status === 0 ) names = new Set( run.stdout.split( /\r?\n/ ).filter( Boolean ) );
	else if ( run.status === GREP_NO_MATCH ) names = new Set();
	memo.set( repoRoot, names );
	return names;
}

/*
================
isNamedVariable

Whether a key may enter a cache key: named in the checkout, or no list
exists to say otherwise.
================
*/
export function isNamedVariable( repoRoot, name ) {
	const names = namedVariables( repoRoot );
	return names === null || names.has( name );
}

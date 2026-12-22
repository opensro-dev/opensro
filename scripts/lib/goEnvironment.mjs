/*
===========================================================================

goEnvironment.mjs - every checkout shares one Go build cache

Go keys a compiled package by the folder it was compiled in: the object
file's debug info names that folder, so the folder joins the cache key.
Agents work in one git worktree per task, so every tree compiled the whole
server again into the machine's one build cache, and Go drops an entry only
after five days unused. Measured 2026-11-10 on a workstation with four
agents: 39.8 GB of cache after twelve working hours, 184 copies of one
80 MB package archive among them.

With -trimpath the object file names the package's import path instead,
and the key is the import path and the contents of its files. A tree at a
commit another tree already built compiles nothing; a branch compiles only
the packages it changed and the ones that import them.

Every script that starts the Go toolchain builds its environment here.
Commands typed by hand get the same flag from the workstation
(`go env -w GOFLAGS=-trimpath`, docs/agents/windows-tooling.md). A hand
build without it still works; it only fills the cache a second time.

Where the caches live is also the workstation's, never this process's:
`go env -w GOCACHE=... GOTMPDIR=... GOMODCACHE=...` keeps it in the go
env file, beside GOFLAGS. A script inherits its parent's snapshot of the
variables instead, and a long-running parent (an editor or agent host
started before the workstation was set up) hands down a retired drive -
or nothing, which sends Go to the small system drive's default cache.
Measured 2026-12-07: with a stale variable the script's builds refilled
the retired cache and left the shared one untouched; with no variable
they used the shared one. So the environment built here drops the three
location variables and lets the child read the workstation's own file.
This repo names no drive: each workstation (and CI runner) keeps its own
pin, and a caller that needs an isolated cache sets the variable on the
command it spawns, after this, as the tests do.

The price is that a compiled file no longer knows where its source is:
runtime.Caller returns "opensro.online/server/internal/..." paths, so a
test finds its files from the working directory (the package's folder
under `go test`) or config.FindModuleRoot, never from runtime.Caller.

===========================================================================
*/
import { spawnSync } from "node:child_process";
import path from "node:path";

const TRIMPATH_FLAG = "-trimpath";
// Any spelling of the flag, set or cleared: the caller chose.
const TRIMPATH_ENTRY = /(^|\s)--?trimpath(=\S*)?(?=\s|$)/;
const GOFLAGS = "GOFLAGS";
const FORMATTER = process.platform === "win32" ? "gofmt.exe" : "gofmt";
// Where Go puts its work: the workstation's go env file owns these, so
// no inherited value is passed on (see the header). Names are matched
// upper-case because Windows environment names are case-insensitive.
const LOCATION_VARIABLES = new Set( [ "GOCACHE", "GOTMPDIR", "GOMODCACHE" ] );

/*
================
sharedCacheFlags

A GOFLAGS value with -trimpath added. The caller's own entries are kept as
they were written (Go allows quoted values, so the string is never split
and rejoined), and a caller that already set the flag either way keeps
its choice.
================
*/
export function sharedCacheFlags( current ) {
	const flags = (current ?? "").trim();
	if ( TRIMPATH_ENTRY.test( flags ) ) return flags;
	return flags.length > 0 ? `${flags} ${TRIMPATH_FLAG}` : TRIMPATH_FLAG;
}

/*
================
effectiveGoFlags

The GOFLAGS the go command would use under env: the variable, or else the
value kept by `go env -w`. Setting the variable hides the kept value, so
the flag must be added to whichever one is in force. Empty when go cannot
be started; the command that follows reports that itself.
================
*/
export function effectiveGoFlags( env = process.env ) {
	const result = spawnSync( "go", [ "env", GOFLAGS ], { windowsHide: true, env, encoding: "utf8" } );
	return result.status === 0 ? result.stdout.trim() : "";
}

/*
================
moduleToolchain

The go launcher can select a newer SDK for a module. Its sibling gofmt
cannot. Use the selected SDK for both the check and its version stamp.
================
*/
export function moduleToolchain( output ) {
	const { GOVERSION, GOOS, GOARCH, GOROOT } = JSON.parse( output );
	if ( !GOVERSION || !GOOS || !GOARCH || !GOROOT || !path.isAbsolute( GOROOT ) ) {
		throw new Error( "go env did not identify the module toolchain" );
	}
	return {
		version: `go version ${GOVERSION} ${GOOS}/${GOARCH}`,
		formatter: path.join( GOROOT, "bin", FORMATTER )
	};
}

/*
================
sharedCacheEnvironment

env for every go command a script starts: GOFLAGS carrying -trimpath, and
no cache-location variables, so the child reads the paths the workstation
kept with `go env -w` instead of this process's inherited snapshot. A
caller that needs an isolated cache sets the variable on its own spawn,
after this. readFlags is a parameter so the decision is tested without
the toolchain.
================
*/
export function sharedCacheEnvironment( env = process.env, readFlags = effectiveGoFlags ) {
	const out = { ...env };
	for ( const name of Object.keys( out ) ) {
		if ( LOCATION_VARIABLES.has( name.toUpperCase() ) ) delete out[name];
	}
	// Windows environment names are case-insensitive: replace the name the
	// caller used instead of adding a second spelling beside it.
	const key = Object.keys( out ).find( ( name ) => name.toUpperCase() === GOFLAGS ) ?? GOFLAGS;
	// A copy for the reader: assigning below must not rewrite what it saw.
	out[key] = sharedCacheFlags( readFlags( { ...out } ) );
	return out;
}

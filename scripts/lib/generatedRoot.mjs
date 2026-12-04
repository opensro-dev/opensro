/*
===========================================================================

generatedRoot.mjs - where the built asset tree lives

Every build product outside the Go module (client-public, the intermediate
images, the observatory catalog) lives under one generated root: the MAIN
checkout's .generated. A linked git worktree names the main checkout in its
.git file, so an agent worktree reads (and builds into) the one shared tree
with no junction, no copy and no environment. SRO_GENERATED_ROOT, an
absolute directory, overrides it.

Readers and writers resolve through here and nowhere else (the
check:generated-root gate enforces it), so moving or sharing the tree is
one environment variable. A build run with the variable set writes into
the shared tree, which is the canonical tree, not a private copy.

The build's reuse caches (the file hash cache, the lane memo, the gzip and
minify caches) describe this tree, not the checkout that last built it, so
they live beside it: the generated root's sibling .state, where the
generated-assets lock already lives (rebuildLock.mjs). A fresh release
worktree then finds the caches the last build left instead of starting
cold (owner 2026-11-16: "why we always build from beginning?").

A fresh generated root still starts cold: a release stages each freeze
in its own variant root (build_alexandria_variant.py), whose .state is
empty, so r194 regenerated every character mip r193 had made (774 s).
The caches whose entries are named by their content (the action store,
the character mips, the pack member gzips, the texture variants) are
right for any tree, so SRO_SHARED_CACHE_ROOT, an absolute directory,
moves them to one folder every tree that sets it shares
(sharedCachePath). Unset, they stay in the tree's own .state or
intermediate folder. Caches keyed by a path and its mtime (the file hash
caches, the ledgers' hash caches, the lane memo) describe one tree and
stay beside it.

The server's game-data projection is a separate, module-local tree with
its own override (SRO_SERVER_GAME_DATA_ROOT, apps/server/AGENTS.md).

===========================================================================
*/
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stateRootOf, statePath } from "./stateLayout.mjs";

export { migrateStateRoot, STATE_ENTRIES, STATE_ROLES, stateRootOf, statePath } from "./stateLayout.mjs";

export const GENERATED_ROOT_ENV = "SRO_GENERATED_ROOT";

const repositoryRoot = fileURLToPath( new URL( "../../", import.meta.url ) );

/*
================
resolveMainCheckout

The main checkout: checkout itself, or the one a linked worktree's .git file
names ("gitdir: <main>/.git/worktrees/<name>"; a main checkout's .git is a
directory). The Python twin is scripts/core/sro_paths.py, the Go one
config.MainCheckoutRoot.
================
*/
export function resolveMainCheckout( checkout ) {
	const dotGit = path.join( checkout, ".git" );
	if ( !fs.existsSync( dotGit ) || !fs.statSync( dotGit ).isFile() ) return path.resolve( checkout );
	const match = /^gitdir:\s*(.+)$/m.exec( fs.readFileSync( dotGit, "utf8" ) );
	if ( !match ) throw new Error( `Unreadable worktree link ${dotGit}` );
	const worktreeGitDir = path.resolve( checkout, match[1].trim() );
	return path.resolve( worktreeGitDir, "..", "..", ".." );
}

export const MAIN_CHECKOUT_ROOT = resolveMainCheckout( repositoryRoot );

// The trees a worktree must never hold itself: the main checkout owns them.
// Each is exempt only while its own override names another tree explicitly.
const MAIN_CHECKOUT_TREES = [
	{ tree: ".generated", override: GENERATED_ROOT_ENV },
	{ tree: path.join( "apps", "server", ".generated" ), override: "SRO_SERVER_GAME_DATA_ROOT" }
];

/*
================
worktreeCopies

The generated trees a linked worktree holds of its own - a copy, a symlink
or a junction, broken or not. The main checkout's trees are the only ones
every tool reads and builds, so a second one is at best wasted disk and at
worst a stale tree some tool or person reaches through a relative path.
Empty for the main checkout. sro_paths.py and config.WorktreeCopies hold
the same rule.
================
*/
export function worktreeCopies( checkout = repositoryRoot, mainCheckout = MAIN_CHECKOUT_ROOT, env = process.env ) {
	if ( path.resolve( checkout ) === path.resolve( mainCheckout ) ) return [];
	return MAIN_CHECKOUT_TREES.filter( ( { override } ) => !env[override] ).map( ( { tree } ) =>
		path.join( checkout, tree )
	).filter( tree => {
		try {
			fs.lstatSync( tree );
			return true;
		} catch {
			return false;
		}
	} );
}

const copies = worktreeCopies();
if ( copies.length > 0 ) {
	throw Error(
		`This worktree holds its own generated tree: ${copies.join( ", " )}. Every tool reads and builds the ` +
			`main checkout's (${MAIN_CHECKOUT_ROOT}); move these aside into temp/ (or delete them; unlink a ` +
			"symlink or junction, never delete through it) and rerun."
	);
}

/*
================
resolveGeneratedRoot

The override when set (it must be absolute: a relative one would follow
whichever directory a tool happened to start in), else the main checkout's.
================
*/
export function resolveGeneratedRoot( env = process.env, mainCheckout = MAIN_CHECKOUT_ROOT ) {
	const override = env[GENERATED_ROOT_ENV];
	if ( override ) {
		if ( !path.isAbsolute( override ) ) {
			throw Error( GENERATED_ROOT_ENV + " must be an absolute path, not " + JSON.stringify( override ) );
		}
		return path.resolve( override );
	}
	return path.join( mainCheckout, ".generated" );
}

export const GENERATED_ROOT = resolveGeneratedRoot();
export const CLIENT_PUBLIC_ROOT = path.join( GENERATED_ROOT, "client-public" );
export const INTERMEDIATE_ROOT = path.join( GENERATED_ROOT, "intermediate" );

/*
================
generatedPath

A path inside the generated root.
================
*/
export function generatedPath( ...parts ) {
	return path.join( GENERATED_ROOT, ...parts );
}

/*
================
resolveBuildStateRoot

The build state beside a generated root: its sibling .state. The main
checkout's tree gives the hub's .state; a release staging's variant tree
(SRO_GENERATED_ROOT=<variant>/.generated) gives <variant>/.state, where its
generated-assets lock already lives.
================
*/
export function resolveBuildStateRoot( generatedRoot = GENERATED_ROOT ) {
	return stateRootOf( path.dirname( generatedRoot ) );
}

export const BUILD_STATE_ROOT = resolveBuildStateRoot();

export const SHARED_CACHE_ROOT_ENV = "SRO_SHARED_CACHE_ROOT";

/*
================
resolveSharedCacheRoot

The folder the content-named caches share across trees, or null when
SRO_SHARED_CACHE_ROOT is unset. Like the generated root, it must be
absolute.
================
*/
export function resolveSharedCacheRoot( env = process.env ) {
	const override = env[SHARED_CACHE_ROOT_ENV];
	if ( !override ) return null;
	if ( !path.isAbsolute( override ) ) {
		throw Error( SHARED_CACHE_ROOT_ENV + " must be an absolute path, not " + JSON.stringify( override ) );
	}
	return path.resolve( override );
}

export const SHARED_CACHE_ROOT = resolveSharedCacheRoot();
export const RUN_TEMP_ROOT_ENV = "SRO_RUN_TEMP_ROOT";

/*
================
resolveRunTempRoot

The folder that holds one temp folder per run (runTemp.mjs), or null when
SRO_RUN_TEMP_ROOT is unset and the system temp serves. A workstation whose
system temp sits outside the project (the operator PC's D:\Temp, owner
2026-12-04) points it inside. It must be absolute and outside every
checkout: the build spells and keys a path inside a checkout as the
checkout's own, so a test's "outside" scratch file there stops being
outside (#5554's first head failed CI exactly so).
================
*/
export function resolveRunTempRoot( env = process.env, checkouts = [ repositoryRoot, MAIN_CHECKOUT_ROOT ] ) {
	const override = env[RUN_TEMP_ROOT_ENV];
	if ( !override ) return null;
	if ( !path.isAbsolute( override ) ) {
		throw Error( RUN_TEMP_ROOT_ENV + " must be an absolute path, not " + JSON.stringify( override ) );
	}
	const root = foldedPath( override );
	for ( const checkout of checkouts ) {
		const folded = foldedPath( checkout );
		if ( root === folded || root.startsWith( folded + path.sep ) ) {
			throw Error( RUN_TEMP_ROOT_ENV + " must lie outside every checkout, not in " + checkout );
		}
	}
	return path.resolve( override );
}
// The content caches named so far (sharedCachePath), as folded roots.
const contentCacheRoots = new Set();
// process.platform where two spellings name one folder.
const WINDOWS = "win32";

/*
================
sharedCachePath

Where a content-named cache lives: name under the shared cache root when
one is set, else treeLocal, the cache's place beside this tree. Only a
cache whose entries are named by the content they hold (a digest of every
input) may come here: two trees then read the same answer for the same
key.
================
*/
export function sharedCachePath( name, treeLocal, sharedRoot = SHARED_CACHE_ROOT ) {
	const root = sharedRoot ? path.join( sharedRoot, name ) : treeLocal;
	contentCacheRoots.add( foldedPath( root ) );
	return root;
}

/*
================
insideContentCache

Whether file lies in a content cache this process has named
(sharedCachePath). A build step's read tracker asks (build/graph/
reads.mjs): what such a cache holds is decided by the key it is named
by, and the step derived that key from its real inputs, so the cache's
own files tell the step nothing more. Recorded as inputs they tied a
lane's record to where the cache sits and to its pruning: 12,649 of two
lanes' recorded reads were action store objects by absolute path
(2026-12-02), so moving the store out of a staging, or pruning an
object by age, would have run both lanes again (#5087).
================
*/
export function insideContentCache( file ) {
	const folded = foldedPath( file );
	for ( const root of contentCacheRoots ) {
		if ( folded === root || folded.startsWith( root + path.sep ) ) return true;
	}
	return false;
}

/*
================
foldedPath

An absolute path as two spellings of one folder compare equal: lower
case on Windows.
================
*/
function foldedPath( file ) {
	const resolved = path.resolve( file );
	return process.platform === WINDOWS ? resolved.toLowerCase() : resolved;
}

/*
================
buildStatePath

A path inside the build state beside the generated root: the reuse caches
that describe this tree. The first part names a state-layout.json entry,
which places it in its role folder (stateLayout.mjs). sro_paths.py
build_state_path is the Python twin.
================
*/
export function buildStatePath( name, ...rest ) {
	return statePath( BUILD_STATE_ROOT, name, ...rest );
}

/*
================
checkoutStatePath

An entry of one checkout's own .state (its locks, its gate logs), not the
build state beside the generated tree.
================
*/
export function checkoutStatePath( checkout, name, ...rest ) {
	return statePath( stateRootOf( checkout ), name, ...rest );
}

/*
================
mainStatePath

An entry of the main checkout's .state, which every worktree shares (the
check stamps, the client caches, revtool's data).
================
*/
export function mainStatePath( checkout, name, ...rest ) {
	return checkoutStatePath( resolveMainCheckout( checkout ), name, ...rest );
}

/*
================
clientPublicPath

A path inside the published client tree (client-public).
================
*/
export function clientPublicPath( ...parts ) {
	return path.join( CLIENT_PUBLIC_ROOT, ...parts );
}

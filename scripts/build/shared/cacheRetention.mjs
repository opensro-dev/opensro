/*
===========================================================================

cacheRetention.mjs - how long a build cache keeps what no build uses

Every build cache that keeps entries across builds drops the ones no build
has used for CACHE_MAX_IDLE_MS. The rule was written five times, with two
values (14 and 30 days); it is one rule with one value here (#5038).

Fourteen days is the value #5029 measured: dead generations of 3,249
portrait stills and 6,267 character textures sat in caches every tree
shares. Trees share these caches, so an entry another branch's build still
produces must survive that branch's quiet days: a build marks what it
uses (removeIdleEntries touchKept, or its own hit path), and only an entry
idle for the whole period goes. A tree untouched for two weeks rebuilds
those entries once; a cache never grows past what two weeks of builds
used.

A cache that hard-links its entries into the trees that use them (the
catalogue's) cannot be marked used: an entry's mtime is the linked file's
too. Its rule is removeUnlinkedIdleFiles: an entry no tree links any more
goes once idle, a linked one stays (removing the cache's name would free
nothing while a tree still holds the bytes).

===========================================================================
*/
import { readdir, rm, stat, utimes } from "node:fs/promises";
import path from "node:path";

const DAY_MS = 24 * 60 * 60 * 1000;
export const CACHE_MAX_IDLE_DAYS = 14;
export const CACHE_MAX_IDLE_MS = CACHE_MAX_IDLE_DAYS * DAY_MS;

/*
================
isIdle

Whether an entry last used at mtimeMs has been idle past idleMs
(CACHE_MAX_IDLE_MS unless an entry names its own window).
================
*/
export function isIdle( mtimeMs, now = Date.now(), idleMs = CACHE_MAX_IDLE_MS ) {
	return now - mtimeMs > idleMs;
}

/*
================
removeUnlinkedIdleFiles

For a cache whose entries are hard-linked into the trees that use them:
every file depth folder levels below root (the fan-out) that only the
cache names (one link) and that has been idle past CACHE_MAX_IDLE_MS is
removed. A file a tree still links stays however old. On a volume that
refused the link the tree holds a copy, so the entry reads as unlinked
and is made again after two idle weeks: bounded, never lost bytes.
Returns { removed, bytes }.
================
*/

/**
 * @param {string} root
 * @param {{ depth?: number, now?: number }} [options]
 * @returns {Promise<{ removed: number, bytes: number }>}
 */
export async function removeUnlinkedIdleFiles( root, { depth = 0, now = Date.now() } = {} ) {
	const swept = { removed: 0, bytes: 0 };
	const entries = await readdir( root, { withFileTypes: true } ).catch( () => [] );
	for ( const entry of entries ) {
		const file = path.join( root, entry.name );
		if ( entry.isDirectory() ) {
			if ( depth <= 0 ) continue;
			const below = await removeUnlinkedIdleFiles( file, { depth: depth - 1, now } );
			swept.removed += below.removed;
			swept.bytes += below.bytes;
			continue;
		}
		if ( !entry.isFile() ) continue;
		const info = await stat( file ).catch( () => null );
		if ( !info || info.nlink > 1 || !isIdle( info.mtimeMs, now ) ) continue;
		await rm( file, { force: true } );
		swept.removed += 1;
		swept.bytes += info.size;
	}
	return swept;
}

/*
================
removeIdleEntries

Sweeps the top-level entries of root (files or folders) that accept admits.
An entry keep names stays however old it is, and is marked used (its mtime
set to now) when touchKept is set; every other one is removed once idle.
A missing root is an empty cache. Returns the removed names.

options:
  accept     name => whether the sweep looks at this entry (default: all)
  keep       name => whether this build still names it (default: none)
  touchKept  mark kept entries used, for a cache whose hits do not
  idleMs     the entry's own idle window (default CACHE_MAX_IDLE_MS),
             for a cache whose entries are too large to keep two weeks
  now        the sweep's clock, in ms (tests)
================
*/

/**
 * @param {string} root
 * @param {{ accept?: ( name: string ) => boolean, keep?: ( name: string ) => boolean, touchKept?: boolean, idleMs?: number, now?: number }} [options]
 * @returns {Promise<string[]>}
 */
export async function removeIdleEntries(
	root,
	{ accept = () => true, keep = () => false, touchKept = false, idleMs = CACHE_MAX_IDLE_MS, now = Date.now() } = {}
) {
	const removed = [];
	const names = await readdir( root ).catch( () => [] );
	for ( const name of names ) {
		if ( !accept( name ) ) continue;
		const entry = path.join( root, name );
		if ( keep( name ) ) {
			if ( touchKept ) await utimes( entry, new Date( now ), new Date( now ) ).catch( () => {} );
			continue;
		}
		const entryStat = await stat( entry ).catch( () => null );
		if ( !entryStat || !isIdle( entryStat.mtimeMs, now, idleMs ) ) continue;
		await rm( entry, { recursive: true, force: true } );
		removed.push( name );
	}
	return removed;
}

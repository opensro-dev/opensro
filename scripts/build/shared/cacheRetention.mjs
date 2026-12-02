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

Whether an entry last used at mtimeMs has been idle past CACHE_MAX_IDLE_MS.
================
*/
export function isIdle( mtimeMs, now = Date.now() ) {
	return now - mtimeMs > CACHE_MAX_IDLE_MS;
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
  now        the sweep's clock, in ms (tests)
================
*/

/**
 * @param {string} root
 * @param {{ accept?: ( name: string ) => boolean, keep?: ( name: string ) => boolean, touchKept?: boolean, now?: number }} [options]
 * @returns {Promise<string[]>}
 */
export async function removeIdleEntries(
	root,
	{ accept = () => true, keep = () => false, touchKept = false, now = Date.now() } = {}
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
		if ( !entryStat || !isIdle( entryStat.mtimeMs, now ) ) continue;
		await rm( entry, { recursive: true, force: true } );
		removed.push( name );
	}
	return removed;
}

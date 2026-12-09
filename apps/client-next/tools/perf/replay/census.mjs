/*
===========================================================================

census.mjs - the replayed world against the recorded one

A version 3 recording carries the world the client showed at Stop: every
entity as [gid, kind]. At the end of a replay of the whole clip the
player takes the same census from the page and names what one side has
and the other lacks. Equal sets are the pass: the replay rebuilt the
world the player saw. A window cut short (--until) is not compared.

===========================================================================
*/

// How many differing entities the report names on each side.
const MAX_LISTED = 20;

/*
================
readCensus

The page's shown world as [gid, kind], in gid order.
================
*/
export function readCensus( page ) {
	return page.evaluate( () =>
		__playableRuntime.entities().map( entity => [ entity.gid, entity.kind ] ).sort( ( a, b ) => a[0] - b[0] )
	);
}

/*
================
censusDiff

recorded against replayed: the counts, and up to MAX_LISTED entities
only one side holds (a gid whose kind differs is on both lists).
================
*/
export function censusDiff( recorded, replayed ) {
	const keyOf = ( [gid, kind] ) => `${gid}:${kind}`;
	const had = new Set( recorded.map( keyOf ) ), has = new Set( replayed.map( keyOf ) );
	const missing = recorded.filter( entity => !has.has( keyOf( entity ) ) );
	const extra = replayed.filter( entity => !had.has( keyOf( entity ) ) );
	return {
		recorded: recorded.length,
		replayed: replayed.length,
		same: missing.length === 0 && extra.length === 0,
		missing: missing.slice( 0, MAX_LISTED ),
		extra: extra.slice( 0, MAX_LISTED )
	};
}

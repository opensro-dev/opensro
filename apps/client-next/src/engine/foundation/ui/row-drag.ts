/*
===========================================================================

row-drag.ts - retain fractional progress between pointer samples

===========================================================================
*/

/*
================
dragRow

Round only when publishing the row for layout. A high-rate mouse can
send hundreds of movements smaller than one row per drag.
================
*/
export function dragRow( position: number, dy: number, range: number, travel: number ) {
	const last = Math.max( 0, range );
	const start = Math.min( last, Math.max( 0, position ) );
	if ( travel <= 0 || !Number.isFinite( dy ) ) return start;
	return Math.min( last, Math.max( 0, start + dy * last / travel ) );
}

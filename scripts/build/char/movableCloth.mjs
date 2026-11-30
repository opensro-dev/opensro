/*
===========================================================================

movableCloth.mjs - the cloth a character GLB publishes

readMeshCloth (shared/meshCloth.mjs) preserves the native BMS streams as
authored; this is the publisher's rule on top of them. It lives with the
character export, not the reader, because only character meshes carry the
defect: every published world object passes the client's refusal of it.

===========================================================================
*/

/*
================
movableCloth

A distance constraint between two vertices of mobility 0 can move neither
end. A77530 gives each end mobility / (sum of both) of a correction, so on
such an edge it either skips (extension under tolerance) or divides 0 by 0
and spreads NaN through the cloth: a native defect, fixed here, not copied.
The v1.150 data holds none; v2.355 avatar_w_halloween_2024.bsr holds 2 of
1621, both between pin-1 vertices that advance re-anchors every frame. The
edge is dropped and the solving order renumbered, every other edge kept in
its place; the client's clothData still refuses any such edge it is given.
Undefined when no edge is left: there is no cloth to simulate.
The native streams are validated first (validTraversal): a filter run over
a broken order would hide the fault instead of refusing it.
================
*/
export function movableCloth( cloth ) {
	if ( !cloth ) return undefined;
	const { mobility, constraints, order } = cloth;
	if ( !validTraversal( mobility, constraints, order ) ) throw Error( "Invalid native cloth traversal" );
	const renumbered = new Map();
	const kept = [];
	constraints.forEach( ( edge, index ) => {
		if ( mobility[edge[0]] + mobility[edge[1]] === 0 ) return;
		renumbered.set( index, kept.length );
		kept.push( edge );
	} );
	if ( !kept.length ) return undefined;
	if ( kept.length === constraints.length ) return cloth;
	return {
		...cloth,
		constraints: kept,
		order: order.filter( index => renumbered.has( index ) ).map( index => renumbered.get( index ) )
	};
}

/*
================
validTraversal

A77530 walks order and solves constraints[order[i]]: the order must name
every edge exactly once, each edge must join two distinct vertices of the
mesh, and every mobility must be a finite share in [0, 1].
================
*/
function validTraversal( mobility, constraints, order ) {
	if ( !mobility.every( m => Number.isFinite( m ) && m >= 0 && m <= 1 ) ) return false;
	if ( order.length !== constraints.length ) return false;
	const seen = new Uint8Array( constraints.length );
	for ( const index of order ) {
		if ( !Number.isInteger( index ) || index < 0 || index >= constraints.length || seen[index] ) return false;
		seen[index] = 1;
	}
	return constraints.every( ( [a, b, rest] ) =>
		Number.isInteger( a ) && Number.isInteger( b ) && a !== b && a < mobility.length && b < mobility.length &&
		Number.isFinite( rest )
	);
}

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
================
*/
export function movableCloth( cloth ) {
	if ( !cloth ) return undefined;
	const { mobility, constraints, order } = cloth;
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

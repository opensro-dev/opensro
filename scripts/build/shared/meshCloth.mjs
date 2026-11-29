/*
===========================================================================

meshCloth.mjs - preserve the native BMS dynamic geometry streams

===========================================================================
*/

/*
================
movableConstraints

A distance constraint between two vertices of mobility 0 can move neither
end. A77530 gives each end mobility / (sum of both) of a correction, so on
such an edge it either skips (extension under tolerance) or divides 0 by 0
and spreads NaN through the cloth: a native defect, fixed here, not copied.
The v1.150 data holds none; v2.355 avatar_w_halloween_2024.bsr holds 2 of
1621, both between pin-1 vertices that advance re-anchors every frame. The
edge is dropped and the solving order renumbered, every other edge kept in
its place; the client's clothData still refuses any such edge it is given.
================
*/
function movableConstraints( mobility, constraints, order ) {
	const renumbered = new Map();
	const kept = [];
	constraints.forEach( ( edge, index ) => {
		if ( mobility[edge[0]] + mobility[edge[1]] === 0 ) return;
		renumbered.set( index, kept.length );
		kept.push( edge );
	} );
	if ( kept.length === constraints.length ) return { constraints, order };
	return {
		constraints: kept,
		order: order.filter( index => renumbered.has( index ) ).map( index => renumbered.get( index ) )
	};
}

/*
================
readMeshCloth

A85F80 reads vertex mobility/pin pairs, distance constraints, their traversal
order, and the 36-byte force parameters. A77530 consumes these exact fields.
================
*/
export function readMeshCloth( bytes, offsets, vertexCount, flipZ = true ) {
	const vertices = offsets[3], edges = offsets[4];
	if ( !vertices || !edges ) return undefined;
	const count = bytes.readUInt32LE( vertices ), edgeCount = bytes.readUInt32LE( edges );
	if ( !count || !edgeCount ) return undefined;
	if ( count !== vertexCount || vertices + 4 + count * 8 > edges || edges + 4 + edgeCount * 16 + 36 > bytes.length ) {
		throw Error( "Invalid BMS cloth streams" );
	}
	const mobility = [], pins = [], constraints = [], order = [];
	for ( let i = 0; i < count; i++ ) {
		mobility.push( bytes.readFloatLE( vertices + 4 + i * 8 ) );
		pins.push( bytes.readUInt32LE( vertices + 8 + i * 8 ) );
	}
	for ( let i = 0; i < edgeCount; i++ ) {
		const at = edges + 4 + i * 12;
		constraints.push( [ bytes.readUInt32LE( at ), bytes.readUInt32LE( at + 4 ), bytes.readFloatLE( at + 8 ) ] );
		order.push( bytes.readUInt32LE( edges + 4 + edgeCount * 12 + i * 4 ) );
	}
	const params = edges + 4 + edgeCount * 16;
	const solved = movableConstraints( mobility, constraints, order );
	if ( !solved.constraints.length ) return undefined;
	return {
		mobility,
		pins,
		constraints: solved.constraints,
		order: solved.order,
		force: bytes.readUInt32LE( params ) ?
			[
				bytes.readFloatLE( params + 4 ),
				bytes.readFloatLE( params + 8 ),
				bytes.readFloatLE( params + 12 ) * (flipZ ? -1 : 1)
			] :
			null,
		gravity: bytes.readFloatLE( params + 16 ),
		gravityMobility: bytes.readFloatLE( params + 20 ),
		windMobility: bytes.readFloatLE( params + 24 ),
		damping: bytes.readFloatLE( params + 28 ),
		windPeriod: bytes.readUInt32LE( params + 32 )
	};
}

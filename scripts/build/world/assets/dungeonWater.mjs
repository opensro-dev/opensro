/*
===========================================================================

dungeonWater.mjs - a dungeon block's water surfaces as render vertices

Turns each water object's four-vertex mesh into the triangle fan the
renderer draws, in the resource's face order.

  CRTDunBlock::AD5730 -> ACFBE0/ACFBF0 -> SWorld::8AE2D0.
  The resource's face order, not its bounding rectangle, determines the fan.

===========================================================================
*/

// The mesh the water resources carry: four vertices, two triangles, twelve
// position floats and six indices.
const MESH_VERTICES = 4;
const POSITION_FLOATS = 12;
const MESH_INDICES = 6;
// The tint the renderer owns: the block's colour with the alpha 8AE2D0 sets.
const TINT_MASK = 0xffffff;
const TINT_BYTES = 0xb4000000;

/*
================
dungeonWaterVertices

The fan's vertex positions for one mesh at the object's placement. The
two triangles must be whole and share exactly one edge; the fan runs the
first triangle's shared corners and then the second's own.
================
*/
export function dungeonWaterVertices( mesh, position ) {
	if (
		mesh.positions.length !== POSITION_FLOATS || mesh.indices.length !== MESH_INDICES ||
		!mesh.positions.every( Number.isFinite ) || position.length !== 3 ||
		!position.every( Number.isFinite ) ||
		mesh.indices.some( i => !Number.isInteger( i ) || i < 0 || i >= MESH_VERTICES )
	) {
		throw new Error( "Dungeon water requires four vertices and two triangles" );
	}
	const first = mesh.indices.slice( 0, 3 ), second = mesh.indices.slice( 3 );
	if ( new Set( first ).size !== 3 || new Set( second ).size !== 3 ) {
		throw new Error( "Dungeon water has a degenerate face" );
	}
	const firstOnly = first.filter( i => !second.includes( i ) );
	const secondOnly = second.filter( i => !first.includes( i ) );
	if ( firstOnly.length !== 1 || secondOnly.length !== 1 ) {
		throw new Error( "Dungeon water triangles must share exactly one edge" );
	}
	const order = [];
	for ( const i of first ) {
		if ( i === firstOnly[0] ) continue;
		order.push( i );
		if ( order.length === 1 ) order.push( firstOnly[0] );
	}
	order.push( secondOnly[0] );
	// AD5730 adds the authored object translation to source vertices. It does
	// not use the scale/rotation matrix installed for that object's normal draw.
	return order.flatMap( i => position.map( ( v, axis ) => Math.fround( v + mesh.positions[i * 3 + axis] ) ) );
}

/*
================
resolveDungeonWater

One surface per block whose water objects produced vertices: the fan's
vertices, the block's tint and fog, and the resources it was read from
(kept as evidence of what the surface came from).
================
*/
export async function resolveDungeonWater( presentation, readResource, readMesh ) {
	const surfaces = [];
	for ( const block of presentation.blocks ) {
		const vertices = [];
		const sources = [];
		let tint = 0;
		for ( const object of block.waterObjects ) {
			tint = object.color >>> 0;
			const resource = await readResource( object.path );
			// The supplied water resources have one mesh. Multiple material batches
			// require the native resource-map traversal order before admission.
			const paths = resource.renderMeshSection?.paths ?? resource.meshPaths;
			if ( paths?.length !== 1 ) {
				throw new Error( "Dungeon water requires a single verified render mesh: " + object.path );
			}
			for ( const path of paths ) {
				const mesh = await readMesh( path );
				vertices.push( ...dungeonWaterVertices( mesh, object.position ) );
				sources.push( { objectIndex: object.index, resourcePath: object.path, meshPath: path } );
			}
		}
		if ( !vertices.length ) continue;
		// 8AE2D0 reads the first four entries, while AD5730 retains the last tint.
		// Preserve the complete provider vector as evidence of that distinction.
		surfaces.push( {
			blockIndex: block.index,
			vertices,
			color: ((tint & TINT_MASK) | TINT_BYTES) >>> 0,
			fog: { ...block.fog },
			sources
		} );
	}
	return surfaces;
}

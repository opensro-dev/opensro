// The Black Gull, centred at minimap X 4046, Y 771. The counter faces downhill.
import type { Geometry } from "@/engine/contracts/geometry";
import { identity } from "./world-math";
import { regionRelativeXZ } from "@/engine/foundation/world/world-space";
import { TAVERN } from "@/engine/foundation/gameplay/tavern-walk";
export { TAVERN };

export function decodeTavern( bytes: ArrayBuffer ): Geometry {
	const view = new DataView( bytes );
	const count = view.getUint32( 4, true ), size = view.getUint32( 8, true );
	if (
		view.getUint32( 0 ) !== 0x47554c32 || !count || !size || size % 3 ||
		12 + 16 * count + 4 * size !== bytes.byteLength
	) throw Error( "Invalid tavern mesh" );
	const uvs = new Float32Array( count * 2 );
	const positions = new Float32Array( count * 3 ), colors = new Float32Array( count * 4 );
	for ( let i = 0; i < count; i++ ) {
		const at = 12 + i * 16;
		uvs[2 * i] = view.getUint16( at + 10, true ) / 65535;
		uvs[2 * i + 1] = view.getUint16( at + 12, true ) / 65535;
		const x = view.getInt16( at, true ) / 100, z = view.getInt16( at + 4, true ) / 100;
		positions[i * 3] = (x - z) * Math.SQRT1_2;
		positions[i * 3 + 1] = view.getInt16( at + 2, true ) / 100;
		positions[i * 3 + 2] = (x + z) * Math.SQRT1_2;
		for ( let j = 0; j < 3; j++ ) colors[4 * i + j] = view.getUint8( at + 6 + j ) / 255;
		colors[4 * i + 3] = 1;
	}
	const indices = new Uint32Array( bytes, 12 + 16 * count, size );
	if ( indices.some( v => v >= count ) ) throw Error( "Bad tavern index" );
	return {
		positions,
		uvs,
		colors,
		indices,
		world: true,
		transform: identity(),
		instances: identity(),
		material: { color: [ 1, 1, 1, 1 ], alphaCutoff: 0, blend: false, doubleSided: true, unlit: true }
	};
}

export function tavernArt() {
	let surface: ImageBitmap | undefined, loading = false;
	const models = new Map<number, Geometry>(), pending = new Set<number>();
	return ( region: number, room: number ) => {
		if ( !surface && !loading ) {
			loading = true;
			void fetch( "/assets/black-gull-surfaces.png" ).then( r => r.blob() ).then( b => createImageBitmap( b ) )
				.then( img => {
					surface = img;
				} ).catch( () => {
					setTimeout( () => loading = false, 5000 );
				} );
		}
		const mesh = models.get( room );
		if ( !mesh ) {
			if ( !pending.has( room ) ) {
				pending.add( room );
				const suffix = [ "", "-taproom", "-loft" ][room];
				void fetch( "/assets/black-gull" + suffix + ".bin", { cache: "no-cache" } ).then( async response => {
					if ( !response.ok ) throw Error( "Black Gull HTTP " + response.status );
					models.set( room, decodeTavern( await response.arrayBuffer() ) );
				} ).catch( error => {
					console.warn( "Could not load The Black Gull", error );
					setTimeout( () => pending.delete( room ), 5000 );
				} );
			}
			return;
		}
		const [x, z] = regionRelativeXZ( region, TAVERN ), matrix = identity();
		matrix[12] = x;
		matrix[0] = matrix[5] = matrix[10] = 5;
		matrix[13] = 230;
		matrix[14] = z;
		return { mesh, matrix, surface };
	};
}

// Animate tea and candles together in a single transparent draw. Candle
// locations are the counter and writing desk sockets in tools/tavern/build.py.
export function teaSteam( room: number ) {
	const privateTables = [ [ 47, -21 ], [ 47, -10 ], [ -37, -22 ] ];
	const hallPots = [ [ -15, -10, 3.18 ], [ -1, -10, 3.18 ], [ -7, -23, 3.18 ] ];
	const pots = room === 2 ?
		[ ...hallPots, ...privateTables.map( ( [x, z] ) => [ x, z, 15.28 ] ) ] :
		room === 1 ?
		[ ...hallPots, [ -44, -10, 3.18 ], [ -30, -10, 3.18 ], [ 34.2, -12.5, 2.9 ], [ 43.8, -12.5, 2.9 ], [
			38,
			-30.7,
			2.85
		], [ 42, -30.7, 2.85 ] ] :
		[ [ -40, 18, 3.18 ], [ -20, 18, 3.18 ], [ 42, 18, 3.18 ] ];
	const candles = room === 2 ?
		privateTables.map( ( [x, z] ) => [ x! + 1.95, 14.15, z ] ) :
		room === 1 ?
		[ -48, -42, -36, -30, -24 ].map( x => [ x === -42 ? -39.25 : x + 1.6, 2.06, -22.3 ] ) :
		[];
	const steamVertices = pots.length * 2 * 13 * 2;
	const haze = room === 0 ? [ [ -38, 113 ], [ 56, 101 ], [ 12, 146 ], [ -12, 132 ] ] : [];
	const mistStart = steamVertices + candles.length * 2 * 4 * 3;
	const positions = new Float32Array( (mistStart + haze.length * 13 * 3) * 3 ),
		colors = new Float32Array( positions.length / 3 * 4 );
	const indices: number[] = [];
	for ( let i = 0; i < steamVertices; i += 2 ) {
		const t = (i / 2 % 13) / 12;
		for ( const j of [ i, i + 1 ] ) colors.set( [ 1, .95, .8, .24 * Math.sin( Math.PI * t ) * (1 - t) ], j * 4 );
		if ( t < 1 ) indices.push( i, i + 1, i + 2, i + 1, i + 3, i + 2 );
	}
	// Each crossed diamond has an opaque yellow core and a fading amber halo.
	const radii = [ .14, .43, .95 ];
	for ( let i = steamVertices; i < mistStart; i += 4 ) {
		const layer = Math.floor( (i - steamVertices) / 8 ) % 3;
		colors.set( [ 1, .96, .53, .98, 1, .61, .09, .78, 1, .61, .09, .78, 1, .32, .05, .22 ], i * 4 );
		if ( layer ) {
			for ( let j = 0; j < 4; j++ ) colors.set( [ 1, .48, .12, layer === 1 ? .14 : .053 ], (i + j) * 4 );
		}
		indices.push( i, i + 1, i + 2, i + 1, i + 2, i + 3 );
	}
	// Soft ribbons drift just above the waterline, fading on all four edges.
	for ( let i = mistStart; i < positions.length / 3; i += 3 ) {
		const column = ((i - mistStart) / 3) % 13;
		for ( let j = 0; j < 3; j++ ) {
			colors.set( [ .81, .93, .95, j === 1 ? .105 * Math.sin( Math.PI * column / 12 ) : 0 ], (i + j) * 4 );
			if ( column < 12 && j < 2 ) indices.push( i + j, i + j + 1, i + j + 3, i + j + 1, i + j + 4, i + j + 3 );
		}
	}
	function step( time: number ) {
		let i = 0;
		for ( const [x, z, height] of pots ) {
			for ( const branch of [ 0, 1 ] ) {
				for ( let n = 0; n <= 12; n++ ) {
					const t = n / 12, angle = time * 2.35 - t * 8 + x! + branch * 2.5;
					const a = x! + .39 * t * Math.sin( angle ), b = z! + t * .24 * Math.cos( angle );
					for ( const side of [ -1, 1 ] ) {
						positions[i++] = (a - b) * Math.SQRT1_2 + side * (.04 + t * .24);
						positions[i++] = height! + t * 3.35;
						positions[i++] = (a + b) * Math.SQRT1_2 + side * .12 * Math.sin( angle );
					}
				}
			}
		}
		for ( const [x, y, z] of candles ) {
			const a = (x! - z!) * Math.SQRT1_2, b = (x! + z!) * Math.SQRT1_2;
			const t = time * 8 + x!, drift = .07 * Math.sin( t ) + .031 * Math.cos( 2.42 * t );
			const scale = 1 + .09 * Math.sin( t * 1.73 ) + .048 * Math.cos( t * 2.7 );
			for ( const radius of radii ) {
				const r = radius * scale;
				for ( const direction of [ -1, 1 ] ) {
					const h = y! + 1.14;
					positions[i++] = a;
					positions[i++] = h - r * 1.51;
					positions[i++] = b;
					for ( const side of [ -1, 1 ] ) {
						positions[i++] = a + drift * .25 + r * side;
						positions[i++] = h;
						positions[i++] = b + r * side * direction;
					}
					positions[i++] = a + drift;
					positions[i++] = h + .38 * scale + r;
					positions[i++] = b;
				}
			}
		}
		for ( const [x, z] of haze ) {
			for ( let c = 0; c <= 12; c++ ) {
				const phase = time * .18 + x! + c * .58;
				const a = x! + 8 * (c - 6) + 6 * Math.sin( time * .12 + z! ), b = z! + 3 * Math.sin( phase );
				for ( const row of [ -1, 0, 1 ] ) {
					positions[i++] = (a - b - row * 5) * Math.SQRT1_2;
					positions[i++] = -34.6 + row * 2.7 + .55 * Math.cos( phase );
					positions[i++] = (a + b + row * 5) * Math.SQRT1_2;
				}
			}
		}
		return positions;
	}
	const mesh: Geometry = {
		positions: step( 0 ),
		colors,
		indices: new Uint32Array( indices ),
		instances: identity(),
		transform: identity(),
		world: true,
		dynamicVertices: true,
		material: {
			color: [ 1, 1, 1, 1 ],
			alphaCutoff: 0,
			blend: true,
			depthWrite: false,
			unlit: true,
			doubleSided: true
		}
	};
	return { mesh, step };
}

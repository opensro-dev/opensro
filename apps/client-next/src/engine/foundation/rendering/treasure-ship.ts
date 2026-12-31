/*
===========================================================================
treasure-ship.ts - Blender mesh stream and wind animation. Only the linen and
pennants change. Baked offsets are shared across face corners along each seam.
===========================================================================
*/
import type { Geometry } from "@/engine/contracts/geometry";
import { pickVolume } from "./pick-volume";
import type { PickRay } from "./picking";
import { identity } from "./world-math";

/*
================
decodeShip

Two indexed meshes with centimetre positions and baked RGB. The second
indexes the Blender cloth bake or carries pennant wave parameters.
================
*/
export function decodeShip( bytes: ArrayBuffer ) {
	const view = new DataView( bytes );
	const baked = view.getUint32( 0 ) === 0x4a4e4b32;
	if ( !baked && view.getUint32( 0 ) !== 0x4a4e4b31 ) throw Error( "Invalid junk mesh header" );
	let cursor = 4;
	function mesh( dynamic: boolean ) {
		const count = view.getUint32( cursor, true ), length = view.getUint32( cursor + 4, true );
		cursor += 8;
		const stride = dynamic ? 16 : 12;
		if ( !count || !length || length % 3 || cursor + count * stride + length * 4 > bytes.byteLength ) {
			throw Error( "Invalid ship section" );
		}
		const positions = new Float32Array( count * 3 ), colors = new Float32Array( count * 4 );
		const flow = new Float32Array( dynamic ? count * 3 : 0 );
		for ( let i = 0; i < count; i++, cursor += stride ) {
			for ( let axis = 0; axis < 3; axis++ ) {
				positions[i * 3 + axis] = view.getInt16( cursor + 2 * axis, true ) / 100;
				colors[i * 4 + axis] = view.getUint8( cursor + 6 + axis ) / 255;
			}
			colors[i * 4 + 3] = 1;
			if ( dynamic ) {
				flow[3 * i] = baked && view.getUint8( cursor + 14 ) === 0 ?
					view.getUint16( cursor + 12, true ) * 3 :
					view.getUint8( cursor + 12 ) / 50;
				flow[3 * i + 1] = view.getUint8( cursor + 13 ) / 18;
				flow[3 * i + 2] = view.getUint8( cursor + 14 );
			}
		}
		const indices = new Uint32Array( bytes, cursor, length );
		cursor += 4 * length;
		if ( indices.some( i => i >= count ) ) throw Error( "Invalid ship index" );
		const geometry: Geometry = {
			positions,
			colors,
			indices,
			world: true,
			dynamicVertices: dynamic,
			transform: identity(),
			instances: identity(),
			material: { color: [ 1, 1, 1, 1 ], alphaCutoff: 0, blend: false, doubleSided: true, unlit: true }
		};
		return { geometry, flow };
	}
	const hull = mesh( false ).geometry;
	const { geometry: cloth, flow } = mesh( true );
	const frames = baked ? view.getUint32( cursor, true ) : 0;
	const stride = baked ? view.getUint32( cursor + 4, true ) * 3 : 0;
	const cache = baked ? new Int16Array( bytes, cursor + 8 ) : null;
	if (
		cache &&
		(!frames || !stride || cache.length !== frames * stride ||
			flow.some( ( v, i ) => i % 3 === 0 && flow[i + 2] === 0 && v >= stride ))
	) throw Error( "Invalid cloth cache" );
	const rest = cloth.positions, positions = rest.slice();
	function wind( seconds: number ) {
		const theta = seconds * Math.PI / 3;
		const frame = ((seconds % 6 + 6) % 6) * frames / 6;
		const low = Math.floor( frame ), fraction = frame - low;
		const a = low * stride, b = ((low + 1) % frames) * stride;
		for ( let i = 0; i < positions.length; i += 3 ) {
			const rate = flow[i + 2]!;
			if ( cache && rate === 0 ) {
				const offset = flow[i]!;
				for ( let j = 0; j < 3; j++ ) {
					const u = cache[a + offset + j]!, v = cache[b + offset + j]!;
					positions[i + j] = rest[i + j]! + (u + (v - u) * fraction) / 1000;
				}
				continue;
			}
			const wave = flow[i]! * Math.sin( flow[i + 1]! + theta * rate );
			positions[i] = rest[i]! + wave;
			positions[i + 2] = rest[i + 2]! - (rate === 1 ? .75 * wave : 0);
		}
		return positions;
	}
	return { hull, cloth, wind };
}

/*
================
shipArt

Request the optional model only on boarding. The renderer keeps a small
proxy available while a new world is loading.
================
*/
export function shipArt() {
	let loaded: ReturnType<typeof decodeShip> | undefined;
	let requested = false;
	return () => {
		if ( !requested ) {
			requested = true;
			void fetch( "/assets/treasure-ship.bin" ).then( async response => {
				if ( !response.ok ) throw Error( "Ship mesh HTTP " + response.status );
				loaded = decodeShip( await response.arrayBuffer() );
			} ).catch( error => console.warn( "Using simplified ferry model", error ) );
		}
		return loaded;
	};
}

/*
================
sailsObscurePier

Port-only. Test the camera segment in the rocking ship's own frame.
Allow for wind, head clearance and the lower topsails at bow and stern.
================
*/
export function sailsObscurePier( ray: PickRay, transform: Float32Array ) {
	return pickVolume( ray, [ -48, 57, -106, 44, 310, 138 ], transform ) ||
		pickVolume( ray, [ -36, 92, -238, 31, 198, -152 ], transform ) ||
		pickVolume( ray, [ -35, 54, 138, 30, 197, 224 ], transform );
}

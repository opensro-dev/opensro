import type { Geometry } from "@/engine/contracts/geometry";
import { phase } from "../animation/kali-motion";

// Five Blender poses per digit in bind space. The regular wrist palette
// carries the whole hand, so existing body animations remain compatible.
export function attachHand(
	mesh: Geometry,
	part: number,
	bytes: Uint8Array,
	mirrored: boolean,
	performing: boolean,
	bodyStep?: ( t: number, offset?: readonly [number, number] ) => Float32Array,
	playing = false,
	pipaCurl?: ( time: number, part: number, digit: number ) => number | undefined
) {
	if ( !mesh.normals || !mesh.uvs || !mesh.weights || !mesh.joints || bytes.length < 4 ) return;
	const view = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	if ( view.getUint32( 0, true ) !== 0x31444e48 ) return;
	let offset = 4;
	const n = mesh.positions.length / 3;
	for ( let p = 2; p <= part; p++ ) {
		if ( offset + 8 > bytes.length ) return;
		const joint = view.getUint16( offset, true ),
			removed = view.getUint16( offset + 2, true ),
			count = view.getUint16( offset + 4, true ),
			size = view.getUint16( offset + 6, true );
		const start = offset + 8 + removed * 2, faces = start + 84 * count, end = faces + size * 2;
		if ( end > bytes.length || !count || size % 3 ) return;
		if ( p !== part ) {
			offset = end;
			continue;
		}
		if ( !mesh.joints.includes( joint ) ) return;
		const omit = new Uint8Array( n );
		for ( let i = offset + 8; i < start; i += 2 ) {
			const v = view.getUint16( i, true );
			if ( v >= n ) return;
			omit[v] = 1;
		}
		const kept: number[] = [];
		for ( let i = 0; i < mesh.indices.length; i += 3 ) {
			const a = mesh.indices[i]!, b = mesh.indices[i + 1]!, c = mesh.indices[i + 2]!;
			if ( !omit[a] && !omit[b] && !omit[c] ) kept.push( a, b, c );
		}
		for ( let i = faces; i < end; i += 6 ) {
			const a = view.getUint16( i, true ), b = view.getUint16( i + 2, true ), c = view.getUint16( i + 4, true );
			if ( Math.max( a, b, c ) >= count ) return;
			kept.push( n + a, n + (mirrored ? c : b), n + (mirrored ? b : c) );
		}
		function extend( src: Float32Array, width: number, fill = 0 ) {
			const dst = new Float32Array( (n + count) * width );
			if ( fill ) dst.fill( fill );
			dst.set( src );
			return dst;
		}
		const positions = extend( mesh.positions, 3 ),
			normals = extend( mesh.normals, 3 ),
			uvs = extend( mesh.uvs, 2 ),
			weights = extend( mesh.weights, 4 );
		const joints = new Uint32Array( (n + count) * 4 );
		joints.set( mesh.joints );
		const poses = new Float32Array( count * 15 ), digits = new Uint8Array( count );
		for ( let i = 0; i < count; i++ ) {
			const at = start + i * 84, j = n + i;
			const digit = view.getUint32( at, true );
			if ( digit > 5 ) return;
			digits[i] = digit;
			joints[j * 4] = joint;
			weights[j * 4] = 1;
			for ( let k = 0; k < 2; k++ ) uvs[j * 2 + k] = view.getFloat32( at + 4 + k * 4, true );
			for ( let k = 0; k < 3; k++ ) normals[j * 3 + k] = view.getFloat32( at + 12 + k * 4, true );
			for ( let k = 0; k < 15; k++ ) poses[i * 15 + k] = view.getFloat32( at + 24 + k * 4, true );
		}
		if ( !poses.every( Number.isFinite ) ) return;
		const result: Geometry = {
			...mesh,
			positions,
			normals,
			uvs,
			weights,
			joints,
			indices: new Uint32Array( kept ),
			colors: mesh.colors && extend( mesh.colors, 4, 1 ),
			maskUVs: mesh.maskUVs && extend( mesh.maskUVs, 2 ),
			dynamicVertices: true,
			vertices: undefined
		};
		const curls = new Float32Array( 6 );
		// The index leads, the opposing thumb locks the fold, then the
		// supporting fingers close successively. Release before withdrawing.
		const delays = [ 0, .055, 0, .035, .075, .12 ];
		function step( t: number, offset?: readonly [number, number] ) {
			if ( bodyStep ) positions.set( bodyStep( t, offset ) );
			for ( let d = 1; d <= 5; d++ ) {
				if ( playing ) {
					curls[d] = 4 * (pipaCurl?.( t, part, d ) ?? .2);
					continue;
				}
				const u = t - (part === 2 ? .18 : 0) - delays[d]!;
				const grip = phase( u, 1.74, .36 ) - phase( u, 5.22, .348 );
				const rest = .12 + .018 * d + .025 * Math.sin( t * Math.PI / 2 + d );
				curls[d] = 4 *
					(performing ?
						rest * (1 - phase( u, .64, .85 ) + phase( u, 5.65, 1.05 )) + grip :
						part === 3 ?
						.73 :
						rest);
			}
			for ( let i = 0; i < count; i++ ) {
				const value = curls[digits[i]!]!,
					k = Math.min( 3, Math.floor( value ) ),
					f = value - k,
					base = i * 15 + k * 3;
				for ( let j = 0; j < 3; j++ ) {
					positions[(n + i) * 3 + j] = poses[base + j]! * (1 - f) + poses[base + j + 3]! * f;
				}
			}
			return positions;
		}
		step( 0 );
		return { mesh: result, step };
	}
}

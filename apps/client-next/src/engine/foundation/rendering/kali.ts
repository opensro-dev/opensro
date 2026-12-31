import { attachHand } from "./kali-hands";
import type { Geometry } from "@/engine/contracts/geometry";
import { phase, silkDraw, silkGrip } from "../animation/kali-motion";

// The Blender bake adds two rounds of curved edge samples. Each parent
// pair precedes its child so the original UV seams and bone palette survive.
export function kaliDetail( g: Geometry, part: number, data?: ArrayBuffer ): Geometry {
	if ( !data || !g.normals || !g.uvs || !g.joints || !g.weights || data.byteLength < 16 ) return g;
	const v = new DataView( data );
	if ( v.getUint32( 0, true ) !== 0x314c414b ) return g;
	let offset = 4;
	for ( let p = 0; p <= part; p++ ) {
		if ( offset + 12 > data.byteLength ) return g;
		const n = v.getUint32( offset, true ),
			extra = v.getUint32( offset + 4, true ),
			count = v.getUint32( offset + 8, true );
		const start = offset + 12, end = start + 16 * extra;
		offset = end + 2 * count;
		if ( offset > data.byteLength || n + extra > 65535 ) return g;
		if ( p !== part ) continue;
		if ( n * 3 !== g.positions.length || count !== g.indices.length * 16 ) return g;
		const indices = new Uint32Array( new Uint16Array( data, end, count ) );
		if ( indices.some( i => i >= n + extra ) ) return g;
		// The character loader mirrors the root and reverses winding. Each
		// corner survives at the matching corner of its four child faces.
		for ( let i = 0; i < count; i += 48 ) {
			const k = i / 16;
			const a = indices[i], b = indices[i + 16]!, c = indices[i + 32]!;
			if ( a !== g.indices[k] ) return g;
			if ( b === g.indices[k + 1] && c === g.indices[k + 2] ) continue;
			if ( b !== g.indices[k + 2] || c !== g.indices[k + 1] ) return g;
			for ( let j = i; j < i + 48; j += 3 ) {
				const second = indices[j + 1]!;
				indices[j + 1] = indices[j + 2]!;
				indices[j + 2] = second;
			}
		}
		function grow( src: Float32Array, width: number ) {
			const result = new Float32Array( (n + extra) * width );
			result.set( src );
			return result;
		}
		const positions = grow( g.positions, 3 ),
			normals = grow( g.normals, 3 ),
			uvs = grow( g.uvs, 2 ),
			weights = grow( g.weights, 4 );
		const joints = new Uint32Array( (n + extra) * 4 );
		joints.set( g.joints );
		const colors = g.colors && grow( g.colors, 4 );
		const maskUVs = g.maskUVs && grow( g.maskUVs, 2 );
		const layers = [ [ normals, 3 ], [ uvs, 2 ], [ colors, 4 ], [ maskUVs, 2 ] ] as const;
		for ( let i = n; i < n + extra; i++ ) {
			const at = start + 16 * (i - n), a = v.getUint16( at, true ), b = v.getUint16( at + 2, true );
			if ( a >= i || b >= i ) return g;
			for ( let k = 0; k < 3; k++ ) {
				const value = v.getFloat32( at + 4 + k * 4, true );
				if (
					!Number.isFinite( value ) ||
					Math.abs( value - (positions[3 * a + k]! + positions[3 * b + k]!) * .5 ) > .031
				) return g;
				positions[3 * i + k] = value;
			}
			for ( const [dst, width] of layers ) {
				if ( dst ) {
					for ( let k = 0; k < width; k++ ) {
						dst[i * width + k] = .5 * (dst[a * width + k]! + dst[b * width + k]!);
					}
				}
			}
			const norm = Math.hypot( normals[3 * i]!, normals[3 * i + 1]!, normals[3 * i + 2]! ) || 1;
			for ( let k = 0; k < 3; k++ ) normals[3 * i + k] = normals[3 * i + k]! / norm;
			const mix = new Map<number, number>();
			for ( const parent of [ a, b ] ) {
				for ( let k = 0; k < 4; k++ ) {
					const j = joints[parent * 4 + k]!, w = weights[parent * 4 + k]!;
					if ( w ) mix.set( j, (mix.get( j ) ?? 0) + w );
				}
			}
			const best = [ ...mix ].sort( ( a, b ) => b[1] - a[1] ).slice( 0, 4 );
			const sum = best.reduce( ( s, p ) => s + p[1], 0 );
			if ( !sum ) return g;
			for ( const [k, [j, w]] of best.entries() ) {
				joints[4 * i + k] = j;
				weights[4 * i + k] = w / sum;
			}
		}
		return { ...g, positions, normals, uvs, weights, joints, indices, colors, maskUVs, vertices: undefined };
	}
	return g;
}

// The four geometry sections are followed by two local-space cloth panels
// per frame, then length-prefixed PNG atlases in the original material order.
export function silkCache( data?: ArrayBuffer ) {
	if ( !data ) return;
	const view = new DataView( data );
	let offset = 4;
	for ( let p = 0; p < 4; p++ ) {
		if ( offset + 12 > data.byteLength ) return;
		offset += 12 + 16 * view.getUint32( offset + 4, true ) + 2 * view.getUint32( offset + 8, true );
	}
	if ( offset + 12 > data.byteLength || view.getUint32( offset, true ) !== 0x31544c43 ) return;
	const w = view.getUint16( offset + 4, true ), h = view.getUint16( offset + 6, true );
	const frames = view.getUint16( offset + 8, true ), fps = view.getUint16( offset + 10, true );
	const stride = w * h * 6;
	offset += 12;
	if ( w < 2 || h < 2 || fps === 0 || frames !== 11 * fps + 1 || offset + frames * stride > data.byteLength ) return;
	const samples = new Int8Array( data, offset, frames * stride );
	offset += samples.length;
	const images: Uint8Array<ArrayBuffer>[] = [];
	for ( let i = 0; i < 2; i++ ) {
		if ( offset + 4 > data.byteLength ) return;
		const length = view.getUint32( offset, true );
		offset += 4;
		if ( !length || offset + length > data.byteLength ) return;
		images.push( new Uint8Array( data, offset, length ) );
		offset += length;
	}
	// Bilinear spatial interpolation plus linear time interpolation.
	function sample( t: number, skirt: boolean, u: number, v: number, output: Float32Array ) {
		const x = Math.min( w - 1, Math.max( 0, u * (w - 1) ) ), y = Math.min( h - 1, Math.max( 0, v * (h - 1) ) );
		const f = Math.min( frames - 1, Math.max( 0, t * fps ) );
		const i = Math.min( w - 2, Math.floor( x ) ),
			j = Math.min( h - 2, Math.floor( y ) ),
			k = Math.min( frames - 2, Math.floor( f ) );
		output.fill( 0 );
		for ( let b = 0; b <= 1; b++ ) {
			for ( let a = 0; a <= 1; a++ ) {
				const at = k * stride + (skirt ? stride / 2 : 0) + ((j + b) * w + i + a) * 3;
				const weight = (a ? x - i : 1 - x + i) * (b ? y - j : 1 - y + j) / 127;
				for ( let c = 0; c < 3; c++ ) {
					output[c] = output[c]! +
						weight * ((1 - f + k) * samples[at + c]! + (f - k) * samples[at + c + stride]!);
				}
			}
		}
	}
	return { images, sample, hands: new Uint8Array( data, offset ) };
}

// The source is a fitted bodice spanning the sternum. Shape the skin
// inside that shell once in bind space. Never drive its volume from time.
function torsoInset( x: number, y: number ) {
	const u = Math.abs( x + .01 ), v = y - 12.61;
	const envelope = phase( y, 11.86, .34 ) * (1 - phase( y, 13.07, .57 )) * (1 - phase( u, 1.04, .2 ));
	const center = .18 + .12 * phase( -v, -.12, .6 );
	const valley = .32 * Math.exp( -((u / center) ** 2 + (v / .55) ** 2) );
	const side = .135 * Math.exp( -(((u - 1.04) / .28) ** 2 + ((v - .23) / .44) ** 2) );
	const slope = .106 * Math.exp( -(((u - .55) / .49) ** 2 + ((v - .46) / .37) ** 2) );
	const arc = Math.hypot( (u - .59) / .59, v / .51 );
	const underside = .132 * phase( -v, 0, .33 ) * Math.exp( -(((arc - 1) / .24) ** 2) );
	const roll = .078 * phase( arc, .24, .81 ) * (1 - phase( arc, 1.08, .49 ));
	return envelope * (valley + side + slope + underside + roll);
}

// Bake the secondary motion at a fixed rate so seeking, replay and frame
// drops all produce the same pose. The cloth supports each side until
// its edge clears the curved surface, then the weight settles lower.
const rate = 120;
function settleTrack( side: number ) {
	const samples = new Float32Array( 7 * rate + 1 );
	let height = 0, speed = 0;
	for ( let i = 1; i < samples.length; i++ ) {
		const t = i / rate, u = t - (side === 1 ? 0 : .18);
		const draw = silkDraw( u );
		const release = phase( draw, .60, .105 );
		const lift = .042 * phase( draw, .29, .26 ) * (1 - release);
		const target = lift - .062 * release;
		const frequency = 14.6 + side * .31;
		const bow = phase( t, .68, 1.28 ) - phase( t, 3.9, 1.5 );
		const drive = .016 * bow - .017 * (phase( t, 4.65, .43 ) - phase( t, 5.08, .41 ));
		speed += ((target + drive - height) * frequency * frequency - 5.2 * speed) / rate;
		height += speed / rate;
		samples[i] = height + (-.062 - height) * phase( t, 6.32, .68 );
	}
	return ( t: number ) => {
		const frame = Math.min( 7, Math.max( 0, t ) ) * rate, k = Math.min( samples.length - 2, Math.floor( frame ) );
		return samples[k]! + (samples[k + 1]! - samples[k]!) * (frame - k);
	};
}

// Pull in the rib walls below the armpits. Use the original garment depth
// to distinguish the sides from the bust, before sculpting the front.
function torsoX( x: number, y: number, z: number ) {
	if ( y <= 12.02 || y >= 13.61 || z >= .88 ) return x;
	const u = Math.abs( x + .01 );
	const ribs = phase( y, 12.02, .58 ) * (1 - phase( y, 13.04, .57 ));
	const side = phase( u, .42, .71 ) * (1 - phase( u, 1.25, .2 ));
	const wall = (1 - phase( z, .36, .52 )) * (.79 + .21 * phase( z, -.3, .57 ));
	return x - (x + .01) * .19 * ribs * side * wall;
}

function fitRibs( positions: number[] | Float32Array, normals: number[] | Float32Array ) {
	for ( let k = 0; k < positions.length; k += 3 ) {
		const x = positions[k]!, y = positions[k + 1]!, z = positions[k + 2]!;
		const fitted = torsoX( x, y, z );
		if ( fitted === x ) continue;
		positions[k] = fitted;
		// Transform the lighting normals with the same curved profile.
		const dx = (torsoX( x + .005, y, z ) - torsoX( x - .005, y, z )) * 100;
		const dy = (torsoX( x, y + .005, z ) - torsoX( x, y - .005, z )) * 100;
		const dz = (torsoX( x, y, z + .005 ) - torsoX( x, y, z - .005 )) * 100;
		const nx = normals[k]! / dx, ny = normals[k + 1]! - nx * dy, nz = normals[k + 2]! - nx * dz;
		const len = Math.hypot( nx, ny, nz ) || 1;
		normals[k] = nx / len;
		normals[k + 1] = ny / len;
		normals[k + 2] = nz / len;
	}
}

// NPC_RM_YOUNGWOMAN1 carries a long-handled prop, split over two materials.
// Leave the hand and every other accessory on the original skeleton.
export function kaliGarment(
	original: Geometry,
	p: number,
	data?: ArrayBuffer,
	performing = true,
	playing = false,
	pipaCurl?: ( time: number, part: number, digit: number ) => number | undefined
) {
	const g = kaliDetail( original, p, data ), base = original.positions.length / 3, stride = g === original ? 3 : 48;
	const cloth = silkCache( data );
	const body = garment( original, p, g, base, stride, performing, cloth, playing );
	if ( g === original || !cloth || (p !== 2 && p !== 3) ) return body;
	// The loader reverses each child triangle when mirroring the GLB root.
	const mirrored = g.indices[17] === original.indices[2];
	return attachHand( body.mesh, p, cloth.hands, mirrored, performing, body.step, playing, pipaCurl ) ?? body;
}
function garment(
	original: Geometry,
	p: number,
	g: Geometry,
	base: number,
	stride: number,
	performing: boolean,
	cloth: ReturnType<typeof silkCache>,
	playing: boolean
) {
	const leftMotion = settleTrack( 1 ), rightMotion = settleTrack( -1 );
	const delta = new Float32Array( 3 );
	const { positions: src, indices: idx, uvs: uv } = g, n = src.length / 3;
	if ( (p === 1 && base === 73) || (p === 3 && base === 343) ) {
		const keep: number[] = [];
		for ( let i = 0; i < idx.length; i += 3 ) {
			const a = original.indices[Math.floor( i / stride ) * 3]!;
			if ( (performing || playing) && (p === 1 ? a >= 49 && a <= 68 : a >= 176 && a <= 195) ) continue;
			keep.push( idx[i]!, idx[i + 1]!, idx[i + 2]! );
		}
		const mesh = { ...g, indices: new Uint32Array( keep ) };
		if ( !cloth || !uv ) return { mesh };
		const sample = cloth.sample, animated = src.slice();
		const skirt = Array.from( { length: n }, ( _, i ) => i ).filter( i =>
			uv[i * 2]! > 327 / 512 && src[i * 3 + 1]! < 10.94
		);
		return {
			mesh: { ...mesh, positions: animated, dynamicVertices: true },
			step( t: number ) {
				for ( const i of skirt ) {
					const j = i * 3, x = src[j]!, y = src[j + 1]!, z = src[j + 2]!;
					const fall = phase( 10.94 - y, 0, 5.6 );
					sample( t, true, .5 + x / 4.7, (y - 5.3) / 5.64, delta );
					animated[j] = x + fall * delta[0]! * .46;
					animated[j + 1] = y + fall * delta[2]! * .29;
					animated[j + 2] = z - fall * delta[1]! * .5;
				}
				return animated;
			}
		};
	}
	if ( !performing && p === 2 && base === 396 ) {
		const positions = src.slice(), normals = g.normals?.slice();
		if ( normals ) fitRibs( positions, normals );
		return { mesh: { ...g, positions, normals, vertices: undefined } };
	}
	if ( !performing || p !== 2 || base !== 396 || !uv || !g.joints || !g.weights || !g.normals ) return { mesh: g };
	// The cloth and skin share a single painted island on the original 512x256 atlas.
	// Copy only that island's faces for a moving layer. Keep its UVs and weights.
	const ids = new Map<number, number>(), indices = Array.from( idx );
	for ( let i = 0; i < idx.length; i += stride ) {
		const k = i / stride * 3, tri = original.indices.slice( k, k + 3 );
		if (
			!tri.every( j =>
				uv[2 * j]! * 512 >= 211 && uv[2 * j]! * 512 <= 327 && uv[2 * j + 1]! * 256 >= 98 &&
				Math.abs( src[j * 3]! ) < 1.6
			)
		) continue;
		if ( !tri.some( j => src[3 * j + 1]! > 12 ) ) continue;
		for ( const j of idx.subarray( i, i + stride ) ) {
			if ( !ids.has( j ) ) ids.set( j, n + ids.size );
			indices.push( ids.get( j )! );
		}
	}
	function extend( a: Float32Array, width: number ) {
		const out = new Float32Array( (n + ids.size) * width );
		out.set( a );
		for ( const [from, to] of ids ) out.set( a.subarray( from * width, (from + 1) * width ), to * width );
		return out;
	}
	const positions = extend( src, 3 ), uvs = extend( uv, 2 ), normals = extend( g.normals, 3 );
	const joints = new Uint32Array( extend( new Float32Array( g.joints ), 4 ) );
	const weights = extend( g.weights, 4 );

	// Refine just the front of the painted torso. Interpolate each original
	// triangle's weights so the new samples stay on its animated surface.
	const points = Array.from( positions ), tex = Array.from( uvs ), normal = Array.from( normals );
	const bones = Array.from( joints ), influences = Array.from( weights );
	const triangles: number[] = [];
	const edges = new Map<string, number>();
	function midpoint( a: number, b: number ) {
		const key = Math.min( a, b ) + ":" + Math.max( a, b );
		const cached = edges.get( key );
		if ( cached !== undefined ) return cached;
		const id = points.length / 3;
		edges.set( key, id );
		for ( const dst of [ points, normal ] ) {
			for ( let k = 0; k < 3; k++ ) dst.push( (dst[a * 3 + k]! + dst[b * 3 + k]!) * .5 );
		}
		tex.push( 0, 0 );
		const mix = new Map<number, number>();
		for ( const i of [ a, b ] ) {
			for ( let j = 0; j < 4; j++ ) {
				const bone = bones[4 * i + j]!, w = influences[4 * i + j]!;
				if ( w ) mix.set( bone, (mix.get( bone ) ?? 0) + w * .5 );
			}
		}
		const list = [ ...mix ].sort( ( a, b ) => b[1] - a[1] ).slice( 0, 4 );
		const total = list.reduce( ( s, v ) => s + v[1], 0 ) || 1;
		for ( let k = 0; k < 4; k++ ) {
			bones.push( list[k]?.[0] ?? 0 );
			influences.push( (list[k]?.[1] ?? 0) / total );
		}
		return id;
	}
	function refine( a: number, b: number, c: number, depth: number ) {
		if ( !depth ) {
			triangles.push( a, b, c );
			return;
		}
		const ab = midpoint( a, b ), bc = midpoint( b, c ), ca = midpoint( c, a );
		refine( a, ab, ca, depth - 1 );
		refine( ab, b, bc, depth - 1 );
		refine( ca, bc, c, depth - 1 );
		refine( ab, bc, ca, depth - 1 );
	}
	const coarse: number[] = [];
	for ( let i = 0; i < indices.length; i += 3 ) {
		const a = indices[i]!, b = indices[i + 1]!, c = indices[i + 2]!;
		const skin = ids.has( a ) && ids.has( b ) && ids.has( c ) &&
			Math.min( src[3 * a + 2]!, src[3 * b + 2]!, src[3 * c + 2]! ) > .05;
		if ( skin ) refine( a, b, c, stride === 3 ? 4 : 2 );
		else coarse.push( a, b, c );
	}
	// Match shared edge subdivisions on the unmodified shoulder and side faces.
	// Otherwise the joint blends pull the two sides of an edge apart.
	function stitch( a: number, b: number, c: number ) {
		for ( const [x, y, z] of [ [ a, b, c ], [ b, c, a ], [ c, a, b ] ] as const ) {
			const mid = edges.get( Math.min( x, y ) + ":" + Math.max( x, y ) );
			if ( mid === undefined ) continue;
			stitch( x, mid, z );
			stitch( mid, y, z );
			return;
		}
		triangles.push( a, b, c );
	}
	for ( let i = 0; i < coarse.length; i += 3 ) stitch( coarse[i]!, coarse[i + 1]!, coarse[i + 2]! );

	fitRibs( points, normal );
	const mobile: number[] = [], mobility: number[] = [];
	const colors = new Float32Array( points.length / 3 * 4 ).fill( 1 );
	for ( let i = 0; i < points.length / 3; i++ ) {
		if ( !ids.has( i ) && i < n + ids.size ) continue;
		const x = Math.abs( points[i * 3]! ), y = points[i * 3 + 1]!, z = points[i * 3 + 2]!;
		tex[2 * i] = (233 + x * 18) / 512;
		tex[2 * i + 1] = (238 - 5 * (y - 11)) / 256;
		const front = phase( z, .39, .45 );
		const k = i * 3, signed = points[k]!;
		const inset = torsoInset( signed, y ) * front;
		// Anchor at the sternum, ribs, underarms and collar. Move the
		// refined surface and its original cage together, without scaling.
		const distance = Math.hypot( (Math.abs( signed + .01 ) - .59) / .64, (y - 12.61) / .72 );
		const weight = front * (1 - phase( distance, .19, .81 )) * phase( Math.abs( signed + .01 ), .02, .24 );
		if ( weight > 0 ) {
			mobile.push( k );
			mobility.push( weight );
		}
		if ( inset > 0 ) {
			points[k + 2] = z - inset;
			// Transform the original smooth normal by the inverse transpose
			// of the displacement, including across duplicate UV seam vertices.
			const dx = (torsoInset( signed + .005, y ) - torsoInset( signed - .005, y )) * 100;
			const dy = (torsoInset( signed, y + .005 ) - torsoInset( signed, y - .005 )) * 100;
			const nz = normal[k + 2]!, nx = normal[k]! + nz * dx * front, ny = normal[k + 1]! + nz * dy * front;
			const len = Math.hypot( nx, ny, nz ) || 1;
			normal[k] = nx / len;
			normal[k + 1] = ny / len;
			normal[k + 2] = nz / len;
		}
		const dx = Math.abs( signed + .01 ) - .68, dy = y - 12.59;
		const radius = Math.hypot( dx * .9, dy );
		const arc = Math.hypot( (dx + .09) / .59, (dy - .02) / .51 );
		const contact = phase( -dy, .01, .32 ) * Math.exp( -(((arc - .98) / .213) ** 2) );
		const contour = 1 - Math.exp( -arc * arc * 1.6 );
		const shade = .32 * inset +
			front * (.156 * contact + .08 * contour * phase( y, 11.9, .28 ) * (1 - phase( y, 12.66, .62 )));
		const tint = front * (.22 * (1 - phase( radius, .069, .096 )) + .19 * (1 - phase( radius, .017, .041 )));
		colors.set( [ 1 - shade * .79 - tint * .41, 1 - shade - tint, 1 - shade - tint * .8, 1 ], 4 * i );
	}
	const animated = new Float32Array( points );
	const mesh: Geometry = {
		...g,
		positions: animated,
		uvs: new Float32Array( tex ),
		normals: new Float32Array( normal ),
		joints: new Uint32Array( bones ),
		weights: new Float32Array( influences ),
		colors,
		indices: new Uint32Array( triangles ),
		dynamicVertices: true
	};
	// Gather from the neckline down. Only the cloth above the moving fold
	// slides. Keep the rest on its original triangles, so the silhouette
	// never balloons forward or sideways as the hands take hold.
	function step( t: number, offset?: readonly [number, number] ) {
		const left = silkGrip( t, 1 ), right = silkGrip( t, -1 );
		const l = leftMotion( t ), r = rightMotion( t );
		// Both sides follow the torso's four-second rotation with a slight lag.
		// Taps add a smaller, independent lateral impulse on the contacted side.
		const sway = .048 * phase( t, 4.35, .8 ) * Math.sin( (t % 4) * Math.PI / 2 - .48 );
		for ( let i = 0; i < mobile.length; i++ ) {
			const k = mobile[i]!, s = points[k]! > 0 ? 1 : -1;
			const tap = offset?.[s === 1 ? 1 : 0] ?? 0, travel = s === 1 ? l : r;
			animated[k] = points[k]! + (sway - s * (.13 * travel + .37 * tap)) * mobility[i]!;
			animated[k + 1] = points[k + 1]! + (travel + tap) * mobility[i]!;
		}
		for ( const [from, to] of ids ) {
			const i = from * 3, j = to * 3, x = src[i]!, y = src[i + 1]!, z = src[i + 2]!;
			const u = t - .18 * (1 - phase( x, -.35, .7 ));
			const draw = silkDraw( u );
			const height = Math.max( 0, y - 11.54 );
			const hem = 11.37 + .15 * height + .024 * Math.sin( 7 * height + 3 * x );
			const travel = Math.max( 0, y - hem );
			const slide = Math.max( 0, travel - 2.87 * (1 - draw) );
			const level = y - slide;
			const blend = phase( slide, 0, .4 );
			// Width and depth at the waist, ribs and shoulders measured from
			// primitive 2. Carry the upper edge down over this fixed envelope.
			const ribs = phase( level, 11.66, .84 ), collar = phase( level, 12.96, 1.12 );
			const spread = 1.01 + .25 * ribs;
			const across = Math.min( 1, Math.abs( x ) / 1.24 );
			const width = x * spread / 1.24;
			const front = (.99 + .304 * ribs - .8 * collar) * (1 - .34 * across ** 4);
			const back = -(.74 + .33 * ribs) * (1 - .34 * across ** 2);
			const depth = back + (front - back) * phase( z, -.56, .89 );
			cloth?.sample( t, false, .5 + x / 2.6, (y - 11.54) / 2.65, delta );
			const fold = blend * phase( height, 0, .55 );
			animated[j] = .086 * fold * delta[0]! + x * 1.026 * (1 - blend) + width * blend;
			animated[j + 1] = level + fold * .062 * delta[2]!;
			animated[j + 2] = (z * 1.025 + .012 * Math.sign( z )) * (1 - blend) +
				(depth + Math.sign( depth ) * fold * .046 * delta[1]!) * blend;
			animated[j] = torsoX( animated[j]!, animated[j + 1]!, animated[j + 2]! );
			// Pin the contact patch and taper the tension into the simulated folds.
			const s = x > 0 ? 1 : -1, pin = s === 1 ? left : right;
			const dx = x - (s * .5 - .01), dy = y - 13.87;
			const influence = pin.hold * phase( z, 0, .29 ) * (1 - phase( Math.hypot( dx / .55, dy / .92 ), .08, 1 ));
			if ( influence > 0 ) {
				animated[j] = animated[j]! + influence * (pin.x + dx - animated[j]!);
				animated[j + 1] = animated[j + 1]! + influence * (pin.y + dy * (1 - .82 * pin.draw) - animated[j + 1]!);
				animated[j + 2] = animated[j + 2]! + influence * (pin.z + .26 * dy - animated[j + 2]!);
			}
		}
		return animated;
	}
	return { mesh, step };
}

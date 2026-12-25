/*
===========================================================================

weapon-light.ts - the strip a weapon's light sheet is drawn on

Port-only, custom (contracts/decor.ts). The light is one more primitive of the
assembled character, on the weapon's own bone: whatever poses, culls, fades or
portrays the weapon does the same to its light.

The strip is a line of cross sections along the weapon. Each knows where the
metal's middle is and how wide it is there, so a bow shines along its curve and
an axe around its head. The shader turns the sections to the camera
(weaponLightShader) and plays two layers of the sheet on them, one behind the
metal and one over it. The sheet was drawn around a blade of its own: along the
weapon only that blade's part stretches, and across it the picture's edge is
laid on the metal's.

Every native weapon is modelled along +Z of the body, flat in Y, with the hand
near the same height (measured on the published models), so the outline needs no
guess about which way a weapon points.

===========================================================================
*/
import type { CharacterPrimitive } from "@/engine/contracts/character";
import type { DecorBlade, DecorLight, SheetLoop } from "@/engine/contracts/decor";
import type { WorldMaterial } from "@/engine/contracts/scene";
import { D3DBLEND_INVSRCALPHA, D3DBLEND_ONE } from "./blend-state";

// The height of the hand on a body in its bind pose.
const HAND_Z = -0.3;
// A weapon held this near its middle shines from end to end, any other from its
// guard, the widest place this near above the hand.
const MIDDLE_HOLD = 0.3;
const GUARD_REACH = 0.3;
// World units a unit of the sheet is; a dagger's or a polearm's light keeps
// near that size, whatever its length.
const MIN_UNIT = 0.013;
const MAX_UNIT = 0.024;
// The front layer lies at most this share of the picture's half height over the
// weapon's middle.
const FRONT_LIFT = 0.2;
// How much of the scene a full light hides.
const LIGHT_COVER = 0.75;
// Cross sections on the weapon, and the widest half width the light follows, as
// a share of the picture's half height.
const SECTIONS = 16;
const MAX_EDGE = 0.45;
// A section's two sides, on two layers: back, then front.
const SIDES = [ -1, 1 ] as const;
const LAYERS = [ 0, 1 ] as const;
const CORNERS = 2;
const TRIANGLES = [ 0, 1, 2, 2, 1, 3 ] as const;
const XYZ = 3;
const LANES = 4;

/*
================
Section

The metal at one height: its middle, and half its width.
================
*/
interface Section {
	readonly z: number;
	x: number;
	y: number;
	edge: number;
}

/*
================
smooth

Each value drawn to its neighbours', so that a spike does not kink the light.
================
*/
function smooth( values: readonly number[] ): number[] {
	return values.map( ( value, i ) => (value * 2 + (values[i - 1] ?? value) + (values[i + 1] ?? value)) / LANES );
}

/*
================
slice

The box around the mesh between two heights: what of its triangles' edges
passes there. Undefined where there is no metal.
================
*/
function slice( positions: Float32Array, indices: Uint32Array, from: number, to: number ) {
	const box = { left: Infinity, right: -Infinity, near: Infinity, far: -Infinity };
	for ( let i = 0; i < indices.length; i++ ) {
		const a = indices[i]! * XYZ, b = indices[i % XYZ === XYZ - 1 ? i - 2 : i + 1]! * XYZ;
		const az = positions[a + 2]!, bz = positions[b + 2]!;
		if ( Math.max( az, bz ) < from || Math.min( az, bz ) > to ) continue;
		// The edge's part within the slice, by its two ends.
		for ( const end of [ from, to ] ) {
			const t = az === bz ? 0 : Math.min( 1, Math.max( 0, (end - az) / (bz - az) ) );
			const x = positions[a]! + (positions[b]! - positions[a]!) * t;
			const y = positions[a + 1]! + (positions[b + 1]! - positions[a + 1]!) * t;
			box.left = Math.min( box.left, x );
			box.right = Math.max( box.right, x );
			box.near = Math.min( box.near, y );
			box.far = Math.max( box.far, y );
		}
	}
	return box.left <= box.right ? box : undefined;
}

/*
================
outline

SECTIONS cross sections from one height to another, smoothed. A gap takes
the section before it.
================
*/
function outline( positions: Float32Array, indices: Uint32Array, from: number, to: number ): Section[] {
	const step = (to - from) / SECTIONS, rows: Section[] = [];
	for ( let i = 0; i < SECTIONS; i++ ) {
		const low = from + step * i, box = slice( positions, indices, low, low + step );
		const last = rows[i - 1] ?? { x: 0, y: 0, edge: 0 };
		rows.push( {
			z: low + step / 2,
			x: box ? (box.left + box.right) / 2 : last.x,
			y: box ? (box.near + box.far) / 2 : last.y,
			edge: box ? (box.right - box.left) / 2 : last.edge
		} );
	}
	const xs = smooth( rows.map( row => row.x ) ), ys = smooth( rows.map( row => row.y ) );
	const edges = smooth( rows.map( row => row.edge ) );
	return rows.map( ( row, i ) => ({ z: row.z, x: xs[i]!, y: ys[i]!, edge: edges[i]! }) );
}

/*
================
lightStart

Where the light begins: the guard above the hand, or the weapon's lower end when
it is held near its middle, and which of the two it is.
================
*/
function lightStart( positions: Float32Array, indices: Uint32Array, low: number, high: number ) {
	const length = high - low;
	if ( HAND_Z - low > length * MIDDLE_HOLD ) return { start: low, middle: true };
	const hand = Math.max( low, HAND_Z ), step = length * GUARD_REACH / SECTIONS;
	let guard = hand, widest = 0;
	for ( let i = 0; i < SECTIONS; i++ ) {
		const box = slice( positions, indices, hand + step * i, hand + step * (i + 1) );
		const width = box ? box.right - box.left : 0;
		if ( width <= widest ) continue;
		widest = width;
		guard = hand + step * (i + 0.5);
	}
	return { start: guard, middle: false };
}

/*
================
stripMaterial

Unlit, over the scene by its own coverage, its clock one texture motion a loop
(the shader reads the scroll as its time).
================
*/
function stripMaterial( loop: SheetLoop ): WorldMaterial {
	return {
		lightStrip: true,
		blend: true,
		blendPair: { source: D3DBLEND_ONE, destination: D3DBLEND_INVSRCALPHA },
		doubleSided: true,
		depthWrite: false,
		unlit: true,
		fogDisabled: true,
		alphaCutoff: 0,
		color: [ 1, 1, 1, 1 ],
		uvVelocity: [ 0, 0, 0, 0, 1 / loop.seconds, 0 ]
	};
}

/*
================
stripSections

The outline and its ends, each with its place along the picture, 0 to 1.
================
*/
function stripSections( metal: readonly Section[], start: number, high: number, unit: number, blade: DecorBlade ) {
	const first = metal[0]!, last = metal.at( -1 )!, whole = blade.guard + blade.length + blade.tip;
	const onBlade = ( z: number ) => (blade.guard + (z - start) / (high - start) * blade.length) / whole;
	return [
		{ ...first, z: start - blade.guard * unit, along: 0 },
		{ ...first, z: start, along: onBlade( start ) },
		...metal.map( section => ({ ...section, along: onBlade( section.z ) }) ),
		{ ...last, z: high, along: onBlade( high ) },
		{ ...last, z: high + blade.tip * unit, along: 1 }
	];
}

/*
================
weaponLightStrip

The light of a weapon's primitive, as a primitive on the same bone, and which
of its sheets it plays; none for a mesh without one. image is where that sheet
will stand among the assembly's images.

A vertex holds a section's middle, the weapon's axis as long as the picture is
half high as its normal, its place on the picture as its uv, and as its colour
the metal's half width, the drawn blade's, and the sheet's columns and rows;
its second uv holds the frames of a layer and the layer.
================
*/
export function weaponLightStrip(
	weapon: CharacterPrimitive,
	light: DecorLight,
	image: number
): { readonly primitive: CharacterPrimitive; readonly sheet: ImageBitmap; } | undefined {
	const { positions, indices, joints, weights } = weapon.geometry, { blade, loop } = light;
	if ( !joints || !weights || !indices.length ) return undefined;
	let low = Infinity, high = -Infinity;
	for ( let i = 2; i < positions.length; i += XYZ ) {
		low = Math.min( low, positions[i]! );
		high = Math.max( high, positions[i]! );
	}
	const { start, middle } = lightStart( positions, indices, low, high );
	if ( high <= start ) return undefined;
	const unit = Math.min( MAX_UNIT, Math.max( MIN_UNIT, (high - start) / blade.length ) ), reach = blade.side * unit;
	const sections = stripSections( outline( positions, indices, start, high ), start, high, unit, blade );
	const strip = {
		positions: [] as number[],
		normals: [] as number[],
		uvs: [] as number[],
		maskUVs: [] as number[],
		colors: [] as number[],
		indices: [] as number[]
	};
	for ( const layer of LAYERS ) {
		const base = strip.positions.length / XYZ;
		for ( const section of sections ) {
			for ( const side of SIDES ) {
				strip.positions.push( section.x, section.y, section.z );
				strip.normals.push( 0, 0, reach );
				strip.uvs.push( section.along, side );
				strip.maskUVs.push( loop.frames, layer );
				strip.colors.push(
					Math.min( MAX_EDGE, section.edge / reach ),
					blade.edge / blade.side,
					loop.columns,
					loop.rows
				);
			}
		}
		for ( let i = 1; i < sections.length; i++ ) {
			strip.indices.push( ...TRIANGLES.map( corner => base + (i - 1) * CORNERS + corner ) );
		}
	}
	const count = strip.positions.length / XYZ;
	const primitive: CharacterPrimitive = {
		name: weapon.name,
		node: weapon.node,
		joints: weapon.joints,
		inverseBind: weapon.inverseBind,
		image,
		geometry: {
			positions: new Float32Array( strip.positions ),
			normals: new Float32Array( strip.normals ),
			uvs: new Float32Array( strip.uvs ),
			maskUVs: new Float32Array( strip.maskUVs ),
			colors: new Float32Array( strip.colors ),
			indices: new Uint32Array( strip.indices ),
			// A weapon is rigid: every vertex rides its first one's bone.
			joints: Uint32Array.from( { length: count * LANES }, ( _, i ) => joints[i % LANES]! ),
			weights: Float32Array.from( { length: count * LANES }, ( _, i ) => weights[i % LANES]! ),
			transform: weapon.geometry.transform,
			material: stripMaterial( loop )
		}
	};
	return { primitive, sheet: middle ? light.middle : light.end };
}

/*
================
weaponLightShader

The strip's entry points, after the geometry shader's own text: skinning, fades
and the reflection's clip plane stay with its vertexBody and shadeGeometry. The
strip borrows their varyings: uv is the place on the picture, color the metal
and the sheet, maskUV its frames and layer, sphereUV how much of it is seen.

vsStrip turns a section to the camera: its side is across both the weapon and
the line of sight, so a weapon seen end on has no side, and its light dims
away. The front layer is drawn as if it lay over the metal's near face.
================
*/
export function weaponLightShader(): string {
	return `
@vertex fn vsStrip(@location(0) position:vec3f,@location(1) normal:vec3f,@location(2) uv:vec2f,@location(3) color:vec4f,@location(4) maskUV:vec2f,@builtin(instance_index) i:u32,@builtin(vertex_index) vertex:u32)->Out {
 var o=vertexBody(position,normal,uv,vec4f(1),maskUV,i,vertex);
 var view=transform;if(waterPass.plane.w>0.5){view=waterPass.matrix;}
 let world=vec3f(o.worldXZ.x,o.worldY,o.worldXZ.y);let reach=length(o.normal);let axis=o.normal/max(reach,0.000001);
 let right=vec3f(view[0].x,view[1].x,view[2].x);let up=vec3f(view[0].y,view[1].y,view[2].y);
 let ahead=vec3f(view[0].w,view[1].w,view[2].w);let clip=view*vec4f(world,1);
 // The line of sight: the camera's own axes scaled by where the point is on
 // screen, or its one direction when the view has no perspective.
 let seenFrom=right*clip.x/dot(right,right)+up*clip.y/dot(up,up)+ahead*clip.w;
 let sight=normalize(select(cross(right,up),seenFrom,dot(ahead,ahead)>0.0));
 let across=cross(sight,axis);let seen=length(across);let side=across/max(seen,0.0001);
 let place=world+side*uv.y*reach;o.position=view*vec4f(place,1);
 if(maskUV.y>0.5){
  let near=view*vec4f(place-sight*min(color.x,${FRONT_LIFT})*reach,1);
  o.position.z=near.z/near.w*o.position.w;
 }
 o.uv=uv;o.color=color;o.sphereUV=vec2f(smoothstep(0.03,0.24,seen),0.0);
 return o;
}
fn stripPicture(index:f32,sheet:vec2f,at:vec2f)->vec3f {
 let edge=0.5*sheet/vec2f(textureDimensions(albedo));
 // Whole numbers: a device may round 6.0 / 6.0 down, and look past the sheet.
 let number=u32(index);let columns=u32(sheet.x);
 let cell=vec2f(vec2u(number%columns,number/columns));
 return textureSampleLevel(albedo,textureSampler,(cell+clamp(at,edge,1.0-edge))/sheet,0,0.0).rgb;
}
@fragment fn fsStrip(input:Out,@builtin(front_facing) frontFacing:bool)->@location(0) vec4f {
 var plain=input;plain.uv=vec2f(0.5);plain.color=vec4f(1);plain.maskUV=vec2f(0);
 let shown=shadeGeometry(plain,frontFacing).a*input.sphereUV.x;
 // Across the weapon: on the metal the drawn blade is scaled to it, beyond it
 // the picture keeps its size.
 let far=abs(input.uv.y);let metal=max(input.color.x,0.0001);let drawn=input.color.y;
 let off=select(far-metal+drawn,far/metal*drawn,far<metal);
 let at=vec2f(input.uv.x,0.5-sign(input.uv.y)*min(off,1.0)*0.5);
 // The clock: the strip's scrolling texture (stripMaterial), a loop a unit.
 let sheet=round(input.color.zw);let frames=round(input.maskUV.x);let time=fract(material.uvU.z)*frames;
 let first=select(0.0,frames,input.maskUV.y>0.5);let frame=min(floor(time),frames-1.0);
 let light=mix(stripPicture(first+frame,sheet,at),stripPicture(first+select(frame+1.0,0.0,frame+1.0>=frames),sheet,at),fract(time))*shown;
 // Light that also covers: pure light would wash out on a bright street.
 return vec4f(light,max(light.r,max(light.g,light.b))*${LIGHT_COVER});
}
`;
}

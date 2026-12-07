/*
===========================================================================

cloth-gpu-plan.ts - a cloth mesh's solver data, laid out for the GPU

The GPU cloth pass (device/cloth-pass.ts) runs cloth.ts's solver in
compute. It works in slot space (cloth-stream.ts clothStreamSlots): every
vertex a step integrates (free ones and pin 2) and every constraint
endpoint is a slot, so the solver never touches another vertex, and a
slot's state sits next to its stream entry.

One plan a mesh, shared by every wearer: a header, then

- a record a slot: its vertex, its pin, its rest position and normal
  (what the anchor skins; a missing normal is +Y, as cloth-skin.ts);
- a record an integrated slot, in vertex order (the gust gate's random
  order): its slot, gravity and wind weights (cloth.ts createCloth);
- a record a constraint, in solving order (data.order): its two slots,
  rest length and each endpoint's share of a correction.

Every value is computed here as cloth.ts computes it (Math.fround), so the
GPU starts from the same float32 constants.

===========================================================================
*/
import type { Geometry } from "@/engine/contracts/geometry";
import type { ClothData } from "./cloth";

// The header's words: counts, record offsets and the cloth constants.
export const CLOTH_PLAN_SLOTS = 0;
export const CLOTH_PLAN_INTEGRATED = 1;
export const CLOTH_PLAN_EDGES = 2;
export const CLOTH_PLAN_SLOTS_AT = 3;
export const CLOTH_PLAN_INTEGRATED_AT = 4;
export const CLOTH_PLAN_EDGES_AT = 5;
export const CLOTH_PLAN_DAMPING = 6;
export const CLOTH_PLAN_WIND_PERIOD = 7;
export const CLOTH_PLAN_HEADER_WORDS = 8;
// A slot record: vertex, pin, rest x y z, normal x y z.
export const CLOTH_SLOT_WORDS = 8;
export const CLOTH_SLOT_VERTEX = 0;
export const CLOTH_SLOT_PIN = 1;
export const CLOTH_SLOT_REST = 2;
export const CLOTH_SLOT_NORMAL = 5;
// An integrated record: slot, gravity Y, wind weight, a zero.
export const CLOTH_INTEGRATED_WORDS = 4;
// A constraint record: slot a, slot b, rest, share a, share b, zeros.
export const CLOTH_EDGE_WORDS = 8;
// cloth.ts createCloth: gravity's scale.
const GRAVITY_SCALE = -5;
// A position's and a normal's floats.
const VECTOR = 3;
// A missing normal (cloth-skin.ts).
const UP = 1;

/*
================
ClothGpuPlan

The packed words, and the counts the schedule and the pass size by.
================
*/
export type ClothGpuPlan = {
	readonly words: Uint32Array;
	readonly slots: Int32Array;
	readonly integrated: number;
	readonly edges: number;
};

/*
================
SlotInput / EdgeInput
================
*/
type SlotInput = { mesh: Geometry; data: ClothData; vertex: number; };
type EdgeInput = { data: ClothData; slotOf: ReadonlyMap<number, number>; };

/*
================
writeSlot
================
*/
function writeSlot( floats: Float32Array, words: Uint32Array, at: number, input: SlotInput ) {
	const { mesh, data, vertex } = input, v = vertex * VECTOR;
	words[at + CLOTH_SLOT_VERTEX] = vertex;
	words[at + CLOTH_SLOT_PIN] = data.pins[vertex]!;
	for ( let n = 0; n < VECTOR; n++ ) floats[at + CLOTH_SLOT_REST + n] = mesh.positions[v + n]!;
	floats[at + CLOTH_SLOT_NORMAL] = mesh.normals?.[v] ?? 0;
	floats[at + CLOTH_SLOT_NORMAL + 1] = mesh.normals?.[v + 1] ?? UP;
	floats[at + CLOTH_SLOT_NORMAL + 2] = mesh.normals?.[v + 2] ?? 0;
}

/*
================
writeEdges

The constraints in solving order, endpoints as slots.
================
*/
function writeEdges( floats: Float32Array, words: Uint32Array, at: number, input: EdgeInput ) {
	const { data, slotOf } = input;
	for ( let edge = 0; edge < data.order.length; edge++ ) {
		const constraint = data.constraints[data.order[edge]!]!, a = constraint[0], b = constraint[1];
		const sum = Math.fround( data.mobility[a]! + data.mobility[b]! ), e = at + edge * CLOTH_EDGE_WORDS;
		words[e] = slotOf.get( a )!;
		words[e + 1] = slotOf.get( b )!;
		floats[e + 2] = constraint[2];
		floats[e + 3] = Math.fround( data.mobility[a]! / sum );
		floats[e + 4] = Math.fround( data.mobility[b]! / sum );
	}
}

/*
================
createClothGpuPlan

mesh's plan for slots (clothStreamSlots of data). Throws when a
constraint endpoint or an integrated vertex is not a slot, which
clothStreamSlots rules out.
================
*/
export function createClothGpuPlan( mesh: Geometry, data: ClothData, slots: Int32Array ): ClothGpuPlan {
	const slotOf = new Map<number, number>();
	for ( let k = 0; k < slots.length; k++ ) slotOf.set( slots[k]!, k );
	const integrated: number[] = [];
	for ( let i = 0; i < data.pins.length; i++ ) {
		if ( data.pins[i] === 1 ) continue;
		if ( !slotOf.has( i ) ) throw Error( "Integrated cloth vertex outside the stream" );
		integrated.push( i );
	}
	const slotsAt = CLOTH_PLAN_HEADER_WORDS, integratedAt = slotsAt + slots.length * CLOTH_SLOT_WORDS;
	const edgesAt = integratedAt + integrated.length * CLOTH_INTEGRATED_WORDS;
	const words = new Uint32Array( edgesAt + data.order.length * CLOTH_EDGE_WORDS );
	const floats = new Float32Array( words.buffer );
	words.set( [ slots.length, integrated.length, data.order.length, slotsAt, integratedAt, edgesAt ] );
	floats[CLOTH_PLAN_DAMPING] = data.damping;
	words[CLOTH_PLAN_WIND_PERIOD] = data.windPeriod;
	for ( let k = 0; k < slots.length; k++ ) {
		writeSlot( floats, words, slotsAt + k * CLOTH_SLOT_WORDS, { mesh, data, vertex: slots[k]! } );
	}
	for ( let k = 0; k < integrated.length; k++ ) {
		const at = integratedAt + k * CLOTH_INTEGRATED_WORDS, weight = data.mobility[integrated[k]!]!;
		words[at] = slotOf.get( integrated[k]! )!;
		floats[at + 1] = Math.fround( (data.gravityMobility * weight + 1) * data.gravity * GRAVITY_SCALE );
		floats[at + 2] = Math.fround( data.windMobility * weight + 1 );
	}
	for ( const constraint of data.constraints ) {
		if ( !slotOf.has( constraint[0] ) || !slotOf.has( constraint[1] ) ) {
			throw Error( "Cloth constraint outside the stream" );
		}
	}
	writeEdges( floats, words, edgesAt, { data, slotOf } );
	return { words, slots, integrated: integrated.length, edges: data.order.length };
}

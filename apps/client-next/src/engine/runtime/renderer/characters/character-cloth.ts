/*
===========================================================================

character-cloth.ts - cloth solvers and the palettes they read

Owns a batch's cloth solvers (one per cloth primitive: a cloth stream for
a skinned mesh, CPU vertices for an unskinned one) and the palettes a
solver asks for. A skinned cloth mesh is drawn skinned: the GPU skins its
vertices from the batch palette every frame, and the CPU runs the solver
only when a step falls due (cloth-stream.ts). The pose builds a CPU
skeleton only for the solver's own requests: a step, the frame the
simulation starts or stops, and an off frame whose pose it cannot keep.

===========================================================================
*/
import type { CharacterPrimitive } from "@/engine/contracts/character";
import type { PresentationRandom } from "@/engine/contracts/presentation-random";
import { createClothVertices } from "@/engine/foundation/animation/cloth-vertices";
import { createClothStream, type ClothPalettes } from "@/engine/foundation/animation/cloth-stream";
import { createClothGpuPlan, type ClothGpuPlan } from "@/engine/foundation/animation/cloth-gpu-plan";
import { createClothSchedule } from "@/engine/foundation/animation/cloth-schedule";
import type { GeometryCommands } from "../internal/gpu-contract";
import { createCharacterPoseInputs } from "@/engine/foundation/animation/animation-pose";
import {
	characterClothJoints,
	characterClothSlots,
	type createCharacterPlanCaches
} from "@/engine/foundation/animation/character-budget";
import type { CharacterPoses } from "./character-poses";
import type { GpuSockets, PaletteOut } from "./gpu-sockets";
import type { CharacterPose, GpuCloth, GroupFrame } from "./character-types";

// The cloth solver's random draws: [0, CLOTH_RANDOM_RANGE).
const CLOTH_RANDOM_RANGE = 32768;
const MATRIX_FLOATS = 16;

/*
================
createCharacterCloth
================
*/
export function createCharacterCloth(
	poses: CharacterPoses,
	planCaches: ReturnType<typeof createCharacterPlanCaches>,
	random: PresentationRandom | undefined,
	sockets: GpuSockets
) {
	// One cloth row's CPU palette for its solver (clothPalette), reused.
	let clothScratch = new Float32Array( 0 );
	// Each cloth mesh's GPU plan, shared by its wearers.
	const gpuPlans = new WeakMap<CharacterPrimitive, ClothGpuPlan>();
	// Where clothPalette asks the socket owner to write, reused.
	const clothOut: PaletteOut = { data: clothScratch, offset: 0, entries: undefined };
	// A cloth restart's scratch: the inputs its row's pose holds now
	// (keptClothPalette).
	const clothPoseNow = createCharacterPoseInputs();

	/*
	================
	clothRandom
	================
	*/
	function clothRandom() {
		if ( !random ) throw Error( "Missing shared presentation RNG for cloth" );
		return random.range( 0, CLOTH_RANDOM_RANGE );
	}

	/*
	================
	rowPose

	The pose of a cloth batch's one row, prepared this frame.
	================
	*/
	function rowPose( group: GroupFrame ): CharacterPose {
		const row = group.rows[0]!, pose = poses.resident( row.gid, row.model );
		if ( !pose ) throw Error( "Missing prepared character pose" );
		return pose;
	}

	/*
	================
	scratch

	The reused palette scratch, sized for primitive.
	================
	*/
	function scratch( primitive: CharacterPrimitive ): Float32Array {
		const floats = primitive.joints.length * MATRIX_FLOATS;
		if ( clothScratch.length < floats ) clothScratch = new Float32Array( floats );
		return clothScratch.subarray( 0, floats );
	}

	/*
	================
	clothPalette

	The CPU palette of a cloth batch's one row for primitive, for the
	solver: from the GPU bones read back when the GPU samples the pose and
	they landed (gpu-sockets.ts), else the CPU skeleton, and only what
	entries need (ClothPalettes current): the other entries of the scratch
	keep an earlier request's words, which the solver never reads.
	================
	*/
	function clothPalette( group: GroupFrame, primitive: CharacterPrimitive, entries?: Int32Array ): Float32Array {
		const pose = rowPose( group ), palette = scratch( primitive );
		clothOut.data = palette;
		clothOut.entries = entries;
		if ( sockets.palette( group.rows[0]!, pose, primitive, clothOut ) ) return palette;
		pose.palette( primitive, palette, 0, entries );
		return palette;
	}

	/*
	================
	keepClothPose

	An off cloth frame's pledge (ClothPalettes keep): copy the inputs of the
	row's pose, which the pose holds whether this frame sampled it or the
	level of detail held an earlier sample. A few numbers, no skeleton.
	================
	*/
	function keepClothPose( group: GroupFrame, p: number ): boolean {
		const pose = rowPose( group );
		let inputs = group.batch.clothInputs?.get( p );
		if ( !inputs ) {
			inputs = createCharacterPoseInputs();
			(group.batch.clothInputs ??= new Map()).set( p, inputs );
		}
		return pose.inputs( inputs );
	}

	/*
	================
	keptClothPalette

	The palette the row's pose gave primitive on the last frame
	keepClothPose kept. Only a restart asks for it: the pose is evaluated
	once more with those inputs, which builds the skeleton it held then,
	and given its own inputs back, which its next palette or socket builds
	again, bit for bit (animation-pose.ts restore). A new evaluator would
	cost a catalogue's registration per restart; this costs the ancestor
	chains of the joints entries names (ClothPalettes kept), and the next
	frame's palette streams see a new revision of the same skeleton.
	================
	*/
	function keptClothPalette(
		group: GroupFrame,
		p: number,
		primitive: CharacterPrimitive,
		entries: Int32Array
	): Float32Array {
		const row = group.rows[0]!, inputs = group.batch.clothInputs?.get( p );
		const pose = poses.resident( row.gid, row.model );
		if ( !inputs || !pose ) throw Error( "No kept cloth pose" );
		if ( !pose.inputs( clothPoseNow ) ) throw Error( "Unevaluated cloth pose" );
		const palette = scratch( primitive );
		pose.restore( inputs );
		pose.palette( primitive, palette, 0, entries );
		pose.restore( clothPoseNow );
		return palette;
	}

	/*
	================
	gpuPlan
	================
	*/
	function gpuPlan( primitive: CharacterPrimitive ): ClothGpuPlan {
		let plan = gpuPlans.get( primitive );
		if ( plan ) return plan;
		const slots = characterClothSlots( primitive.cloth!, planCaches );
		plan = createClothGpuPlan( primitive.geometry, primitive.cloth!, slots );
		gpuPlans.set( primitive, plan );
		return plan;
	}

	return {
		/*
		================
		gpu

		The batch's GPU solver of skinned primitive p (cloth-pass.ts), made
		on first use when the device runs it and the batch has no CPU stream
		for p yet; undefined otherwise (the CPU stream solves it). The CPU
		then decides only when the solver runs and its gusts: no skeleton.
		================
		*/
		gpu( group: GroupFrame, p: number, geometry: GeometryCommands ): GpuCloth | undefined {
			const batch = group.batch, primitive = group.model.primitives[p]!;
			const kept = batch.clothSchedules?.get( p );
			if ( kept ) return kept;
			if ( batch.clothStreams?.has( p ) || !geometry.clothAvailable?.() ) return undefined;
			const plan = gpuPlan( primitive );
			const cloth: GpuCloth = { schedule: createClothSchedule( primitive.cloth!, plan, clothRandom ), plan };
			(batch.clothSchedules ??= new Map()).set( p, cloth );
			return cloth;
		},
		/*
		================
		stream

		The batch's cloth stream of skinned primitive p, made on first use.
		Every wearer of the mesh shares its slot list and the palette entries
		they read with the plan.
		================
		*/
		stream( group: GroupFrame, p: number ) {
			const batch = group.batch, primitive = group.model.primitives[p]!;
			let cloth = batch.clothStreams?.get( p );
			if ( cloth ) return cloth;
			cloth = createClothStream(
				primitive,
				clothRandom,
				characterClothSlots( primitive.cloth!, planCaches ),
				characterClothJoints( primitive, planCaches )
			);
			(batch.clothStreams ??= new Map()).set( p, cloth );
			return cloth;
		},
		/*
		================
		vertices

		The batch's CPU cloth vertices of unskinned primitive p.
		================
		*/
		vertices( group: GroupFrame, p: number ) {
			const batch = group.batch;
			batch.cloth ??= new Map();
			let vertices = batch.cloth.get( p );
			if ( vertices ) return vertices;
			vertices = createClothVertices( group.model.primitives[p]!, clothRandom );
			batch.cloth.set( p, vertices );
			return vertices;
		},
		/*
		================
		palettes

		The palettes primitive p's solver reads. The batch's palette is the
		row's pose palette; a palette-stream batch has none on the CPU, so
		the solver builds it (clothPalette).
		================
		*/
		palettes( group: GroupFrame, p: number, streamed: boolean, palette: Float32Array ): ClothPalettes {
			const primitive = group.model.primitives[p]!;
			return {
				current( entries ) {
					return streamed ? clothPalette( group, primitive, entries ) : palette;
				},
				keep() {
					return keepClothPose( group, p );
				},
				kept( entries ) {
					return keptClothPalette( group, p, primitive, entries );
				}
			};
		}
	};
}

export type CharacterCloth = ReturnType<typeof createCharacterCloth>;

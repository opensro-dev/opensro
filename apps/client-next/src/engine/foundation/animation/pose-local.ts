/*
===========================================================================

pose-local.ts - every node's local translation, rotation and scale

Owns the TRS words an evaluation samples into and the per node/path pass
values beside them. The TRS of all nodes are three contiguous float32
arrays, so a new evaluation resets them to the rest pose in three copies;
each node's views into them stay stable for the pose's life.

The pass values serve two owners in turn. A blended evaluation
(pose-mixer.ts) accumulates each lane in them; a direct one keeps the TRS
it composed there, so the next direct evaluation can skip a node whose
sample is word-for-word the same (same). A blended pass therefore spoils
the retained samples, and the skeleton turns that reuse off after one.

===========================================================================
*/
import type { CharacterModel } from "@/engine/contracts/character";
import { PATH_ROTATION, PATH_SCALE, PATH_TRANSLATION, QUATERNION_WIDTH, VECTOR_WIDTH } from "./pose-channels";

/*
================
sameWords

Whether current holds previous's words, numerically with signed zeros
kept apart; a NaN never matches, so it always recomputes.
================
*/
function sameWords( current: Float32Array, previous: Float32Array ): boolean {
	for ( let c = 0; c < current.length; c++ ) {
		const value = current[c]!;
		if ( !Object.is( value, previous[c] ) || Number.isNaN( value ) ) return false;
	}
	return true;
}

/*
================
createLocalPose
================
*/
export function createLocalPose( model: CharacterModel ) {
	const restTranslations = new Float32Array( model.nodes.flatMap( n => [ ...n.translation ] ) ),
		restRotations = new Float32Array( model.nodes.flatMap( n => [ ...n.rotation ] ) ),
		restScales = new Float32Array( model.nodes.flatMap( n => [ ...n.scale ] ) );
	const translationData = restTranslations.slice(),
		rotationData = restRotations.slice(),
		scaleData = restScales.slice();
	const translations = model.nodes.map( ( _, i ) =>
		translationData.subarray( i * VECTOR_WIDTH, (i + 1) * VECTOR_WIDTH )
	);
	const rotations = model.nodes.map( ( _, i ) =>
		rotationData.subarray( i * QUATERNION_WIDTH, (i + 1) * QUATERNION_WIDTH )
	);
	const scales = model.nodes.map( ( _, i ) => scaleData.subarray( i * VECTOR_WIDTH, (i + 1) * VECTOR_WIDTH ) );
	// The pass values pack like the TRS above: one array per family, a
	// view per node. One typed array per node per family was three of the
	// five per-node allocations the 2026-12-07 heap window counted in
	// pose creation.
	const passTranslationData = new Float32Array( model.nodes.length * VECTOR_WIDTH ),
		passRotationData = new Float32Array( model.nodes.length * QUATERNION_WIDTH ),
		passScaleData = new Float32Array( model.nodes.length * VECTOR_WIDTH );
	const pass = model.nodes.map( ( _, i ) => [
		passTranslationData.subarray( i * VECTOR_WIDTH, (i + 1) * VECTOR_WIDTH ),
		passRotationData.subarray( i * QUATERNION_WIDTH, (i + 1) * QUATERNION_WIDTH ),
		passScaleData.subarray( i * VECTOR_WIDTH, (i + 1) * VECTOR_WIDTH )
	] );

	/*
	================
	trs

	Node n's current words for path.
	================
	*/
	function trs( n: number, path: number ): Float32Array {
		if ( path === PATH_TRANSLATION ) return translations[n]!;
		return path === PATH_ROTATION ? rotations[n]! : scales[n]!;
	}

	return {
		translations,
		rotations,
		scales,
		trs,
		/*
		================
		pass

		Node n's pass value for path (the mixer's lane value, or the direct
		sample retained).
		================
		*/
		pass: ( n: number, path: number ): Float32Array => pass[n]![path]!,
		/*
		================
		reset

		Every node back to its rest TRS.
		================
		*/
		reset() {
			translationData.set( restTranslations );
			rotationData.set( restRotations );
			scaleData.set( restScales );
		},
		/*
		================
		retain

		Keeps node n's composed TRS as its direct sample.
		================
		*/
		retain( n: number ) {
			pass[n]![PATH_TRANSLATION]!.set( translations[n]! );
			pass[n]![PATH_ROTATION]!.set( rotations[n]! );
			pass[n]![PATH_SCALE]!.set( scales[n]! );
		},
		/*
		================
		same

		Whether node n's TRS equals its retained direct sample.
		================
		*/
		same( n: number ): boolean {
			return sameWords( translations[n]!, pass[n]![PATH_TRANSLATION]! ) &&
				sameWords( rotations[n]!, pass[n]![PATH_ROTATION]! ) &&
				sameWords( scales[n]!, pass[n]![PATH_SCALE]! );
		}
	};
}

export type LocalPose = ReturnType<typeof createLocalPose>;

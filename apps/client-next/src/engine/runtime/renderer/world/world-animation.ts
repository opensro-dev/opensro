/*
===========================================================================

world-animation.ts - the world's moving parts: material colour timelines,
TEXTUREFACTOR pulses, texture motion, animated scenery poses and cloth

A scene build is a spawn: a native instance's material-modifier state is
born with the instance (identity texture matrix, timeline at zero, atlas
on its start frame), so a rebuilt scene starts every clock over. Group ids
are deterministic, and keying the clocks by id carried the accumulated
state across a leave-and-return - the Constantinople fountain came back
with the shear of the whole previous visit. Only the identical scene
object coming back keeps a clock: a device loss re-pends it (invalidate
passes retain), and its re-commit lands here with the same reference.

Animated scenery and cloth step only while the last selection walk found
them visible (activate).

===========================================================================
*/
import type { PresentationRandom } from "@/engine/contracts/presentation-random";
import type { WorldGroup, WorldScene } from "@/engine/contracts/scene";
import type { GeometryCommands, GeometryDraw } from "../internal/gpu-contract";
import { createClothVertices } from "@/engine/foundation/animation/cloth-vertices";
import { createCharacterPose } from "@/engine/foundation/animation/animation-pose";
import { createMaterialTimeline } from "@/engine/foundation/rendering/material-timeline";
import { createTextureAtlas } from "@/engine/foundation/rendering/texture-atlas";
import { createTextureFactorPulse } from "@/engine/foundation/rendering/texture-factor-pulse";
import { createTextureMotion } from "@/engine/foundation/rendering/texture-motion";

// The cloth RNG's range (native rand()).
const CLOTH_RANDOM_RANGE = 32768;
// The placement matrix's Z axis words, the cloth wind direction.
const AXIS_Z = 8;
const NO_BONES = new Float32Array( 0 );

type Pose = ReturnType<typeof createCharacterPose>;
type Timeline = { group: WorldGroup; clock: ReturnType<typeof createMaterialTimeline>; draw?: GeometryDraw; };
type Pulse = { group: WorldGroup; pulse: ReturnType<typeof createTextureFactorPulse>; draw?: GeometryDraw; };
type Motion = {
	group: WorldGroup;
	motion: ReturnType<typeof createTextureMotion> | ReturnType<typeof createTextureAtlas>;
	draw?: GeometryDraw;
};

/*
================
AnimationPorts

The shared presentation RNG, each group's resident draw, the drawn scene
(its models) and whether the last walk drew a group.
================
*/
export type AnimationPorts = {
	random?: PresentationRandom;
	draws: Map<WorldGroup, GeometryDraw>;
	scene: () => WorldScene | null;
	visible: ( group: WorldGroup ) => boolean;
};

/*
================
sameJson

Whether two authored records are equal (their JSON forms).
================
*/
function sameJson( a: unknown, b: unknown ): boolean {
	return JSON.stringify( a ) === JSON.stringify( b );
}

/*
================
createWorldAnimation
================
*/
export function createWorldAnimation( ports: AnimationPorts ) {
	const draws = ports.draws;
	const poses = new Map<string, { pose: Pose; revision: number; seconds: number | null; }>();
	const animationKeys = new Map<WorldGroup, string>(), animationVersions = new Map<WorldGroup, number>();
	let animated: WorldGroup[] = [], activeAnimated: WorldGroup[] = [];
	let dynamicAnimation = false;
	const clothMeshes = new Map<WorldGroup, ReturnType<typeof createClothVertices>>();
	// The cloth groups the last selection walk found in view; the others
	// pause (createClothVertices pause).
	const activeCloth = new Set<WorldGroup>();
	// The draw each cloth stream was last written to; a new draw needs it all.
	const clothDraws = new Map<WorldGroup, unknown>();
	const dirtyAnimation = new Set<WorldGroup>();
	let timelines: Timeline[] = [], pulses: Pulse[] = [], motions: Motion[] = [];
	// The scene object the material clocks belong to.
	let clockScene: WorldScene | null = null;
	const changedPalettes = new Set<Float32Array>();

	/*
	================
	clothRandom
	================
	*/
	function clothRandom() {
		if ( !ports.random ) throw Error( "Missing shared presentation RNG for cloth" );
		return ports.random.range( 0, CLOTH_RANDOM_RANGE );
	}

	/*
	================
	resetTimelines
	================
	*/
	function resetTimelines( scene: WorldScene | undefined, sameScene: boolean ) {
		const old = new Map( timelines.map( row => [ row.group.id, row ] ) );
		timelines = scene?.groups.filter( g => g.material.colorTimeline ).map( group => {
			const kept = old.get( group.id );
			const same = sameScene && kept &&
				sameJson( kept.group.material.colorTimeline, group.material.colorTimeline );
			return { group, clock: same ? kept.clock : createMaterialTimeline( group.material.colorTimeline! ) };
		} ) ?? [];
	}

	/*
	================
	resetPulses
	================
	*/
	function resetPulses( scene: WorldScene | undefined, sameScene: boolean ) {
		const old = new Map( pulses.map( row => [ row.group.id, row ] ) );
		pulses = scene?.groups.filter( g => g.material.textureFactorPulse ).map( group => {
			const kept = old.get( group.id );
			const same = sameScene && kept &&
				sameJson( kept.group.material.textureFactorPulse, group.material.textureFactorPulse );
			return { group, pulse: same ? kept.pulse : createTextureFactorPulse( group.material.textureFactorPulse! ) };
		} ) ?? [];
	}

	/*
	================
	resetMotions
	================
	*/
	function resetMotions( scene: WorldScene | undefined, sameScene: boolean ) {
		const old = new Map( motions.map( row => [ row.group.id, row ] ) );
		motions = scene?.groups.filter( g => g.material.uvVelocity || g.material.uvAtlas ).map( group => {
			const kept = old.get( group.id ), velocity = group.material.uvVelocity, atlas = group.material.uvAtlas;
			const same = sameScene && kept &&
				sameJson( [ kept.group.material.uvVelocity, kept.group.material.uvAtlas ], [ velocity, atlas ] );
			if ( same ) return { group, motion: kept.motion };
			return { group, motion: atlas ? createTextureAtlas( atlas ) : createTextureMotion( velocity! ) };
		} ) ?? [];
	}

	/*
	================
	resetCloth

	Cloth solvers follow the scene's cloth groups.
	================
	*/
	function resetCloth( scene: WorldScene | undefined ) {
		for ( const group of clothMeshes.keys() ) {
			if ( scene?.groups.includes( group ) ) continue;
			clothMeshes.delete( group );
			activeCloth.delete( group );
			clothDraws.delete( group );
		}
		for ( const group of scene?.groups ?? [] ) {
			if ( !group.geometry.cloth || clothMeshes.has( group ) ) continue;
			const source = { geometry: group.geometry, cloth: group.geometry.cloth };
			clothMeshes.set( group, createClothVertices( source, clothRandom ) );
		}
	}

	/*
	================
	reset

	A scene build (or none): clocks restart unless the identical scene
	returns; retainTextureMotion keeps every clock (a device loss).
	================
	*/
	function reset( scene?: WorldScene, retainTextureMotion = false ) {
		const sameScene = !retainTextureMotion && scene !== undefined && scene === clockScene;
		if ( !retainTextureMotion ) {
			resetTimelines( scene, sameScene );
			resetPulses( scene, sameScene );
			resetMotions( scene, sameScene );
			clockScene = scene ?? null;
		}
		resetCloth( scene );
		poses.clear();
		animationKeys.clear();
		animationVersions.clear();
		dirtyAnimation.clear();
		animated = scene?.groups.filter( g => g.animation ) ?? [];
		activeAnimated = [];
		for ( const group of animated ) {
			animationKeys.set( group, JSON.stringify( [ group.animation!.model, group.animation!.clip ] ) );
		}
	}

	/*
	================
	poseOf

	The shared pose of group's model and clip, made on first use.
	================
	*/
	function poseOf( group: WorldGroup ) {
		const animation = group.animation!, key = animationKeys.get( group )!;
		let state = poses.get( key );
		if ( state ) return state;
		state = { pose: createCharacterPose( ports.scene()!.models![animation.model]! ), revision: 0, seconds: null };
		poses.set( key, state );
		return state;
	}

	/*
	================
	evaluateGroup

	group's pose at seconds; its palette is rewritten when the pose moved.
	================
	*/
	function evaluateGroup( group: WorldGroup, seconds: number ) {
		const animation = group.animation!, state = poseOf( group );
		if ( state.seconds !== seconds ) {
			if ( state.pose.evaluate( animation.clip, Math.max( 0, seconds ) ) ) state.revision++;
			state.seconds = seconds;
		}
		if ( animationVersions.get( group ) === state.revision ) return;
		const model = ports.scene()!.models![animation.model]!;
		state.pose.palette( model.primitives[animation.primitive]!, group.geometry.bones! );
		animationVersions.set( group, state.revision );
		dirtyAnimation.add( group );
		changedPalettes.add( group.geometry.bones! );
	}

	/*
	================
	evaluate

	The visible animated groups' poses (or groups'); the palettes changed.
	================
	*/
	function evaluate( seconds: number, groups: readonly WorldGroup[] = activeAnimated ): ReadonlySet<Float32Array> {
		changedPalettes.clear();
		for ( const group of groups ) evaluateGroup( group, seconds );
		return changedPalettes;
	}

	/*
	================
	stepMaterials

	Each material clock's step into its draw, when it moved or the draw is
	new (or force).
	================
	*/
	function stepMaterials( geometry: GeometryCommands, seconds: number, force: boolean ) {
		for ( const row of timelines ) {
			const changed = row.clock.step( seconds ), draw = draws.get( row.group );
			if ( !draw || draw.instanceCount <= 0 || !(changed || force || row.draw !== draw) ) continue;
			geometry.updateMaterialColors( draw, row.clock.rgb, row.group.material.colorTimeline!.flags );
			row.draw = draw;
		}
		for ( const row of pulses ) {
			const changed = row.pulse.step( seconds ), draw = draws.get( row.group );
			if ( !draw || draw.instanceCount <= 0 || !(changed || force || row.draw !== draw) ) continue;
			geometry.updateTextureFactor( draw, row.pulse.factor );
			row.draw = draw;
		}
		for ( const row of motions ) {
			const changed = row.motion.step( seconds ), draw = draws.get( row.group );
			if ( !draw || draw.instanceCount <= 0 || !(changed || force || row.draw !== draw) ) continue;
			geometry.updateTextureTransform( draw, row.motion.matrix );
			row.draw = draw;
		}
	}

	/*
	================
	stepCloth

	One cloth group's stream. A9EFB0 steps a compound's cloth (A77C40)
	only on a frame the compound is visible: out of view its time passes
	and is not owed. Cloth steps at 20 Hz; between steps an unposed stream
	is unchanged, so neither the CPU copy nor the GPU upload is repeated.
	hold runs last: it records the frame when it allows the skip.
	================
	*/
	function stepCloth( geometry: GeometryCommands, group: WorldGroup, seconds: number, force: boolean ) {
		const cloth = clothMeshes.get( group )!, draw = draws.get( group );
		if ( !draw || !draw.instanceCount ) return;
		const fresh = clothDraws.get( group ) !== draw;
		if ( !force && !fresh && !activeCloth.has( group ) ) {
			cloth.pause( seconds );
			return;
		}
		if ( !force && !fresh && !dirtyAnimation.has( group ) && cloth.hold( seconds, dynamicAnimation ) ) return;
		clothDraws.set( group, draw );
		const matrix = group.geometry.instances ?? group.geometry.transform;
		const flip = group.animation ? -1 : 1;
		const wind = { direction: [ matrix[AXIS_Z]!, matrix[AXIS_Z + 1]!, matrix[AXIS_Z + 2]! * flip ], speed: 0 };
		geometry.writeVertices(
			draw,
			0,
			cloth.update( group.geometry.bones ?? NO_BONES, seconds, dynamicAnimation, wind )
		);
	}

	/*
	================
	animate

	The frame's material clocks, visible poses, cloth and bone uploads.
	================
	*/
	function animate( geometry: GeometryCommands, seconds: number, force = false ) {
		stepMaterials( geometry, seconds, force );
		evaluate( seconds );
		for ( const group of clothMeshes.keys() ) stepCloth( geometry, group, seconds, force );
		for ( const group of activeAnimated ) {
			if ( !group.geometry.cloth && (force || dirtyAnimation.has( group )) ) {
				geometry.updateBones( draws.get( group )!, group.geometry.bones! );
			}
			dirtyAnimation.delete( group );
		}
	}

	return {
		reset,
		evaluate,
		animate,
		/*
		================
		evaluateRequired

		The animated groups whose palettes are among required (the camera's
		collision candidates), evaluated now; the palettes that changed.
		================
		*/
		evaluateRequired( seconds: number, required: ReadonlySet<Float32Array | undefined> ) {
			return evaluate( seconds, animated.filter( group => required.has( group.geometry.bones ) ) );
		},
		/*
		================
		activate

		The groups the last walk drew step from now on.
		================
		*/
		activate() {
			activeAnimated = animated.filter( ports.visible );
			activeCloth.clear();
			for ( const group of clothMeshes.keys() ) if ( ports.visible( group ) ) activeCloth.add( group );
		},
		setDynamic( enabled: boolean ) {
			dynamicAnimation = enabled;
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			clothMeshes.clear();
			activeCloth.clear();
			clothDraws.clear();
			reset();
		}
	};
}

export type WorldAnimation = ReturnType<typeof createWorldAnimation>;

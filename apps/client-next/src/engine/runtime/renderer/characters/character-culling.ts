/*
===========================================================================

character-culling.ts - which actors the frame's views can see, and the
opt-in culling census

Owns the conservative culling sphere (the chain anchor's feet, each
model's all-clip radius scaled down the chain plus every attachment
offset), the body selection a frame draws, and the last main frame's
admission the census (stats(true)) reads. The census measures how much
slack the sphere leaves; it proves no tighter bound safe by itself.

===========================================================================
*/
import type { CharacterActor, CharacterModel, CharacterPrimitive } from "@/engine/contracts/character";
import { writeRegionOffsetXZ } from "@/engine/foundation/world/world-space";
import { prepareViewFrustum, visibleFrustumSphere } from "@/engine/foundation/rendering/world-math";
import { hypot3 } from "@/engine/foundation/math/hypot";
import type { ActorTransforms } from "./actor-transforms";
import type { CharacterModels } from "./character-models";
import type { CharacterPoses } from "./character-poses";
import type { ModelResource, PrepareFrame } from "./character-types";

// A body volume (the native height slider) grows the sphere by this much.
export const BODY_VOLUME_SCALE = 1.2;
// A prepared frustum: six planes of five words (normal, distance, length).
const FRUSTUM_WORDS = 30;
const PLANE_WORDS = 5;
const PLANE_LENGTH = 4;
// In crowd mode admit one character height beyond the edge. The GPU
// still clips against the current view. A faster turn retests the rejects.
const CROWD_MARGIN = 18;
const SPHERE_WORDS = 4;
// Limit the change in the facing vector of a perspective view. A cut,
// a changed orthographic view or a large jump needs new billboard axes.
const MAX_TURN_DELTA = 0.18;
// Skinned vertex layout: three position words, four influences.
const POSITION_WORDS = 3;
const INFLUENCES = 4;
const MATRIX_FLOATS = 16;
// The census's outside-share histogram: quarters of the radius.
const OUTSIDE_BANDS = 4;
// The least reach an emitter's own culling sphere is given: an emitter
// model's bind radius bounds its source, not the particles it throws
// (a skill's spray, a ground circle, a projectile's trail), so a source
// just outside the view still emits into it. Port-only bound, in world
// units (a character stands about 18 high).
export const EMITTER_REACH = 150;

type Frusta = readonly Float64Array[];
type Box = { low: number[]; high: number[]; };

/*
================
skinnedPoint

Vertex v of geometry skinned by palette into out (model space).
================
*/
function skinnedPoint( geometry: CharacterPrimitive["geometry"], palette: Float32Array, v: number, out: number[] ) {
	const positions = geometry.positions;
	const x = positions[v * 3]!, y = positions[v * 3 + 1]!, z = positions[v * 3 + 2]!;
	out[0] = out[1] = out[2] = 0;
	for ( let k = 0; k < INFLUENCES; k++ ) {
		const w = geometry.weights![v * INFLUENCES + k]!;
		if ( !w ) continue;
		const m = geometry.joints![v * INFLUENCES + k]! * MATRIX_FLOATS;
		out[0]! += w * (palette[m]! * x + palette[m + 4]! * y + palette[m + 8]! * z + palette[m + 12]!);
		out[1]! += w * (palette[m + 1]! * x + palette[m + 5]! * y + palette[m + 9]! * z + palette[m + 13]!);
		out[2]! += w * (palette[m + 2]! * x + palette[m + 6]! * y + palette[m + 10]! * z + palette[m + 14]!);
	}
}

/*
================
growBox

Grows box by the world point world x local.
================
*/
function growBox( box: Box, world: Float32Array, local: readonly number[] ) {
	const [sx, sy, sz] = local as [number, number, number];
	for ( let n = 0; n < 3; n++ ) {
		const value = world[n]! * sx + world[4 + n]! * sy + world[8 + n]! * sz + world[12 + n]!;
		box.low[n] = Math.min( box.low[n]!, value );
		box.high[n] = Math.max( box.high[n]!, value );
	}
}

/*
================
boxInFrustum

Whether a frustum admits the box: each plane's farthest corner inside.
================
*/
function boxInFrustum( planes: Float64Array, box: Box ): boolean {
	for ( let i = 0; i < FRUSTUM_WORDS; i += PLANE_WORDS ) {
		const px = planes[i]! >= 0 ? box.high[0]! : box.low[0]!,
			py = planes[i + 1]! >= 0 ? box.high[1]! : box.low[1]!,
			pz = planes[i + 2]! >= 0 ? box.high[2]! : box.low[2]!;
		if ( planes[i]! * px + planes[i + 1]! * py + planes[i + 2]! * pz + planes[i + 3]! < 0 ) return false;
	}
	return true;
}

/*
================
sphereViolation

How far the sphere's centre lies outside its nearest violated plane of
the most admitting frustum (0 inside; 0 with no frusta).
================
*/
function sphereViolation( frusta: Frusta, sphere: Float64Array ): number {
	let violation = frusta.length ? Infinity : 0;
	for ( let planesIndex = 0, planesList = frusta; planesIndex < planesList.length; planesIndex++ ) {
		const planes = planesList[planesIndex]!;
		let worst = 0;
		for ( let i = 0; i < FRUSTUM_WORDS; i += PLANE_WORDS ) {
			const reach = planes[i]! * sphere[0]! + planes[i + 1]! * sphere[1]! + planes[i + 2]! * sphere[2]! +
				planes[i + 3]!;
			worst = Math.max( worst, -reach / planes[i + PLANE_LENGTH]! );
		}
		violation = Math.min( violation, worst );
	}
	return violation;
}

/*
================
gpuCullable

Whether actor's batch is culled on the GPU (instance-cull.ts) rather
than here: a world frame on a device that culls instances, an opaque
model at full opacity. Such a body is admitted whatever the view, so a
turning camera changes no batch.
================
*/
export function gpuCullable( frame: PrepareFrame, resource: ModelResource, actor: CharacterActor ): boolean {
	if ( frame.preview || !frame.geometry.instanceCullAvailable?.() ) return false;
	return !resource.effect && !resource.plan.blended && frame.opacity( actor ) >= 1;
}

/*
================
createCharacterCulling
================
*/
export function createCharacterCulling( models: CharacterModels, poses: CharacterPoses, transforms: ActorTransforms ) {
	// The culling sphere of the actor being tested, [x, y, z, radius]; reused.
	const sphere = new Float64Array( 4 );
	const rejected: number[] = [];
	// plan() consumes this list synchronously. Its visible list owns the
	// references that survive until upload or a later census.
	const bodies: CharacterActor[] = [];
	let guard = false;
	// The last main (non-preview) frame's culling inputs and admitted
	// actors, for the opt-in culling census only. One record, its fields
	// overwritten each main frame; disposal clears it.
	const cullFrame: {
		valid: boolean;
		frusta: Frusta;
		visible: CharacterActor[];
		chains: ReadonlyMap<number, readonly CharacterActor[]>;
		byGid: ReadonlyMap<number, CharacterActor>;
		origin: number;
	} = { valid: false, frusta: [], visible: [], chains: new Map(), byGid: new Map(), origin: 0 };

	// cullSphere's sector offset, written in place every call.
	const sphereOffset: [number, number] = [ 0, 0 ];

	/*
	================
	cullSphere

	The conservative sphere culling tests: the chain anchor's feet, with
	each model's all-clip radius scaled down the chain plus every
	attachment offset. Writes [x, y, z, radius] into out; false when the
	chain is not resident.
	================
	*/
	function cullSphere(
		actor: CharacterActor,
		chains: ReadonlyMap<number, readonly CharacterActor[]>,
		origin: number,
		out: Float64Array
	): boolean {
		const chain = chains.get( actor.gid );
		if ( !chain?.length ) return false;
		const anchor = chain[chain.length - 1]!;
		let radius = 0;
		for ( let valueIndex = 0, valueList = chain; valueIndex < valueList.length; valueIndex++ ) {
			const value = valueList[valueIndex]!;
			if ( !models.has( value.model ) ) return false;
			const offset = value.attachment?.offset;
			radius = (radius + models.get( value.model )!.radius) * value.scale *
					(value.bodyVolume ? BODY_VOLUME_SCALE : 1) +
				(offset ? hypot3( offset[0]!, offset[1]!, offset[2]! ) : 0);
		}
		writeRegionOffsetXZ( origin, anchor.pose.regionId, sphereOffset );
		out[0] = anchor.pose.x + sphereOffset[0];
		out[1] = anchor.pose.y;
		out[2] = anchor.pose.z + sphereOffset[1];
		out[3] = radius;
		return true;
	}

	/*
	================
	primitiveBox

	Grows box by every skinned vertex of primitive in pose, placed by world;
	false when the primitive is not skinned.
	================
	*/
	function primitiveBox(
		primitive: CharacterPrimitive,
		pose: NonNullable<ReturnType<CharacterPoses["resident"]>>,
		world: Float32Array,
		box: Box
	): boolean {
		const geometry = primitive.geometry;
		if ( !geometry.joints || !geometry.weights ) return false;
		const palette = new Float32Array( primitive.joints.length * MATRIX_FLOATS );
		pose.palette( primitive, palette, 0 );
		const local = [ 0, 0, 0 ];
		for ( let v = 0; v < geometry.positions.length / POSITION_WORDS; v++ ) {
			skinnedPoint( geometry, palette, v, local );
			growBox( box, world, local );
		}
		return true;
	}

	/*
	================
	posedHiddenBody

	Posed census only (stats(true, true)): whether every skinned vertex of
	the body's displayed pose, in world space, lies outside the frustum(s).
	null when the answer is unknown (no resident pose, or an unskinned
	primitive).
	================
	*/
	function posedHiddenBody(
		actor: CharacterActor,
		model: CharacterModel,
		cache: Map<number, Float32Array>
	): boolean | null {
		const { byGid, origin, frusta } = cullFrame;
		const pose = poses.resident( actor.gid, actor.model );
		const world = transforms.transformFor( actor, byGid, origin, cache );
		if ( !pose || !world || !frusta.length ) return null;
		const box: Box = { low: [ Infinity, Infinity, Infinity ], high: [ -Infinity, -Infinity, -Infinity ] };
		for (
			let primitiveIndex = 0, primitiveList = model.primitives;
			primitiveIndex < primitiveList.length;
			primitiveIndex++
		) {
			const primitive = primitiveList[primitiveIndex]!;
			if ( primitive.emission ) continue;
			if ( !primitiveBox( primitive, pose, world, box ) ) return null;
		}
		if ( !Number.isFinite( box.low[0]! ) ) return null;
		return !frusta.some( planes => boxInFrustum( planes, box ) );
	}

	/*
	================
	loneBody

	A lone body's census row: the candidate radius of only the clips it
	plays now (its clip and every blend layer), whether that radius would
	reject it, and its posed visibility. Not yet a safe bound: cloth
	displacement is not part of either radius here.
	================
	*/
	function loneBody(
		actor: CharacterActor,
		census: ReturnType<typeof emptyCensus>,
		posed: boolean,
		cache: Map<number, Float32Array>
	) {
		const resource = models.get( actor.model )!;
		census.loneBodies++;
		const names = new Set( [ actor.clip, ...(actor.layers ?? []).map( layer => layer.clip ) ] );
		const key = actor.model + "|" + [ ...names ].sort().join( "|" );
		let radius = census.activeRadius.get( key );
		if ( radius === undefined ) {
			const clips = resource.model.clips.filter( clip => names.has( clip.name ) );
			radius = models.radiusOf( { ...resource.model, clips } );
			census.activeRadius.set( key, radius );
		}
		const scaled = radius * actor.scale * (actor.bodyVolume ? BODY_VOLUME_SCALE : 1);
		census.activeRadiusSum += scaled;
		const frusta = cullFrame.frusta;
		const admitted = !frusta.length ||
			frusta.some( planes => visibleFrustumSphere( planes, sphere[0]!, sphere[1]!, sphere[2]!, scaled ) );
		if ( !admitted ) census.activeRejected++;
		// Only the explicit posed census reads palettes (forcing CPU poses);
		// the ordinary details call stays non-evaluating.
		const hidden = posed ? posedHiddenBody( actor, resource.model, cache ) : false;
		if ( hidden === null ) census.posedUnknown++;
		else if ( hidden ) census.posedHidden++;
		if ( hidden && resource.plan.cloth ) census.posedCloth++;
	}

	/*
	================
	emptyCensus
	================
	*/
	function emptyCensus() {
		return {
			bodies: 0,
			attachments: 0,
			centreInside: 0,
			radiusSum: 0,
			loneBodies: 0,
			activeRejected: 0,
			activeRadiusSum: 0,
			posedHidden: 0,
			posedUnknown: 0,
			posedCloth: 0,
			outside: [ 0, 0, 0, 0 ],
			activeRadius: new Map<string, number>()
		};
	}

	/*
	================
	censusActor

	One admitted actor into the census.
	================
	*/
	function censusActor(
		actor: CharacterActor,
		census: ReturnType<typeof emptyCensus>,
		posed: boolean,
		cache: Map<number, Float32Array>
	) {
		if ( models.get( actor.model )?.plan.emission ) return;
		if ( !cullSphere( actor, cullFrame.chains, cullFrame.origin, sphere ) ) return;
		if ( actor.attachment ) census.attachments++;
		else census.bodies++;
		census.radiusSum += sphere[3]!;
		if ( cullFrame.chains.get( actor.gid )!.length === 1 ) loneBody( actor, census, posed, cache );
		const violation = sphereViolation( cullFrame.frusta, sphere );
		if ( violation <= 0 ) {
			census.centreInside++;
			return;
		}
		census.outside[Math.min( OUTSIDE_BANDS - 1, Math.floor( violation / sphere[3]! * OUTSIDE_BANDS ) )]!++;
	}

	/*
	================
	chainInView

	Whether actor's culling sphere, at least reach in radius, meets one of
	frusta (any, with none); undefined when its chain is not resident.
	================
	*/
	function chainInView(
		frame: PrepareFrame,
		actor: CharacterActor,
		frusta: Frusta,
		reach = 0
	): boolean | undefined {
		if ( !cullSphere( actor, frame.chains, frame.origin, sphere ) ) return undefined;
		sphere[3] = Math.max( sphere[3]!, reach );
		const radius = sphere[3]! + (guard ? CROWD_MARGIN : 0);
		if ( !frusta.length ) return true;
		for ( let i = 0; i < frusta.length; i++ ) {
			if ( visibleFrustumSphere( frusta[i]!, sphere[0]!, sphere[1]!, sphere[2]!, radius ) ) return true;
		}
		if ( guard ) rejected.push( sphere[0]!, sphere[1]!, sphere[2]!, sphere[3]! );
		return false;
	}

	/*
	================
	covered

	A small orbit can keep the previous draws when none of the bodies
	or emitters outside the padded view now intersects the real view.
	Use the matrix at preparation, never the preceding pointer event.
	================
	*/
	function covered( before?: Float32Array, now?: Float32Array ): boolean {
		if ( !before || !now ) return before === now;
		if ( now.every( ( n, i ) => n === before[i] ) ) return true;
		if ( !guard ) return false;
		const length = hypot3( before[3]!, before[7]!, before[11]! );
		if (
			!length || hypot3( now[3]! - before[3]!, now[7]! - before[7]!, now[11]! - before[11]! ) >
				length * MAX_TURN_DELTA
		) return false;
		const planes = prepareViewFrustum( now );
		for ( let i = 0; i < rejected.length; i += SPHERE_WORDS ) {
			if ( visibleFrustumSphere( planes, rejected[i]!, rejected[i + 1]!, rejected[i + 2]!, rejected[i + 3]! ) ) {
				return false;
			}
		}
		return true;
	}

	/*
	================
	radiusOf

	The last main frame's culling radius for gid's chain; undefined when
	that frame did not hold gid or its chain was not resident.
	================
	*/
	function radiusOf( gid: number ): number | undefined {
		const actor = cullFrame.valid ? cullFrame.byGid.get( gid ) : undefined;
		if ( !actor || !cullSphere( actor, cullFrame.chains, cullFrame.origin, sphere ) ) return undefined;
		return sphere[3];
	}

	// The presentation's view of the last main frame: one record, read
	// through cullFrame, so nothing is built per frame.
	const presentationView = {
		get origin() {
			return cullFrame.origin;
		},
		get frusta() {
			return cullFrame.frusta;
		},
		radius: radiusOf
	};

	return {
		chainInView,
		covered,
		beginView( crowd: boolean ) {
			rejected.length = 0;
			guard = crowd;
		},
		/*
		================
		presentationView

		The last main frame's views and radii; null before the first.
		================
		*/
		presentationView: () => cullFrame.valid ? presentationView : null,
		/*
		================
		selectBodies

		The actors without emission, with any opacity, whose culling sphere
		meets a view. The plan admits the emitters after them. A GPU-culled
		body passes the same sphere test: admitted out of view, it cost its
		row, transform, sockets, light effects (their holders are these
		bodies) and a GPU skeleton pass every frame only for the instance
		cull to drop it - a fight behind the camera cost as much as one in
		front. The instance cull still trims parts inside the sphere.
		================
		*/
		selectBodies( frame: PrepareFrame, frusta: Frusta ) {
			const opacity = frame.opacity;
			let count = 0;
			for ( let i = 0; i < frame.frameActors.length; i++ ) {
				const actor = frame.frameActors[i]!;
				const resource = models.get( actor.model );
				if ( !resource || resource.plan.emission || opacity( actor ) <= 0 ) continue;
				// A certified archive miss is resident but has no draw or pose.
				const model = resource.model;
				if ( !model.nodes.length && !model.primitives.length && !model.clips.length ) continue;
				if ( chainInView( frame, actor, frusta ) === true ) bodies[count++] = actor;
			}
			bodies.length = count;
			return bodies;
		},
		/*
		================
		recordVisible

		The census (stats(true)) reads the last main frame's admission.
		================
		*/
		recordVisible( frame: PrepareFrame, frusta: Float64Array[], visible: CharacterActor[] ) {
			if ( frame.preview ) return;
			cullFrame.valid = true;
			cullFrame.frusta = frusta;
			cullFrame.visible = visible;
			cullFrame.chains = frame.chains;
			cullFrame.byGid = frame.byGid;
			cullFrame.origin = frame.origin;
		},
		/*
		================
		census

		How much of each admitted actor's sphere lies outside the frustum:
		the distance its centre is outside the nearest violated plane, as a
		share of its radius (0 when the centre is inside). A large share
		means a tighter bound might reject it. The ceiling, when posed: the
		displayed pose's own skinned vertices, placed with the renderer's
		transform; unskinned parts or a missing pose count the body as
		visible, cloth uses its skinned rest shape (flagged).
		================
		*/
		census( posed: boolean ) {
			if ( !cullFrame.valid ) return undefined;
			const census = emptyCensus(), cache = new Map<number, Float32Array>();
			for ( let actorIndex = 0, actorList = cullFrame.visible; actorIndex < actorList.length; actorIndex++ ) {
				const actor = actorList[actorIndex]!;
				censusActor( actor, census, posed, cache );
			}
			const admitted = census.bodies + census.attachments;
			return {
				admitted,
				bodies: census.bodies,
				attachments: census.attachments,
				centreInside: census.centreInside,
				outsideShares: census.outside,
				meanRadius: admitted ? census.radiusSum / admitted : 0,
				activeRejected: census.activeRejected,
				// Mounted riders are bodies but not lone: average over the lone samples only.
				meanActiveRadius: census.loneBodies ? census.activeRadiusSum / census.loneBodies : 0,
				...(posed ? { posedHidden: census.posedHidden } : {}),
				...(posed ? { posedUnknown: census.posedUnknown, posedCloth: census.posedCloth } : {})
			};
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			rejected.length = 0;
			bodies.length = 0;
			guard = false;
			cullFrame.valid = false;
			cullFrame.frusta = [];
			cullFrame.visible = [];
			cullFrame.chains = new Map();
			cullFrame.byGid = new Map();
		}
	};
}

export type CharacterCulling = ReturnType<typeof createCharacterCulling>;

/*
===========================================================================

motion.ts - Remote movement owns sampled paths and authoritative progress; only settlement ends travel.

A remote walking a direction (0xB738 mode 0 with a source) has no arrival:
its path is renewed leg by leg along the heading until a correction
(0xB2F5) or a new path replaces it. 0xB2CF turns it.

===========================================================================
*/
import type { SurfaceCursor, SurfaceResolver } from "@/engine/contracts/navigation";
import type { NavOwner } from "@/engine/foundation/navigation/dungeon-ownership";
import {
	type MovementSegment,
	REGION_SIZE,
	movementHeading,
	decodeNativeMovement,
	poseDistance,
	movementGait,
	sampleMovement as sample,
	movementModeTransition,
	movementSpeedTransition,
	movementDuration,
	clientWalkingStep,
	clientWalkingDirection,
	clientWalkingVector,
	clientPlanarDistance,
	interpolateMovement
} from "@/engine/foundation/gameplay/native-movement";
import type { EntityState } from "@/engine/contracts/world";
import type { Pose } from "@/engine/contracts/gameplay";
import { displacementSegment } from "@/engine/foundation/gameplay/cast-displacement";
import { directionLegEnd, modelYaw } from "@/engine/foundation/gameplay/direction-movement";
import {
	appendWalkingHistory,
	correctWalkingHistory,
	extendWalkingHistory,
	rewindWalkingHistory
} from "@/engine/foundation/gameplay/walking-history";
const FLAG_WAR_REGION = 0x8009;
const FLAG_WAR_BOT_FIRST = 191000;
const FLAG_WAR_BOT_END = 191016;
const FLAG_WAR_BOT_NAME = /^CTF-(?:Red|Blue)0[1-8]$/;
const ENDPOINT_EPSILON = 0.001;
const PRESENTATION_LOOKAHEAD_MS = 100;
// A reused lookahead keeps at least this much of its window ahead of the
// pose. The presentation never runs past the window's point, so a window
// that shrank to the last few milliseconds froze the actor there until the
// next worker sample; half a window still clips about twice per
// window instead of every tick (#3178).
const PRESENTATION_REUSE_MIN_MS = PRESENTATION_LOOKAHEAD_MS / 2;
/*
================
MotionClip
================
*/
export type MotionClip = ( from: Pose, to: Pose, query: {
	slide: boolean;
	sourceOwner?: NavOwner;
	sourceTerrainRetained?: boolean;
	owner?: NavOwner;
	status?: number;
} ) => Pose | null;
/*
================
RemoteSegment
================
*/
type RemoteSegment = MovementSegment & {
	walkingPath?: readonly Pose[];
	// The presentation lookahead admitted for this segment
	// (presentationPath, #3178): the segment corridor it was clipped
	// for and the history extended over it. While the pose stays
	// behind its point, the clip and extension are reused, not
	// re-sampled per tick.
	presentationHistory?: {
		from: Pose;
		to: Pose;
		// The admitted span from from to to; the reused window
		// scales by the span remaining (#3178).
		span: number;
		// The time that span takes at the leg's speed.
		windowMs: number;
		points?: readonly Pose[];
		result: readonly Pose[];
		// The sampled points result holds beyond the pose it was
		// extended from; the published chain is the accepted path
		// as it stands now plus this tail.
		tail?: readonly Pose[];
		segmentFrom: Pose;
		segmentTo: Pose;
	};
	previous?: Pose;
	at?: number;
	vector?: readonly [number, number];
	speed?: number;
	blocked?: boolean;
	arrived?: boolean;
	castToken?: number;
	fixedTiming?: boolean;
	direction?: number;
};
// Motion owns sampled pose and path activity. Entity metadata remains owned by
// createEntities; presentation must not infer path completion from packet gaps.
/*
================
MotionUpdate
================
*/
type MotionUpdate = Pick<
	EntityState,
	"gid" | "regionId" | "x" | "y" | "z" | "heading" | "moving" | "movementPath" | "poseAtMs"
>;
/*
================
isFlagWarBot

A seated human can keep a bot-range ID when the fill falls back.
Only server actors can have the hyphen in the generated roster name.
================
*/
function isFlagWarBot( entity: EntityState ): boolean {
	return entity.kind === "player" && entity.regionId === FLAG_WAR_REGION &&
		entity.gid >= FLAG_WAR_BOT_FIRST && entity.gid < FLAG_WAR_BOT_END &&
		FLAG_WAR_BOT_NAME.test( entity.name ?? "" );
}
/*
================
duration
================
*/
function duration( from: Pose, to: Pose, entity: EntityState ): number {
	const speed = (movementGait( entity.movementMode ) === "walk" ? entity.walkSpeed : entity.runSpeed) ?? 0;
	return movementDuration( poseDistance( from, to ), speed );
}
/*
================
update
================
*/
function update( gid: number, pose: Pose, moving = false ): MotionUpdate {
	return { gid, moving, regionId: pose.regionId, x: pose.x, y: pose.y, z: pose.z, heading: pose.angle };
}
/*
================
MotionSegmentObserver

The pursuit recorder's injected seam: a harness registers an observer and
every segment motion installs is reported with its entity. Production
registers nothing and pays one no-op call per install.
================
*/
export type MotionSegmentObserver = ( gid: number, segment: MovementSegment ) => void;

let segmentObserver: MotionSegmentObserver = () => {};

/*
================
setMotionSegmentObserver

Registers the harness observer (null restores the production no-op). The
observer starts as a local no-op rather than null so the install call
always resolves to a function this program owns.
================
*/
export function setMotionSegmentObserver( observer: MotionSegmentObserver | null ): void {
	segmentObserver = observer ?? (() => {});
}

/*
================
createEntityMotion
================
*/
export function createEntityMotion( surface: SurfaceResolver = pose => pose, clip: MotionClip = () => null ) {
	const cursors = new Map<number, SurfaceCursor>();
	// Terrain retention beside each cursor's owner (#3006): true once a
	// mover's accepted step stands it on terrain it walked to, cleared
	// wherever its cursor is (a fresh reference, death, removal).
	const retainedTerrain = new Map<number, boolean>();
	/*
================
resolve
================
	*/
	function resolve( gid: number, pose: Pose, reference: Pose ) {
		let cursor = cursors.get( gid );
		if ( !cursor ) {
			cursor = {};
			cursors.set( gid, cursor );
		}
		return surface( pose, reference, cursor );
	}
	/*
================
reseat

A server correction (B2F5, 30E3) as native 86D9D0 takes it for any mover:
walk from the cell it stands in, and a walk that reaches the point keeps
that cell's surface. A blocked walk finds the cell at the point itself,
nearest by |deltaY|. Without an owned cell the row's height may be the
terrain under a deck, so the correction's own Y decides there too.
================
	*/
	function reseat( gid: number, pose: Pose, reference: Pose ): Pose {
		const sourceOwner = cursors.get( gid )?.owner;
		const query = { slide: false, sourceOwner, owner: undefined as NavOwner | undefined };
		const reached = sourceOwner ? clip( reference, pose, query ) : null;
		if ( reached && poseDistance( reached, pose ) < ENDPOINT_EPSILON ) {
			cursors.set( gid, { ...cursors.get( gid ), owner: query.owner } );
			retainedTerrain.set( gid, !query.owner );
			return { ...pose, y: reached.y };
		}
		cursors.delete( gid );
		retainedTerrain.delete( gid );
		return surface( pose, pose );
	}
	/*
================
movementSource

Where a movement broadcast starts. One that names its source is an exact
server position and is taken like a correction; one without continues from
the current pose. Native keeps its own place when the walk to the source
cannot be made. The port takes the source, as it always did.
================
	*/
	function movementSource( gid: number, source: Pose, current: Pose, reference: Pose ): Pose {
		return source === current ? resolve( gid, source, reference ) : reseat( gid, source, reference );
	}
	const active = new Map<number, RemoteSegment>();
	/*
================
install

Installs the active segment and reports the install to the segment
observer; every new leg (receive, steer, spawn, displacement, retime)
funnels through here so the observer never sees a stale segment.
================
	*/
	function install( gid: number, segment: RemoteSegment ) {
		active.set( gid, segment );
		segmentObserver( gid, segment );
	}
	/*
================
candidate

The server's goal is intent. Compute only this elapsed step before querying
geometry; one elapsed candidate enters geometry, never the full destination chord.
================
	*/
	function candidate( segment: RemoteSegment, pose: Pose, elapsed: number ) {
		const destination = segment.to;
		const dx = destination.x - pose.x + ((destination.regionId & 255) - (pose.regionId & 255)) * REGION_SIZE;
		const dz = destination.z - pose.z + ((destination.regionId >>> 8) - (pose.regionId >>> 8)) * REGION_SIZE;
		const remaining = poseDistance( pose, segment.to );
		segment.vector ??= remaining ? clientWalkingDirection( [ dx, dz ] ) : [ 0, 0 ];
		const forward = dx * segment.vector[0] + dz * segment.vector[1];
		const step = clientWalkingStep(
			segment.speed ?? 0,
			elapsed / 1000,
			segment.vector,
			segment.direction === undefined ? (forward <= 0 ? 0 : clientPlanarDistance( [ dx, dz ] )) : Infinity
		);
		const next = interpolateMovement( pose, {
			...pose,
			x: Math.fround( Math.fround( pose.x ) + step.step[0] ),
			y: pose.y,
			z: Math.fround( Math.fround( pose.z ) + step.step[1] ),
			angle: segment.to.angle
		}, 1 );
		return { pose: next, arrived: step.arrived };
	}
	/*
================
advance
================
	*/
	function advance( gid: number, segment: RemoteSegment, now: number ) {
		const previous = segment.previous ?? segment.from;
		if ( segment.fixedTiming ) return resolve( gid, sample( segment, now ), previous );
		const elapsed = Math.max( 0, now - (segment.at ?? segment.start) );
		if ( !elapsed || segment.blocked || segment.arrived ) return previous;
		const next = candidate( segment, previous, elapsed );
		const desired = next.pose;
		const query = {
			slide: false,
			sourceOwner: cursors.get( gid )?.owner,
			sourceTerrainRetained: retainedTerrain.get( gid ) ?? false,
			owner: undefined as NavOwner | undefined,
			status: 0
		};
		const accepted = clip( previous, desired, query );
		segment.at = now;
		if ( query.status & 0x10000000 ) {
			segment.blocked = true;
			return previous;
		}
		if ( !accepted ) return previous;
		segment.walkingPath = extendWalkingHistory( {
			points: segment.walkingPath,
			from: previous,
			to: accepted,
			sourceOwner: query.sourceOwner,
			sourceTerrainRetained: query.sourceTerrainRetained,
			clip
		} );
		const afterDx = segment.to.x - accepted.x +
			((segment.to.regionId & 255) - (accepted.regionId & 255)) * REGION_SIZE;
		const afterDz = segment.to.z - accepted.z +
			((segment.to.regionId >>> 8) - (accepted.regionId >>> 8)) * REGION_SIZE;
		const reachedPlane = segment.direction === undefined && segment.vector !== undefined &&
			afterDx * segment.vector[0] + afterDz * segment.vector[1] <= 0;
		segment.blocked = !!(query.status & 1);
		segment.previous = accepted;
		segment.arrived = next.arrived || reachedPlane;
		const cursor = cursors.get( gid ) ?? {};
		cursor.owner = query.owner;
		cursors.set( gid, cursor );
		// An accepted step stands the mover where it now stands: retained.
		retainedTerrain.set( gid, !query.owner );
		return accepted;
	}
	/*
================
advanceCommand

A native command advances before replacing its leg. Preserve the checked
lookahead already displayed only when it contains the newly accepted pose.
A changed terrain interpolation cannot authorize a new connection.
================
	*/
	function advanceCommand( gid: number, segment: RemoteSegment, now: number ) {
		const published = segment.presentationHistory?.result;
		const pose = advance( gid, segment, now );
		if ( !segment.fixedTiming ) {
			segment.walkingPath = rewindWalkingHistory( published, pose ) ?? segment.walkingPath;
			segment.presentationHistory = undefined;
		}
		return pose;
	}
	/*
================
admittedTail

The part of an admitted extension worth caching (#3178): the sampled
points beyond the pose it was extended from, toward the point it was
extended to. A chain that never anchored at the pose (a degraded
single point) has no tail; the split is geometric, so it holds whether
the extension grew the accepted path or replaced it at its cap.
================
	*/
	function admittedTail( chain: readonly Pose[], from: Pose, to: Pose ): readonly Pose[] | undefined {
		const reach = poseDistance( from, to );
		// Find the last qualifying point directly. A long history usually
		// has only a handful of samples beyond the current pose.
		for ( let index = chain.length - 1; index >= 0; index-- ) {
			if ( poseDistance( chain[index]!, to ) >= reach - ENDPOINT_EPSILON ) return chain.slice( index + 1 );
		}
		return undefined;
	}
	/*
================
lookaheadMs

The time a lookahead takes. The one that reaches the goal is shorter than a
full window: presented over the whole window it reads as a crawl, and a stop
that arrives then is recovered at that crawl.
================
	*/
	function lookaheadMs( segment: RemoteSegment, from: Pose, to: Pose ): number {
		const distance = poseDistance( from, to );
		if ( !distance || !segment.speed ) return PRESENTATION_LOOKAHEAD_MS;
		return Math.min( PRESENTATION_LOOKAHEAD_MS, distance / segment.speed * 1000 );
	}
	/*
================
presentationPath

Only a fully admitted short corridor permits extrapolation. Failed lookahead
does not move the actor or replace its actual-time collision result.
================
	*/
	function presentationPath(
		gid: number,
		segment: RemoteSegment,
		pose: Pose
	): NonNullable<EntityState["movementPath"]> {
		if ( segment.fixedTiming ) {
			return {
				from: segment.from,
				to: segment.to,
				durationMs: segment.duration,
				displacement: true,
				startedAtMs: segment.start
			};
		}
		// The lookahead corridor is admitted once per segment (#3178):
		// while the pose stays behind the point it was clipped to, the
		// corridor ahead of it is the one already verified, so neither
		// the clip nor the history extension runs again. A pose that
		// outruns the lookahead (a stall, a long catch-up step) falls
		// through and admits the next window.
		const cache = segment.presentationHistory;
		// The presentation derives velocity from span over window: scale
		// the window by the span remaining or its recovery budget decays
		// as the pose closes in.
		const remainingMs = cache && cache.span > 0 ?
			cache.windowMs * poseDistance( pose, cache.to ) / cache.span :
			0;
		if (
			cache && !segment.blocked && !segment.arrived &&
			cache.segmentFrom === segment.from && cache.segmentTo === segment.to &&
			poseDistance( pose, segment.to ) > poseDistance( cache.to, segment.to ) &&
			remainingMs >= PRESENTATION_REUSE_MIN_MS
		) {
			return {
				from: pose,
				to: cache.to,
				// The accepted path as it stands now plus the admitted
				// tail; a re-anchored extension replaces it outright.
				walkingPath: cache.tail && segment.walkingPath ?
					appendWalkingHistory( segment.walkingPath, cache.tail ) :
					cache.result,
				durationMs: remainingMs
			};
		}
		const desired = candidate( segment, pose, PRESENTATION_LOOKAHEAD_MS ).pose;
		const query = {
			slide: false,
			sourceOwner: cursors.get( gid )?.owner,
			sourceTerrainRetained: retainedTerrain.get( gid ) ?? false,
			status: 0
		};
		const checked = segment.blocked || segment.arrived ?
			null :
			clip( pose, desired, query );
		const admitted = checked && !(query.status & 0x10000001) &&
			poseDistance( checked, desired ) < ENDPOINT_EPSILON;
		const to = admitted ? checked : pose;
		const windowMs = admitted ? lookaheadMs( segment, pose, to ) : PRESENTATION_LOOKAHEAD_MS;
		let walkingPath = segment.walkingPath;
		if ( admitted ) {
			const cache = segment.presentationHistory;
			if (
				cache && cache.from === pose && cache.points === segment.walkingPath &&
				cache.to.regionId === to.regionId && cache.to.x === to.x && cache.to.y === to.y && cache.to.z === to.z
			) {
				walkingPath = cache.result;
			} else {
				walkingPath = extendWalkingHistory( {
					points: segment.walkingPath,
					from: pose,
					to,
					sourceOwner: query.sourceOwner,
					sourceTerrainRetained: query.sourceTerrainRetained,
					clip
				} );
				segment.presentationHistory = {
					from: pose,
					to,
					span: poseDistance( pose, to ),
					windowMs,
					points: segment.walkingPath,
					result: walkingPath,
					// The sampled points beyond this pose (#3178):
					// they stay admitted while the pose stays behind
					// them. An extension that never anchored at the
					// pose (a degraded single point) caches nothing.
					tail: admittedTail( walkingPath, pose, to ),
					segmentFrom: segment.from,
					segmentTo: segment.to
				};
			}
		}
		return {
			from: pose,
			to,
			walkingPath,
			durationMs: windowMs
		};
	}
	/*
================
groundCorrection

A source receipt may retire native travel while its accepted history still
carries visible recovery. Certify its connector before replacing that proof;
authored displacements and disconnected navigation never inherit it.
================
	*/
	function groundCorrection( entity: EntityState, pose: Pose ) {
		const segment = active.get( entity.gid );
		const reference = segment?.previous ??
			{ regionId: entity.regionId, x: entity.x, y: entity.y, z: entity.z, angle: entity.heading };
		const sourceOwner = cursors.get( entity.gid )?.owner;
		const resolved = reseat( entity.gid, pose, reference );
		const walkingPath = segment?.fixedTiming || entity.movementPath?.displacement ?
			undefined :
			correctWalkingHistory( {
				points: segment?.presentationHistory?.result ?? segment?.walkingPath ??
					entity.movementPath?.walkingPath,
				from: reference,
				to: resolved,
				sourceOwner,
				sourceTerrainRetained: retainedTerrain.get( entity.gid ) ?? false,
				clip
			} );
		return { segment, resolved, walkingPath };
	}
	/*
================
directionLeg

The next direction leg retains intent; advance checks each elapsed step.
================
	*/
	function directionLeg( entity: EntityState, pose: Pose, heading: number, now: number ) {
		const to = directionLegEnd( pose, heading );
		return {
			from: pose,
			to,
			start: now,
			duration: duration( pose, to, entity ),
			speed: (movementGait( entity.movementMode ) === "walk" ? entity.walkSpeed : entity.runSpeed) ?? 0,
			direction: heading,
			vector: clientWalkingVector( modelYaw( heading ) ),
			previous: pose
		};
	}
	return {
		/*
================
source

0x30E3 publishes progress while travel remains active. Only the separate
settlement/correction packet clears it; a position sample is not a stop.
Retail 0x775CB0 calls source reseed (0x86D9D0), without the halt
(0x86C9C0) used by 0x775B50. An idle source update stays idle.
================
		*/
		source( entity: EntityState, pose: Pose, now: number ): MotionUpdate {
			const { segment, resolved, walkingPath } = groundCorrection( entity, pose );
			let path: EntityState["movementPath"] = walkingPath ?
				{ from: resolved, to: resolved, walkingPath } :
				undefined;
			if ( segment?.fixedTiming ) {
				path = {
					from: segment.from,
					to: segment.to,
					durationMs: segment.duration,
					displacement: true,
					startedAtMs: segment.start
				};
			}
			if ( segment && !segment.fixedTiming ) {
				const durationMs = duration( resolved, segment.to, entity );
				install( entity.gid, {
					...segment,
					from: resolved,
					previous: resolved,
					start: now,
					duration: durationMs,
					at: now,
					arrived: false,
					blocked: false,
					walkingPath,
					presentationHistory: undefined
				} );
				path = { from: resolved, to: segment.to, durationMs };
			}
			return {
				...update( entity.gid, resolved, !!segment || !!entity.moving ),
				movementPath: segment ? presentationPath( entity.gid, active.get( entity.gid )!, resolved ) : path
			};
		},
		/*
================
correct
================
		*/
		correct( entity: EntityState, pose: Pose, now = 0 ): MotionUpdate {
			// A combat stop can arrive well ahead of the displayed walk. Close
			// the gap through normal collision and gait handling, never by reseating.
			// The camp respawn correction precedes LIFE-alive. Only living bots walk.
			if ( isFlagWarBot( entity ) && entity.appearanceState?.[0] !== 2 && pose.regionId === entity.regionId ) {
				const previous = active.get( entity.gid );
				const from = previous ?
					advanceCommand( entity.gid, previous, now ) :
					{ regionId: entity.regionId, x: entity.x, y: entity.y, z: entity.z, angle: entity.heading };
				if ( poseDistance( from, pose ) > 0 ) {
					const segment = {
						from,
						to: pose,
						start: now,
						duration: duration( from, pose, entity ),
						speed: (movementGait( entity.movementMode ) === "walk" ? entity.walkSpeed : entity.runSpeed) ??
							0,
						walkingPath: previous?.walkingPath
					};
					install( entity.gid, segment );
					return {
						...update( entity.gid, from, true ),
						movementPath: presentationPath( entity.gid, segment, from )
					};
				}
			}
			const { resolved, walkingPath } = groundCorrection( entity, pose );
			active.delete( entity.gid );
			return {
				...update( entity.gid, resolved ),
				movementPath: walkingPath ? { from: resolved, to: resolved, walkingPath } : undefined
			};
		},
		/*
================
displace
================
		*/
		displace( entity: EntityState, command: import("@/engine/contracts/gameplay").CastDisplacement, now: number ) {
			const previous = active.get( entity.gid ),
				from = previous ?
					advance( entity.gid, previous, now ) :
					{ regionId: entity.regionId, x: entity.x, y: entity.y, z: entity.z, angle: entity.heading };
			const segment = displacementSegment( from, command, now );
			install( entity.gid, {
				...segment,
				fixedTiming: true,
				castToken: command.kind === 8 ? command.token : undefined
			} );
			return {
				...update( entity.gid, resolve( entity.gid, sample( segment, now ), from ), segment.duration > 0 ),
				movementPath: {
					from: segment.from,
					to: segment.to,
					durationMs: segment.duration,
					displacement: true,
					startedAtMs: segment.start
				},
				poseAtMs: now
			};
		},
		/*
================
castArrival
================
		*/
		castArrival( token: number ) {
			for ( const segment of active.values() ) {
				if ( segment.castToken === token ) return segment.start + segment.duration;
			}
			return undefined;
		},
		/*
================
cancelCast
================
		*/
		cancelCast( token: number, now: number ) {
			const updates: MotionUpdate[] = [];
			for ( const [gid, segment] of active ) {
				if ( segment.castToken === token ) {
					updates.push(
						update( gid, resolve( gid, sample( segment, now ), segment.previous ?? segment.from ) )
					);
					active.delete( gid );
				}
			}
			return updates;
		},
		// Navigation admission refreshes the surface reference, not the path
		// clock, destination or cast/displacement ownership.
		/*
================
surfaceReference
================
		*/
		surfaceReference( entity: EntityState ) {
			const segment = active.get( entity.gid );
			if ( segment ) {
				segment.previous = {
					regionId: entity.regionId,
					x: entity.x,
					y: entity.y,
					z: entity.z,
					angle: entity.heading
				};
				segment.walkingPath = undefined;
				segment.presentationHistory = undefined;
			}
			cursors.delete( entity.gid );
			retainedTerrain.delete( entity.gid );
		},
		/*
================
spawn
================
		*/
		owner( gid: number ) {
			return cursors.get( gid )?.owner;
		},
		/*
================
spawn
================
		*/
		spawn( entity: EntityState, now: number ) {
			if ( !entity.spawnDestination ) return;
			const from = { regionId: entity.regionId, x: entity.x, y: entity.y, z: entity.z, angle: entity.heading },
				to = entity.spawnDestination;
			install( entity.gid, {
				from,
				to: { ...to, angle: movementHeading( from, to ) },
				start: now,
				duration: duration( from, to, entity ),
				speed: (movementGait( entity.movementMode ) === "walk" ? entity.walkSpeed : entity.runSpeed) ?? 0
			} );
		},
		/*
================
receive
================
		*/
		receive( p: Uint8Array, entity: EntityState, now: number ) {
			const previous = active.get( entity.gid ),
				published = { regionId: entity.regionId, x: entity.x, y: entity.y, z: entity.z, angle: entity.heading };
			// Reception precedes this tick's motion step. Re-aim from the path
			// at reception time, not the previous journal sample: otherwise
			// every source-less chase refresh discards one tick of travel.
			const current = previous ? advanceCommand( entity.gid, previous, now ) : published;
			const decoded = decodeNativeMovement( p, current );
			// A source-less angular acknowledgement changes nothing in motion.
			if ( decoded.kind === "keep" ) {
				return previous ?
					presentationPath( entity.gid, previous, current ) :
					{ from: published, to: published };
			}
			const sourceOwner = cursors.get( entity.gid )?.owner;
			const from = isFlagWarBot( entity ) ?
				current :
				movementSource( entity.gid, decoded.from, current, previous?.previous ?? published );
			const walkingPath = previous?.fixedTiming || entity.movementPath?.displacement ?
				undefined :
				correctWalkingHistory( {
					points: previous?.walkingPath ?? entity.movementPath?.walkingPath,
					from: current,
					to: from,
					sourceOwner,
					sourceTerrainRetained: retainedTerrain.get( entity.gid ) ?? false,
					clip
				} );
			if ( decoded.kind === "direction" ) {
				const leg = directionLeg( entity, from, decoded.heading!, now );
				const next = { ...leg, walkingPath };
				install( entity.gid, next );
				return presentationPath( entity.gid, next, from );
			}
			const to = decoded.to, durationMs = duration( from, to, entity );
			install( entity.gid, {
				from,
				to,
				start: now,
				duration: durationMs,
				walkingPath,
				speed: (movementGait( entity.movementMode ) === "walk" ? entity.walkSpeed : entity.runSpeed) ?? 0
			} );
			return presentationPath( entity.gid, active.get( entity.gid )!, from );
		},
		/*
================
steer

0xB2CF (CPSMission_OnEntityUpdateAngle0xB2CF 0x775A90): the target yaw of
another mover. A direction walk continues from where it is along the new
heading (CNavigationController_SetTargetYaw rewrites the walk vector); an
idle mover turns where it stands. A destination walk keeps its own facing.
================
		*/
		steer( entity: EntityState, heading: number, now: number ): MotionUpdate | null {
			const segment = active.get( entity.gid );
			if ( segment?.direction !== undefined ) {
				const pose = advanceCommand( entity.gid, segment, now );
				const leg = directionLeg( entity, pose, heading, now );
				const continued = { ...leg, walkingPath: segment.walkingPath };
				install( entity.gid, continued );
				return {
					...update( entity.gid, pose, true ),
					heading,
					movementPath: presentationPath( entity.gid, continued, pose )
				};
			}
			if ( segment ) return null;
			return {
				...update( entity.gid, {
					regionId: entity.regionId,
					x: entity.x,
					y: entity.y,
					z: entity.z,
					angle: heading
				} )
			};
		},
		/*
================
speeds
================
		*/
		speeds( previous: EntityState, next: EntityState, now: number ): MotionUpdate | null {
			const segment = active.get( next.gid );
			if ( !segment || segment.fixedTiming ) return null;
			const walk = movementGait( next.movementMode ) === "walk",
				before = (walk ? previous.walkSpeed : previous.runSpeed) ?? 0,
				after = (walk ? next.walkSpeed : next.runSpeed) ?? 0;
			if ( before === after ) return null;
			const pose = advanceCommand( next.gid, segment, now );
			const retimed = movementSpeedTransition( { ...segment, from: pose, start: now }, before, after, now );
			if ( retimed.duration && !segment.blocked ) {
				install( next.gid, {
					...segment,
					...retimed,
					from: pose,
					previous: pose,
					at: now,
					speed: after
				} );
			} else active.delete( next.gid );
			return {
				...update( next.gid, pose, active.has( next.gid ) ),
				movementPath: active.has( next.gid ) ?
					presentationPath( next.gid, active.get( next.gid )!, pose ) :
					segment.walkingPath ?
					{ from: pose, to: pose, walkingPath: segment.walkingPath } :
					undefined
			};
		},
		/*
================
stopForDeath
================
		*/
		stopForDeath( entity: EntityState, now: number ): MotionUpdate {
			const segment = active.get( entity.gid ),
				reference = { regionId: entity.regionId, x: entity.x, y: entity.y, z: entity.z, angle: entity.heading };
			const pose = segment ?
				advance( entity.gid, segment, now ) :
				reference;
			// 8D57E2..8D57F1: death keeps action bits 4/5 (forced impact
			// displacement), but stops ordinary navigation and cast-owned rush.
			const displaced = !!segment?.fixedTiming && segment.castToken === undefined;
			if ( !displaced ) {
				active.delete( entity.gid );
				cursors.delete( entity.gid );
				retainedTerrain.delete( entity.gid );
			}
			return update( entity.gid, pose, displaced && now < segment!.start + segment!.duration );
		},
		/*
================
mode
================
		*/
		mode( entity: EntityState, now: number ): MotionUpdate | null {
			const segment = active.get( entity.gid );
			if ( !segment ) return null;
			const mode = entity.movementMode ?? 3;
			// Displacement keeps its authored timing (action state 4/5, not 858450's channel).
			if ( segment.fixedTiming && mode !== 0 && mode !== 4 ) return null;
			const speed = (movementGait( entity.movementMode ) === "walk" ? entity.walkSpeed : entity.runSpeed) ?? 0;
			const pose = advanceCommand( entity.gid, segment, now );
			const next = movementModeTransition( { ...segment, from: pose, start: now }, mode, speed, now );
			if ( next.segment && !segment.blocked ) {
				install( entity.gid, {
					...next.segment,
					from: pose,
					previous: pose,
					direction: segment.direction,
					vector: segment.vector,
					walkingPath: segment.walkingPath,
					speed
				} );
			} else active.delete( entity.gid );
			return {
				...update( entity.gid, pose, active.has( entity.gid ) ),
				movementPath: active.has( entity.gid ) ?
					presentationPath( entity.gid, active.get( entity.gid )!, pose ) :
					segment.fixedTiming || !segment.walkingPath ?
					undefined :
					{ from: pose, to: pose, walkingPath: segment.walkingPath }
			};
		},
		/*
================
step
================
		*/
		step( now: number ): MotionUpdate[] {
			const changed: MotionUpdate[] = [];
			for ( const [gid, segment] of active ) {
				const pose = advance( gid, segment, now );
				segment.previous = pose;
				const done = segment.fixedTiming ?
					now >= segment.start + segment.duration :
					segment.blocked || segment.arrived;
				changed.push( {
					...update( gid, pose, !done ),
					movementPath: presentationPath( gid, segment, pose ),
					// Presentation draws the path on the frame clock from sample times.
					poseAtMs: now
				} );
				if ( !done ) continue;
				// A direction walk has no arrival; its next leg starts here at
				// the speed the finished leg was timed with.
				if ( segment.direction !== undefined && !segment.blocked ) {
					const speed = segment.speed ?? 0;
					const to = directionLegEnd( pose, segment.direction );
					install( gid, {
						from: pose,
						to,
						start: now,
						duration: speed > 0 ? poseDistance( pose, to ) / speed * 1000 : 0,
						direction: segment.direction,
						speed,
						previous: pose
					} );
					continue;
				}
				active.delete( gid );
			}
			return changed;
		},
		/*
================
remove
================
		*/
		remove( gid: number ) {
			active.delete( gid );
			cursors.delete( gid );
			retainedTerrain.delete( gid );
		},
		/*
================
clear
================
		*/
		clear() {
			active.clear();
			cursors.clear();
			retainedTerrain.clear();
		}
	};
}

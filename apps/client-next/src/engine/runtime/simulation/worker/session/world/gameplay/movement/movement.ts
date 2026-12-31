/*
===========================================================================

movement.ts - local navigation prediction and authoritative acknowledgements

Owns movement intent, admitted navigation and receipt ordering. Accepted
endpoints retain valid progress made during transport; clipping, rejection
and native corrections remain authoritative.

A direction walk (a click that missed the ground, direction-movement.ts)
has no endpoint: the walker renews its leg along the heading until the
local clip blocks it or the server corrects it, and reconciles toward the
server's walk every 500 ms (directionDrift).

===========================================================================
*/
import { innClip, innSurface } from "@/engine/foundation/gameplay/tavern-walk";
import { MOVEMENT_RECEIPT_TIMEOUT } from "@/engine/contracts/network";

import { positionSkillGoal } from "@/engine/foundation/gameplay/position-skill";
import { sameCoordinateSpace, worldDelta } from "@/engine/foundation/world/world-space";
import {
	correctWalkingHistory,
	extendWalkingHistory,
	rewindWalkingHistory
} from "@/engine/foundation/gameplay/walking-history";
import type { NavOwner, NavOwnerSpan } from "@/engine/foundation/navigation/dungeon-ownership";
import {
	type MovementSegment,
	movementHeading,
	decodeNativeMovement,
	isPosture,
	poseDistance,
	sampleMovement,
	interpolateMovement as interpolate,
	REGION_SIZE,
	movementModeTransition,
	movementSpeedTransition,
	validMovementSpeed,
	movementDuration
} from "@/engine/foundation/gameplay/native-movement";
import { createNavigation } from "@/engine/foundation/navigation/clipper";
import {
	stepWalk,
	walkLeg,
	WALK_NAVIGATION_REJECT,
	WALK_NAVIGATION_STOP
} from "@/engine/foundation/gameplay/walk-step";
import { minimapPoseKey } from "@/engine/foundation/gameplay/minimap-floor-key";
import { admitPose, decodeMovementReceipt, receiptWorld } from "@/engine/foundation/gameplay/movement-wire";
import type { Pose } from "@/engine/contracts/gameplay";
import { displacementSegment } from "@/engine/foundation/gameplay/cast-displacement";
import {
	DRIFT_PERIOD_MS,
	directionDrift,
	directionLegBlocked,
	directionLegEnd,
	directionMoveBody,
	directionPoint
} from "@/engine/foundation/gameplay/direction-movement";
const ENDPOINT_EPSILON = .01;
const PRESENTATION_LOOKAHEAD_MS = 100;
// The navigation grid's cell (clipper.ts): floor, room and block are
// read once per cell the pose stands in, not once per publication.
const NAVIGATION_CELL_SIZE = 20;
// The navigation step's status bits live with the step (walk-step.ts).
const NAVIGATION_STOP = WALK_NAVIGATION_STOP;
const NAVIGATION_REJECT = WALK_NAVIGATION_REJECT;
// A skill run-up's server goal lies within this heading of the predicted
// one, seen from the predicted start (sameApproachWalk).
const APPROACH_HEADING_TOLERANCE = Math.PI / 8;
// Cast displacement kind 2: B245 result bit 2, a teleport that lands at once
// (combat.ts routes it; cast-displacement.ts gives it no duration).
const CAST_TELEPORT = 2;
const MOVEMENT_RECEIPT_TIMEOUT_MS = 10000;
// The hard backstop: even with the stream still flowing, a receipt this
// late is lost - answers are ordered, so it can only be missing (#1978).
const MOVEMENT_RECEIPT_MAX_WAIT_MS = 90000;
// What reconcile does when the walk to a server position is blocked
// (86D9D0's fourth argument): keep the nav cell, find it at the point, or
// walk from the predicted pose when reachable and otherwise resolve at the
// server receipt's pose.
const KEEP_CELL = "keep-cell";
const RESOLVE_CELL = "resolve-cell";
const RECEIPT_CELL = "receipt-cell";
// One world unit covers the wire rounding of an ordinary walk.
const SOURCE_LAYER_EPSILON = 1;
// A walk kept across a stop at its start (correctsWalkStart) waits this long
// past one measured round trip for its receipt, then walks back to the stop.
const KEPT_WALK_GRACE_MS = 250;
// The round trip assumed before any receipt measured one.
const DEFAULT_ROUND_TRIP_MS = 500;

// Opcode of the replacement client's predicted-movement envelope
// (transport.OpPredictedMove): [u8 1|2][u32 id] then the native body.
const OP_PREDICTED_MOVE = 9;
const ENVELOPE_PLAYER = 1;
const ENVELOPE_COS = 2;
// 0x769E tag 1 carries the vehicle's 0x7738 body.
const COS_MOVEMENT_TAG = 1;
// How long a walk held for a cast waits for the server's settle before it
// follows the server again: a deferred cast never settles.
const CAST_HOLD_MS = 1500;
// A held player rejoins the server's walk no faster than this multiple of its
// own speed, so the catch-up reads as walking, never as a slide or a jump.
const CATCHUP_SPEED_FACTOR = 1.3;

/*
================
WalkLead

Who is ahead on the local walk, by one delivery.

	client  the client started it from its own command (a ground click, a
	        direction walk, a predicted run-up). The server starts the same
	        walk when the command reaches it, so the server stands where the
	        client stood one delivery ago.
	server  the client is replaying a walk the server started (a chase, a
	        follow, a leg a receipt replaced). The client stands where the
	        server stood one delivery ago.

It decides what a command that may stop the walk does locally (holdForCast).
The server acts where the command finds it. On a client-led walk that is
where the client stands at the press: stop there. On a server-led walk it is
where the client will stand when the answer arrives: keep walking, and the
server's stop or new leg lands under the player's feet.
================
*/
type WalkLead = "client" | "server";

/*
================
DirectionReference

Where the server's direction walk is: it left `from` at `start` along
heading and stops after limit units (Infinity until a leg ended blocked).
================
*/
interface DirectionReference {
	from: Pose;
	start: number;
	heading: number;
	limit: number;
}

// A receipt that moves the player further than this from the predicted pose
// is reported: it is visible on screen.
const REANCHOR_REPORT_UNITS = 1;
// The first reports in full, then every REANCHOR_REPORT_EVERY-th with the
// running count, so a recurring snap never goes silent.
const MAX_REANCHOR_REPORTS = 1;
const REANCHOR_REPORT_EVERY = 50;
const RECENT_REANCHOR_LIMIT = 16;

/*
================
sameNavigationSpace

Outdoor regions form one plane, so any two outdoor poses can be measured
and walked between; a dungeon region is its own space.
================
*/
function sameNavigationSpace( a: Pose, b: Pose ): boolean {
	return sameCoordinateSpace( a.regionId, b.regionId );
}

/*
================
planarOffset

b - a on the ground plane in world units. Outdoor regions share one plane;
callers check sameNavigationSpace first.
================
*/
function planarOffset( a: Pose, b: Pose ): [number, number] {
	return worldDelta( a, b );
}

/*
================
ReceiptReconciliation

What a latest-command receipt does to the predicted walk: keep it (and walk
on to the server's stop over segment), settle on the stop the prediction has
already passed, or take the server's pose. tail and remaining are the
predicted and the server's distances to the stop, for the report.
================
*/
interface ReceiptReconciliation<Segment> {
	readonly kind: "keep" | "settle" | "server";
	readonly reason: string;
	readonly segment?: Segment | null;
	readonly tail?: number;
	readonly remaining?: number;
}

/*
================
createMovement
================
*/
export function createMovement(
	send: ( frame: import("@/engine/contracts/network").WireFrame ) => void,
	record: ( event: import("@/engine/contracts/movement-diagnostic").MovementDiagnostic ) => void = () => {}
) {
	const ground = createNavigation();
	let sailing = false, riverside = false;
	const navigation: typeof ground = {
		...ground,
		surface: ( p, ...args ) => {
			if ( sailing ) return p;
			return (riverside ? innSurface( p ) : undefined) ?? ground.surface( p, ...args );
		},
		clip: ( from, to, output ) =>
			sailing ?
				{ ...to, y: from.y } :
				(riverside ? innClip( from, to ) : undefined) ?? ground.clip( from, to, output )
	};
	let minimapQueries: readonly Pose[] = [];
	let pose: Pose | null = null,
		authoritative: Pose | null = null,
		segment:
			| (MovementSegment & {
				timing: "speed" | "server";
				// Who is ahead on this walk (see WalkLead).
				lead: WalkLead;
				owners?: readonly NavOwnerSpan[];
				castToken?: number;
				fixedTiming?: boolean;
				// The local player's own cast travel, which the main-thread
				// mover steps (#1569); a struck knockback never sets it.
				ownCast?: boolean;
				admitted?: boolean;
				admittedFrom?: Pose;
				admittedTo?: Pose;
				// The presentation lookahead this segment's clip admitted
				// (presentationPath, #3178): while the pose stays behind
				// it, the admitted extension is reused, not recomputed
				// per tick. presentationTail holds the sampled points
				// beyond the accepted history's end at admit time; the
				// published chain is the history as it stands now plus
				// this tail.
				presentationTo?: Pose;
				presentationTail?: readonly Pose[];
				// The admitted span and its window at admit time: the
				// presentation derives velocity from span over window,
				// so a reused corridor must scale the window by the
				// span remaining or its recovery budget decays (#3178).
				presentationSpan?: number;
				presentationWindowMs?: number;
				history?: readonly Pose[];
				presentationHistory?: readonly Pose[];
				walking?: { direction: readonly [number, number]; speed: number; };
				// A leg of a direction walk; blocked legs end the walk.
				direction?: { heading: number; blocked: boolean; };
			})
			| null = null;
	// The direction walk in progress: its heading, the drift speed factor,
	// the next reconciliation and the server walk it reconciles toward.
	let walk: { heading: number; factor: number; nextDrift: number; reference: DirectionReference | null; } | null =
		null;
	let navigationRequestId: number | undefined;
	let navigationFailure: { region: number; requestId?: number; error: string; } | undefined;
	let navigationRegion: number | undefined, owner: NavOwner | undefined;
	// The dungeon cell the last state() read resolved (#3178): with an
	// owner, floor, room and block are the owner's values, resolved
	// once per cell (and owner), not per publication. An ownerless
	// stand retains nothing (retainedCell).
	let navigationCellKey: string | undefined;
	let navigationCell: {
		floor: number | undefined;
		room: number | undefined;
		block: number | undefined;
	} | undefined;
	// Terrain retention beside owner: true when the stand is terrain the
	// mover walked to (the server's retained TerrainOwner), false at a
	// fresh point (seed, teleport, a correction's resolve-cell) where
	// FindNavCell arbitrates. A retained terrain stand inside a placed
	// object's cell seats that cell for the walk (#3006); an object
	// owner (owner set) makes the flag meaningless.
	let terrainRetained = false;
	let surfaceCursor: import("@/engine/contracts/navigation").SurfaceCursor = {};
	let speed = 50, walkSpeed = 20, runSpeed = 50, mode = 3;
	let movementRevision = 0;
	// The last main-thread movement input processed (#1441a, movement-input.ts).
	let inputSeq = 0;
	let transitionOwner: NavOwner | undefined;
	let transitionTerrainRetained = false;
	let transition: import("@/engine/contracts/gameplay").MovementTransition = {
		relocation: 0,
		reason: "spawn",
		eligible: false
	};
	// Simulation time of the last stepped pose; presentation extrapolates from it.
	let poseAtMs = 0;
	let nextId = 0, acknowledged = 0, error: string | null = null;
	let life: "alive" | "dead" = "alive";
	// A server-driven walk started locally before its acknowledgement (a
	// pickup run-up): where it leaves from and the goal the server will walk.
	// approach: a skill press's run-up, whose goal the server derives from
	// combat spacing and navigation (sameApproachWalk); since: its start.
	let predicted: { from: Pose; to: Pose; approach: boolean; since: number; } | null = null;
	// The local player's abnormal state makes the server drop every move
	// (holdPrediction): commands are still sent, nothing walks before the
	// server's answer.
	let predictionHeld = false;
	// A walk stopped where a cast command left it (holdForCast): the held
	// pose, when the hold lapses, and the server walk to follow if it does.
	let castHold: {
		pose: Pose;
		since: number;
		until: number;
		resume: Parameters<typeof bindOwners>[0] | null;
	} | null = null;
	let reanchorReports = 0;
	const recentReanchors: { revision: number; source: string; distance: number; before: Pose; after: Pose; }[] = [];
	// from: where the walk left when it was sent; previous: the goal of the
	// walk before it (correctsWalkStart keeps a walk the server will start
	// from the same point).
	const pending = new Map<number, {
		to: Pose;
		from: Pose;
		previous?: Pose;
		sent: number;
		direction?: number;
	}>();
	// Simulation time of the last inbound frame of any kind
	// (noteInboundProgress): receipts travel in stream order, so while
	// frames keep arriving a missing receipt is behind them, not lost.
	let lastInboundAt = 0;
	// The goal of the last walk requested, the latest measured round trip,
	// and a walk correctsWalkStart kept while its receipt is outstanding.
	let lastGoal: Pose | undefined, roundTripMs = DEFAULT_ROUND_TRIP_MS;
	let keptWalk: { id: number; since: number; } | null = null;
	/*
================
beginTransition

Publish presentation intent separately from authoritative motion. Generation
changes survive multiple worker steps being delivered in one publication.
================
	*/
	function beginTransition( reason: typeof transition.reason, reset = false ) {
		movementRevision++;
		transitionOwner = owner;
		transitionTerrainRetained = terrainRetained;
		transition = { relocation: transition.relocation + Number( reset ), reason, eligible: !reset };
	}
	/*
================
admitCorrection

Only complete, non-sliding navigation coverage permits a cosmetic glide.
This query does not change the authoritative pose or its surface owner.

The verdict is glide permission only, never a snap order: a server
correction (a mid-walk stop, 0xB2F5) inside one coordinate frame is not
a relocation the worker chose, so it does not move the relocation
generation even when its corridor cannot be clipped clean - the
presenters give the residual back within the shared cap instead of
seating the body at the stop in one frame (#5310). A correction into
another frame cannot be glided at all (no corridor crosses the plane),
so it stays a relocation; worker-chosen discontinuities (spawn, death,
displacement, clear) bump the generation through beginTransition's
reset.
================
	*/
	function admitCorrection( before: Pose, after: Pose ) {
		const query = {
			slide: false,
			sourceOwner: transitionOwner,
			sourceTerrainRetained: transitionTerrainRetained,
			status: 0
		};
		const sameSpace = sameNavigationSpace( before, after );
		const resolved = sameSpace ? navigation.clip( before, after, query ) : null;
		const eligible = !!resolved && !(query.status & NAVIGATION_REJECT) &&
			Math.hypot( poseDistance( resolved, after ), resolved.y - after.y ) < ENDPOINT_EPSILON;
		transition = {
			...transition,
			relocation: transition.relocation + Number( !sameSpace ),
			eligible,
			corridor: eligible ? { from: before, to: after } : undefined
		};
	}
	/*
================
retainCorrectionHistory

A terminal receipt can adjust its endpoint while presentation still follows
the accepted walk behind it. Join that walk to the newly certified connector;
the tiny connector alone cannot prove the last actually displayed position.
================
	*/
	function retainCorrectionHistory( points: readonly Pose[] | undefined, before: Pose, after: Pose ) {
		if ( !transition.eligible || !points?.length || segment?.fixedTiming ) return;
		const walkingPath = correctWalkingHistory( {
			points,
			from: before,
			to: after,
			sourceOwner: transitionOwner,
			sourceTerrainRetained: transitionTerrainRetained,
			clip: navigation.clip
		} );
		if ( !walkingPath ) return;
		transition = { ...transition, walkingPath };
		if ( segment ) {
			segment.history = walkingPath;
			segment.presentationHistory = undefined;
			segment.presentationTo = undefined;
			segment.presentationTail = undefined;
			segment.presentationSpan = undefined;
			segment.presentationWindowMs = undefined;
		}
	}
	/*
================
samePredictedGoal

The server's walk goal matches a predicted goal: the wire carries whole
units, so compare within one unit on the same region.
================
	*/
	function samePredictedGoal( goal: Pose, to: Pose | undefined ): boolean {
		return !!to && to.regionId === goal.regionId && Math.abs( to.x - goal.x ) <= 1 &&
			Math.abs( to.z - goal.z ) <= 1;
	}
	/*
================
correctsWalkStart

Whether a correction is the previous walk's arrival crossing the latest
pending request: it lands where that request's client-led walk left from,
and that start is the previous walk's goal (the client had arrived and
clicked on). The server answers in order, so it sent the stop before it
read the request, and it walks the request from there. Any other stop at
the start (a root, a stun, a refusal) is not kept, and a kept walk whose
receipt does not come walks back (step, KEPT_WALK_GRACE_MS). A predicted
run-up is not kept: a settle at its start may be the server casting in
place. Restarting the walk from
the correction threw the progress away: a 27-unit snap back, after which a
skill press held the caster behind the server and the cast's settle jumped
it 30 units forward (report BR-261010-2006-9E09).
================
	*/
	function correctsWalkStart( to: Pose ): boolean {
		if ( !segment || segment.lead !== "client" || segment.fixedTiming || walk ) return false;
		const latest = pending.get( nextId );
		return !!latest && latest.direction === undefined && !predicted && !!latest.previous &&
			samePredictedGoal( latest.from, to ) && samePredictedGoal( latest.previous, to );
	}
	/*
================
sameApproachWalk

A skill run-up's server walk cannot repeat the predicted goal: the server
stops at its combat spacing (the authored range plus both bodies) after
navigation admission. Its acknowledgement seldom carries a source (only a
mover's first walk does), so the walk is recognised by its goal: on the
predicted start's region, along the predicted heading from that start.
================
	*/
	function sameApproachWalk( predicted: { from: Pose; to: Pose; }, to: Pose | undefined ): boolean {
		if ( !to || to.regionId !== predicted.from.regionId ) return false;
		const server = Math.atan2( to.z - predicted.from.z, to.x - predicted.from.x ),
			client = Math.atan2( predicted.to.z - predicted.from.z, predicted.to.x - predicted.from.x );
		return Math.abs( Math.atan2( Math.sin( server - client ), Math.cos( server - client ) ) ) <=
			APPROACH_HEADING_TOLERANCE;
	}
	/*
================
reconcile

A server position, taken as native CNavigationController_ReseedSourcePosition
(86D9D0) takes it: walk from the current nav cell to it (IRegionManager
+0x30), and a walk that reaches it keeps the cell's surface, whatever Y the
wire carried. When the walk is blocked the two callers part (86D9D0's
fourth argument): a movement answer (B738, KEEP_CELL) keeps the cell and
the position it has; a server correction (B2F5, 30E3, RESOLVE_CELL) finds
the cell at the corrected point (+0x2c, nearest by |deltaY|), which its
exact float Y makes safe. A movement answer's destination Y is int16, so
re-guessing the surface from it dropped a walker off a bridge or deck.
A correction walks only from an owned cell: without one the pose may be
the entity table's stale terrain (Lord's arena), and the correction's own
float Y is the better witness.
================
	*/
	function reconcile( from: Pose, blocked: "keep-cell" | "resolve-cell" | "receipt-cell" ): Pose {
		if ( pose && (owner || blocked !== RESOLVE_CELL) ) {
			const query: {
				slide: boolean;
				sourceOwner?: NavOwner;
				sourceTerrainRetained?: boolean;
				owner?: NavOwner;
			} = {
				slide: false,
				sourceOwner: owner,
				sourceTerrainRetained: terrainRetained
			};
			const resolved = navigation.clip( pose, from, query );
			if ( resolved && poseDistance( resolved, from ) < .01 ) {
				owner = query.owner;
				// The walk reached the corrected point: retained there.
				terrainRetained = !owner;
				return { ...from, y: resolved.y };
			}
			// A walk that stopped short is blocked; no answer (navigation not
			// loaded there) is no evidence, and the server's point stands.
			if ( resolved && blocked === KEEP_CELL ) return pose;
		}
		owner = undefined;
		// Resolve-cell seats the point afresh by nearest height: unretained.
		terrainRetained = false;
		return navigation.surface( from );
	}
	/*
================
repairReceiptLayer

Only a measured source can overturn a retained cell. Quantized goals
and interpolated heights can lie between two floors. The fresh surface
must independently match the full precision source.
================
	*/
	function repairReceiptLayer( source: Pose | undefined ): boolean {
		if ( !authoritative || !source || Math.abs( authoritative.y - source.y ) <= SOURCE_LAYER_EPSILON ) return false;
		const seat = navigation.surface( source );
		if ( Math.abs( seat.y - source.y ) > SOURCE_LAYER_EPSILON ) return false;
		owner = undefined;
		terrainRetained = false;
		surfaceCursor = {};
		authoritative = seat;
		return true;
	}

	/*
================
bindOwners
================
	*/
	/*
================
noteReanchor

The player's pose moved by more than REANCHOR_REPORT_UNITS for a reason
other than walking: say what moved it, how far and with what inputs, so a
reported snap is never a guess. Called with the final committed pose.
================
	*/
	function noteReanchor(
		source: string,
		before: Pose,
		after: Pose,
		details: { atMs: number; [key: string]: unknown; }
	) {
		admitCorrection( before, after );
		const jump = sameNavigationSpace( before, after ) ? poseDistance( before, after ) : Infinity;
		transition = { ...transition, logicalDistance: jump };
		if ( jump > 0 ) {
			record( {
				kind: "movement-diagnostic",
				event: "correction",
				simulationAtMs: details.atMs,
				source,
				distance: jump,
				before: { ...before },
				after: { ...after },
				...(typeof details.id === "number" ? { requestId: details.id } : {})
			} );
		}
		if ( jump < REANCHOR_REPORT_UNITS ) return;
		reanchorReports++;
		recentReanchors.push( {
			revision: movementRevision,
			source,
			distance: jump,
			before: { ...before },
			after: { ...after }
		} );
		if ( recentReanchors.length > RECENT_REANCHOR_LIMIT ) recentReanchors.shift();
		if ( reanchorReports > MAX_REANCHOR_REPORTS && reanchorReports % REANCHOR_REPORT_EVERY !== 0 ) return;
		console.warn(
			`[SRO movement] logical ${source}: ${jump.toFixed( 1 )} units (${reanchorReports} corrections)`,
			{ before, after, revision: movementRevision, transition, ...details }
		);
	}
	/*
================
reconcileReceipt

Decides what the latest command's receipt does to the predicted walk (see
receive). authoritative is the server's pose at the receipt, to its stop.

The prediction is kept only while it is still short of the stop: the
projection of predicted - authoritative onto the server's remaining walk
must not pass its end. A clear route alone does not prove that: with the
server stopped at 110, a prediction at 119 is 9 from the stop and 10 from
the server, yet past it. A prediction behind the server walks on and
catches up no faster than CATCHUP_SPEED_FACTOR.
================
	*/
	function reconcileReceipt(
		accepted: boolean,
		predicted: Pose | null,
		predictedOwner: NavOwner | undefined,
		predictedTerrainRetained: boolean,
		server: NonNullable<typeof segment>,
		to: Pose
	): ReceiptReconciliation<NonNullable<typeof segment>> {
		if ( !accepted ) return { kind: "server", reason: "rejected" };
		if ( !predicted || !authoritative ) return { kind: "server", reason: "no prediction" };
		if ( !sameNavigationSpace( predicted, to ) || !sameNavigationSpace( authoritative, to ) ) {
			return { kind: "server", reason: "other dungeon" };
		}
		const tail = poseDistance( predicted, to ), remaining = poseDistance( authoritative, to );
		const walked = planarOffset( authoritative, predicted ), ahead = planarOffset( authoritative, to );
		if ( walked[0] * ahead[0] + walked[1] * ahead[1] > remaining * (remaining + ENDPOINT_EPSILON) ) {
			return { kind: "settle", reason: "passed the server's stop", tail, remaining };
		}
		const routeQuery = {
			slide: false,
			sourceOwner: predictedOwner,
			sourceTerrainRetained: predictedTerrainRetained,
			status: 0
		};
		const route = navigation.clip( predicted, to, routeQuery );
		if ( !route ) return { kind: "server", reason: "route blocked", tail, remaining };
		if (
			(routeQuery.status & (NAVIGATION_STOP | NAVIGATION_REJECT)) !== 0 ||
			poseDistance( route, to ) >= ENDPOINT_EPSILON
		) {
			const serverCheck = navigation.clip( predicted, authoritative, {
				slide: false,
				sourceOwner: predictedOwner,
				sourceTerrainRetained: predictedTerrainRetained
			} );
			const serverRoute = navigation.clip( authoritative, to, {
				slide: false,
				sourceOwner: owner,
				sourceTerrainRetained: terrainRetained
			} );
			if (
				serverCheck && poseDistance( serverCheck, authoritative ) >= .01 ||
				!serverRoute || poseDistance( route, serverRoute ) >= ENDPOINT_EPSILON
			) {
				return { kind: "server", reason: "route blocked", tail, remaining };
			}
		}
		if ( tail < ENDPOINT_EPSILON ) return { kind: "keep", reason: "at the stop", segment: null, tail, remaining };
		const duration = tail <= remaining ?
			server.duration * tail / remaining :
			Math.max( server.duration, tail / (speed * CATCHUP_SPEED_FACTOR) * 1000 );
		// A prediction short of the server's own distance to the stop is still
		// ahead of it; one further away now follows the server.
		const leads = tail <= remaining;
		return {
			kind: "keep",
			reason: leads ? "ahead of the server" : "behind the server",
			segment: { ...server, duration, lead: leads ? "client" : "server" },
			tail,
			remaining
		};
	}
	/*
================
keepCastHold

A receipt for a walk sent before the hold confirms the server's path; the
player stays held and that path becomes the one to follow if the hold lapses.
================
	*/
	function keepCastHold() {
		if ( !castHold ) return;
		castHold.resume = segment;
		pose = castHold.pose;
		segment = null;
		walk = null;
	}
	/*
================
rejoinServerWalk

The cast hold ends without a settle: the server never stopped, so its walk
went on. Walk from the held pose to that walk's end; from here on the client
follows the server (WalkLead "server").

A refusal arrives one round trip after the press. The hold stopped a
client-led walk where the server stood when the command reached it; one
round trip later the server is one delivery further on, so the held player
is exactly the server-led replica of that walk. Resume at walking speed:
catching up instead would put the player ahead of where a later stop lands.

A hold that lapsed (no answer at all) waited longer than that. It catches
up, arriving when the walk it stopped would have, but never faster than
CATCHUP_SPEED_FACTOR, so it reads as walking and not as a slide or a jump.
================
	*/
	function rejoinServerWalk( now: number, refused: boolean ) {
		if ( !castHold ) return;
		const held = castHold.pose, resume = castHold.resume;
		castHold = null;
		beginTransition( "cast" );
		if ( !resume ) return;
		const remaining = poseDistance( held, resume.to ),
			arrival = resume.start + resume.duration,
			fastest = remaining / (speed * CATCHUP_SPEED_FACTOR) * 1000;
		pose = held;
		poseAtMs = now;
		segment = remaining ?
			bindOwners( {
				from: held,
				to: { ...resume.to, angle: movementHeading( held, resume.to ) },
				start: now,
				timing: "speed",
				lead: "server",
				duration: refused ? movementDuration( remaining, speed ) : Math.max( arrival - now, fastest )
			} ) :
			null;
	}
	/*
================
endPrediction

The server refused the walk it was predicted to drive, or cast without
it: it never left the start, so walk back there.
================
	*/
	function endPrediction( now: number ) {
		if ( !predicted || !pose ) return;
		advanceTo( now );
		const from = predicted.from, current = pose;
		predicted = null;
		beginTransition( "cast" );
		pose = current;
		segment = bindOwners( {
			from: current,
			to: { ...from, angle: movementHeading( current, from ) },
			start: now,
			timing: "speed",
			lead: "server",
			duration: movementDuration( poseDistance( current, from ), speed )
		} );
	}
	/*
================
settlePrediction

End an open prediction where the walker stands. The walk it predicted did
run, but it is over and the server will send no walk of its own: a chase
whose target died or left mid-leg, where the server halts the caster
wherever its follow had carried it. There is no start to walk back to (that
is endPrediction); the next server walk reconciles from here.
================
	*/
	function settlePrediction( now: number ) {
		if ( !predicted || !pose ) return;
		advanceTo( now );
		predicted = null;
		beginTransition( "cast" );
		segment = null;
	}
	/*
================
predictedApproachSegment

The one build of a predicted approach leg (an attack chase, a skill
run-up), shared by retargetPrediction's re-aim and correct()'s re-aim
from a corrected pose. Null off navigation coverage, as predictApproach
refuses there; the goal is taken as admitted (the callers admit it), so
no clip is re-run. owners is never set: the prediction's spans were
never bound (bindOwners binds them when the server's walk adopts).
================
	*/
	function predictedApproachSegment( current: Pose, to: Pose, now: number ): NonNullable<typeof segment> | null {
		if ( !navigation.available( current ) ) return null;
		return {
			from: current,
			to: { ...to, angle: movementHeading( current, to ) },
			start: now,
			timing: "speed",
			lead: "client",
			duration: movementDuration( poseDistance( current, to ), speed ),
			admitted: true
		};
	}
	/*
================
bindOwners
================
	*/
	function bindOwners( value: NonNullable<typeof segment> ) {
		const query: {
			slide: boolean;
			sourceOwner?: NavOwner;
			sourceTerrainRetained?: boolean;
			owners?: readonly NavOwnerSpan[];
			status: number;
		} = {
			slide: false,
			sourceOwner: owner,
			sourceTerrainRetained: terrainRetained,
			status: 0
		};
		const resolved = navigation.clip( value.from, value.to, query );
		const admitted = !!resolved && !(query.status & (NAVIGATION_STOP | NAVIGATION_REJECT)) &&
			poseDistance( resolved, value.to ) < ENDPOINT_EPSILON;
		return {
			...value,
			admittedFrom: value.from,
			walking: undefined,
			presentationHistory: undefined,
			presentationTo: undefined,
			presentationTail: undefined,
			presentationSpan: undefined,
			presentationWindowMs: undefined,
			admitted,
			owners: admitted ? query.owners : undefined
		};
	}
	/*
================
directionSegment

The next intended leg of a direction walk. Actual elapsed steps acquire
navigation contacts in advanceTo; absent coverage pauses accepted movement.
The separate presentation corridor bounds cosmetic extrapolation.
================
	*/
	function directionSegment(
		from: Pose,
		heading: number,
		now: number,
		lead: WalkLead,
		factor = 1,
		predictOnly = false
	) {
		if ( predictOnly && !navigation.available( from ) ) return null;
		const to = directionLegEnd( from, heading );
		return bindOwners( {
			from,
			to: { ...to, angle: heading },
			start: now,
			timing: "speed" as const,
			lead,
			duration: movementDuration( poseDistance( from, to ), speed * factor ),
			direction: { heading, blocked: false }
		} );
	}

	/*
================
movementAim

The published aim of the walk in progress (state).
================
	*/
	function movementAim(): import("@/engine/contracts/gameplay").MovementAim | undefined {
		if ( !segment || segment.fixedTiming ) return undefined;
		if ( !segment.direction ) return { kind: "goal", destination: { ...segment.to } };
		return segment.direction.blocked ? undefined : { kind: "direction", heading: segment.direction.heading };
	}
	/*
	================
	movementDisplacement

	The displacement the main-thread mover steps: the local player's own
	cast travel on its authored clock. A knockback struck onto the player
	publishes nothing here and stays on the interpolated presenter.
	================
	*/
	function movementDisplacement() {
		if ( !segment?.fixedTiming || !segment.ownCast || !(segment.duration > 0) ) return undefined;
		return {
			from: segment.from,
			to: segment.to,
			startedAtMs: segment.start,
			durationMs: segment.duration
		};
	}
	/*
================
referenceAt
================
	*/
	function referenceAt( reference: DirectionReference, now: number ): Pose {
		const travelled = Math.min( reference.limit, Math.max( 0, now - reference.start ) * speed / 1000 );
		return directionPoint( reference.from, reference.heading, travelled );
	}
	/*
================
driftWalk

Every DRIFT_PERIOD_MS of a direction walk, re-aim the local walker toward
the server's walk (directionDrift). A changed aim or speed factor starts a
new leg from the live pose; the walk's own heading is kept for later legs.
================
	*/
	function driftWalk( now: number ) {
		if ( !walk?.reference || !segment?.direction || segment.direction.blocked || now < walk.nextDrift ) return;
		walk.nextDrift = now + DRIFT_PERIOD_MS;
		advanceTo( now );
		if ( !segment || !pose || !walk ) return;
		const local = pose;
		const drift = directionDrift( local, referenceAt( walk.reference, now ), walk.heading, speed );
		if ( drift.heading === segment.direction.heading && drift.factor === walk.factor ) return;
		walk.factor = drift.factor;
		owner = liveOwner( now );
		terrainRetained = liveTerrainRetained( now );
		pose = navigation.surface( local, pose ?? local, owner, surfaceCursor );
		poseAtMs = now;
		segment = directionSegment( pose, drift.heading, now, segment.lead, drift.factor );
	}
	/*
================
advanceTo

Bring the rest pose to now along the walk in progress, stamped with the
time it was taken at. Every re-anchor (a click, a direction walk, a
receipt, a server walk, a correction, a cast) starts here. Starting from
the last stepped pose instead drops the time since that worker step: the
presentation extrapolates every sample along its velocity, so the
shortfall is drawn as a back-step of up to one step's travel, felt on
every high-latency acknowledgement and skill press.
================
	*/
	function advanceTo( now: number ) {
		if ( !pose || now < poseAtMs ) return;
		if ( segment ) {
			const result = stepWalk( {
				pose,
				poseAtMs,
				segment,
				// A fixed-timing leg surfaces at the live owner (a deck that moved).
				owner: segment.fixedTiming ? liveOwner( now ) : owner,
				terrainRetained: segment.fixedTiming ? liveTerrainRetained( now ) : terrainRetained,
				cursor: surfaceCursor,
				now,
				clip: navigation.clip,
				surface: navigation.surface
			} );
			if ( result.kind === "idle" ) return;
			if ( result.kind === "sampled" ) {
				pose = result.pose;
				owner = result.owner;
				terrainRetained = !owner;
			} else if ( result.kind === "rejected" ) {
				// Native 86D6D0 retires a rejected move without accepting the
				// collision candidate, even when its coordinates are unchanged.
				segment = null;
				walk = null;
			} else if ( result.kind === "uncovered" ) {
				// Intent is not proof of a traversable step. Keep the accepted
				// pose until coverage arrives; the step consumed the elapsed time
				// so a late product cannot release a backlog through geometry.
				segment = result.segment;
			} else {
				const admittedFrom = segment.admittedFrom ?? result.from;
				const history = extendWalkingHistory( {
					points: segment.history,
					from: result.from,
					to: result.pose,
					sourceOwner: owner,
					sourceTerrainRetained: terrainRetained,
					clip: navigation.clip
				} );
				pose = result.pose;
				const walkingPath = { from: admittedFrom, to: pose };
				transition = {
					...transition,
					walkingPath: history,
					turn: transition.turn ? { ...transition.turn, outgoing: walkingPath } : undefined
				};
				owner = result.owner;
				// A stepped stand is retained where it now stands.
				terrainRetained = !owner;
				surfaceCursor = {};
				if ( result.segment ) {
					segment = { ...result.segment, admittedFrom, history };
				} else {
					segment = null;
					walk = null;
				}
			}
		}
		poseAtMs = now;
	}

	/*
================
retainedCell

The pose's dungeon floor, room and block (#3178). With an owner the
three are the owner's own values - the clipper reads them from
objects[placement] - so they cannot change while the owner (and the
cell) lasts, and are resolved once per navigation cell, not per
publication. Without an owner they are not cell values: the clipper
resolves the dungeon owner from the exact point, height included,
and owner volumes are not the navigation grid, so one cell can
straddle two owners or two heights. The ownerless path therefore
resolves on every publication; the clipper memoizes that per exact
pose itself.
================
	*/
	function retainedCell() {
		if ( !pose ) {
			navigationCellKey = undefined;
			navigationCell = undefined;
			return undefined;
		}
		if ( !owner ) {
			navigationCellKey = undefined;
			navigationCell = undefined;
			return {
				floor: navigation.floor( pose, owner ),
				room: navigation.room( pose, owner ),
				block: navigation.block( pose, owner )
			};
		}
		const key = [
			pose.regionId,
			Math.floor( pose.x / NAVIGATION_CELL_SIZE ),
			Math.floor( pose.z / NAVIGATION_CELL_SIZE ),
			owner.placement,
			owner.cell
		].join( ":" );
		if ( key !== navigationCellKey ) {
			navigationCellKey = key;
			navigationCell = {
				floor: navigation.floor( pose, owner ),
				room: navigation.room( pose, owner ),
				block: navigation.block( pose, owner )
			};
		}
		return navigationCell;
	}

	/*
================
admittedTail

The part of an admitted extension worth caching (#3178): the sampled
points beyond the pose it was extended from, toward the point it was
extended to. A chain that never anchored at the pose (a degraded
single point) has no tail; the split is geometric, so it holds whether
the extension grew the accepted history or replaced it at its cap.
================
	*/
	function admittedTail( chain: readonly Pose[], from: Pose, to: Pose ): readonly Pose[] | undefined {
		const reach = poseDistance( from, to );
		let split = -1;
		for ( let index = 0; index < chain.length; index++ ) {
			if ( poseDistance( chain[index]!, to ) >= reach - ENDPOINT_EPSILON ) split = index;
		}
		return split >= 0 ? chain.slice( split + 1 ) : undefined;
	}

	/*
================
presentationPath

The goal is intent. Only a separately checked short corridor authorizes
cosmetic extrapolation; a blocked future step is never simulated here.
================
	*/
	function presentationPath() {
		if ( !segment || !pose ) return undefined;
		if ( segment.fixedTiming ) {
			return {
				from: segment.from,
				to: segment.to,
				durationMs: segment.duration,
				displacement: true,
				startedAtMs: segment.start
			};
		}
		// The lookahead corridor is admitted once per window (#3178):
		// while the pose stays behind the point it was clipped to, the
		// admitted tail still covers the ground ahead, so the clip and
		// the sampled extension do not run again; the published chain
		// is the accepted history as it stands now plus that tail. A
		// pose that outruns the lookahead (a stall, a long catch-up
		// step) falls through and admits the next window.
		if (
			segment.admitted && segment.presentationTo && segment.presentationTail &&
			poseDistance( pose, segment.to ) > poseDistance( segment.presentationTo, segment.to )
		) {
			const walkingPath = { from: segment.admittedFrom ?? pose, to: segment.presentationTo };
			segment.presentationHistory = segment.history ?
				[ ...segment.history, ...segment.presentationTail ] :
				segment.presentationTail;
			transition = {
				...transition,
				walkingPath: segment.presentationHistory,
				turn: transition.turn ? { ...transition.turn, outgoing: walkingPath } : undefined
			};
			const span = segment.presentationSpan ?? 0;
			const remaining = poseDistance( pose, segment.presentationTo );
			return {
				from: pose,
				to: segment.presentationTo,
				durationMs: span > 0 && segment.presentationWindowMs !== undefined ?
					segment.presentationWindowMs * remaining / span :
					Math.min( PRESENTATION_LOOKAHEAD_MS, segment.duration )
			};
		}
		const desired = sampleMovement( segment, segment.start + PRESENTATION_LOOKAHEAD_MS );
		const query = {
			slide: false,
			sourceOwner: owner,
			sourceTerrainRetained: terrainRetained,
			status: 0
		};
		const resolved = navigation.clip( pose, desired, query );
		const admitted = !!resolved && !(query.status & (NAVIGATION_STOP | NAVIGATION_REJECT)) &&
			poseDistance( resolved, desired ) < ENDPOINT_EPSILON;
		segment.admitted = admitted;
		if ( admitted ) {
			segment.admittedTo = resolved!;
			segment.presentationTo = resolved!;
			segment.presentationSpan = poseDistance( pose, resolved! );
			segment.presentationWindowMs = Math.min( PRESENTATION_LOOKAHEAD_MS, segment.duration );
		} else {
			segment.presentationTo = undefined;
			segment.presentationTail = undefined;
			segment.presentationSpan = undefined;
			segment.presentationWindowMs = undefined;
		}
		segment.admittedFrom ??= pose;
		// Keep the accepted past even when the next lookahead hits a wall.
		// Main-thread stalls and worker catch-up can omit every intermediate
		// publication; the displayed pose still belongs to this admitted walk.
		if ( segment.admittedFrom ) {
			const walkingPath = { from: segment.admittedFrom, to: admitted ? resolved! : pose };
			const history = segment.history;
			const extended = admitted ?
				extendWalkingHistory( {
					points: history,
					from: pose,
					to: resolved!,
					sourceOwner: owner,
					sourceTerrainRetained: terrainRetained,
					clip: navigation.clip
				} ) :
				undefined;
			segment.presentationHistory = extended ?? history;
			// Cache the sampled points beyond this pose (#3178): they
			// stay admitted while the pose stays behind them, and the
			// published chain is the accepted history as it stands
			// then plus this tail. An extension that never anchored
			// at the pose (a degraded single point) caches nothing.
			segment.presentationTail = extended ? admittedTail( extended, pose, resolved! ) : undefined;
			transition = {
				...transition,
				walkingPath: segment.presentationHistory,
				turn: transition.turn ? { ...transition.turn, outgoing: walkingPath } : undefined
			};
		}
		return {
			from: pose,
			to: admitted ? resolved! : pose,
			durationMs: Math.min( PRESENTATION_LOOKAHEAD_MS, segment.duration )
		};
	}

	/*
================
liveOwner
================
	*/
	function liveOwner( now: number ) {
		if ( !segment?.owners ) return owner;
		const t = segment.duration ? Math.max( 0, Math.min( 1, (now - segment.start) / segment.duration ) ) : 1;
		let result: NavOwner | undefined;
		for ( const span of segment.owners ) {
			if ( t >= span.from && t <= span.to ) result = { placement: span.placement, cell: span.cell };
		}
		return result;
	}

	/*
================
liveTerrainRetained

Terrain retention at the segment's live point: inside an owned span the
mover is on that object; everywhere else on an admitted walk it stands
on terrain it walked to.
================
	*/
	function liveTerrainRetained( now: number ) {
		if ( !segment?.owners ) return terrainRetained;
		const t = segment.duration ? Math.max( 0, Math.min( 1, (now - segment.start) / segment.duration ) ) : 1;
		for ( const span of segment.owners ) {
			if ( t >= span.from && t <= span.to ) return false;
		}
		return true;
	}
	return {
		/*
		================
		sail

		Use the water height from the server until the next entry.
		================
		*/
		carry( value: Pose, now: number ) {
			pose = authoritative = value;
			poseAtMs = now;
			movementRevision++;
		},
		sail( active: boolean, enabled = false ) {
			riverside = enabled;
			sailing = active;
		},
		/*
================
life
================
		*/
		life( value: 1 | 2, now: number ) {
			// Death retires commands, not just their current animation. A late
			// receipt must not restart the corpse or time out its pending queue.
			// Keep the chosen walk/run channel for the subsequent revival.
			if ( value === 1 ) {
				life = "alive";
				return;
			}
			if ( life === "dead" ) return;
			advanceTo( now );
			authoritative = pose;
			segment = null;
			walk = null;
			acknowledged = nextId;
			pending.clear();
			keptWalk = null;
			lastGoal = undefined;
			error = null;
			life = "dead";
			beginTransition( "death", true );
		},
		/*
================
displace
================
		*/
		displace( command: import("@/engine/contracts/gameplay").CastDisplacement, now: number ) {
			if ( !pose ) return;
			advanceTo( now );
			beginTransition( "displacement", true );
			const from = pose,
				next = displacementSegment( from, command, now );
			// Acceptance replaces the held walk. Its timeout must never restore
			// the pre-displacement position after the dash or teleport arrives.
			castHold = null;
			// Displacement walks from the cell under the actor (native 8797C0
			// steps through navigation; the server's QueryMovement walks from the
			// stored source cell). Keep the owner: clearing it here re-guessed the
			// start surface from height and could drop a dash off a deck.
			// Requests already sent stay pending: the server still answers each
			// one after the displacement, and its receipt owns the outcome.
			surfaceCursor = {};
			walk = null;
			if ( command.kind !== CAST_TELEPORT ) pose = authoritative = navigation.surface( next.from, from, owner );
			else {
				// A teleport (kind 2) does not walk: the server seats the point by
				// FindNavCell at the point itself (nearest |deltaY|, terrain wins
				// ties; 0x98B1D0 -> 0x99FD90), as a correction's RESOLVE_CELL
				// does. Resolving it against the old height and owner put a
				// Wizard who teleported from the ground onto stairs under them.
				owner = undefined;
				terrainRetained = false;
				pose = authoritative = navigation.surface( next.from );
			}
			poseAtMs = now;
			segment = next.duration ?
				bindOwners( {
					...next,
					from: pose,
					timing: "server",
					lead: "server",
					fixedTiming: true,
					ownCast: command.self === true,
					castToken: command.kind === 8 ? command.token : undefined
				} ) :
				null;
			return now + next.duration;
		},
		/*
================
holdForCast

A targeted skill or attack command makes the server settle its walk where
the command finds it (enterBasicAttackRange: SettleLive, then the B2F5
correction before the cast), or re-route from that point to approach. With
equal latency both ways that is where the local walk stands when the command
is sent. Walking on until the correction lands overshot by speed x RTT, and
the correction then pulled the player back, past MAX_CORRECTION_DISTANCE as
a snap. End the local walk here; receipts still update the authority, the
correction or a new move ends the hold, and a hold that lapses follows the
server's walk again.

That holds only for a walk the client leads (WalkLead). On a server-led walk
(a chase) the client stands one delivery behind the server: the server acts
on the command where the client will stand when the answer arrives, so the
walk goes on and the stop or the re-planned leg lands under it. Holding such
a walk froze it at every press of a skill spam and lost that walking time
for good: the next leg started from the held point while the server ran on,
and reaching range pulled the player 28 to 120 units forward at once
(production recording, 2026-10-04, 360 ms round trip).
================
		*/
		holdForCast( now: number ) {
			if ( !segment || !pose || segment.castToken !== undefined || segment.lead === "server" ) return;
			advanceTo( now );
			castHold = { pose, since: now, until: now + CAST_HOLD_MS, resume: segment };
			segment = null;
			walk = null;
			beginTransition( "cast" );
		},
		/*
================
castRefused

The server did not act on the command the walk was held for: it refused it
(B245 [2, code], or the B2CD action notice) or queued it behind its open
command (B2CD count 2). Either way it never touched movement (offensiveCost
runs at the press, 58D8F0; a queued command waits in 4AD630), so its walk
went on: rejoin it now rather than when the hold lapses.
================
		*/
		castRefused( now: number ) {
			// A refused press never walked: its predicted run-up walks back.
			if ( predicted?.approach ) endPrediction( now );
			rejoinServerWalk( now, true );
		},
		/*
================
cancelCast
================
		*/
		cancelCast( token: number, now: number ) {
			if ( segment?.castToken === token ) {
				advanceTo( now );
				authoritative = pose;
				poseAtMs = now;
				segment = null;
			}
		},
		// Live local pose at `now`: the rest pose advanced along any segment.
		/*
================
current
================
		*/
		current( now: number ) {
			advanceTo( now );
			return pose;
		},
		/*
================
groundSkillGoal
================
		*/
		groundSkillGoal( query: import("@/engine/contracts/navigation").GroundPickQuery, now: number ) {
			if ( !pose ) return null;
			advanceTo( now );
			const picked = navigation.pick( query ),
				from = pose,
				to = positionSkillGoal( from, query, picked );
			const clipped = to ?
				navigation.clip( from, to, {
					slide: false,
					sourceOwner: liveOwner( now ),
					sourceTerrainRetained: liveTerrainRetained( now )
				} ) :
				null;
			return clipped;
		},
		pick: navigation.pick,
		/*
================
huntRoute

Port-only, custom: an autonomous walk may not slide around an edge or
use a clipped endpoint. Test the exact X/Z the movement wire will send.
A hypothetical source is an already-clipped waypoint, not the live owner.
Undefined means collision coverage is not yet available at the source.
================
		*/
		huntRoute( goal: Pose, waypoint?: Pose ): Pose | null | undefined {
			const from = waypoint ?? pose;
			if ( !from || !navigation.available( from ) ) return undefined;
			const to = { ...goal, x: Math.trunc( goal.x ), z: Math.trunc( goal.z ) };
			const query = {
				slide: false,
				sourceOwner: waypoint ? undefined : owner,
				sourceTerrainRetained: waypoint ? undefined : terrainRetained,
				status: 0
			};
			const end = navigation.clip( from, to, query );
			return end && !(query.status & (NAVIGATION_STOP | NAVIGATION_REJECT)) &&
					poseDistance( end, { ...to, y: end.y } ) < ENDPOINT_EPSILON ?
				end :
				null;
		},
		surface: navigation.surface,
		entityBlock: navigation.block,
		clipMovement: navigation.clip,
		/*
================
heading
================
		*/
		heading( angle: number ) {
			if ( !Number.isFinite( angle ) || angle < 0 || angle > 65535 ) throw new Error( "Invalid heading" );
			if ( pose ) pose = { ...pose, angle };
			if ( authoritative ) authoritative = { ...authoritative, angle };
			if ( segment ) segment = { ...segment, from: { ...segment.from, angle }, to: { ...segment.to, angle } };
		},
		/*
================
steer

The arrow keys' turn (arrow-keys.ts, 0x86D480): a direction walk under way
takes the new heading from the live pose, as driftWalk re-aims it; a
standing character turns where it stands.
================
		*/
		steer( angle: number, now: number ) {
			if ( !Number.isInteger( angle ) || angle < 0 || angle > 65535 ) throw new Error( "Invalid heading" );
			advanceTo( now );
			if ( !walk || !segment?.direction || segment.direction.blocked || !pose ) {
				if ( pose ) pose = { ...pose, angle };
				if ( authoritative ) authoritative = { ...authoritative, angle };
				return;
			}
			walk.heading = angle;
			// The server turns its walker only when a steer arrives (every
			// eighth of a turn), so its line no longer predicts this walk: drop
			// the drift reference rather than pull the turn back onto it.
			walk.reference = null;
			owner = liveOwner( now );
			terrainRetained = liveTerrainRetained( now );
			pose = navigation.surface( pose, pose, owner, surfaceCursor );
			poseAtMs = now;
			segment = directionSegment( pose, angle, now, segment.lead, walk.factor );
		},
		/*
================
stopDirection

The Up arrow's release (0x72F5, arrow-keys.ts): the direction walk ends
where the walker is now. The server stops its own walker when the stop
arrives and corrects to that point (0xB2F5).
================
		*/
		stopDirection( now: number ) {
			advanceTo( now );
			if ( !segment?.direction ) return;
			beginTransition( "input" );
			authoritative = pose;
			segment = null;
			walk = null;
		},
		/*
================
mode
================
		*/
		mode( value: number, now = 0 ) {
			advanceTo( now );
			// Sit and stand stop the walk below and keep its walk/run channel.
			if ( !isPosture( value ) ) mode = value;
			speed = mode === 2 ? walkSpeed : runSpeed;
			if ( !segment ) return;
			// A displacement (knockback, dash) is action state 4/5, not the
			// navigation channel 858450 switches: its authored timing stands.
			if ( segment.fixedTiming && !isPosture( value ) ) return;
			const next = movementModeTransition( segment, value, speed, now );
			pose = navigation.surface( next.pose, pose ?? next.pose, owner );
			poseAtMs = now;
			// A server-led walk was re-timed by the server from its own live point.
			if ( segment.timing === "server" || !next.segment ) authoritative = pose;
			if ( !next.segment ) walk = null;
			segment = next.segment ? bindOwners( { ...segment, ...next.segment, from: pose } ) : null;
		},
		/*
================
speeds
================
		*/
		speeds( walk: number, run: number, now: number ) {
			if ( ![ walk, run ].every( validMovementSpeed ) ) {
				throw Error( "Invalid movement speed channels" );
			}
			advanceTo( now );
			const previous = speed;
			walkSpeed = walk;
			runSpeed = run;
			speed = mode === 2 ? walk : run;
			if ( segment && !segment.fixedTiming && speed !== previous ) {
				const next = movementSpeedTransition( segment, previous, speed, now );
				pose = navigation.surface( next.from, pose ?? next.from, owner );
				poseAtMs = now;
				segment = next.duration ? bindOwners( { ...segment, ...next, from: pose } ) : null;
			}
		},
		/*
================
native
================
		*/
		native( p: Uint8Array, now: number, gid: number ) {
			if ( !pose || life === "dead" ) {
				return;
			}
			advanceTo( now );
			const decoded = decodeNativeMovement( p, pose );
			if ( decoded.gid !== gid ) {
				return;
			}
			// A source-less angular acknowledgement leaves the path running.
			if ( decoded.kind === "keep" ) return;
			advanceTo( now );
			const current = pose;
			castHold = null;
			beginTransition( "native" );
			const adopt = predicted !== null && decoded.kind !== "direction" &&
				(predicted.approach ?
					sameApproachWalk( predicted, decoded.to ) :
					samePredictedGoal( predicted.to, decoded.to ));
			predicted = null;
			authoritative = reconcile( decoded.from, KEEP_CELL );
			if ( adopt ) {
				// The predicted run-up is the walk the server just started from
				// the same place: keep the progress made while the request was in
				// flight instead of stepping back to the server's start.
				walk = null;
				pose = current;
				segment = bindOwners( {
					from: current,
					to: decoded.to,
					start: now,
					timing: "speed",
					lead: "client",
					duration: movementDuration( poseDistance( current, decoded.to ), speed )
				} );
				return;
			}
			pose = authoritative;
			noteReanchor( "native move from its source", current, pose, { atMs: now, kind: decoded.kind } );
			if ( decoded.kind === "direction" ) {
				const heading = decoded.heading!;
				walk = {
					heading,
					factor: 1,
					nextDrift: now + DRIFT_PERIOD_MS,
					reference: { from: pose, start: now, heading, limit: Infinity }
				};
				segment = directionSegment( pose, heading, now, "server" );
				return;
			}
			walk = null;
			segment = bindOwners( {
				from: pose,
				to: decoded.to,
				start: now,
				timing: "speed",
				lead: "server",
				duration: movementDuration( poseDistance( pose, decoded.to ), speed )
			} );
		},
		/*
================
navigation
================
		*/
		navigation( region: number, bundle: unknown, requestId?: number ) {
			const kept = navigation.anchor( owner );
			try {
				navigation.install( region, bundle );
				navigationFailure = undefined;
				navigationRequestId = requestId;
			} catch ( cause ) {
				navigationFailure = {
					region,
					requestId,
					error: "Navigation admission failed for region " + region + ": " + String( cause )
				};
				return;
			}
			navigationRegion = region;
			navigationCellKey = undefined;
			navigationCell = undefined;
			transition = { ...transition, walkingPath: undefined };
			surfaceCursor = {};
			owner = navigation.relocate( kept );
			// A retained object cell that no longer resolves leaves the
			// stand unretained; a terrain stand is untouched by reinstall.
			if ( kept && !owner ) terrainRetained = false;
			if ( segment ) {
				segment = {
					...segment,
					owners: undefined,
					admitted: false,
					admittedFrom: undefined,
					admittedTo: undefined,
					presentationTo: undefined,
					presentationTail: undefined,
					presentationSpan: undefined,
					presentationWindowMs: undefined,
					history: undefined,
					presentationHistory: undefined
				};
			} // Spawn may precede collision admission. Stationary actors never enter
			// the movement-step surface resolver, so finish grounding here.
			else if ( pose ) pose = authoritative = navigation.surface( pose, pose, owner );
		},
		/*
================
minimapFloors
================
		*/
		minimapFloors( poses: readonly Pose[] ) {
			if ( !Array.isArray( poses ) || poses.length > 4096 ) throw Error( "Minimap floor query budget" );
			minimapQueries = poses.map( value => admitPose( value ) );
		},
		/*
================
seed
================
		*/
		seed( value: Pose ) {
			beginTransition( "spawn", true );
			life = "alive";
			surfaceCursor = {};
			owner = undefined;
			// A spawn is a fresh point: FindNavCell arbitrates its stand.
			terrainRetained = false;
			acknowledged = nextId;
			pose = authoritative = navigation.surface( admitPose( value ) );
			poseAtMs = 0;
			segment = null;
			walk = null;
			predicted = null;
			castHold = null;
			pending.clear();
			keptWalk = null;
			lastGoal = undefined;
			error = null;
		},
		/*
================
correct
================
		*/
		correct( value: Pose, now?: number ) {
			admitPose( value );
			// A correction can arrive with a click still awaiting its receipt.
			// No walk, chase, or surface owner may cross a dungeon boundary.
			if ( pose && !sameNavigationSpace( pose, value ) ) {
				pending.clear();
				acknowledged = nextId;
				owner = undefined;
				terrainRetained = false;
				predicted = null;
				lastGoal = undefined;
			}
			// What the walk was doing when the correction came, for the report:
			// a large one names its cause (a hold the server never settled, a
			// walk of the wrong lead) instead of only its size.
			const context = {
				held: castHold && now !== undefined ? now - castHold.since : null,
				lead: segment?.lead ?? castHold?.resume?.lead ?? null,
				moving: !!segment
			};
			castHold = null;
			const wasDisplacing = segment?.fixedTiming;
			const publishedHistory = segment?.presentationHistory ?? transition.walkingPath;
			if ( now !== undefined ) advanceTo( now );
			if ( now !== undefined && correctsWalkStart( value ) ) {
				// The server stopped (an arrival, a settle) where the walk in
				// flight left from, before it read that walk. It starts the walk
				// from this same point, so the progress made since stands.
				authoritative = reconcile( value, RESOLVE_CELL );
				keptWalk = { id: nextId, since: now };
				return;
			}
			keptWalk = null;
			// The display can already occupy the checked lookahead. Advance
			// retires that cache, so retain its proven return edges beforehand.
			const previousHistory = wasDisplacing || segment?.fixedTiming ?
				undefined :
				(pose && rewindWalkingHistory( publishedHistory, pose )) ?? segment?.history ?? transition.walkingPath;
			beginTransition( "correction" );
			const before = pose;
			// A live source correction ends motion, but is not a new spawn.
			// Resolve its surface through the existing navigation owner before
			// retiring the segment; server endpoint Y can be below a hill/deck.
			pose = authoritative = reconcile( value, RESOLVE_CELL );
			if ( before ) {
				noteReanchor( "server correction", before, pose, {
					atMs: now ?? poseAtMs,
					pending: pending.size,
					latest: nextId,
					...context
				} );
				retainCorrectionHistory( previousHistory, before, pose );
			}
			// A predicted approach (an attack chase, a skill run-up) survives
			// the correction and re-aims from the corrected pose below: the
			// native B2F5 handler (775B50) only reseeds the walker
			// (86C9C0, 86D9D0) and writes no target or action state, so the
			// pending cast's approach is still owed. Dropping it here left
			// the player standing with the target held (#2368).
			const keptApproach = predicted?.approach ? predicted : null;
			predicted = null;
			surfaceCursor = {};
			segment = null;
			walk = null;
			error = null;
			// The server processes requests in order and answers each one. A
			// request still pending was sent before this correction reached us
			// but runs after it (a click's cancel stop, then the click's walk),
			// so keep it and resume its walk from the corrected pose. Dropping
			// it marked the server's walk stale: the character froze locally
			// while the server walked it on.
			const latest = pending.get( nextId );
			if ( latest && latest.direction === undefined && now !== undefined ) {
				const query: { slide: boolean; sourceOwner?: NavOwner; owners?: readonly NavOwnerSpan[]; } = {
					slide: false,
					sourceOwner: owner
				};
				const clipped = navigation.available( pose ) ? latest.to : null;
				if ( clipped ) {
					segment = {
						from: pose,
						to: { ...clipped, angle: movementHeading( pose, clipped ) },
						start: now,
						timing: "speed",
						lead: "client",
						duration: movementDuration( poseDistance( pose, clipped ), speed ),
						owners: query.owners,
						admitted: true,
						history: transition.walkingPath
					};
				}
			}
			// No pending request resumed the walk: re-aim the kept approach
			// from the corrected pose (predictedApproachSegment). Off
			// navigation coverage the approach is dropped, as a refused
			// re-aim drops nothing else. The rebuilt leg carries the
			// correction's walking history, as the pending resume above
			// does, so the display keeps the proven return edges.
			if ( keptApproach && !segment && now !== undefined ) {
				const rebuilt = predictedApproachSegment( pose, keptApproach.to, now );
				if ( rebuilt ) {
					predicted = keptApproach;
					segment = { ...rebuilt, history: transition.walkingPath };
				}
			}
		},
		/*
================
request
================
		*/
		request( value: Pose, now: number, cosGid?: number ) {
			if ( life === "dead" ) throw new Error( "Movement while dead" );
			castHold = null;
			if ( !pose || pending.size >= 32 || nextId === 0xffffffff ) {
				throw new Error( "Movement command capacity exceeded or player absent" );
			}
			const wasDisplacing = segment?.fixedTiming;
			const publishedHistory = segment?.presentationHistory ?? transition.walkingPath;
			const incoming = segment?.admittedTo ?
				{
					from: segment.admittedFrom ?? segment.from,
					to: segment.admittedTo
				} :
				undefined;
			advanceTo( now );
			// Arrival retires the logical segment before a delayed display has
			// necessarily reached it. Carry its accepted history into the next
			// walk, as receipts do; never invent a connector across displacement.
			const incomingHistory = wasDisplacing ?
				undefined :
				rewindWalkingHistory( publishedHistory, pose ) ?? segment?.history ?? transition.walkingPath;
			const p = admitPose( value ),
				to = { ...p, x: Math.trunc( p.x ), y: Math.trunc( p.y ), z: Math.trunc( p.z ) },
				id = nextId + 1;
			if ( cosGid !== undefined && (!Number.isInteger( cosGid ) || cosGid < 1 || cosGid > 0xffffffff) ) {
				throw Error( "Invalid COS owner" );
			}
			const offset = cosGid === undefined ? 0 : 5,
				payload = new Uint8Array( 14 + offset ),
				v = new DataView( payload.buffer );
			payload[0] = cosGid === undefined ? ENVELOPE_PLAYER : ENVELOPE_COS;
			if ( cosGid !== undefined ) {
				v.setUint32( 5, cosGid, true );
				payload[9] = COS_MOVEMENT_TAG;
			}
			v.setUint32( 1, id, true );
			payload[5 + offset] = 1;
			v.setUint16( 6 + offset, to.regionId, true );
			v.setInt16( 8 + offset, to.x, true );
			v.setInt16( 10 + offset, to.y, true );
			v.setInt16( 12 + offset, to.z, true );
			// Only predict over admitted complete coverage. Unknown object/deck or
			// dungeon collision stays at the confirmed pose until the server answers.
			const query: { slide: boolean; sourceOwner?: NavOwner; owners?: readonly NavOwnerSpan[]; } = {
				slide: false,
				sourceOwner: owner
			};
			const clipped = !sailing && !predictionHeld && navigation.available( pose ) ? to : null;
			const frame = { opcode: OP_PREDICTED_MOVE, payload };
			send( frame );
			record( {
				kind: "movement-diagnostic",
				event: "request",
				simulationAtMs: now,
				requestId: id,
				mode: 1,
				cos: cosGid !== undefined,
				acknowledged,
				target: to
			} );
			nextId = id;
			beginTransition( "input" );
			pending.set( id, { to, from: pose, previous: lastGoal, sent: now } );
			lastGoal = to;
			error = null;
			walk = null;
			predicted = null;
			if ( clipped ) {
				segment = {
					...walkLeg( pose, clipped, now, speed ),
					timing: "speed",
					lead: "client",
					owners: query.owners,
					admitted: true,
					history: incomingHistory
				};
				if ( incoming ) {
					transition = {
						...transition,
						turn: { incoming, outgoing: { from: segment.from, to: segment.from } }
					};
				}
			}
			return frame;
		},
		/*
================
holdPrediction

Port-only, not native: the native client never predicts a walk, it walks
on the server's answer. While the local player is asleep, rooted,
petrified or stunned the server's move handler drops every command
(action PlayerMovementBlocked), so a walk predicted then snapped back to
where the player stood. Held, request and direct still send their command
and predict nothing, and no run-up is predicted: only the server's answer
walks, as on the native client.
================
		*/
		holdPrediction( held: boolean ) {
			predictionHeld = held;
		},
		/*
================
predictApproach

Start a walk the server drives (a pickup run-up: 0x72CD answered by a
movement ack toward the item) the moment it is requested, rather than one
round trip later. Only from rest or an acknowledged path, and only over
complete navigation coverage, like request. The acknowledgement adopts the
walk (native); a refusal ends it (endPrediction).
================
		*/
		predictApproach( value: Pose, now: number, approach = false ): boolean {
			if ( !pose || life === "dead" || walk || pending.size || predicted || predictionHeld ) return false;
			advanceTo( now );
			const current = pose,
				to = admitPose( value ),
				query: { slide: boolean; sourceOwner?: NavOwner; owners?: readonly NavOwnerSpan[]; } = {
					slide: false,
					sourceOwner: owner
				};
			const clipped = navigation.available( current ) ? to : null;
			if ( !clipped || poseDistance( clipped, to ) >= ENDPOINT_EPSILON ) return false;
			beginTransition( "input" );
			predicted = { from: current, to, approach, since: now };
			pose = current;
			segment = {
				from: current,
				to: { ...clipped, angle: movementHeading( current, clipped ) },
				start: now,
				timing: "speed",
				lead: "client",
				duration: movementDuration( poseDistance( current, clipped ), speed ),
				owners: query.owners,
				admitted: true
			};
			return true;
		},
		/*
================
retargetPrediction

Re-aim an open prediction at a new goal: the leg rebuilds from the live
pose while the prediction keeps its start pose and its clock, so the
server walk still adopts it (native) and the unanswered walk-back still
times from the original request. The chase re-aims this way while its
target moves, as the server's follow does. Refused off navigation
coverage, like predictApproach; the caller then keeps the old leg.
================
		*/
		retargetPrediction( value: Pose, now: number ): boolean {
			if ( !pose || life === "dead" || walk || pending.size || !predicted ) return false;
			advanceTo( now );
			const current = pose,
				to = admitPose( value ),
				rebuilt = predictedApproachSegment( current, to, now );
			if ( !rebuilt ) return false;
			beginTransition( "input" );
			predicted = { ...predicted, to };
			pose = current;
			segment = rebuilt;
			return true;
		},
		/*
================
endPrediction

The server refused the walk it was predicted to drive: it never left the
start, so walk back there.
================
		*/
		endPrediction( now: number ) {
			endPrediction( now );
		},
		/*
================
settlePrediction
================
		*/
		settlePrediction( now: number ) {
			settlePrediction( now );
		},
		/*
================
predicting
================
		*/
		predicting(): boolean {
			return predicted !== null;
		},
		/*
================
approachPredictedSince

When an unacknowledged skill run-up began, or undefined.
================
		*/
		approachPredictedSince(): number | undefined {
			return predicted?.approach ? predicted.since : undefined;
		},
		/*
================
direct

The ground-pick miss of CGInterface_MoveToWorldPoint (0x6932A0): a 0x7738
mode-0 GO command along heading (or 0x769E tag 1 for the ridden vehicle),
and the local walk starts at once. Like request, the leg is predicted only
over complete navigation coverage; otherwise the receipt starts the walk.
================
		*/
		direct( heading: number, now: number, cosGid?: number ) {
			if ( life === "dead" ) throw new Error( "Movement while dead" );
			castHold = null;
			if ( !pose || pending.size >= 32 || nextId === 0xffffffff ) {
				throw new Error( "Movement command capacity exceeded or player absent" );
			}
			if ( cosGid !== undefined && (!Number.isInteger( cosGid ) || cosGid < 1 || cosGid > 0xffffffff) ) {
				throw Error( "Invalid COS owner" );
			}
			advanceTo( now );
			const body = directionMoveBody( heading ),
				id = nextId + 1,
				offset = cosGid === undefined ? 0 : 5,
				payload = new Uint8Array( 5 + offset + body.length ),
				v = new DataView( payload.buffer );
			payload[0] = cosGid === undefined ? ENVELOPE_PLAYER : ENVELOPE_COS;
			v.setUint32( 1, id, true );
			if ( cosGid !== undefined ) {
				v.setUint32( 5, cosGid, true );
				payload[9] = COS_MOVEMENT_TAG;
			}
			payload.set( body, 5 + offset );
			const frame = { opcode: OP_PREDICTED_MOVE, payload };
			send( frame );
			record( {
				kind: "movement-diagnostic",
				event: "request",
				simulationAtMs: now,
				requestId: id,
				mode: 0,
				cos: cosGid !== undefined,
				acknowledged,
				heading
			} );
			nextId = id;
			beginTransition( "input" );
			const leg = predictionHeld ? null : directionSegment( pose, heading, now, "client", 1, true );
			pending.set( id, {
				to: leg?.to ?? directionLegEnd( pose, heading ),
				from: pose,
				sent: now,
				direction: heading
			} );
			lastGoal = undefined;
			error = null;
			walk = { heading, factor: 1, nextDrift: now + DRIFT_PERIOD_MS, reference: null };
			if ( leg ) segment = leg;
			return frame;
		},
		/*
================
receive
================
		*/
		receive( payload: Uint8Array, now: number, expectedGid?: number ) {
			const r = decodeMovementReceipt( payload, expectedGid );
			const sent = pending.get( r.id )?.sent;
			const receiptEvent: import("@/engine/contracts/movement-diagnostic").MovementDiagnostic = {
				kind: "movement-diagnostic",
				event: "receipt",
				simulationAtMs: now,
				requestId: r.id,
				acknowledged,
				serverTimeMs: r.serverTimeMs,
				accepted: r.accepted,
				stale: r.id <= acknowledged,
				...(!r.accepted && r.error ? { error: r.error } : {}),
				...(sent === undefined ? {} : { simulationRoundTripMs: Math.max( 0, now - sent ) })
			};
			if ( r.id <= acknowledged ) {
				record( receiptEvent );
				return;
			}
			const command = pending.get( r.id );
			if ( !command ) {
				throw new Error( "Unsolicited movement receipt" );
			}
			roundTripMs = Math.max( 0, now - command.sent );
			const world = receiptWorld( r ), to = world.spawn, s = world.segment;
			record( {
				...receiptEvent,
				serverGoal: to,
				...(s ? { serverFrom: s.from, serverDepartAtMs: s.startedAtMs, serverArriveAtMs: s.arrivesAtMs } : {})
			} );
			let replacement: typeof segment = null;
			if ( s ) {
				const from = s.from;
				const t = Math.max(
					0,
					Math.min( 1, (r.serverTimeMs - s.startedAtMs) / (s.arrivesAtMs - s.startedAtMs) )
				);
				replacement = {
					from: world.ground?.pose ?? interpolate( from, to, t ),
					to,
					start: now,
					timing: "server",
					lead: "server",
					duration: world.ground ?
						movementDuration(
							poseDistance( world.ground.pose, to ),
							world.ground.speed
						) :
						Math.max( 0, s.arrivesAtMs - r.serverTimeMs )
				};
			}
			// Receipts acknowledge commands, not the latest intent. An older
			// response must not reinstall its path over a newer prediction.
			// Keep navigation ownership with the current path until its receipt.
			if ( r.id < nextId ) {
				authoritative = replacement?.from ?? to;
				acknowledged = r.id;
				for ( const id of pending.keys() ) if ( id <= r.id ) pending.delete( id );
				return;
			}
			const measuredSource = world.ground?.pose ?? (s && r.serverTimeMs === s.startedAtMs ? s.from : undefined);
			const previousGoal = segment?.to;
			const previousTurn = transition.turn;
			const wasDisplacing = segment?.fixedTiming;
			const publishedHistory = segment?.presentationHistory ?? transition.walkingPath;
			advanceTo( now );
			const previousHistory = wasDisplacing || segment?.fixedTiming ?
				undefined :
				(pose && rewindWalkingHistory( publishedHistory, pose )) ?? segment?.history ?? transition.walkingPath;
			const previousPath = segment?.admittedFrom && pose ?
				{
					from: segment.admittedFrom,
					to: segment.admittedTo ?? pose
				} :
				previousHistory?.length ?
				{ from: previousHistory[0]!, to: previousHistory.at( -1 )! } :
				undefined;
			if ( command.direction !== undefined && r.accepted && walk ) {
				beginTransition( "receipt" );
				const before = pose;
				// The server walks from its live point; its first leg is the
				// reference the local walk reconciles toward. A leg shorter than
				// a full one ended on a contact and stops the reference there.
				const heading = command.direction, start = replacement?.from ?? to;
				const blocked = !s || directionLegBlocked( poseDistance( s.from, to ) );
				walk.reference = {
					from: start,
					start: now,
					heading,
					limit: blocked ? poseDistance( start, to ) : Infinity
				};
				const walkingOwner = owner;
				const walkingTerrainRetained = terrainRetained;
				authoritative = reconcile( start, RECEIPT_CELL );
				const changedLayer = repairReceiptLayer( measuredSource );
				if ( segment?.direction && !blocked && !changedLayer ) {
					owner = walkingOwner;
					terrainRetained = walkingTerrainRetained;
				} else {
					// Nothing was predicted: follow the server's leg.
					pose = authoritative;
					segment = replacement ?
						bindOwners( { ...replacement, from: pose, direction: { heading, blocked } } ) :
						null;
					if ( !replacement ) {
						pose = authoritative = { ...pose, angle: heading };
						walk = null;
					}
				}
				acknowledged = r.id;
				for ( const id of pending.keys() ) if ( id <= r.id ) pending.delete( id );
				error = null;
				keepCastHold();
				if ( before && pose ) {
					noteReanchor( "direction receipt", before, pose, { atMs: now, id: r.id } );
					retainCorrectionHistory( previousHistory, before, pose );
				}
				return;
			}
			if ( command.direction !== undefined ) walk = null;
			beginTransition( "receipt" );
			const predictedOwner = owner;
			const predictedTerrainRetained = terrainRetained;
			authoritative = reconcile( replacement?.from ?? to, RECEIPT_CELL );
			const changedLayer = repairReceiptLayer( measuredSource );
			// A receipt confirms an endpoint, not the client's old frame. The
			// server's endpoint is the one that counts, and it is accepted from
			// wherever the prediction has walked to as long as that walk can
			// still reach it. Do not require the client's own clip to land on
			// the same point: the two clips run on separate navigation copies
			// and differ by fractions of a unit at walls (the client backs the
			// whole chord off a contact, the server only the crossed axis), and
			// the predicted pose may have crossed a region seam the server's
			// sample has not. Either mismatch put the player back where the
			// server stood at the receipt, one round trip of walking behind
			// (a ~19 unit snap at 190 ms on production). Server clipping,
			// rejection or a blocked route still wins.
			const predicted = pose;
			const reconciled: ReceiptReconciliation<NonNullable<typeof segment>> = replacement && !changedLayer ?
				reconcileReceipt( r.accepted, predicted, predictedOwner, predictedTerrainRetained, replacement, to ) :
				{ kind: "server", reason: changedLayer ? "server floor" : r.accepted ? "no server walk" : "rejected" };
			if ( reconciled.kind === "keep" ) {
				pose = predicted!;
				owner = predictedOwner;
				terrainRetained = predictedTerrainRetained;
				replacement = reconciled.segment ?? null;
			} else if ( reconciled.kind === "settle" ) {
				// The prediction already passed the server's stop: settle on the
				// stop, never back at the server's start.
				pose = authoritative = reconcile( to, RECEIPT_CELL );
				replacement = null;
			} else pose = authoritative;
			segment = replacement ? bindOwners( { ...replacement, from: pose } ) : null;
			const sameGoal = previousGoal && previousGoal.regionId === to.regionId &&
				previousGoal.x === to.x && previousGoal.z === to.z;
			if ( segment && reconciled.kind === "keep" && previousPath && sameGoal ) {
				segment.admittedFrom = previousPath.from;
			}
			if ( segment && reconciled.kind === "keep" ) segment.history = previousHistory;
			if ( !segment && reconciled.kind === "keep" ) transition = { ...transition, walkingPath: previousHistory };
			acknowledged = r.id;
			for ( const id of pending.keys() ) {
				if ( id <= r.id ) {
					pending.delete( id );
				}
			}
			error = r.accepted ? null : r.error ?? "Movement rejected";
			keepCastHold();
			if ( predicted ) {
				noteReanchor( "receipt " + reconciled.kind + ": " + reconciled.reason, predicted, pose!, {
					atMs: now,
					id: r.id,
					latest: nextId,
					ageMs: now - command.sent,
					serverTimeMs: r.serverTimeMs,
					accepted: r.accepted,
					tail: reconciled.tail,
					remaining: reconciled.remaining,
					to
				} );
				retainCorrectionHistory( previousHistory, predicted, pose! );
			}
			// The journal may coalesce the click and this receipt. Its original
			// admitted path then never reached presentation; the rebased path
			// alone cannot prove that the last drawn pose is still safe.
			if ( reconciled.kind === "keep" && transition.eligible && previousPath ) {
				transition = {
					...transition,
					previousPath,
					turn: sameGoal ? previousTurn : segment ?
						{ incoming: previousPath, outgoing: { from: segment.from, to: segment.from } } :
						undefined
				};
			}
		},
		/*
================
noteInboundProgress

Records that an inbound frame of any kind arrived at now (gameplay's
receive path). Receipts travel in stream order, so while frames keep
arriving a missing receipt is behind them, not lost: step's watchdog
calls a receipt lost only after a full timeout with no inbound
progress at all, with the backstop as the outer bound (#1978).
================
		*/
		noteInboundProgress( now: number ) {
			if ( now > lastInboundAt ) lastInboundAt = now;
		},
		/*
================
oldestPendingSentAt

When the oldest unanswered movement command left, or undefined.
================
		*/
		oldestPendingSentAt(): number | undefined {
			return pending.values().next().value?.sent;
		},
		/*
================
step
================
		*/
		step( now: number ) {
			const oldest = pending.entries().next().value;
			if ( oldest && now - oldest[1].sent > MOVEMENT_RECEIPT_TIMEOUT_MS ) {
				// Receipts are ordered behind the inbound stream: while
				// frames still arrive this one is in transit behind what
				// has not been consumed yet, not lost. Only a full
				// timeout of silence - or the hard backstop - calls it
				// lost (#1978).
				const silent = now - lastInboundAt > MOVEMENT_RECEIPT_TIMEOUT_MS;
				const overdue = now - oldest[1].sent > MOVEMENT_RECEIPT_MAX_WAIT_MS;
				if ( silent || overdue ) {
					// The incident's socket suffix is fed by keepalive pings,
					// so this lane's own silence rides here beside it: the
					// two clocks must not be conflated (#2148).
					throw new Error(
						`Movement receipt timed out: command ${oldest[0]}, age ${
							now - oldest[1].sent
						} ms, pending ${pending.size}, gameplay silence ${Math.round( now - lastInboundAt )} ms`,
						{ cause: MOVEMENT_RECEIPT_TIMEOUT }
					);
				}
			}
			// A kept walk's receipt is overdue: the server never walked it.
			// Walk back to the stop it sent instead of staying ahead of it.
			if ( keptWalk && !pending.has( keptWalk.id ) ) keptWalk = null;
			if ( keptWalk && now - keptWalk.since > roundTripMs + KEPT_WALK_GRACE_MS && pose && authoritative ) {
				keptWalk = null;
				advanceTo( now );
				const current = pose, to = authoritative;
				beginTransition( "correction" );
				segment = bindOwners( {
					from: current,
					to: { ...to, angle: movementHeading( current, to ) },
					start: now,
					timing: "speed",
					lead: "server",
					duration: movementDuration( poseDistance( current, to ), speed )
				} );
			}
			// No settle came: the server is still walking. Rejoin its path.
			if ( castHold && now >= castHold.until ) rejoinServerWalk( now, false );
			driftWalk( now );
			if ( !segment ) {
				return false;
			}
			advanceTo( now );
			if ( segment?.fixedTiming && now >= segment.start + segment.duration ) {
				// Authored displacement arrival is its action clock, independent
				// of ordinary navigation's scalar arrival and collision status.
				authoritative = pose;
				segment = null;
				walk = null;
			}
			const remaining = segment && pose ? planarOffset( pose, segment.to ) : undefined;
			if (
				segment?.direction && pose && remaining && segment.walking &&
				remaining[0] * segment.walking.direction[0] + remaining[1] * segment.walking.direction[1] <= 0
			) {
				authoritative = pose;
				const direction = segment.direction, lead = segment.lead;
				segment = null;
				if ( direction && !direction.blocked && walk ) {
					segment = directionSegment( pose, direction.heading, now, lead, walk.factor );
				} else if ( direction ) walk = null;
			}
			return true;
		},
		/*
================
noteInput

Records a main-thread gameplay input sequence number as taken, whatever
it resolved to (a walk, a direction walk, a held, refused or dropped
input). Receipts and corrections never change it.
================
		*/
		noteInput( seq: number ) {
			if ( seq > inputSeq ) inputSeq = seq;
		},
		/*
================
state
================
		*/
		state() {
			const cell = retainedCell();
			return {
				navigationRequestId,
				navigationFailure,
				movementPath: presentationPath(),
				movementRevision,
				movementInputSeq: inputSeq,
				movementSpeed: speed,
				// The walk the main-thread mover can rebuild (#1441b, #1563): a goal
				// walk's destination or a direction walk's live heading; undefined
				// for a blocked leg, a skill displacement or no walk.
				movementAim: movementAim(),
				// The own cast displacement the mover steps (#1569); undefined
				// for a knockback or any other walk.
				movementDisplacement: movementDisplacement(),
				movementSpeedFactor: segment?.direction && walk ? walk.factor : 1,
				movementTransition: { ...transition, pathEligible: segment?.admitted === true },
				movementDiagnostics: { total: reanchorReports, recent: recentReanchors.slice() },
				navigationFloor: cell?.floor,
				navigationRoom: cell?.room,
				minimapFloors: Object.fromEntries(
					minimapQueries.map( p => [ minimapPoseKey( p ), navigation.floor( p ) ] )
				),
				navigationRegion,
				navigationBlock: cell?.block,
				navigationOwner: owner ? { ...owner } : undefined,
				navigationTerrainRetained: terrainRetained,
				moving: !!segment && segment.duration > 0,
				// The heading of the direction walk in progress, if any.
				directionWalk: walk ? walk.heading : undefined,
				pose,
				poseAtMs,
				authoritativePose: authoritative,
				pendingMoves: pending.size,
				acknowledgedMove: acknowledged,
				error
			};
		},
		/*
================
clear
================
		*/
		clear() {
			beginTransition( "clear", true );
			life = "alive";
			acknowledged = nextId;
			minimapQueries = [];
			speed = runSpeed = 50;
			walkSpeed = 20;
			mode = 3;
			surfaceCursor = {};
			owner = undefined;
			terrainRetained = false;
			pose = authoritative = null;
			poseAtMs = 0;
			segment = null;
			walk = null;
			predicted = null;
			castHold = null;
			pending.clear();
			lastInboundAt = 0;
			keptWalk = null;
			lastGoal = undefined;
			error = null;
			navigation.clear();
			navigationRegion = undefined;
			navigationCellKey = undefined;
			navigationCell = undefined;
			navigationRequestId = undefined;
			navigationFailure = undefined;
		}
	};
}

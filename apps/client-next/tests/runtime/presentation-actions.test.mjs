/*
===========================================================================

presentation-actions.test.mjs - cast completion releases base animation

A skill decoration can outlive its READY/WAIT/SHOT motion. Retaining that
decoration must not keep the actor's idle and movement animations suppressed.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createPresentationActions } = await import(
	"../../src/engine/runtime/characters/presentation-actions.ts"
);
const { clipFacts } = await import( "../../src/engine/runtime/characters/presentation-catalog.ts" );

/*
================
fixture
================
*/
function fixture() {
	const actions = createPresentationActions();
	const definition = { durationMs: 1000, trackEvents: [], timeWarpCurve: { scale: 0, records: [] }, soundEvents: [] };
	const clips = [ "ready", "wait", "shot" ];
	const body = {
		refObjId: 1,
		codename: "CASTER",
		glb: "/caster.glb",
		clips,
		clipFacts: clipFacts( clips ),
		animationStates: { ready: definition, wait: definition, shot: definition }
	};
	let activeResource = body;
	const entity = {
		gid: 1,
		name: "Caster",
		refObjId: 1,
		kind: "local-player",
		regionId: 1,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		movementMode: 2,
		appearanceState: [ 1, 0, 0 ]
	};
	/** @type {{ failure: string | null, degradations: import("../../src/engine/contracts/network").Degradation[], degradedKeys: Set<string> }} */
	const output = { failure: null, degradations: [], degradedKeys: new Set() };
	const published = {
		catalog: new Map(),
		nativeMotionUrls: new Map(),
		animationStates: new Map(),
		soundProfiles: new Map(),
		skillSounds: new Map()
	};
	return {
		body,
		output,
		published,
		/*
		================
		setResource
		================
		*/
		setResource( resource ) {
			activeResource = resource;
		},
		/*
		================
		step
		================
		*/
		step( seconds, shotAtMs, extraCasts = [], primaryOverrides = {} ) {
			const casts = primaryOverrides === null ?
				extraCasts :
				[ {
					token: 1,
					caster: 1,
					skill: 1,
					target: 0,
					damage: 0,
					fatal: false,
					receivedAtMs: 0,
					shotAtMs,
					...primaryOverrides
				}, ...extraCasts ];
			const frame = {
				entities: [ entity ],
				entitiesByGid: new Map( [ [ 1, entity ] ] ),
				local: undefined,
				gameplay: {
					revision: 0,
					localGid: 1,
					pose: null,
					authoritativePose: null,
					pendingMoves: 0,
					acknowledgedMove: 0,
					target: 0,
					targetPending: 0,
					inventory: [],
					inventoryPending: false,
					mallBusy: false,
					vitals: [],
					error: null,
					casts
				},
				seconds,
				simulationMs: seconds * 1000,
				castTokens: new Set( casts.map( cast => cast.token ) ),
				structures: [],
				adoptingTokens: new Set( casts.map( cast => cast.predictedToken ) ),
				vitalsByGid: new Map(),
				groundClocks: new Map(),
				combatStanceEnds: new Map(),
				resourceFor: () => activeResource,
				appearanceRef: () => 1,
				logicalPose: () => ({ regionId: 1, x: 0, y: 0, z: 0, angle: 0 }),
				wornEquipment: () => [],
				referenceAppearances: new Map(),
				random: { range: () => 0 },
				resources: { animation: () => true },
				effects: {
					loaded: () => true,
					phases: () => [ [ "ready" ], [ "wait" ], [ "shot" ] ],
					structureShake() {}
				},
				feedback: { pendingDeaths: () => new Set() },
				health: undefined,
				structureVisuals: { step: () => [] },
				sounds: { emit: () => true }
			};
			const result = actions.step(
				/** @type {Parameters<typeof actions.step>[0]} */ (frame),
				output,
				published
			);
			assert.equal( output.failure, null );
			return result;
		}
	};
}

test("a completed buff motion releases idle while its cast token remains published", () => {
	const f = fixture();
	assert.equal( f.step( 0, undefined ).waitingActors.has( 1 ), true );
	assert.equal( f.step( 1, 1000 ).waitingActors.has( 1 ), true );
	const complete = f.step( 3, 1000 );
	assert.equal( complete.actionLayersByActor.get( 1 )?.length, 0 );
	assert.equal( complete.waitingActors.has( 1 ), false, "completed SHOT must restore base animation" );
});

test("a frame stall across the whole released cast restores base animation immediately", () => {
	const f = fixture();
	f.step( 0, undefined );
	assert.equal( f.step( 10, 1000 ).waitingActors.has( 1 ), false );
});

test("an unreleased wall keeps WAIT and suppresses locomotion after a stall", () => {
	const f = fixture();
	f.step( 0, undefined );
	const held = f.step( 10, undefined );
	assert.equal( held.waitingActors.has( 1 ), true );
	assert.ok( held.actionLayersByActor.get( 1 )?.some( layer => layer.clip === "wait" && layer.weight > 0 ) );
});

test("a replaced WAIT cannot suppress idle after the replacement cast completes", () => {
	const f = fixture();
	f.step( 0, undefined );
	f.step( 1.5, undefined );
	const next = { token: 2, caster: 1, skill: 1, receivedAtMs: 2000, shotAtMs: 3000 };
	f.step( 2, undefined, [ next ] );
	f.step( 3, undefined, [ next ] );
	const complete = f.step( 5, undefined, [ next ] );
	assert.equal( complete.actionLayersByActor.get( 1 )?.length, 0 );
	assert.equal( complete.waitingActors.has( 1 ), false, "superseded WAIT must not own the base action" );
});

test("swapping the caster model retires its cast motion for good: no corpse timeline, no restart on any later body", () => {
	const f = fixture();
	const corpse = {
		refObjId: 1,
		codename: "CASTER_CORPSE",
		glb: "/caster-corpse.glb",
		clips: [ "death" ],
		clipFacts: clipFacts( [ "death" ] ),
		animationStates: {}
	};
	const otherBody = {
		refObjId: 1,
		codename: "CASTER_OTHER",
		glb: "/caster-other.glb",
		clips: [ "ready", "wait", "shot" ],
		clipFacts: clipFacts( [ "ready", "wait", "shot" ] ),
		animationStates: f.body.animationStates
	};
	assert.equal( f.step( 0, undefined ).waitingActors.has( 1 ), true );
	f.setResource( corpse );
	// The animated cast stays published across the swap. The fixture asserts
	// output.failure stays null, so resolving the skill's phases against the
	// corpse mesh fails this step.
	const swapped = f.step( 0.5, undefined );
	assert.equal( swapped.actionLayersByActor.get( 1 ), undefined );
	assert.equal( swapped.waitingActors.has( 1 ), false );
	f.setResource( otherBody );
	const transformed = f.step( 1, undefined );
	assert.equal(
		transformed.actionLayersByActor.get( 1 ),
		undefined,
		"retained cast must not restart from READY on the swapped-in body"
	);
	assert.equal( transformed.waitingActors.has( 1 ), false );
	f.setResource( f.body );
	const restored = f.step( 1.5, undefined );
	assert.equal(
		restored.actionLayersByActor.get( 1 ),
		undefined,
		"deleted clock must not resume after model restore"
	);
	assert.equal( restored.waitingActors.has( 1 ), false );
});

/*
================
TestAMissingPhaseTimelineDegradesOnce

A model with no motions at all (missing data) skips the phase's motion
and files one degraded report; it never fails the presentation, so the
session lives. The cast's stages still dispatch (8DF480 runs them with no
motion, #4507).
================
*/
test("a missing action phase timeline degrades once and still dispatches the cast's stages", () => {
	const f = fixture();
	f.setResource( {
		...f.body,
		clips: [],
		clipFacts: clipFacts( [] ),
		animationStates: undefined
	} );
	f.published.animationStates.set( "OTHER", {} );
	const phases = [ ...f.step( 0, undefined ).triggers, ...f.step( 2, 1000 ).triggers ].map( trigger =>
		trigger.phase
	);
	assert.equal( f.output.failure, null );
	assert.deepEqual( f.output.degradations.map( d => d.code ), [ "presentation-action-timeline" ] );
	assert.match( f.output.degradations[0].message, /CASTER \(skill 1\)/ );
	assert.ok( phases.includes( "SHOT" ), "the motionless SHOT still dispatches its stage" );
});

/*
================
TestABodyLackingAStateIsNative

A body with motions that lacks the phase's state plays that phase
motionless, as native does (the Western Guardian's model has attack1-4 and
no attack5, #4507): no report, and the stages still dispatch.
================
*/
test("a body with motions that lacks the phase plays it motionless without a report", () => {
	const f = fixture();
	f.setResource( {
		...f.body,
		clips: [ "ready", "wait" ],
		clipFacts: clipFacts( [ "ready", "wait" ] ),
		animationStates: { ready: f.body.animationStates.ready, wait: f.body.animationStates.wait }
	} );
	f.published.animationStates.set( "OTHER", {} );
	const phases = [ ...f.step( 0, undefined ).triggers, ...f.step( 2, 1000 ).triggers ].map( trigger =>
		trigger.phase
	);
	assert.equal( f.output.failure, null );
	assert.deepEqual( f.output.degradations, [] );
	assert.ok( phases.includes( "SHOT" ), "the motionless SHOT still dispatches its stage" );
});

/*
================
TestAMissingPhaseWaitsForTheMotionCatalogue

The native motion catalogue (anim/manifest.json) is its own fetch. A cast
that arrives before it neither reports nor fixes its phases motionless: it
asks again each frame and plays its motion once the catalogue lands.
================
*/
test("a cast before the motion catalogue waits for it instead of playing motionless", () => {
	const f = fixture();
	f.setResource( {
		...f.body,
		animationStates: { ready: f.body.animationStates.ready, wait: f.body.animationStates.wait }
	} );
	assert.equal( f.step( 0, undefined ).triggers.length, 0 );
	assert.deepEqual( f.output.degradations, [] );
	f.setResource( { ...f.body, animationStates: undefined } );
	f.published.animationStates.set( "CASTER", f.body.animationStates );
	const layers = [ 0.1, 1.5, 2 ].flatMap( seconds => f.step( seconds, 1100 ).actionLayersByActor.get( 1 ) ?? [] );
	assert.deepEqual( f.output.degradations, [] );
	assert.ok( layers.some( layer => layer.clip === "shot" ), "the cast plays its SHOT motion once published" );
});

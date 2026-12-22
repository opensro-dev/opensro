/*
===========================================================================

pet-saddle-ride.test.mjs - a pet's ride row is its saddle model, never a second pet

Only the monster spawn (861B00) links a characterInfo ride; a pet (CICCos)
never does. A Fellow's ride row (the Fellow pass, #4796) names its saddle
model: the whole body plus the saddle. Linked under the pet, it drew the
pet seated on a copy of itself (the "double mount" reports, 2026-12-09).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createAuxiliaryPresentation } = await import(
	"../../src/engine/runtime/characters/presentation-auxiliary.ts"
);

const PET_GID = 2;
const RIDER_GID = 1;
const BODY_GLB = "/assets/npc/pet2/pet_dragon_b.glb";
const SADDLE_GLB = "/assets/npc/pet2/pet_dragon_b_saddle.glb";
const PET_CODENAME = "COS_PET2_ASS_DRAGON_B_084";

/*
================
stepWith

One auxiliary step over the given entities, the pet's body actor already
published at scale, with the pet's ride row naming its saddle model and
the rider's transform mode. Returns the frame's actors.
================
*/
function stepWith( entities, scale = 1, mode = 0 ) {
	const auxiliary = createAuxiliaryPresentation( () => 900 );
	const body = Object.freeze( {
		gid: PET_GID,
		model: BODY_GLB,
		pose: { regionId: 257, x: 0, y: 0, z: 0, yaw: 0 },
		clip: "walk",
		time: 1,
		loop: true,
		scale
	} );
	/** @type {Map<number, any>} */
	const next = new Map( [ [ PET_GID, body ] ] );
	auxiliary.step(
		/** @type {any} */ ({
			entities,
			seconds: 1,
			next,
			clocks: new Map(),
			gameplay: null,
			localMover: () => false,
			castByActor: new Map(),
			actionLayersByActor: new Map(),
			particleHolders: [],
			animationHolders: []
		}),
		/** @type {any} */ ({
			resourceFor: entity => entity.gid === PET_GID ? { codename: PET_CODENAME } : undefined,
			dress: {},
			resources: { ready: () => true },
			ridesByRider: new Map( [ [ PET_CODENAME, {
				codename: PET_CODENAME,
				glb: SADDLE_GLB,
				clips: [ "stand", "walk" ]
			} ] ] ),
			riderModes: new Map( [ [ PET_CODENAME, mode ] ] ),
			committedAuxiliary: new Map()
		})
	);
	return next;
}

test("a summoned pet with a saddle ride row is drawn once, as its body", () => {
	const next = stepWith( [ { gid: PET_GID, kind: "cos" } ] );
	assert.deepEqual( [ ...next.keys() ], [ PET_GID ], "no second actor under the pet" );
	assert.equal( next.get( PET_GID )?.model, BODY_GLB );
	assert.equal( next.get( PET_GID )?.mountedOn, undefined, "the pet is not seated on anything" );
});

test("a pet carrying a rider shows its saddle model in place of its body", () => {
	const next = stepWith( [ { gid: PET_GID, kind: "cos" }, {
		gid: RIDER_GID,
		kind: "local-player",
		mountedOn: PET_GID
	} ] );
	assert.deepEqual( [ ...next.keys() ], [ PET_GID ], "still one actor" );
	assert.equal( next.get( PET_GID )?.model, SADDLE_GLB );
	assert.equal( next.get( PET_GID )?.clip, "walk" );
});

test("a monster with a ride row still links its ride", () => {
	const next = stepWith( [ { gid: PET_GID, kind: "monster" } ] );
	assert.equal( next.size, 2, "the monster and its ride" );
	assert.equal( next.get( PET_GID )?.mountedOn, 900, "seated on the ride's saddle" );
});

test("a resized Enraged unique and its ride take the factor once each", () => {
	const factor = 2.5, monster = [ { gid: PET_GID, kind: "monster", modelScale: factor } ];
	const seated = stepWith( monster, factor, 0 );
	assert.equal( seated.get( 900 )?.scale, factor, "the ride carries the factor" );
	assert.equal( seated.get( PET_GID )?.scale, 1, "the rider takes it from the saddle" );
	const copied = stepWith( monster, factor, 2 );
	assert.equal( copied.get( PET_GID )?.scale, factor, "the rider carries the factor" );
	assert.equal( copied.get( 900 )?.scale, 1, "the ride takes it from the rider's matrix" );
});

/*
===========================================================================

viewer-queries.test.mjs - the 3D viewer's glow accounting over the composite

The viewer keeps animating a doll that carries effect particles and, for a
still, waits until every one of them is drawn. An animated worn handle (an
avatar dress's wings) carries its ambient set on its own actor, so the
count covers the whole composite, not only the wearer's own particle list.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createViewerQueries } = await import( "../../src/engine/runtime/characters/viewer-queries.ts" );
const { effectProgramModel } = await import( "../../src/engine/foundation/assets/effect-programs.ts" );

const AMBIENT_SMOKE = [ {
	kind: 2,
	stateId: -1,
	animationSetName: "ambient",
	entries: [ {
		effectPath: "system/avatar_devil_smoke.efp",
		boneName: "Dummy_wing",
		vector3c: [ 0, 0, 0 ],
		field00: 0,
		field4c: 0,
		flag53: 0,
		flags50: [ 0, 0, 0 ]
	} ]
} ];

/*
================
queries

The queries over one dressed actor (gid 1) with a wing handle (gid 2),
reading a displayed map the test fills as emission would.
================
*/
/** @param {( ( entity: any ) => any ) | undefined} resourceFor */
function queries( appearance, displayed, resourceFor = undefined, published = {}, ready = () => true ) {
	const appearances = new Map( appearance ? [ [ 1, appearance ] ] : [] );
	return createViewerQueries(
		{
			published: {
				manifest: 1,
				manifests: [ "roster" ],
				items: {},
				ridesByRider: new Map(),
				animationStates: new Map(),
				nativeMotionUrls: new Map(),
				deathModels: new Map(),
				bloodEffects: new Map(),
				riderModes: new Map(),
				...published
			},
			appearances,
			output: { displayed },
			ready
		},
		resourceFor ?? (() => undefined)
	);
}

/*
================
actor
================
*/
function actor( gid, model, attachment ) {
	return {
		gid,
		model,
		pose: { regionId: 0, x: 0, y: 0, z: 0, yaw: 0 },
		clip: "stand",
		time: 0,
		loop: true,
		scale: 1,
		...(attachment ? { attachment } : {})
	};
}

test("a handle's ambient set alone makes the doll a glow carrier", () => {
	const bare = queries( { parts: [], model: "assembly", particles: [], auxiliary: [] }, new Map() );
	assert.equal( bare.glows( 1 ), false );
	assert.equal( bare.glowing( 1 ), true, "nothing carried, nothing to wait for" );
	const dressed = queries(
		{
			parts: [],
			model: "assembly",
			particles: [],
			auxiliary: [ { id: 23299, entry: { glb: "wings", particleModifiers: AMBIENT_SMOKE } } ]
		},
		new Map()
	);
	assert.equal( dressed.glows( 1 ), true, "the wings' smoke keeps the doll animating" );
	assert.equal( dressed.glowing( 1 ), false, "the smoke is owed but not drawn yet" );
});

test("glowing answers once the handle's effect actor is drawn", () => {
	const smokeModel = effectProgramModel( "system/avatar_devil_smoke.efp" );
	const appearance = {
		parts: [],
		model: "assembly",
		particles: [],
		auxiliary: [ { id: 23299, entry: { glb: "wings", particleModifiers: AMBIENT_SMOKE } } ]
	};
	const displayed = new Map( [
		[ 1, actor( 1, "assembly" ) ],
		[ 2, actor( 2, "wings", { gid: 1, bone: "Bip01 Spine1", offset: [ 0, 0, 0 ], basis: "compound" } ) ]
	] );
	const view = queries( appearance, displayed );
	assert.equal( view.glowing( 1 ), false );
	displayed.set(
		3,
		actor( 3, smokeModel, { gid: 2, bone: "Dummy_wing", root: false, offset: [ 0, 0, 0 ], basis: "bsr" } )
	);
	assert.equal( view.glowing( 1 ), true, "the effect actor on the handle completes the set" );
});

test("the wearer's own particles still count as before", () => {
	const appearance = { parts: [], model: "assembly", particles: [ { effectPath: "system/x.efp" } ], auxiliary: [] };
	const displayed = new Map( [ [ 1, actor( 1, "assembly" ) ] ] );
	const view = queries( appearance, displayed );
	assert.equal( view.glows( 1 ), true );
	assert.equal( view.glowing( 1 ), false );
	displayed.set(
		9,
		actor(
			9,
			effectProgramModel( "system/x.efp" ),
			{ gid: 1, bone: "equipment:6:EQ0:ai_end", root: false, offset: [ 0, 0, 0 ], basis: "bsr" }
		)
	);
	assert.equal( view.glowing( 1 ), true );
});

test("a model's ambient and animation effects are loaded once every program is in", () => {
	const ambient = "system/box_keep.efp", fired = "system/box_attack.efp", smoke = "system/avatar_devil_smoke.efp";
	const entity = /** @type {any} */ ({ gid: 1 });
	const box = {
		glb: "box",
		ambientParticles: [ { effectPath: ambient } ],
		animationParticles: [ { particles: [ { effectPath: fired } ] } ]
	};
	const loaded = new Set();
	const ready = path => loaded.has( path );
	const view = queries( undefined, new Map(), () => box, {}, ready );
	assert.equal( view.effects( entity ), "loading" );
	loaded.add( effectProgramModel( ambient ) );
	assert.equal( view.effects( entity ), "loading", "the animation's effect is still on its way" );
	loaded.add( effectProgramModel( fired ) );
	assert.equal( view.effects( entity ), "loaded" );
	// A dressed actor's list names neither its animation's nor its wings' effects.
	const dressed = {
		parts: [],
		model: "assembly",
		particles: [],
		auxiliary: [ { id: 23299, entry: { glb: "wings", particleModifiers: AMBIENT_SMOKE } } ]
	};
	const doll = queries( dressed, new Map(), () => box, {}, ready );
	assert.equal( doll.effects( entity ), "loading" );
	loaded.add( effectProgramModel( smoke ) );
	assert.equal( doll.effects( entity ), "loaded" );
	assert.equal( queries( undefined, new Map(), () => ({ glb: "plain" }) ).effects( entity ), "none" );
	assert.equal( queries( undefined, new Map() ).effects( entity ), "none", "no model, no effects" );
});

/*
================
describeResource

One monster's catalogue resource as the batch describes it.
================
*/
function describeResource() {
	return {
		codename: "MOB_TEST",
		refObjId: 1933,
		glb: "/assets/npc/mob_test.glb",
		clips: [ "stand", "walk" ],
		clipFacts: { names: new Set( [ "stand", "walk" ] ), fallback: "stand" },
		ambientParticles: [ { effectPath: "system/ambient.efp", bone: "root", root: true, offset: [ 0, 0, 0 ] } ],
		scalePercent: 120
	};
}

const ENTITY = { gid: 1, refObjId: 1933, kind: "monster", regionId: 0, x: 0, y: 0, z: 0, heading: 0, name: "" };

test("describe resolves the drawn state and names its reads, without identity", () => {
	const displayed = new Map( [ [ 1, {
		...actor( 1, "/assets/npc/mob_test.glb" ),
		shadowSize: 2.5,
		height: 180,
		heightFactor: 1.2,
		effectAnchor: { bone: "Bip01", offset: [ 0, 1, 0 ] },
		bloodEffects: [ "blood_a.efp", null ]
	} ] ] );
	const view = queries( undefined, displayed, () => describeResource(), {
		animationStates: new Map( [ [ "MOB_TEST", { stand: { durationMs: 1200 } } ] ] ),
		nativeMotionUrls: new Map( [ [ "MOB_TEST", new Map( [ [ "stand", "mob_test/stand.ban" ] ] ) ] ] ),
		deathModels: new Map( [ [ "MOB_TEST", { glb: "/assets/npc/mob_test_dead.glb", clips: [ "death" ] } ] ] )
	} );
	const description = view.describe( ENTITY );
	assert.ok( description );
	assert.equal( description.model, "/assets/npc/mob_test.glb" );
	assert.equal( description.clip.name, "stand" );
	assert.equal( description.shadowSize, 2.5 );
	assert.deepEqual( description.anchor, { bone: "Bip01", offset: [ 0, 1, 0 ] } );
	assert.deepEqual( description.blood, [ "blood_a.efp", null ] );
	assert.ok( description.death );
	assert.equal( description.death.glb, "/assets/npc/mob_test_dead.glb" );
	assert.equal( description.glows, false, "an ambient set alone does not warm the pose" );
	assert.deepEqual( description.reads.models, [ "/assets/npc/mob_test.glb" ] );
	assert.deepEqual( description.reads.effects, [ "system/ambient.efp" ] );
	assert.equal( "refObjId" in description, false );
	assert.equal( "codename" in description, false );
	// The same drawn state under another ref describes identically: the
	// grouping the portrait builder hashes on (#5204 item 3 PR B).
	const twin = queries(
		undefined,
		displayed,
		() => ({ ...describeResource(), codename: "MOB_TWIN", refObjId: 2000 }),
		{
			animationStates: new Map( [ [ "MOB_TWIN", { stand: { durationMs: 1200 } } ] ] ),
			nativeMotionUrls: new Map( [ [ "MOB_TWIN", new Map( [ [ "stand", "mob_test/stand.ban" ] ] ) ] ] ),
			deathModels: new Map( [ [ "MOB_TWIN", { glb: "/assets/npc/mob_test_dead.glb", clips: [ "death" ] } ] ] )
		}
	);
	assert.deepEqual( twin.describe( ENTITY ), description );
});

test("describe waits for the catalogue and the drawn actor", () => {
	const view = queries( undefined, new Map(), () => describeResource() );
	assert.equal( view.describe( ENTITY ), undefined, "no actor drawn yet" );
	const noResource = queries( undefined, new Map( [ [ 1, actor( 1, "m" ) ] ] ), () => undefined );
	assert.equal( noResource.describe( ENTITY ), undefined, "the catalogue lacks the row" );
});

test("describe carries the ride and its mode for a riding unique", () => {
	const displayed = new Map( [
		[ 1, { ...actor( 1, "rider.glb" ), attachment: { gid: 2, bone: "Saddle", offset: [ 0, 2, 0 ] } } ],
		[ 2, { ...actor( 2, "/assets/npc/ride.glb" ), pickOwner: 1 } ]
	] );
	const view = queries( undefined, displayed, () => describeResource(), {
		ridesByRider: new Map( [ [ "MOB_TEST", {
			codename: "RIDE_TEST",
			glb: "/assets/npc/ride.glb",
			clips: [ "stand" ]
		} ] ] ),
		riderModes: new Map( [ [ "RIDE_TEST", 3 ] ] )
	} );
	const description = view.describe( ENTITY );
	assert.ok( description );
	assert.ok( description.ride );
	assert.ok( description.attachment );
	assert.equal( description.ride.model, "/assets/npc/ride.glb" );
	assert.equal( description.ride.riderMode, 3 );
	assert.equal( description.attachment.bone, "Saddle" );
	assert.deepEqual( description.reads.models, [ "/assets/npc/mob_test.glb", "/assets/npc/ride.glb" ] );
});

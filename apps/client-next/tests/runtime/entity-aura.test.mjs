/*
===========================================================================

entity-aura.test.mjs - a reference's tinted aura, from catalog row to the
particle colour

Port-only, custom: a reference row may name an effect program its
entities wear for as long as they stand, and the RGB its particles and
meshes are multiplied by. These tests hold the row's validation, the
tint word the particle passes unpack, and the effects owner that keeps
the aura on its holder and drops it with the row.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPublishedAssetBytes } from "../../../../scripts/lib/publishedAsset.mjs";
const { referenceAura } = await import( "../../src/engine/foundation/gameplay/entity-aura.ts" );
const { particleTintChannel, particleTintWord } = await import(
	"../../src/engine/foundation/animation/particle-records.ts"
);
const { effectProgramFile, effectProgramModel, effectProgramTarget } = await import(
	"../../src/engine/foundation/assets/effect-programs.ts"
);
const { keepEffectLayers, parseEffectProgram } = await import(
	"../../src/engine/runtime/assets/worker/effects/program/program.ts"
);
const { createEffectDecoder } = await import( "../../src/engine/runtime/assets/worker/effects/effects.ts" );
const { createCharacterEffects } = await import( "../../src/engine/runtime/characters/effects/effects.ts" );
const { createPresentationRandom } = await import( "../../src/engine/runtime/random/random.ts" );
const { radians } = await import( "../../src/engine/foundation/math/angles.ts" );

// Devil Mask Nachal's cast program (skill 3047 stage 0), the aura the
// Enraged uniques are meant to wear.
const NACHAL_CAST = "monster/skill_nachal_attack1_motion_wait.efp";
/** @type {[number, number, number]} */
const RED = [ 1, 0.1, 0.1 ];
/** @type {[number, number, number]} */
const BLUE = [ 0.15, 0.35, 1 ];
const HOLDER = 10;
// The cast's ground rune belt (its "jin" group's word02 ring).
const GROUND_BELT = "jin/word02";
const records = await readPublishedAssetBytes( "/assets/skill/effectRecords.json" );
const manifest = await readPublishedAssetBytes( "/assets/skillfx/manifest.json" );

test("a catalog aura is a relative .efp path and a unit RGB", () => {
	assert.equal( referenceAura( undefined ), undefined );
	assert.deepEqual( referenceAura( { effect: NACHAL_CAST, tint: RED } ), { effect: NACHAL_CAST, tint: RED } );
	for (
		const bad of [
			null,
			{ effect: NACHAL_CAST },
			{ effect: "monster/x.bsr", tint: RED },
			{ effect: "/monster/x.efp", tint: RED },
			{ effect: "../x.efp", tint: RED },
			{ effect: "monster\\x.efp", tint: RED },
			{ effect: "c:x.efp", tint: RED },
			{ effect: NACHAL_CAST, tint: [ 1, 0 ] },
			{ effect: NACHAL_CAST, tint: [ 1, 0, 1.5 ] },
			{ effect: NACHAL_CAST, tint: [ 1, 0, Number.NaN ] }
		]
	) assert.throws( () => referenceAura( bad ), /Invalid entity reference aura/, JSON.stringify( bad ) );
});

test("an aura may keep only some layers of its program", () => {
	assert.deepEqual( referenceAura( { effect: NACHAL_CAST, tint: RED, layers: [ GROUND_BELT ] } ), {
		effect: NACHAL_CAST,
		tint: RED,
		layers: [ GROUND_BELT ]
	} );
	for ( const layers of [ [], [ "" ], [ "jin//word02" ], [ 3 ], "jin" ] ) {
		assert.throws(
			() => referenceAura( { effect: NACHAL_CAST, tint: RED, layers } ),
			/Invalid entity reference aura/,
			JSON.stringify( layers )
		);
	}
});

test("a layered address names its program and layers; a plain address stays native", () => {
	assert.equal( effectProgramModel( NACHAL_CAST, [] ), effectProgramModel( NACHAL_CAST ) );
	assert.ok( !effectProgramModel( NACHAL_CAST ).includes( "&" ) );
	const address = effectProgramModel( NACHAL_CAST, [ GROUND_BELT, "a&b" ] );
	assert.deepEqual( effectProgramTarget( address.slice( address.indexOf( "#" ) + 1 ) ), {
		path: NACHAL_CAST,
		layers: [ GROUND_BELT, "a&b" ]
	} );
});

test("keeping a layer keeps its subtree and the nodes on its way, nothing else", async () => {
	const file = parseEffectProgram( await readPublishedAssetBytes( effectProgramFile( NACHAL_CAST ) ) );
	assert.equal( keepEffectLayers( file, [] ), file );
	const kept = keepEffectLayers( file, [ GROUND_BELT ] ), root = kept.effect?.root;
	assert.deepEqual( root?.children.map( c => c.name ), [ "jin" ] );
	assert.deepEqual( root?.children[0]?.children.map( c => c.name ), [ "word02" ] );
	const word02 = file.effect?.root.children.find( c => c.name === "jin" )?.children.find( c => c.name === "word02" );
	assert.equal( root?.children[0]?.children[0], word02, "the kept layer is the published node, whole" );
	assert.ok( (file.effect?.root.children.length ?? 0) > 1, "the published program has more than the belt" );
	assert.throws( () => keepEffectLayers( file, [ GROUND_BELT, "jin/nothing" ] ), /jin\/nothing/ );
});

test("the tint word round-trips each channel to 1/255 and zero means untinted", () => {
	assert.equal( particleTintWord( undefined ), 0 );
	for ( const c of [ 0, 1, 2 ] ) assert.equal( particleTintChannel( 0, c ), 1 );
	/** @type {[number, number, number][]} */
	const tints = [ RED, BLUE, [ 0, 0, 0 ], [ 1, 1, 1 ] ];
	for ( const tint of tints ) {
		const word = particleTintWord( tint );
		assert.ok( word >= 1 && word === Math.fround( word ), `${tint} packs to an exact float` );
		for ( const c of [ 0, 1, 2 ] ) assert.ok( Math.abs( particleTintChannel( word, c ) - tint[c] ) <= 1 / 510 );
	}
});

/*
================
createOwner

The effects owner over the published effect catalog, every model ready.
================
*/
function createOwner() {
	let id = 0;
	const jobs = new Map(), catalog = createEffectDecoder().decode( records );
	/** @type {any} */
	const assets = {
		available: () => 4,
		request( _url, _limit, kind ) {
			jobs.set(
				++id,
				kind === "effects" ?
					{ kind: "effects", catalog } :
					{ kind: "bytes", buffer: Uint8Array.from( manifest ).buffer }
			);
			return id;
		},
		take( job ) {
			const r = jobs.get( job );
			jobs.delete( job );
			return r;
		},
		cancel( job ) {
			jobs.delete( job );
		}
	};
	return createCharacterEffects(
		assets,
		"http://localhost",
		() => {},
		createPresentationRandom( 1 )
	);
}

test("an entity wears its aura on its root, tinted, until the row drops it", () => {
	const owner = createOwner();
	/** @type {import("../../src/engine/contracts/world.ts").EntityState} */
	const entity = {
		gid: HOLDER,
		kind: "monster",
		refObjId: 1976,
		regionId: 257,
		x: 100,
		y: 0,
		z: 100,
		heading: 0,
		name: "aura-holder"
	};
	/** @type {import("../../src/engine/contracts/world.ts").EntityState[]} */
	let entities = [ { ...entity, aura: { effect: NACHAL_CAST, tint: RED } } ];
	const body = {
		gid: HOLDER,
		height: 20,
		model: "/assets/body.glb",
		pose: { regionId: 257, x: 100, y: 0, z: 100, yaw: radians( 0 ) },
		clip: "stand",
		time: 0,
		loop: true,
		scale: 1
	};
	const step = t =>
		owner.step( entities, /** @type {any} */ ({ casts: [] }), t, () => true, () => 1, [], undefined, [ body ] );
	step( 0 );
	step( .1 );
	const auras = step( .2 ).filter( a => a.model === effectProgramModel( NACHAL_CAST ) );
	assert.equal( owner.error(), null );
	assert.equal( auras.length, 1 );
	const [aura] = auras;
	assert.equal( aura.attachment?.gid, HOLDER );
	assert.equal( aura.attachment?.root, true );
	assert.equal( aura.loop, true );
	assert.deepEqual( aura.particleTint, RED );
	assert.deepEqual( aura.materialTint, RED );
	// The same aura in another colour is another actor.
	entities = [ { ...entity, aura: { effect: NACHAL_CAST, tint: BLUE } } ];
	const recoloured = step( .3 ).filter( a => a.model === effectProgramModel( NACHAL_CAST ) );
	assert.equal( recoloured.length, 1 );
	assert.deepEqual( recoloured[0].particleTint, BLUE );
	// Only the ground belt: another address, so another actor.
	entities = [ { ...entity, aura: { effect: NACHAL_CAST, tint: RED, layers: [ GROUND_BELT ] } } ];
	const belt = step( .35 ).filter( a => a.model === effectProgramModel( NACHAL_CAST, [ GROUND_BELT ] ) );
	assert.equal( belt.length, 1 );
	entities = [ entity ];
	assert.deepEqual( step( .4 ).filter( a => a.model === effectProgramModel( NACHAL_CAST ) ), [] );
	owner.dispose();
});

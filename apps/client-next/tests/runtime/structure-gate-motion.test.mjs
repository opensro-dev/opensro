/*
===========================================================================

structure-gate-motion.test.mjs - a fortress gate moves only with its state

A structure never fidgets (4F4834 sets +0x454 bit 0), and its gate clips
follow state word bit 2: spawn rests open or shut, a change plays the
opening or closing clip once over the new resting clip (4FA3D6, 4F7BF0).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";

const { createPresentationState } = await import( "../../src/engine/runtime/characters/presentation-state.ts" );
const { clipFacts } = await import( "../../src/engine/runtime/characters/presentation-catalog.ts" );
const { structureGateLayers } = await import( "../../src/engine/foundation/animation/structure-gate.ts" );

const GATE_CLIPS = [ "stand", "idle122", "idle61", "idle81" ];

/*
================
gateFrame

One Jangan gate (STRUCTURE_BIG_GATE_JA_01) standing still.
================
*/
function gateFrame( entity ) {
	const body = {
		refObjId: 19525,
		codename: "STRUCTURE_BIG_GATE_JA_01",
		glb: "/gate.glb",
		clips: GATE_CLIPS,
		clipFacts: clipFacts( GATE_CLIPS )
	};
	return {
		published: {
			catalog: new Map( [ [ 19525, body ] ] ),
			recoveryByCodename: new Map(),
			animationStates: new Map(),
			deathModels: new Map()
		},
		frame: {
			entities: [ entity ],
			seconds: 0,
			simulationMs: 0,
			logicalPose: () => ({ x: 0, y: 0, z: 0, regionId: 1, angle: 0 }),
			appearanceRef: () => 19525,
			states: new Map(),
			health: undefined,
			deadGids: new Set(),
			hitByActor: new Map(),
			castByActor: new Map(),
			resources: { duration: () => 2 },
			random: { range: lower => lower },
			active: new Set( [ entity.gid ] ),
			pendingDeaths: new Set(),
			uncensored: false
		}
	};
}

const GATE = {
	name: "",
	gid: 7,
	refObjId: 19525,
	kind: "structure",
	regionId: 1,
	x: 0,
	y: 0,
	z: 0,
	heading: 0,
	maxHp: 100,
	structureHp: 100,
	structureState: 0
};

test("a shut gate never plays its gate clips as fidgets", () => {
	const state = createPresentationState();
	const { frame, published } = gateFrame( { ...GATE } );
	for ( const seconds of [ 0, 16, 32, 48, 64 ] ) {
		state.step( { ...frame, seconds }, { degradations: [], degradedKeys: new Set() }, published );
		assert.equal( defined( state.idleStates.get( 7 ) ).idle.clip, undefined, `fidget at ${seconds}s` );
	}
});

test("the gate rests by its open bit and plays opening and closing once", () => {
	const state = createPresentationState();
	const entity = { ...GATE, structureState: 2 };
	const { frame, published } = gateFrame( entity );
	const step = seconds =>
		state.step(
			{ ...frame, entities: [ entity ], seconds },
			{ degradations: [], degradedKeys: new Set() },
			published
		);
	const layers = seconds =>
		structureGateLayers(
			defined( defined( state.idleStates.get( 7 ) ).gate ),
			seconds,
			new Set( GATE_CLIPS ),
			2
		);
	step( 0 );
	assert.deepEqual( layers( 0 ), { base: "idle61", layers: [] }, "spawned open: no opening clip" );
	entity.structureState = 0;
	step( 10 );
	let shown = layers( 11 );
	assert.equal( shown.base, "stand" );
	assert.deepEqual( shown.layers.map( layer => [ layer.clip, layer.time, layer.loop, layer.weight ] ), [
		[ "idle81", 1, false, 1 ]
	] );
	assert.deepEqual( layers( 12.5 ).layers, [], "closing ends into the shut rest" );
	entity.structureState = 2;
	step( 20 );
	step( 21 );
	shown = layers( 21 );
	assert.equal( shown.base, "idle61" );
	assert.deepEqual( shown.layers.map( layer => layer.clip ), [ "idle122" ] );
});

test("a structure without gate clips rests in stand whatever its state", () => {
	const shown = structureGateLayers(
		{ open: true, transition: "idle122", started: 0 },
		1,
		new Set( [ "stand" ] ),
		2
	);
	assert.deepEqual( shown, { base: "stand", layers: [] } );
});

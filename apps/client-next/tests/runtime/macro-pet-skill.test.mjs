/*
===========================================================================

macro-pet-skill.test.mjs - the attack pet's skills inside Auto-Skills

The choice (macro-pet-skill.ts) on plain states, then the worker sending
the server's F0 command only when the option and the fight allow it.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { macroReplay } from "../helpers/sro-macro-frames.mjs";

const { macroPetSkills, pickPetSkill } = await import(
	"../../src/engine/foundation/gameplay/macro-pet-skill.ts"
);
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { experimentalGameplay, experimentalOptions } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);
const { PET_DESIGN } = await import( "../../src/engine/foundation/ui/pet-design-data.ts" );

const PET = 7, MOB = 2, PET_REF = 102;
const HOWL_1 = 1, HOWL_2 = 2, REND_1 = 4, EXECUTE_1 = 7, PLUME_1 = 46, BROOD_1 = 49;
const COS_COMMAND = 0x769e, TRAINING_STATE = 0x3fb1, COS_CREATE = 0x3158;
// Band 3: gid, ref, hp, mp, experience, level, satiety, mode, name, bag, dead, slot.
const PET_RECORD_BYTES = 39;
// Jangan.
const TOWN_REGION = 25000;
const READY = { timerMs: 0, left: 0, kind: "" };

/*
================
skill
================
*/
function skill( id, extra = {} ) {
	return {
		id,
		level: 1,
		effectiveLevel: 1,
		nextPetLevel: 0,
		action: true,
		queued: false,
		learnable: false,
		live: true,
		slotted: false,
		value: 0,
		nextValue: 0,
		...extra
	};
}

/*
================
fight
================
*/
function fight( ids, extra = {}, rows = [ READY, READY ] ) {
	return {
		training: {
			gid: PET,
			points: 0,
			attackPercent: 100,
			defensePercent: 100,
			rows,
			slotted: [],
			skills: ids.map( id => typeof id === "number" ? skill( id ) : id ),
			gear: [],
			receivedAtMs: 0
		},
		record: { gid: PET, refObjId: PET_REF, band: 3, hp: 100, mp: 0, status: 0, dead: false },
		target: MOB,
		hp: 100,
		maxHp: 100,
		now: 0,
		...extra
	};
}

test("the id blocks match the pet design: rows 0 and 1 are the actives", () => {
	for ( const row of PET_DESIGN.treeSkills ) {
		assert.equal( Math.floor( (row.id - 1) % 15 / 3 ), row.row, `skill ${row.id}` );
	}
	const ids = family => PET_DESIGN.treeSkills.filter( row => row.family === family ).map( row => row.id );
	assert.deepEqual( ids( "Rejuvenating Plume" ), [ 46, 47, 48 ] );
	assert.deepEqual( ids( "Stormbrood" ), [ 49, 50, 51 ] );
});

test("the strongest learned tier of the first ready row is picked", () => {
	assert.equal( pickPetSkill( fight( [ HOWL_1, HOWL_2, REND_1 ] ) )?.id, HOWL_2 );
	assert.equal( pickPetSkill( fight( [ HOWL_1, skill( HOWL_2, { effectiveLevel: 0 } ) ] ) )?.id, HOWL_1 );
	const cooling = [ { timerMs: 1000, left: 0, kind: "Timer" }, READY ];
	assert.equal( pickPetSkill( fight( [ HOWL_1, REND_1 ], {}, cooling ) )?.id, REND_1 );
	assert.equal( pickPetSkill( fight( [ HOWL_1, REND_1 ], { now: 1000 }, cooling ) )?.id, HOWL_1 );
});

test("passives, a skill already waiting and Stormbrood are left alone", () => {
	assert.equal( pickPetSkill( fight( [ skill( EXECUTE_1, { action: false } ) ] ) ), undefined );
	assert.equal( pickPetSkill( fight( [ HOWL_1, skill( REND_1, { queued: true } ) ] ) ), undefined );
	assert.equal( pickPetSkill( fight( [ BROOD_1 ] ) ), undefined );
});

test("Rejuvenating Plume waits until the owner is hurt", () => {
	assert.equal( pickPetSkill( fight( [ PLUME_1 ], { hp: 70 } ) ), undefined );
	assert.equal( pickPetSkill( fight( [ PLUME_1 ], { hp: 69 } ) )?.id, PLUME_1 );
});

/*
================
press

One look of the pacing lane at a state of the given age, rows and skill.
================
*/
/**
 * @param {ReturnType<typeof macroPetSkills>} lane
 * @param {number} now
 * @param {{ receivedAtMs?: number, rows?: { timerMs: number, left: number, kind: string }[], queued?: boolean, target?: number }} [state]
 */
function press( lane, now, { receivedAtMs = 0, rows = [ READY, READY ], queued = false, target = MOB } = {} ) {
	const row = fight( [ skill( HOWL_1, { queued } ) ], { now, target }, rows );
	return lane.next( { ...row, training: { ...row.training, receivedAtMs } } )?.arg;
}
const COOLING = [ { timerMs: 6000, left: 0, kind: "Timer" }, READY ];

test("a refused press backs off, longer each time, and a taken one ends it", () => {
	const lane = macroPetSkills();
	assert.equal( press( lane, 1000 ), HOWL_1 );
	assert.equal( press( lane, 1100 ), undefined, "waiting for the answer" );
	assert.equal( press( lane, 3000 ), undefined, "refused" );
	assert.equal( press( lane, 17_999 ), undefined );
	assert.equal( press( lane, 18_000 ), HOWL_1 );
	assert.equal( press( lane, 20_000 ), undefined, "refused again" );
	assert.equal( press( lane, 49_999 ), undefined );
	assert.equal( press( lane, 50_000 ), HOWL_1 );
	assert.equal( press( lane, 50_300, { receivedAtMs: 50_200, rows: COOLING } ), undefined, "taken" );
	assert.equal( press( lane, 56_200, { receivedAtMs: 50_200, rows: COOLING } ), HOWL_1, "ready again" );
	assert.equal( press( lane, 58_200, { receivedAtMs: 50_200 } ), undefined, "refused" );
	assert.equal( press( lane, 73_199, { receivedAtMs: 50_200 } ), undefined );
	assert.equal( press( lane, 73_200, { receivedAtMs: 50_200 } ), HOWL_1, "back to the short wait" );
});

test("states the pet's own hits send do not count as the answer to a refused press", () => {
	const lane = macroPetSkills();
	let presses = 0;
	for ( let now = 1000; now <= 31_000; now += 100 ) {
		if ( press( lane, now, { receivedAtMs: now } ) ) presses++;
	}
	assert.equal( presses, 2 );
});

test("a skill waiting for the next strike is a taken press", () => {
	const lane = macroPetSkills();
	assert.equal( press( lane, 1000 ), HOWL_1 );
	assert.equal( press( lane, 1200, { receivedAtMs: 1100, queued: true } ), undefined );
	assert.equal( press( lane, 9000, { receivedAtMs: 8000 } ), HOWL_1, "no refusal wait" );
});

test("a press taken as the fight ends is not judged refused in the next fight", () => {
	const lane = macroPetSkills();
	assert.equal( press( lane, 1000 ), HOWL_1 );
	assert.equal( press( lane, 1300, { receivedAtMs: 1200, rows: COOLING, target: 0 } ), undefined );
	assert.equal( press( lane, 9000, { receivedAtMs: 8000 } ), HOWL_1 );
});

test("no press without a living attack pet of that state or without a target", () => {
	const row = fight( [ HOWL_1 ] );
	for (
		const bad of [
			{ target: 0 },
			{ record: undefined },
			{ training: undefined },
			{ record: { ...row.record, gid: 8 } },
			{ record: { ...row.record, band: 4 } },
			{ record: { ...row.record, dead: true } },
			{ record: { ...row.record, hp: 0 } }
		]
	) assert.equal( macroPetSkills().next( { ...row, ...bad } ), undefined, JSON.stringify( bad ) );
});

/*
================
u32
================
*/
function u32( value ) {
	return [ value & 0xff, value >>> 8 & 0xff, value >>> 16 & 0xff, value >>> 24 & 0xff ];
}

/*
================
world

A character with Auto-Skills on, an attack pet that knows Hunting Howl and
one selected monster.
================
*/
function world( { petSkills = true, skillOn = 1, regionId = 257, dead = false } = {} ) {
	const local = {
		gid: 1,
		refObjId: 1907,
		kind: "local-player",
		name: "hunter",
		regionId,
		x: 300,
		y: 0,
		z: 310,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	const mob = {
		...local,
		gid: MOB,
		refObjId: 2000,
		kind: "monster",
		x: 304,
		appearanceState: [ dead ? 2 : 1, 0, 0 ]
	};
	const sent = [];
	const game = createGameplay(
		frame => sent.push( frame ),
		() => {},
		() => {},
		gid => gid === local.gid ? local : gid === mob.gid ? mob : undefined,
		() => {},
		() => [ mob ]
	);
	game.bootstrap( {
		character: { hp: 100, maxHp: 100, mp: 100, maxMp: 100, skills: [] },
		refObjSnapshot: [
			{ refObjId: local.refObjId, kind: "player", tidWord: 0 },
			{ refObjId: mob.refObjId, kind: "monster", tidWord: 0, nameStrId: "SN_MOB_TEST", name: "mob" },
			{ refObjId: PET_REF, kind: "cos", tidWord: 0x19c6 }
		]
	} );
	game.worldReady();
	game.seed( local );
	game.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true, macroPetSkills: petSkills } ) ) );
	game.receive( macroReplay( { skillOn } ), 0 );
	return { game, local, mob, sent };
}

/*
================
petFrames

The attack pet's record and its training state with Hunting Howl ready.
================
*/
/**
 * @returns {{ opcode: number, payload: Uint8Array }[]}
 */
function petFrames() {
	const record = [ ...u32( PET ), ...u32( PET_REF ), ...u32( 100 ) ];
	while ( record.length < PET_RECORD_BYTES ) record.push( 0 );
	const ACTION_LIVE = 9;
	const state = [
		...u32( PET ),
		...[ 0, 100, 0, 100, 0 ],
		...[ ...u32( 0 ), 0, 0, 0 ],
		...[ ...u32( 0 ), 0, 0, 0 ],
		...[ 0, 0, 0 ],
		...[ 1, HOWL_1, 1, 1, 0, ACTION_LIVE, 0, 0, 0, 0 ],
		0
	];
	return [
		{ opcode: COS_CREATE, payload: Uint8Array.from( record ) },
		{ opcode: TRAINING_STATE, payload: Uint8Array.from( state ) }
	];
}

/*
================
petPresses

The F0 commands of the first second of a fight.
================
*/
function petPresses( options ) {
	const { game, local, mob, sent } = world( options );
	for ( const frame of petFrames() ) game.receive( frame, 0 );
	game.command( { kind: "select", gid: MOB }, 0, mob, local );
	for ( let now = 100; now <= 1000; now += 100 ) game.step( now, local );
	game.dispose();
	return sent.filter( frame => frame.opcode === COS_COMMAND && frame.payload[4] === 0xf0 )
		.map( frame => [ ...frame.payload ] );
}

test("the worker sends the pet's ready skill at the monster once", () => {
	assert.deepEqual( petPresses( {} ), [ [ ...u32( PET ), 0xf0, 2, HOWL_1, ...u32( MOB ) ] ] );
});

for (
	const [name, options] of Object.entries( {
		"the option is off": { petSkills: false },
		"Auto-Skills is off": { skillOn: 0 },
		"the monster is dead": { dead: true },
		"the fight is in town": { regionId: TOWN_REGION }
	} )
) {
	test(`the worker sends nothing while ${name}`, () => assert.deepEqual( petPresses( options ), [] ));
}

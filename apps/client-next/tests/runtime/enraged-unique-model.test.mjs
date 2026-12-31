/*
===========================================================================

enraged-unique-model.test.mjs - an Enraged unique wears its base's model

Port-only, custom (SRO_SERVER_MISSIONS): the server's reference row of an
Enraged unique names the base unique whose model it wears and the size
factor over it. The journal keeps both on the spawned entity; a native
row carries neither, and a row with an invalid factor is refused.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { createEntities } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/entities/entities.ts"
);

const BASE_REF = 1954, ENRAGED_REF = 5002000, REGION = 25000, MODEL_SCALE = 1.2;

/*
================
entry

The enter-world bootstrap with a native unique and its Enraged variant.
================
*/
function entry( enragedRow ) {
	return {
		protocolVersion: 3,
		nativeResult: 1,
		refObjSnapshot: [
			{ refObjId: BASE_REF, kind: "monster", tidWord: 0, codename: "MOB_CH_TIGERWOMAN", name: "Tiger Girl" },
			{
				refObjId: ENRAGED_REF,
				kind: "monster",
				tidWord: 0,
				codename: "MOB_CH_TIGERWOMAN_ENRAGED_STR",
				name: "Enraged Tiger Girl",
				...enragedRow
			}
		],
		localPlayerEntry: { modelRef: 1933, startProfile: { regionId: REGION, x: 1, y: 2, z: 3, angle: 0 } },
		character: { name: "Me", skills: [], quickSlots: [] }
	};
}

/*
================
monsterSpawn

A standing monster's 0x30D7 body.
================
*/
function monsterSpawn( refObjId, gid ) {
	const p = Buffer.alloc( 50 );
	p.writeUInt32LE( refObjId );
	p.writeUInt32LE( gid, 4 );
	p.writeUInt16LE( REGION, 8 );
	p.writeFloatLE( 100, 10 );
	p.writeFloatLE( 11, 14 );
	p.writeFloatLE( 40, 18 );
	p[25] = 3;
	p[29] = 1;
	p.writeFloatLE( 10, 32 );
	p.writeFloatLE( 20, 36 );
	p.writeFloatLE( 1, 40 );
	p[45] = 1;
	return { opcode: 0x30d7, payload: p };
}

test("an Enraged unique keeps its base's model and size factor; a native one has neither", () => {
	const e = createEntities();
	e.bootstrap( entry( { modelRefObjId: BASE_REF, modelScale: MODEL_SCALE } ) );
	e.receive( monsterSpawn( ENRAGED_REF, 20 ), 0 );
	e.receive( monsterSpawn( BASE_REF, 21 ), 0 );
	const enraged = e.read( 20 );
	assert.equal( enraged?.refObjId, ENRAGED_REF );
	assert.equal( enraged?.name, "Enraged Tiger Girl" );
	assert.equal( enraged?.modelRefObjId, BASE_REF );
	assert.equal( enraged?.modelScale, MODEL_SCALE );
	const native = e.read( 21 );
	assert.equal( native?.modelRefObjId, undefined );
	assert.equal( native?.modelScale, undefined );
	e.dispose();
});

test("a raised Enraged summon wears its native child's model at the native size", () => {
	const e = createEntities();
	e.bootstrap( entry( { modelRefObjId: BASE_REF } ) );
	e.receive( monsterSpawn( ENRAGED_REF, 22 ), 0 );
	const raised = e.read( 22 );
	assert.equal( raised?.modelRefObjId, BASE_REF );
	assert.equal( raised?.modelScale, undefined );
	e.dispose();
});

test("a reference row with an invalid model or size factor is refused", () => {
	for (
		const row of [
			{ modelRefObjId: -1, modelScale: MODEL_SCALE },
			{ modelRefObjId: 1.5, modelScale: MODEL_SCALE },
			{ modelRefObjId: BASE_REF, modelScale: 0 },
			{ modelRefObjId: BASE_REF, modelScale: -1 },
			{ modelRefObjId: BASE_REF, modelScale: 101 },
			{ modelRefObjId: BASE_REF, modelScale: Number.NaN },
			{ modelRefObjId: BASE_REF, modelScale: "1.2" }
		]
	) {
		const e = createEntities();
		assert.throws( () => e.bootstrap( entry( row ) ), Error, JSON.stringify( row ) );
		e.dispose();
	}
});

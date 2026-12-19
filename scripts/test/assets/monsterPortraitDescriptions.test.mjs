/*
===========================================================================

monsterPortraitDescriptions.test.mjs - one still per description

A still's cache key names the draw path's code, its description's hash,
the bytes of the files the still reads and the builder (#5204 item 3
PR B): an unrelated model, effect or client file moving redraws nothing,
and a change to a file the still reads redraws only its readers.
References group by the hash for one representative draw; a description
recorded at draw time is trusted only under the code and viewer data
that recorded it, so a cached build can stay browser-free.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
	groupDescriptions,
	verificationPicks,
	verifiedPortrait
} from "../../build/char/buildMonsterPortraitAssets.mjs";
import {
	descriptionHash,
	descriptionRecordTrusted,
	movedParts,
	portraitStillKey,
	readDescriptionRecord,
	stillReadsDigest,
	writeDescriptionRecord
} from "../../build/char/monsterPortraitStills.mjs";
import {
	EFFECT_PROGRAM_INDEX,
	effectProgramFile
} from "../../../apps/client-next/src/engine/foundation/assets/effect-programs.ts";

const PARTS = { code: "code-1", viewerData: "data-1", builder: "builder-1" };

/*
================
assetReader

A readAsset over fixed answers, so a test can change what one file
holds between reads.
================
*/
function assetReader( pairs, fallback = "unchanged" ) {
	const answers = new Map( pairs );
	return async file => answers.get( file )?.() ?? Buffer.from( fallback );
}

test("a description hashes alike however its keys were assembled", () => {
	const first = { model: "wolf", clip: { name: "stand", loop: true }, reads: { models: [ "w" ], effects: [] } };
	const second = { reads: { effects: [], models: [ "w" ] }, clip: { loop: true, name: "stand" }, model: "wolf" };
	assert.equal( descriptionHash( first ), descriptionHash( second ) );
	assert.notEqual( descriptionHash( first ), descriptionHash( { ...first, model: "boar" } ) );
});

test("references group by description, drawn by their lowest reference", () => {
	const descriptions = new Map( [
		[ 1, { hash: "same", reads: { models: [], effects: [] } } ],
		[ 2, { hash: "other", reads: { models: [], effects: [] } } ],
		[ 3, { hash: "same", reads: { models: [], effects: [] } } ]
	] );
	const groups = groupDescriptions( [ { refObjId: 3 }, { refObjId: 1 }, { refObjId: 2 } ], descriptions );
	assert.deepEqual(
		groups.map( group => [ group.representative.refObjId, group.members.map( member => member.refObjId ) ] ),
		[ [ 1, [ 1, 3 ] ], [ 2, [ 2 ] ] ]
	);
});

test("verification picks cover only multi-member groups, seeded and capped", () => {
	const groups = [
		{ hash: "a", representative: { refObjId: 1 }, members: [ { refObjId: 1 }, { refObjId: 5 }, { refObjId: 9 } ] },
		{ hash: "b", representative: { refObjId: 2 }, members: [ { refObjId: 2 }, { refObjId: 7 } ] },
		{ hash: "c", representative: { refObjId: 3 }, members: [ { refObjId: 3 } ] }
	];
	const picks = verificationPicks( groups, "seed", 2 );
	assert.equal( picks.length, 2 );
	assert.deepEqual( verificationPicks( groups, "seed", 2 ), picks, "the same seed picks the same rows" );
	assert.ok( picks.every( pick => pick.member.refObjId !== pick.group.representative.refObjId ) );
	assert.equal( verificationPicks( groups, "seed" ).length, 3, "every non-representative when under the cap" );
});

test("a still's reads digest follows its own effect bytes, and only its own", async () => {
	const texture = "/assets/images/Particles_extracted/textures/luster.png";
	const index = {
		effects: [ "monster/luster_green.efp", "monster/other.efp" ],
		nativeUnavailable: { effects: [] },
		meshes: [],
		textures: { "textures/luster.png": texture }
	};
	const program = { effect: { scale: 1 }, texture: "textures/luster.png" };
	let programBytes = Buffer.from( JSON.stringify( program ) );
	let textureBytes = Buffer.from( "original texture" );
	const readAsset = assetReader( [
		[ EFFECT_PROGRAM_INDEX, () => Buffer.from( JSON.stringify( index ) ) ],
		[ effectProgramFile( "monster/luster_green.efp" ), () => programBytes ],
		[ texture, () => textureBytes ]
	], "model bytes" );
	const reads = { models: [ "/assets/npc/yeoha.glb" ], effects: [ "monster/luster_green.efp" ] };
	const original = await stillReadsDigest( reads, readAsset );
	programBytes = Buffer.from( JSON.stringify( { ...program, effect: { scale: 2 } } ) );
	assert.notEqual( await stillReadsDigest( reads, readAsset ), original, "its program moved" );
	programBytes = Buffer.from( JSON.stringify( program ) );
	textureBytes = Buffer.from( "changed texture" );
	assert.notEqual( await stillReadsDigest( reads, readAsset ), original, "a texture its program names moved" );
	textureBytes = Buffer.from( "original texture" );
	assert.equal( await stillReadsDigest( reads, readAsset ), original );
});

test("the key moves with a part, a description or a read - and names the part", async () => {
	const digest = await stillReadsDigest( { models: [ "/assets/npc/yeoha.glb" ], effects: [] }, assetReader( [] ) );
	const key = portraitStillKey( PARTS, "hash-1", digest );
	assert.notEqual( portraitStillKey( { ...PARTS, code: "code-2" }, "hash-1", digest ), key );
	assert.notEqual( portraitStillKey( PARTS, "hash-2", digest ), key );
	assert.notEqual( portraitStillKey( PARTS, "hash-1", "other-digest" ), key );
	assert.deepEqual( movedParts( PARTS, { ...PARTS, viewerData: "data-2" } ), [ "viewerData" ] );
	assert.deepEqual( movedParts( PARTS, PARTS ), [] );
	assert.equal( movedParts( null, PARTS ), null );
});

test("a description record is trusted only at its own code and viewer data", async () => {
	const root = await mkdtemp( path.join( os.tmpdir(), "portrait-record-" ) );
	const file = path.join( root, "description-record.json" );
	try {
		assert.equal( await readDescriptionRecord( file ), null, "nothing recorded yet" );
		const rows = { "1933": { hash: "h", reads: { models: [], effects: [] } } };
		await writeDescriptionRecord( PARTS, rows, file );
		const record = await readDescriptionRecord( file );
		assert.deepEqual( record.rows, rows );
		assert.equal( descriptionRecordTrusted( record, PARTS ), true );
		assert.equal( descriptionRecordTrusted( record, { ...PARTS, code: "code-2" } ), false );
		assert.equal( descriptionRecordTrusted( record, { ...PARTS, viewerData: "data-2" } ), false );
		assert.equal( descriptionRecordTrusted( null, PARTS ), false );
	} finally {
		await rm( root, { recursive: true, force: true } );
	}
});

/*
================
A cold redraw can replace an old GPU still, never a conflicting alias.
================
*/
test("a cached portrait changes only when both current draws agree", async () => {
	const group = { representative: { refObjId: 50645 }, hash: "treasure-chest" };
	const member = { refObjId: 50646 };
	const cached = Buffer.from( "previous draw" );
	const current = Buffer.from( "current draw" );
	const calls = [];
	const render = async row => {
		calls.push( row.refObjId );
		return Buffer.from( current );
	};
	assert.equal( await verifiedPortrait( group, member, current, true, render ), current );
	assert.deepEqual( calls, [ member.refObjId ] );
	calls.length = 0;
	assert.deepEqual( await verifiedPortrait( group, member, cached, true, render ), current );
	assert.deepEqual( calls, [ member.refObjId, group.representative.refObjId ] );
	await assert.rejects( verifiedPortrait( group, member, cached, false, render ), /50645 and 50646/ );
	const different = async row => row === member ? current : cached;
	await assert.rejects( verifiedPortrait( group, member, cached, true, different ), /drew different stills/ );
});

/*
===========================================================================

monsterPortraitAssets.test.mjs - reference aliases and ordinary native materials

Also the renderer fingerprint: what invalidates a cached still, and which
named part a redraw reports as moved (#5204).

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
	monsterPortraitCacheKey,
	monsterPortraitFingerprintParts,
	monsterPortraitReferences,
	monsterPortraitRendererFingerprint,
	movedParts,
	prunePortraitCache
} from "../../build/char/buildMonsterPortraitAssets.mjs";
import {
	EFFECT_PROGRAM_INDEX,
	effectProgramFile
} from "../../../apps/client-next/src/engine/foundation/assets/effect-programs.ts";

test("native reference joins preserve aliases, material variants and missing models", () => {
	const manifest = {
		models: {
			clone: { kind: "monster", refObjId: 2, bsr: "wolf", materialKind: 3 },
			base: { kind: "monster", refObjId: 1, bsr: "wolf", materialKind: 0 },
			alias: { kind: "monster", refObjId: 3, bsr: "wolf", materialKind: 0 },
			unbuilt: { kind: "monster", refObjId: 4, bsr: "missing" },
			merchant: { kind: "npc", refObjId: 5, bsr: "wolf" },
			unique: { kind: "monster", refObjId: 6, bsr: "wolf", monsterType: 3 },
			quest: { kind: "monster", refObjId: 7, bsr: "wolf", typeId4: 4 }
		},
		resources: {
			wolf: { glb: "/assets/npc/wolf.glb", materialVariants: { "3": "/assets/npc/wolf.material-3.glb" } }
		}
	};
	assert.deepEqual( monsterPortraitReferences( manifest ), [
		{ refObjId: 1, glb: "/assets/npc/wolf.glb" },
		{ refObjId: 2, glb: "/assets/npc/wolf.material-3.glb" },
		{ refObjId: 3, glb: "/assets/npc/wolf.glb" },
		{ refObjId: 4, glb: undefined },
		{ refObjId: 6, glb: "/assets/npc/wolf.glb" },
		{ refObjId: 7, glb: "/assets/npc/wolf.glb" }
	] );
});

test("the portrait prune keeps producible stills and drops foreign idle ones", async ( t ) => {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-portrait-prune-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const old = new Date( Date.now() - 30 * 24 * 60 * 60 * 1000 );
	const keepName = monsterPortraitCacheKey( "fingerprint", 7 ) + ".png";
	for ( const name of [ keepName, "foreign-old.png", "foreign-new.png", "renderer-closure.json" ] ) {
		await writeFile( path.join( root, name ), "still" );
	}
	await utimes( path.join( root, keepName ), old, old );
	await utimes( path.join( root, "foreign-old.png" ), old, old );
	await utimes( path.join( root, "renderer-closure.json" ), old, old );
	assert.deepEqual( await prunePortraitCache( new Set( [ keepName ] ), root ), [ "foreign-old.png" ] );
	assert.ok( (await stat( path.join( root, keepName ) )).mtimeMs > old.getTime(), "a kept still is marked used" );
	await stat( path.join( root, "foreign-new.png" ) );
	await stat( path.join( root, "renderer-closure.json" ) );
	await assert.rejects( stat( path.join( root, "foreign-old.png" ) ) );
});

test("effect-only program and texture changes invalidate a monster still's cache fingerprint", async () => {
	const manifest = {
		models: { yeoha: { kind: "monster", refObjId: 1943, bsr: "yeoha" } },
		resources: { yeoha: { glb: "/assets/npc/yeoha.glb" } }
	};
	const texture = "/assets/images/Particles_extracted/textures/luster.png";
	const index = {
		effects: [ "monster/luster_green.efp" ],
		nativeUnavailable: { effects: [] },
		meshes: [],
		textures: { "textures/luster.png": texture }
	};
	const program = { effect: { scale: 1 } };
	let textureBytes = Buffer.from( "original texture" );
	/*
	================
	readAsset

	All model and presentation bytes stay fixed while only effect inputs change.
	================
	*/
	const readAsset = async file => {
		if ( file === EFFECT_PROGRAM_INDEX ) return Buffer.from( JSON.stringify( index ) );
		if ( file === effectProgramFile( "monster/luster_green.efp" ) ) return Buffer.from( JSON.stringify( program ) );
		if ( file === texture ) return textureBytes;
		return Buffer.from( "unchanged model and presentation" );
	};
	const original = await monsterPortraitRendererFingerprint( manifest, readAsset );
	program.effect.scale = 2;
	assert.notEqual( await monsterPortraitRendererFingerprint( manifest, readAsset ), original );
	program.effect.scale = 1;
	textureBytes = Buffer.from( "changed texture" );
	assert.notEqual( await monsterPortraitRendererFingerprint( manifest, readAsset ), original );
	textureBytes = Buffer.from( "original texture" );
	assert.equal( await monsterPortraitRendererFingerprint( manifest, readAsset ), original );
});

test("a redraw names the fingerprint part that moved, and only that part", async () => {
	const manifest = {
		models: { yeoha: { kind: "monster", refObjId: 1943, bsr: "yeoha" } },
		resources: { yeoha: { glb: "/assets/npc/yeoha.glb" } }
	};
	const index = { effects: [], nativeUnavailable: { effects: [] }, meshes: [], textures: {} };
	let modelBytes = Buffer.from( "model v1" );
	/*
	================
	readAsset

	Only the model's bytes change between the two reads.
	================
	*/
	const readAsset = async file => {
		if ( file === EFFECT_PROGRAM_INDEX ) return Buffer.from( JSON.stringify( index ) );
		if ( file === "/assets/npc/yeoha.glb" ) return modelBytes;
		return Buffer.from( "unchanged presentation" );
	};
	const before = await monsterPortraitFingerprintParts( manifest, readAsset );
	assert.equal( movedParts( null, before ), null, "a first build has no record to compare" );
	assert.deepEqual( movedParts( before, before ), [] );
	modelBytes = Buffer.from( "model v2" );
	const after = await monsterPortraitFingerprintParts( manifest, readAsset );
	assert.deepEqual( movedParts( before, after ), [ "models" ] );
	assert.notEqual(
		await monsterPortraitRendererFingerprint( manifest, readAsset ),
		await monsterPortraitRendererFingerprint(
			manifest,
			async file => file === "/assets/npc/yeoha.glb" ? Buffer.from( "model v1" ) : readAsset( file )
		),
		"the key is the digest of the parts, so the moved part moves it"
	);
});

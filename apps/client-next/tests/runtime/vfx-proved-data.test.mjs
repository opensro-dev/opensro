/*
===========================================================================

vfx-proved-data.test.mjs - tests for effects.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

The skill sources are laid as game files (gameFilesFixture): the build's
readers take game paths and read them in place (#5294), so a disk path
is not a fixture any more.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSkillAniSet, buildEffectRecordTable } from "../../../../scripts/build/char/parseSkillEffect.mjs";
import { loadCharacterActionEffectRows } from "../../../../scripts/build/data/buildSkillDataAsset.mjs";
import { TEXTDATA_FOLDER } from "../../../../scripts/lib/gameTree.mjs";
import { withGameFiles } from "../../../../scripts/test/pipeline/gameFilesFixture.mjs";

const { createEffectDecoder } = await import(
	sourceFileUrl( "src/engine/runtime/assets/worker/effects/effects.ts" ).href
);

// The native skill source the readers read in place (#5294).
const SKILL_EFFECT_GAME_PATH = `${TEXTDATA_FOLDER}/skilleffect.txt`;

function row( service = 1 ) {
	return [
		service,
		"audit",
		"AUDIT_SKILL",
		7,
		"FALSE",
		1,
		"DEFAULT",
		...Array( 6 ).fill( "ANI_ATTACK1,ANI_ATTACK2" ),
		"defense.efp",
		"attack.efp",
		0,
		"0,0,0,0",
		"ONE",
		"none",
		"critical.efp",
		"none",
		"none",
		"none",
		"none",
		"none",
		0,
		1
	];
}
function skillEffectText( lines ) {
	return "#section skillaniset2\n" + lines.map( r => r.join( "\t" ) ).join( "\n" ) + "\n";
}
test("proved 91DAE0 admits any nonzero service integer and rejects zero", async () => {
	for ( const enabled of [ 0, 1, 2, -1 ] ) {
		const found = await withGameFiles(
			{ [SKILL_EFFECT_GAME_PATH]: Buffer.from( skillEffectText( [ row( enabled ) ] ), "utf16le" ) },
			() => parseSkillAniSet( SKILL_EFFECT_GAME_PATH ).has( "AUDIT_SKILL" )
		);
		assert.equal( found, enabled !== 0 );
	}
});
test("all six native animation tables and separate resource slots survive build and worker decode", async () => {
	const table = await withGameFiles(
		{
			[SKILL_EFFECT_GAME_PATH]: Buffer.from( skillEffectText( [ row() ] ), "utf16le" ),
			[`${TEXTDATA_FOLDER}/SkillData_5000.txt`]: Buffer.from(
				"1\t77\t0\tAUDIT_SKILL_01\t0\tAUDIT_SKILL\n",
				"utf16le"
			)
		},
		() => buildEffectRecordTable( TEXTDATA_FOLDER, SKILL_EFFECT_GAME_PATH ).table
	);
	const record = table[77];
	assert.ok( record );
	for ( let i = 0; i < 6; i++ ) {
		assert.equal( record["animCount" + i], 2 );
		assert.deepEqual( record["animTable" + i], [ "ANI_ATTACK1", "ANI_ATTACK2" ] );
	}
	assert.equal( record.flags02, 1 );
	assert.equal( record.byteBe, 1, "+BE is the final column, independently of +BD=0" );
	const decoder = createEffectDecoder();
	const value = decoder.decode( new TextEncoder().encode( JSON.stringify( table ) ) )[77];
	assert.deepEqual(
		value.phaseClips,
		Array.from( { length: 6 }, () => [ "native:default:2", "native:default:5" ] ),
		"native DEFAULT set and CCD620 state IDs survive all six phase tables"
	);
	assert.deepEqual( value.attachedAction, { priority: 7, defense: "defense.efp", attack: "attack.efp" } );
	assert.equal( value.secondaryEffect, true );
});
test("proved character range shares anchor data for inclusive aliases and later registrations replace earlier ones", async () => {
	const make = ( name, height ) =>
		[ name, "human", height, "none", "none", "none", "none", "none", "1,2,3", "none", "none", 0 ].join(
			"\t"
		);
	const text = "#section characterInfo\n" +
		[ make( "PET_001~003", 2 ), make( "PET_002", 4 ), make( "EMPTY_003~001", 2 ) ].join( "\n" );
	const rows = await withGameFiles(
		{ [SKILL_EFFECT_GAME_PATH]: Buffer.from( text, "utf16le" ) },
		() => loadCharacterActionEffectRows( SKILL_EFFECT_GAME_PATH )
	);
	assert.deepEqual( rows.map( r => r.codename ), [ "PET_001", "PET_002", "PET_003" ] );
	assert.deepEqual( rows.map( r => r.heightFactor ), [ 1, 2, 1 ] );
	assert.ok( rows.every( r => r.anchorOffset.y === 2 ) );
});

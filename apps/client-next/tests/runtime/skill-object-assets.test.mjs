/*
===========================================================================

skill-object-assets.test.mjs - persistent native skill resource admission

Exercises the asset compiler's public entry points with independent authored
rows. A cast effect must not be required to publish a stationary skill model.

The skill sources are laid as game files (gameFilesFixture): the build's
readers take game paths and read them in place (#5294), so a disk path
is not a fixture any more.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildEffectRecordTable, parseSkillAniSet } from "../../../../scripts/build/char/parseSkillEffect.mjs";
import {
	collectSkillStageBsrPaths,
	collectSkillObjectResources
} from "../../../../scripts/build/char/buildSkillStageModelAssets.mjs";
import { TEXTDATA_FOLDER } from "../../../../scripts/lib/gameTree.mjs";
import { useGameFiles } from "../../../../scripts/test/pipeline/gameFilesFixture.mjs";

// The native skill source the readers read in place (#5294).
const SKILL_EFFECT_GAME_PATH = `${TEXTDATA_FOLDER}/skilleffect.txt`;

/*
================
animationRow

The service column is outside the native animation-set record's field order.
================
*/
function animationRow( name, resource, enabled = 1 ) {
	const columns = Array( 26 ).fill( "none" );
	columns[0] = name;
	columns[1] = name;
	columns[2] = "0";
	columns[3] = "FALSE";
	columns[4] = "0";
	columns[5] = "DEFAULT";
	columns[22] = resource;
	return [ enabled, ...columns ].join( "\t" );
}

test("stationary skill models survive name joins without a cast-stage dependency", t => {
	useGameFiles( t, {
		[SKILL_EFFECT_GAME_PATH]: Buffer.from(
			[
				"#section skillaniset2",
				animationRow( "TRAP", "res\\etc\\capture_trap.bsr" ),
				animationRow( "FIELD", "skill\\field.efp" ),
				animationRow( "DISABLED", "res\\etc\\disabled.bsr", 0 )
			].join( "\n" ),
			"utf16le"
		),
		[`${TEXTDATA_FOLDER}/SkillData_5000.txt`]: Buffer.from(
			"1\t77\t0\tTRAP_01\t0\tTRAP\n1\t78\t0\tFIELD\t0\txxx\n",
			"utf16le"
		)
	} );
	const sets = parseSkillAniSet( SKILL_EFFECT_GAME_PATH );
	assert.equal( sets.has( "DISABLED" ), false );
	assert.deepEqual( collectSkillStageBsrPaths( SKILL_EFFECT_GAME_PATH ), [ "res/etc/capture_trap.bsr" ] );
	const { table, namedTable } = buildEffectRecordTable( TEXTDATA_FOLDER, SKILL_EFFECT_GAME_PATH );
	assert.deepEqual( table[77].objectResource, { kind: "model", path: "res/etc/capture_trap.bsr" } );
	assert.deepEqual( table[78].objectResource, { kind: "effect", path: "skill/field.efp" } );
	assert.deepEqual( namedTable.TRAP.objectResource, table[77].objectResource );
	assert.deepEqual( table[77].authoredStages, [] );
	assert.deepEqual( collectSkillObjectResources( TEXTDATA_FOLDER, SKILL_EFFECT_GAME_PATH ), {
		77: { kind: "model", path: "res/etc/capture_trap.bsr" },
		78: { kind: "effect", path: "skill/field.efp" }
	} );
});

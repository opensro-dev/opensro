/*
===========================================================================

sro-macro-targets.test.mjs - authored target groups in the Macro editor

Port-only: target-required support skills belong on Buff when their authored
row admits the caster; targetRequired alone does not mean hostile damage.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { macroSkillFitsPage, scrubMacroSkillLists } = await import(
	"../../src/engine/runtime/ui/hud/sro-macro-hud.ts"
);
const { defaultMacroSettings } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );

/*
================
row
================
*/
function row( id, targetSelf, targets, extra = {} ) {
	return {
		id,
		group: id,
		level: 1,
		name: `SKILL_${id}`,
		spCost: 1,
		trainable: true,
		targetRequired: true,
		targetSelf,
		targets,
		actionMs: 1000,
		cooldownMs: 5000,
		masteries: [],
		prerequisites: [],
		...extra
	};
}

test("target-required self support is accepted on Buff rather than Attack", () => {
	const cycle = row( 25015, true, 51 );
	assert.equal( macroSkillFitsPage( cycle, "buff" ), true );
	assert.equal( macroSkillFitsPage( cycle, "attack" ), false );
	const settings = { ...defaultMacroSettings(), buff: [ { slot: 0, skill: cycle.id } ] };
	assert.deepEqual( scrubMacroSkillLists( settings, new Map( [ [ cycle.id, cycle ] ] ) ).buff, settings.buff );
});

test("authored monster attacks stay on Attack and cannot be self-cast from Buff", () => {
	const attack = row( 8769, false, 4 );
	assert.equal( macroSkillFitsPage( attack, "attack" ), true );
	assert.equal( macroSkillFitsPage( attack, "buff" ), false );
});

test("ally-only and resurrection rows are not sent at the living caster or a living monster", () => {
	for ( const targets of [ 16 | 32, 16 | 32 | 128, 4 | 128 ] ) {
		const skill = row( 999, false, targets );
		assert.equal( macroSkillFitsPage( skill, "attack" ), false );
		assert.equal( macroSkillFitsPage( skill, "buff" ), false );
	}
});

test("legacy target-required rows without a target mask keep their hostile route", () => {
	const skill = { ...row( 10, false, 4 ), targets: undefined };
	assert.equal( macroSkillFitsPage( skill, "attack" ), true );
});

// SKILL_EU_BARD_BATTLAA_EXPLOSION_A_01: the authored attack block and the
// area burst aim the cast, Target_Required is 0 and the target columns are
// all 0 (published as targets 0), so the mask rule alone filed this Bard
// nuke under Buff.
test("a targetless hostile area cast is an Attack entry, not a Buff one", () => {
	const explosion = row( 9709, false, 0, { targetRequired: false, hostile: true } );
	assert.equal( macroSkillFitsPage( explosion, "attack" ), true );
	assert.equal( macroSkillFitsPage( explosion, "buff" ), false );
	const settings = { ...defaultMacroSettings(), buff: [ { slot: 0, skill: explosion.id } ] };
	assert.deepEqual( scrubMacroSkillLists( settings, new Map( [ [ explosion.id, explosion ] ] ) ).buff, [] );
});

// SKILL_CH_COLD_BINGPAN_B_01 and SKILL_EU_ROG_POISONA_ROUND_A_01: a hostile
// area program with the enemy groups authored but Target_Required 0.
test("a hostile area cast without a target-required packet stays on Attack", () => {
	const barrier = row( 103, false, 4 | 8, { targetRequired: false, hostile: true } );
	assert.equal( macroSkillFitsPage( barrier, "attack" ), true );
	assert.equal( macroSkillFitsPage( barrier, "buff" ), false );
});

// SKILL_EU_WIZARD_COLDA_MANADRY_A_01: hostile, but its groups are the animal
// and the enemy player only, so the server refuses it at a monster.
test("a hostile row that names no monster is on neither page", () => {
	const drain = row( 8663, false, 2 | 8, { hostile: true } );
	assert.equal( macroSkillFitsPage( drain, "attack" ), false );
	assert.equal( macroSkillFitsPage( drain, "buff" ), false );
});

// SKILL_CH_LIGHTNING_GYEONGGONG_B_01 and SKILL_EU_WIZARD_PSYCHICA_TELEPORT_A_01:
// a ground-target movement cast whose only authored group is the ground.
test("a ground-target cast with no enemy group is not an Attack entry", () => {
	const move = row( 114, false, 0, { groundTarget: true } );
	assert.equal( macroSkillFitsPage( move, "attack" ), false );
	assert.equal( macroSkillFitsPage( move, "buff" ), false );
});

// SKILL_EU_CLERIC_BLESSA_STR_A_01: the Cleric's party blessings admit an
// animal, an ally and the party, never the caster and never a monster.
test("a party-only buff is on neither page", () => {
	const blessing = row( 10380, false, 2 | 16 | 32, { hostile: false } );
	assert.equal( macroSkillFitsPage( blessing, "attack" ), false );
	assert.equal( macroSkillFitsPage( blessing, "buff" ), false );
});

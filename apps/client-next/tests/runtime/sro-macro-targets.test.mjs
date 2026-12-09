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
function row( id, targetSelf, targets ) {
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
		prerequisites: []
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

/*
===========================================================================

sro-macro-dot.test.mjs - local Auto Hunt DoT options and authority

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import "../helpers/native-source-loader.mjs";

const { experimentalGameplay, experimentalOptions } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);

test("Auto Hunt options are independent opt-ins and reach gameplay", () => {
	const defaults = experimentalGameplay( experimentalOptions( {} ) );
	assert.equal( defaults.macroStayInCenter, false );
	assert.equal( defaults.macroDotLimit, false );
	const center = experimentalGameplay( experimentalOptions( { macroStayInCenter: true } ) );
	assert.equal( center.macroStayInCenter, true );
	assert.equal( center.macroDotLimit, false );
	const dots = experimentalGameplay( experimentalOptions( { macroDotLimit: true } ) );
	assert.equal( dots.macroStayInCenter, false );
	assert.equal( dots.macroDotLimit, true );
});

test("Auto Hunt counts wire DoT bits and attached Warlock instances, not the Slow rider", async () => {
	const { macroDotAtLimit, macroDotAreaRadius, isWarlockMacroDot } = await import(
		"../../src/engine/foundation/gameplay/sro-macro-dot.ts"
	);
	const burn = { id: 9105, name: "SKILL_EU_WARLOCK_DOTA_BURN_A_01" };
	const disease = { id: 9255, name: "SKILL_EU_WARLOCK_DOTA_DISEASE_B_01" };
	const sleep = { id: 1, name: "SKILL_EU_WARLOCK_SOULA_STUNLINK_A_07" };
	const catalog = [ burn, disease, sleep ];
	const attachment = { gid: 2, skill: burn.id, token: 9, remainingMs: 0 };
	assert.equal( macroDotAtLimit( 2, 0x8 | 0x10, [], catalog ), true );
	assert.equal( macroDotAtLimit( 2, 0x100 | 0x8000 | 0x1000000 | 0x4, [], catalog ), false );
	assert.equal( macroDotAtLimit( 2, 0x800, [ attachment ], catalog ), true );
	assert.equal( macroDotAtLimit( 2, 0x100, [ attachment ], catalog ), false );
	assert.equal(
		macroDotAtLimit( 2, 0, [ attachment, { ...attachment, token: 10, skill: disease.id } ], catalog ),
		true
	);
	assert.equal( macroDotAtLimit( 2, 0, [ attachment, { ...attachment, gid: 3 } ], catalog ), false );
	assert.equal(
		macroDotAtLimit( 2, 0, [ attachment, { ...attachment, token: 10, skill: sleep.id } ], catalog ),
		false
	);
	assert.equal( isWarlockMacroDot( burn ), true );
	assert.equal( macroDotAreaRadius( burn ), 0 );
	assert.equal( macroDotAreaRadius( disease ), 70 );
});

/*
===========================================================================

bug-report-target-effects.test.mjs - a report carries the target's effects

A player reported a curse gauge that stayed full under the target. The report
held the picture but not the effect rows or the clock the gauge is drawn from,
so the fault could not be placed. diagnosticTargetEffects keeps both.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { DIAGNOSTIC_TARGET_EFFECT_FIELDS, diagnosticTargetEffects, MAX_DIAGNOSTIC_TARGET_EFFECTS } = await import(
	"../../src/engine/runtime/bug-report/diagnostic-state.ts"
);

const LOCAL = 10, TARGET = 20, BYSTANDER = 30;
const CURSE = 9226, CLOCK = 5000;

test("the target's rows and the local player's half of a link to it are kept", () => {
	const rows = diagnosticTargetEffects( {
		target: TARGET,
		attachedEffects: [
			{ gid: BYSTANDER, skill: CURSE, token: 1, phase: 2 },
			{
				gid: TARGET,
				skill: CURSE,
				token: 2,
				phase: 2,
				receivedAtMs: 4000,
				remainingMs: 19200,
				durationMs: 19200,
				ownLink: true
			},
			{ gid: LOCAL, skill: CURSE, token: 3, phase: 2, subject: { gid: TARGET, name: "a name" } },
			{ gid: TARGET, skill: CURSE, token: 4, phase: 1, restored: true }
		]
	}, CLOCK );
	assert.deepEqual(
		rows,
		[
			[ CLOCK, CURSE, 2, 0, 1, 0, 4000, 19200, 19200 ],
			[ CLOCK, CURSE, 3, 1, 0, 0, -1, -1, -1 ],
			[ CLOCK, CURSE, 4, 0, 0, 1, -1, -1, -1 ]
		].flat()
	);
});

test("without a target there are no rows, and a crowded target keeps the newest", () => {
	assert.deepEqual( diagnosticTargetEffects( null, CLOCK ), [] );
	assert.deepEqual( diagnosticTargetEffects( { target: 0, attachedEffects: [] }, CLOCK ), [] );
	const attachedEffects = Array.from( { length: MAX_DIAGNOSTIC_TARGET_EFFECTS + 1 }, ( _, token ) => ({
		gid: TARGET,
		skill: CURSE,
		token,
		phase: 2
	}) );
	const rows = diagnosticTargetEffects( { target: TARGET, attachedEffects }, CLOCK );
	assert.equal( rows.length, MAX_DIAGNOSTIC_TARGET_EFFECTS * DIAGNOSTIC_TARGET_EFFECT_FIELDS );
	assert.equal( rows[2], 1 );
});

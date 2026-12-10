/*
===========================================================================

practice-box.test.mjs - the native training confirmation's mastery face

CIFSkillPracticeBox_ConfigureRecord (5DE040) names the next mastery level
and the current level's SP cost; a mastery at level 0 costs nothing. The
commit (5DE690) answers points short of the cost with a Confirm box.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { masteryPractice, PRACTICE_MASTERY, PRACTICE_SKILL, practiceReason, practiceRefusalNotice } = await import(
	"../../src/engine/foundation/ui/practice-box.ts"
);

test("the mastery face names the next level and the current level's cost", () => {
	const costs = { 1: 12, 2: 30 };
	assert.deepEqual( masteryPractice( 0, costs ), { nextLevel: 1, cost: 0 } );
	assert.deepEqual( masteryPractice( 1, costs ), { nextLevel: 2, cost: 12 } );
	assert.deepEqual( masteryPractice( 2, costs ), { nextLevel: 3, cost: 30 } );
	assert.equal( masteryPractice( 3, costs ), null, "a missing price is never invented" );
	assert.notEqual( PRACTICE_SKILL, PRACTICE_MASTERY );
});

/** @type {import("../../src/engine/foundation/ui/practice-box.ts").PracticeRequest} */
const MASTERY_REQUEST = { mode: PRACTICE_MASTERY, id: 257 };

/*
================
masteryGame

A level-20 character whose mastery 257 is at level 3, with the given points.
================
*/
function masteryGame( skillPoints, trainingPending = false ) {
	return { progression: { level: 20, skillPoints, masteries: [ { id: 257, level: 3 } ] }, trainingPending };
}

test("points short of the cost raise the skill-point box instead of sending", () => {
	const request = MASTERY_REQUEST, costs = { 3: 50 };
	const reason = practiceReason( request, masteryGame( 10 ), costs );
	assert.deepEqual( practiceRefusalNotice( reason ), {
		key: "",
		value: 0,
		bannerOnly: true,
		dialog: { title: "UIIT_STT_CONFIRM_BOX", lines: [ "UIIT_STT_SKILL_POINT_INSUFFICIENCY_RECOVER_FAIL" ] }
	} );
	assert.equal( practiceReason( request, masteryGame( 50 ), costs ), null, "enough points send the level-up" );
});

test("a request still waiting on its answer is refused without the box", () => {
	const reason = practiceReason( MASTERY_REQUEST, masteryGame( 10, true ), { 3: 50 } );
	assert.notEqual( reason, null );
	assert.equal( practiceRefusalNotice( reason ), null );
});

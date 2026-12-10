/*
===========================================================================

questDailyRewards.test.mjs - the daily quests' values-only reward blocks

Port-only, custom (#6167). A daily quest the questdata table keeps ships
a reward block with no pick (selectionCount 0, no choices) carrying its
EXP, SP and Activity Honor; a daily the table does not keep ships none.

===========================================================================
*/

import assert from "node:assert/strict";
import test from "node:test";
import { dailyHunts, dailyRewardBlocks } from "../../build/data/buildQuestDataAsset.mjs";

const MOCK = {
	codename: "QSP_PORT_DAILY_CH_MANGNYANG",
	id: 30001,
	enabled: true,
	objective: { kind: "kill", monsters: [ "MOB_CH_MANGNYANG" ], count: 5 },
	rewards: { exp: 20000, skillPoints: 100, honor: 20 }
};

/*
================
the kept daily ships a values-only block
================
*/
test("a kept daily ships its values-only block with honor", () => {
	const blocks = dailyRewardBlocks( [ { id: 30001, codename: MOCK.codename } ], [ MOCK ] );
	assert.deepEqual( blocks, {
		"30001": {
			selectionCount: 0,
			gold: 0,
			exp: 20000,
			skillPoints: 100,
			skillExp: 0,
			ap: 0,
			jobExp: 0,
			honor: 20,
			choices: []
		}
	} );
});

/*
================
a daily the table does not keep ships nothing
================
*/
test("a daily absent from questdata ships no block", () => {
	assert.deepEqual( dailyRewardBlocks( [ { id: 3, codename: "QNO_CH_SMITH_1" } ], [ MOCK ] ), {} );
});

/*
================
a disabled daily still ships its block

The rows are staged whatever the row's enabled flag; the server decides
whether it is offered, so the window must still read its rewards.
================
*/
test("a disabled daily still ships its block", () => {
	const blocks = dailyRewardBlocks( [ { id: 30001, codename: MOCK.codename } ], [ { ...MOCK, enabled: false } ] );
	assert.equal( blocks["30001"].honor, 20 );
});

/*
================
a kept daily ships the monsters it hunts

The quest list's world button opens the map on the hunting ground of
the kill objective's monsters (the world map guide's pick).
================
*/
test("a kept daily ships its kill objective's monsters; an unkept one none", () => {
	assert.deepEqual( dailyHunts( [ { id: 30001, codename: MOCK.codename } ], [ MOCK ] ), {
		"30001": [ "MOB_CH_MANGNYANG" ]
	} );
	assert.deepEqual( dailyHunts( [ { id: 3, codename: "QNO_CH_SMITH_1" } ], [ MOCK ] ), {} );
});

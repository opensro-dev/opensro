/*
===========================================================================

questDailyRewards.test.mjs - the quests' reward blocks

Port-only, custom (#6167). A daily quest the questdata table keeps ships
a reward block with no pick (selectionCount 0, no choices) carrying its
EXP, SP and Activity Honor; a daily the table does not keep ships none.
A selection quest ships its choices, each with the country that may pick it
when the quest checks the country, and every quest the server asks a pick
of is one of them.

===========================================================================
*/

import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
	dailyHunts,
	dailyRewardBlocks,
	questMarkerCategories,
	selectionRewardBlock,
	selectionRewardRows
} from "../../build/data/buildQuestDataAsset.mjs";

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
a jobwar daily ships its gold, not its grade-scaled job EXP
================
*/
test("a daily paying gold and grade-scaled job EXP ships the gold only", () => {
	const row = {
		...MOCK,
		codename: "QSP_PORT_DAILY_WC_JOBWAR_CARAVAN",
		objective: { kind: "jobwar" },
		rewards: { gold: 10000000, jobExp: 7500000, jobExpPercent: 10, honor: 20 }
	};
	const blocks = dailyRewardBlocks( [ { id: 30002, codename: row.codename } ], [ row ] );
	assert.equal( blocks["30002"].gold, 10000000 );
	// The amount depends on the character's grade: the reward text says it.
	assert.equal( blocks["30002"].jobExp, 0 );
	assert.equal( blocks["30002"].honor, 20 );
	assert.equal( blocks["30002"].exp, 0 );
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

/*
================
Road to 100 reward display
================
*/
test("Road to 100 uses one-time markers and fixed skill EXP in every journal reward", () => {
	const table = new URL( "../../../apps/server/internal/game/quest/dailyquests/daily-quests.json", import.meta.url );
	const rows = JSON.parse( readFileSync( table, "utf8" ) ).quests.filter( row => row.road );
	assert.equal( rows.length, 10 );
	const blocks = dailyRewardBlocks( rows, rows );
	assert.deepEqual( questMarkerCategories( rows ).categories, {} );
	for ( const row of rows ) {
		assert.equal( blocks[row.id].exp, row.rewards.exp );
		assert.equal( blocks[row.id].skillExp, row.rewards.skillExp );
		assert.equal( blocks[row.id].skillPoints, 0 );
		assert.equal( blocks[row.id].honor, 0 );
	}
});

/*
================
a selection quest names a one-country item's country only when it checks it
================
*/
test("a selection quest's choices carry the country the quest checks", () => {
	const items = new Map( [
		[ "ITEM_CH", { refId: 1, nameStrId: "SN_CH", country: 0 } ],
		[ "ITEM_EU", { refId: 2, nameStrId: "SN_EU", country: 1 } ],
		[ "ITEM_ANY", { refId: 3, nameStrId: "SN_ANY", country: 3 } ]
	] );
	const names = { SN_CH: "Sword", SN_EU: "Dagger", SN_ANY: "Scroll" };
	const row = ( checkCountry ) => ({
		selectionCount: 1,
		checkCountry,
		items: [ ...items.keys() ].map( ( item ) => ({ item, count: 1, choice: 0 }) )
	});
	const countries = ( checkCountry ) =>
		selectionRewardBlock( "QNO_TEST", row( checkCountry ), items, names ).choices.map( ( choice ) =>
			choice.country
		);
	assert.deepEqual( countries( true ), [ 0, 1, undefined ] );
	assert.deepEqual( countries( false ), [ undefined, undefined, undefined ] );
});

const SERVER_QUESTS = new URL( "../../../apps/server/internal/game/quest/", import.meta.url );
// The Collection Book quests (forgotten_world_collection_quests.go): their
// choices are authored in Go, one weapon of the quest's degree each.
const COLLECTION_QUESTS = {
	QNO_FW_RB1_001: "_08_C_RARE",
	QNO_FW_BA1_001: "_09_C_RARE",
	QNO_FW_GS1_001: "_10_B_RARE",
	QNO_FW_RS1_001: "_11_SET_A_RARE"
};

/*
================
the server's generated quest tables ask for no pick the client cannot offer
================
*/
test("every generated quest with a reward pick ships the choices the server accepts", () => {
	const rows = selectionRewardRows();
	const specs = [ "compiled_quests.json", "forgotten_world_quests.json" ].flatMap( file => {
		const table = JSON.parse( readFileSync( new URL( ".generated/" + file, SERVER_QUESTS ), "utf8" ) );
		return (Array.isArray( table ) ? table : table.quests).filter( spec => spec.RewardSelectionCount > 0 );
	} );
	assert.ok( specs.length >= 6 );
	for ( const spec of specs ) {
		const row = rows.get( spec.Codename );
		assert.equal( row?.selectionCount, spec.RewardSelectionCount, spec.Codename );
		assert.deepEqual(
			row.items.map( item => item.item ),
			spec.RewardChoices.map( choice => choice.Items[0].ItemCodename ),
			spec.Codename
		);
	}
});

/*
================
the Collection Book quests offer their fourteen weapons
================
*/
test("each Collection Book quest ships one pick of fourteen weapons of its degree", () => {
	const rows = selectionRewardRows();
	for ( const [codename, degree] of Object.entries( COLLECTION_QUESTS ) ) {
		const row = rows.get( codename );
		assert.equal( row?.selectionCount, 1, codename );
		assert.equal( row.checkCountry, true, codename );
		assert.equal( row.items.length, 14, codename );
		assert.ok( row.items.every( item => item.item.endsWith( degree ) && item.count === 1 ), codename );
	}
});

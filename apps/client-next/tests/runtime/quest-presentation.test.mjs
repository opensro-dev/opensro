/*
===========================================================================

quest-presentation.test.mjs - tests for quest-presentation.ts,
quest-timers.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";

const {
	questObjectivePresentation,
	decodeQuestPresentation,
	questRewardValueRows,
	rewardNeedsPick,
	QUEST_REWARD_HONOR_KEY
} = await import(
	sourceFileUrl( "src/engine/foundation/ui/quest-presentation.ts" ).href
);
const content = ( fields = {} ) => ({
	tag: 1,
	kind: 1,
	description: "objective",
	objectiveSentinel: false,
	objectiveValues: [],
	...fields
});

test("quest objective formatting uses wire signed integers in order and preserves zero", () => {
	assert.equal(
		questObjectivePresentation( content( { objectiveValues: [ 0, 7, 0xffffffff, 0x80000000 ] } ), {
			objective: "%d / %d / %d / %d"
		} ).description,
		"0 / 7 / -1 / -2147483648"
	);
	fc.assert(
		fc.property( fc.integer( { min: 0, max: 0xffffffff } ), value => {
			const expected = value > 0x7fffffff ? value - 0x100000000 : value;
			assert.equal(
				questObjectivePresentation( content( { objectiveValues: [ value ] } ), { objective: "Count %d" } )
					.description,
				"Count " + expected
			);
		} ),
		{ seed: 15054870, numRuns: 256 }
	);
});

test("no-argument and missing-symbol branches never invent objective progress", () => {
	assert.equal(
		questObjectivePresentation( content(), { objective: "Talk to the NPC" } ).description,
		"Talk to the NPC"
	);
	assert.equal( questObjectivePresentation( content(), { objective: "Count %d" } ).description, "Count %d" );
	assert.equal(
		questObjectivePresentation( content( { objectiveSentinel: true, objectiveValues: [ 8 ] } ), {
			objective: "Count %d"
		} ).description,
		"Count %d"
	);
	assert.equal( questObjectivePresentation( content( { objectiveValues: [ 8 ] } ), {} ).description, "" );
	assert.equal(
		questObjectivePresentation( content( { objectiveValues: [ 8 ] } ), { objective: "%d / %d" } ).description,
		"8 / %d"
	);
});

test("all content-kind bytes choose native status and both-child color without mutating authority", () => {
	for ( let kind = 0; kind < 256; kind++ ) {
		const row = Object.freeze( content( { kind, objectiveValues: Object.freeze( [ 3 ] ) } ) );
		const result = questObjectivePresentation( row, { objective: "Count %d" } ),
			complete = kind === 0 || kind === 2;
		assert.equal( result.statusKey, complete ? "UIIT_STT_QUEST_END" : "UIIT_STT_QUEST_ING" );
		assert.deepEqual(
			result.color,
			complete ? [ 1, 156 / 255, 104 / 255, 1 ] : [ 239 / 255, 218 / 255, 164 / 255, 1 ]
		);
		assert.equal( row.kind, kind );
	}
});

test("every published objective format stays inside the supported native grammar", () => {
	const { textEntries } = readPublishedAssetJsonSync( "/assets/data/questData.json" );
	let formatted = 0;
	for ( const [key, value] of Object.entries( textEntries ) ) {
		if ( !key.startsWith( "SN_CON_" ) ) continue;
		const specifiers = value.match( /%./g ) ?? [];
		assert.ok(
			specifiers.every( s => s === "%d" ),
			"New quest formatter grammar requires native evidence: " + key
		);
		if ( !specifiers.length ) continue;
		formatted++;
		const args = specifiers.map( ( _, i ) => i + 7 ),
			expected = value.split( "%d" ).reduce( ( s, part, i ) => s + (i ? String( args[i - 1] ) : "") + part, "" );
		assert.equal(
			questObjectivePresentation( content( { description: key, objectiveValues: args } ), textEntries )
				.description,
			expected
		);
	}
	assert.ok( formatted > 100, "Exercise the actual published quest corpus" );
});

const { createQuestTimers } = await import( sourceFileUrl( "src/engine/runtime/ui/hud/quest-timers.ts" ).href );
test("quest countdown keeps packet rearm separate from progress updates and retires with its owner", () => {
	const timers = createQuestTimers(), q = { refId: 10, flags: 4, progress: 1 << 20 }, copy = k => k;
	timers.step( [ q ], 100, 2 );
	assert.deepEqual( timers.step( [ q ], 10099, 2 ).notices, [] );
	assert.deepEqual( timers.step( [ q ], 10100, 2 ).notices, [ 50 ] );
	const update = { ...q, flags: 0 };
	timers.step( [ update ], 11000, 2 );
	assert.deepEqual( timers.step( [ update ], 20100, 2 ).notices, [ 40 ] );
	const rearm = { ...q };
	timers.step( [ rearm ], 21000, 2 );
	assert.deepEqual( timers.step( [ rearm ], 31000, 2 ).notices, [ 50 ] );
	timers.step( [], 32000, 2 );
	assert.deepEqual( timers.step( [], 999999, 2 ).notices, [] );
	timers.step( [ rearm ], 1000000, 2 );
	timers.reset();
	assert.equal( timers.text( { ...q, progress: 0xffffffff }, copy ), "UIIT_STT_QUEST_UNLIMITED" );
});
test("quest countdown advances one native tick after a delayed frame and switches to seconds", () => {
	const timers = createQuestTimers(), q = { refId: 10, flags: 0, progress: 1 << 20 };
	timers.step( [ q ], 0, 2 );
	assert.deepEqual( timers.step( [ q ], 3600000, 2 ).notices, [ 50 ] );
	for ( let i = 1; i <= 4; i++ ) {
		assert.deepEqual( timers.step( [ q ], 3600000 + i * 10000, 2 ).notices, [ 50 - i * 10 ] );
	}
	assert.deepEqual( timers.step( [ q ], 3640999, 2 ).notices, [] );
	assert.deepEqual( timers.step( [ q ], 3641000, 2 ).notices, [ 9 ] );
	for ( let i = 2; i <= 10; i++ ) timers.step( [ q ], 3640000 + i * 1000, 2 );
	assert.equal( timers.step( [ q ], 4000000, 2 ).changed, false );
});

test("a selection quest's reward block rides its record; malformed blocks refuse whole", () => {
	const reward = {
		selectionCount: 1,
		gold: 0,
		exp: 5100,
		skillPoints: 0,
		skillExp: 1800,
		ap: 0,
		jobExp: 0,
		choices: [
			{ item: "ITEM_A", refId: 10414, count: 1, name: "Str Scroll", icon: "item/etc/a.ddj" },
			{ item: "ITEM_B", refId: 10415, count: 2, name: "Int Scroll" }
		]
	};
	const catalog = {
		version: 5,
		rows: [ [ 167, 10, "SN_T", "SN_PAY", "SN_PC", "SN_NN", "SN_NC" ].join( "\t" ) ],
		giveupWarnBytes: [ 0 ],
		progressClearBytes: [ 0 ],
		rewards: { "167": reward },
		textEntries: { SN_T: "Title" }
	};
	const { records } = decodeQuestPresentation( catalog );
	assert.deepEqual( records[167].reward, reward );
	assert.equal( records[167].title, "Title" );
	for (
		const bad of [
			{ ...reward, selectionCount: 0 },
			{ ...reward, selectionCount: 3 },
			{ ...reward, choices: reward.choices.slice( 0, 1 ) },
			{ ...reward, gold: -1 },
			{ ...reward, choices: [ reward.choices[0], { ...reward.choices[1], refId: 0 } ] },
			{ ...reward, choices: [ reward.choices[0], { ...reward.choices[1], name: "" } ] }
		]
	) {
		assert.throws(
			() => decodeQuestPresentation( { ...catalog, rewards: { "167": bad } } ),
			/Invalid quest reward catalog/
		);
	}
});

// A daily quest's values-only block (port-only, custom, #6167):
// no pick, the listed values and Activity Honor.
const valuesOnly = {
	selectionCount: 0,
	gold: 0,
	exp: 20000,
	skillPoints: 100,
	skillExp: 0,
	ap: 0,
	jobExp: 0,
	honor: 20,
	choices: []
};
const valuesOnlyCatalog = ( reward ) => ({
	version: 5,
	rows: [ [ 30001, 1, "SN_T", "SN_PAY", "SN_PC", "xxx", "xxx" ].join( "\t" ) ],
	giveupWarnBytes: [ 1 ],
	progressClearBytes: [ 0 ],
	rewards: { "30001": reward },
	textEntries: { SN_T: "Daily" }
});

test("a daily quest's values-only block decodes; a pick with no choices or a bad honor refuses", () => {
	assert.deepEqual( decodeQuestPresentation( valuesOnlyCatalog( valuesOnly ) ).records[30001].reward, valuesOnly );
	const { honor: _honor, ...withoutHonor } = valuesOnly;
	assert.deepEqual(
		decodeQuestPresentation( valuesOnlyCatalog( withoutHonor ) ).records[30001].reward,
		withoutHonor
	);
	const choice = { item: "ITEM_A", refId: 1, count: 1, name: "A" };
	for (
		const bad of [
			{ ...valuesOnly, choices: [ choice, { ...choice, refId: 2 } ] },
			{ ...valuesOnly, honor: -1 },
			{ ...valuesOnly, honor: 1.5 },
			{ ...valuesOnly, honor: "20" }
		]
	) {
		assert.throws( () => decodeQuestPresentation( valuesOnlyCatalog( bad ) ), /Invalid quest reward catalog/ );
	}
});

test("a daily's reward window lists only what it pays, Activity Honor only when the shard runs it", () => {
	assert.deepEqual( questRewardValueRows( valuesOnly, true ), [
		[ "UIIT_STT_QUESTREWARD_EXP", 20000 ],
		[ "UIIT_STT_QUESTREWARD_SP", 100 ],
		[ QUEST_REWARD_HONOR_KEY, 20 ]
	] );
	assert.equal( questRewardValueRows( valuesOnly, false ).length, 2 );
	assert.equal( questRewardValueRows( { ...valuesOnly, honor: 0 }, true ).length, 2 );
	const { honor: _honor, ...selection } = { ...valuesOnly, selectionCount: 1 };
	assert.equal( questRewardValueRows( selection, true ).length, 6, "a native pick keeps its six rows" );
	assert.equal( rewardNeedsPick( valuesOnly ), false );
	assert.equal( rewardNeedsPick( selection ), true );
});

test("the published quest data carries the three selection quests' reward blocks", () => {
	const catalog = readPublishedAssetJsonSync( "/assets/data/questData.json" );
	const { records } = decodeQuestPresentation( catalog );
	for ( const [id, choices] of [ [ 9, 14 ], [ 160, 13 ], [ 167, 2 ] ] ) {
		const reward = records[id]?.reward;
		assert.ok( reward, "quest " + id + " has a reward block" );
		assert.equal( reward.selectionCount, 1 );
		assert.equal( reward.choices.length, choices );
		for ( const choice of reward.choices ) {
			assert.ok( choice.refId > 0 && choice.name !== "", "choice resolves: " + choice.item );
		}
	}
});

test("a quest above level 90 (the cap-110 Blue Berserk chains) keeps its title and texts", () => {
	const catalog = {
		version: 5,
		rows: [
			[ 100, 90, "SN_A", "SN_PA", "SN_PC", "SN_NN", "SN_NC" ].join( "\t" ),
			[ 360, 95, "SN_B", "SN_PB", "SN_PD", "SN_NNB", "SN_NCB" ].join( "\t" ),
			[ 600, 110, "SN_C", "SN_PC2", "SN_PD2", "SN_NNC", "SN_NCC" ].join( "\t" )
		],
		giveupWarnBytes: [ 0, 0, 0 ],
		progressClearBytes: [ 0, 0, 0 ],
		textEntries: {
			SN_A: "Old quest",
			SN_B: "Military Test 1 (Europe)",
			SN_NCB: "Available 1 Time Only",
			SN_C: "Late quest"
		}
	};
	const { records } = decodeQuestPresentation( catalog );
	assert.equal( records[100].title, "Old quest" );
	assert.equal( records[360].title, "Military Test 1 (Europe)" );
	assert.equal( records[360].condition, "Available 1 Time Only" );
	assert.equal( records[600].title, "Late quest" );
	assert.equal( records[600].level, 110 );
});

test("a daily quest's hunted monsters decode onto its record; a bad list refuses (#6167)", () => {
	const catalog = { ...valuesOnlyCatalog( valuesOnly ), hunts: { "30001": [ "MOB_CH_MANGNYANG" ] } };
	assert.deepEqual( decodeQuestPresentation( catalog ).records[30001].hunts, [ "MOB_CH_MANGNYANG" ] );
	assert.equal( decodeQuestPresentation( valuesOnlyCatalog( valuesOnly ) ).records[30001].hunts, undefined );
	for ( const bad of [ [], [ 5 ], "MOB_CH_MANGNYANG" ] ) {
		assert.throws(
			() => decodeQuestPresentation( { ...catalog, hunts: { "30001": bad } } ),
			/Invalid quest hunt catalog/
		);
	}
});

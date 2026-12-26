/*
===========================================================================

quest-reward-window.test.mjs - the reward pick and its question stay with
their quest

Two selection quests from the published table are ready to claim. Each asks
for one of its own items, so a pick left over from the other would refuse
every item and claim the wrong one. The window lists only the items this
character's country may take.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );

const SETTLE_STEPS = 16;
const STEP_MS = 100;
// QNO_CH_SHAMAN_1 and QNO_EU_CONS_11, and one weapon each of them offers.
const FIRST_QUEST = 9;
const FIRST_ITEM = 75;
const SECOND_QUEST = 160;
const SECOND_ITEM = 10744;
const SECOND_CHINESE_ITEM = 76;
const READY_TO_CLAIM = 2;
const CHINESE = 0;
const EUROPEAN = 1;
const QUEST_DATA_PATH = "/assets/data/questData.json";

/*
================
readyQuest
================
*/
function readyQuest( refId ) {
	return {
		refId,
		u08: 0,
		u09: 0,
		flags: 0,
		u10: READY_TO_CLAIM,
		targetIds: [],
		contents: [ {
			tag: 1,
			kind: 1,
			description: "Done",
			objectiveSentinel: false,
			objectiveValues: [ 1 ]
		} ]
	};
}

/*
================
rewardWindow

The HUD with both quests listed. press clicks a control that must be there.
================
*/
function rewardWindow( t, preferences = {}, assets = {} ) {
	/** @type {{ command?: { kind: string; }; }[]} */
	const sent = [];
	const f = uiFixture(
		command => void sent.push( command ),
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		assets
	);
	t.after( () => f.dispose() );
	let now = 0;
	/** @type {readonly import("../../src/engine/contracts/ui.ts").UiControl[]} */
	let controls = [];
	const settle = () => {
		for ( let i = 0; i < SETTLE_STEPS; i++ ) controls = f.ui.step( f.state, now += STEP_MS )?.controls ?? controls;
	};
	const has = id => controls.some( c => c.id === id );
	const press = id => {
		assert.ok( has( id ), id + " is on screen" );
		f.ui.event( { kind: "activate", id } );
		settle();
	};
	f.ui.event( { kind: "experimental-preferences", value: experimentalOptions( preferences ) } );
	f.state.gameplay = {
		...f.state.gameplay,
		quests: [ FIRST_QUEST, SECOND_QUEST ].map( readyQuest ),
		guide: { country: CHINESE }
	};
	settle();
	f.ui.event( { kind: "activate", id: "open-window:Quests" } );
	settle();
	return {
		has,
		press,
		escape() {
			f.ui.event( { kind: "key", code: "Escape" } );
			settle();
		},
		/** @returns {unknown[]} */
		claims: () => sent.map( row => row.command ).filter( command => command?.kind === "quest-reward" )
	};
}

test("a reward picked for one quest is not carried into the next", t => {
	const hud = rewardWindow( t );
	hud.press( "quest-list-content:" + FIRST_QUEST );
	hud.press( "quest-choice:" + FIRST_ITEM );
	hud.press( "quest-details-close" );
	hud.press( "quest-list-content:" + SECOND_QUEST );
	hud.press( "quest-choice:" + SECOND_ITEM );
	hud.press( "quest-reward" );
	hud.press( "quest-reward-yes" );
	assert.deepEqual( hud.claims(), [ { kind: "quest-reward", refId: SECOND_QUEST, picks: [ SECOND_ITEM ] } ] );
});

test("a claim without a pick asks for one instead of sending", t => {
	const hud = rewardWindow( t );
	hud.press( "quest-list-content:" + FIRST_QUEST );
	hud.press( "quest-reward" );
	assert.equal( hud.has( "quest-reward-yes" ), false );
	assert.deepEqual( hud.claims(), [] );
});

for ( const flexibleGameWindows of [ true, false ] ) {
	test(`Escape answers the take-reward question with no (movable windows ${flexibleGameWindows})`, t => {
		const hud = rewardWindow( t, { flexibleGameWindows } );
		hud.press( "quest-list-content:" + FIRST_QUEST );
		hud.press( "quest-choice:" + FIRST_ITEM );
		hud.press( "quest-reward" );
		assert.ok( hud.has( "quest-reward-yes" ) );
		hud.escape();
		assert.equal( hud.has( "quest-reward-yes" ), false );
		assert.ok( hud.has( "quest-details-close" ), "the window stays, with its pick" );
		hud.press( "quest-details-close" );
		assert.equal( hud.has( "quest-details-close" ), false, "clicks still work" );
		hud.press( "quest-list-content:" + SECOND_QUEST );
		assert.equal( hud.has( "quest-reward-yes" ), false, "the next quest opens without the question" );
		assert.deepEqual( hud.claims(), [] );
	});
}

/*
================
countryQuestData

The served quest table with each weapon's country on its choice, read off
the weapon's codename.
================
*/
function countryQuestData() {
	const served = readPublishedAssetJsonSync( QUEST_DATA_PATH );
	for ( const refId of [ FIRST_QUEST, SECOND_QUEST ] ) {
		for ( const choice of served.rewards[refId].choices ) {
			choice.country = choice.item.startsWith( "ITEM_CH_" ) ? CHINESE : EUROPEAN;
		}
	}
	return new TextEncoder().encode( JSON.stringify( served ) );
}

test("the window lists only the reward items this character's country may take", t => {
	const hud = rewardWindow( t, {}, { [QUEST_DATA_PATH]: countryQuestData() } );
	hud.press( "quest-list-content:" + FIRST_QUEST );
	assert.ok( hud.has( "quest-choice:" + FIRST_ITEM ) );
	assert.equal( hud.has( "quest-choice:" + SECOND_ITEM ), false );
	hud.press( "quest-details-close" );
	hud.press( "quest-list-content:" + SECOND_QUEST );
	assert.equal( hud.has( "quest-choice:" + SECOND_ITEM ), false, "a European weapon" );
	assert.ok( hud.has( "quest-choice:" + SECOND_CHINESE_ITEM ), "a Chinese weapon" );
});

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
import { coverQuestion } from "../helpers/covered-question.mjs";

const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );

const SETTLE_STEPS = 16;
const STEP_MS = 100;
// QNO_CH_SHAMAN_1 and QNO_EU_CONS_11, and one weapon each of them offers.
const FIRST_QUEST = 9;
const FIRST_ITEM = 75;
const FIRST_OTHER_ITEM = 111;
const SECOND_QUEST = 160;
const SECOND_ITEM = 10744;
const SECOND_CHINESE_ITEM = 76;
const SECOND_TITLE = "SN_QNO_EU_CONS_11";
// An NPC conversation's row of a quest, and the reply under its last line.
const NPC_ROW = "npc-choice:5";
const NPC_REWARD_REPLY = "SN_TALK_COMMON_REWARD";
const STORY_REPLY = "SN_TALK_COMMON_NEXT";
const NPC_GID = 7;
// A European weapon of the first quest.
const EUROPEAN_ITEM = 10779;
const UNDER_WAY = 1;
const READY_TO_CLAIM = 2;
const CHINESE = 0;
const EUROPEAN = 1;
// The published ifquestreward contents and its reward description band.
const CONTENTS_TOP = 74;
const CONTENTS_HEIGHT = 247;
const BODY_HEIGHT = 84;
const FULL_DRAG = 1000;
const SCROLL_QUESTS = 20;
const QUEST_DATA_PATH = "/assets/data/questData.json";

/*
================
quest
================
*/
function quest( refId, u10 ) {
	return {
		refId,
		u08: 0,
		u09: 0,
		flags: 0,
		u10,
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

The HUD with both quests listed. press clicks a control that must be there;
stale sends clicks with no step between them, as clicks on the last drawn
frame's controls arrive.
================
*/
/** @param {{ assets?: object; country?: number; }} world */
function rewardWindow( t, preferences = {}, u10 = READY_TO_CLAIM, world = {} ) {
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
		world.assets ?? {}
	);
	t.after( () => f.dispose() );
	let now = 0;
	/** @type {readonly import("../../src/engine/contracts/ui.ts").UiControl[]} */
	let controls = [];
	const settle = () => {
		for ( let i = 0; i < SETTLE_STEPS; i++ ) controls = f.ui.step( f.state, now += STEP_MS )?.controls ?? controls;
	};
	const has = id => controls.some( c => c.id === id );
	/*
	================
	control

	Require a visible control before reading its bounds.
	================
	*/
	const control = id => {
		const row = controls.find( c => c.id === id );
		assert.ok( row, id + " is on screen" );
		return row;
	};
	const press = id => {
		assert.ok( has( id ), id + " is on screen" );
		f.ui.event( { kind: "activate", id } );
		settle();
	};
	f.ui.event( { kind: "experimental-preferences", value: experimentalOptions( preferences ) } );
	f.state.gameplay = {
		...f.state.gameplay,
		quests: [ FIRST_QUEST, SECOND_QUEST ].map( refId => quest( refId, u10 ) ),
		guide: { country: world.country }
	};
	settle();
	f.ui.event( { kind: "activate", id: "open-window:Quests" } );
	settle();
	return {
		f,
		sent,
		has,
		press,
		control,
		/*
		================
		scroll

		Drag the existing thumb through the normal input path.
		================
		*/
		scroll( dy ) {
			f.ui.event( { kind: "drag", id: "quest-detail-thumb", dx: 0, dy } );
			settle();
		},
		/*
		================
		bodyLines

		Identify visible text by its glyphs. No fragments at either edge.
		================
		*/
		bodyLines() {
			const top = control( "quest-detail-drag" ).rect[1] + CONTENTS_TOP;
			const scene = f.products.at( -1 );
			assert.ok( scene );
			const lines = scene.quads.filter( q => q.run && q.clip[1] === top && q.clip[3] === BODY_HEIGHT );
			assert.ok( lines.length, "visible description" );
			for ( const q of lines ) {
				assert.ok( q.rect[1] >= top, "no clipped line above" );
				assert.ok( q.rect[1] + q.rect[3] <= top + BODY_HEIGHT, "no clipped line below" );
			}
			return lines.map( q => q.run?.glyphs.map( glyph => glyph.uv ) );
		},
		key( code ) {
			f.ui.event( { kind: "key", code } );
		},
		settle,
		stale( ...ids ) {
			for ( const id of ids ) f.ui.event( { kind: "activate", id } );
		},
		drop( refId ) {
			f.state.gameplay = {
				...f.state.gameplay,
				quests: f.state.gameplay.quests.filter( row => row.refId !== refId )
			};
			settle();
		},
		/** @returns {unknown[]} */
		answers: () =>
			sent.map( row => row.command ).filter( command => /^quest-(reward|abandon)$/.test( command?.kind ?? "" ) )
	};
}

test("quest details take the wheel over a covered quest row", t => {
	const hud = rewardWindow( t );
	const quests = Array.from( { length: SCROLL_QUESTS }, ( _, i ) => quest( FIRST_QUEST + i, READY_TO_CLAIM ) );
	hud.f.state.gameplay = { ...hud.f.state.gameplay, quests };
	hud.settle();
	const id = "quest-list-content:" + FIRST_QUEST;
	const [left, top, width, height] = hud.control( id ).rect;
	const x = left + width / 2, y = top + height / 2;
	hud.press( id );
	const [ox, oy, w, h] = hud.control( "quest-detail-drag" ).rect;
	hud.f.ui.event( { kind: "drag", id: "quest-detail-drag", dx: x - ox - w / 2, dy: y - oy - h / 2 } );
	hud.settle();
	const [dx, dy] = hud.control( "quest-detail-drag" ).rect;
	assert.ok( x >= dx && x < dx + w && y >= dy && y < dy + h, "the details cover the row" );
	const first = hud.bodyLines();
	hud.f.ui.event( { kind: "scroll", x, y, delta: 1 } );
	hud.settle();
	assert.deepEqual( hud.bodyLines()[0], first[1], "the details scroll over the list" );
	assert.ok( hud.has( id ), "the covered list did not move" );
	hud.f.ui.event( { kind: "drag", id: "quest-detail-drag", dx: x >= w ? -FULL_DRAG : FULL_DRAG, dy: 0 } );
	hud.settle();
	hud.f.ui.event( { kind: "scroll", x, y, delta: 1 } );
	hud.settle();
	assert.equal( hud.has( id ), false, "the exposed list scrolls instead" );
	assert.deepEqual( hud.bodyLines()[0], first[1] );
});

test("the full reward description scrolls before the item list and choices stay on the parchment", t => {
	const hud = rewardWindow( t );
	hud.press( "quest-list-content:" + FIRST_QUEST );
	const first = hud.bodyLines();
	const firstRow = hud.control( "quest-choice:" + FIRST_ITEM ).rect;
	const bottom = hud.control( "quest-detail-drag" ).rect[1] + CONTENTS_TOP + CONTENTS_HEIGHT;
	hud.press( "quest-detail-down" );
	assert.deepEqual( hud.bodyLines()[0], first[1], "the second line moved to the top" );
	assert.deepEqual( hud.control( "quest-choice:" + FIRST_ITEM ).rect, firstRow );
	hud.scroll( FULL_DRAG );
	assert.notDeepEqual( hud.bodyLines(), first, "the final section is visible" );
	assert.equal( hud.has( "quest-choice:" + FIRST_ITEM ), false );
	const choices = readPublishedAssetJsonSync( QUEST_DATA_PATH ).rewards[FIRST_QUEST].choices;
	for ( const choice of choices ) {
		const id = "quest-choice:" + choice.refId;
		if ( hud.has( id ) ) assert.ok( hud.control( id ).rect[1] >= firstRow[1] );
	}
	const last = hud.control( "quest-choice:" + choices.at( -1 ).refId ).rect;
	assert.ok( last[1] + last[3] <= bottom );
	hud.scroll( -FULL_DRAG );
	assert.deepEqual( hud.bodyLines(), first );
});

test("a long description with no item list still scrolls and claims immediately", t => {
	const data = readPublishedAssetJsonSync( QUEST_DATA_PATH );
	const reward = data.rewards[FIRST_QUEST];
	reward.choices = [];
	reward.selectionCount = 0;
	const assets = { [QUEST_DATA_PATH]: new TextEncoder().encode( JSON.stringify( data ) ) };
	const hud = rewardWindow( t, {}, READY_TO_CLAIM, { assets } );
	hud.press( "quest-list-content:" + FIRST_QUEST );
	const first = hud.bodyLines();
	hud.scroll( FULL_DRAG );
	assert.notDeepEqual( hud.bodyLines(), first, "scrolling needs no item list" );
	hud.press( "quest-reward" );
	assert.deepEqual( hud.answers(), [ { kind: "quest-reward", refId: FIRST_QUEST } ] );
});

/*
================
talkAtNpc

The rewardWindow HUD in a conversation at an NPC. row shows one dialogue row
and presses it.
================
*/
function talkAtNpc( t, u10 = READY_TO_CLAIM ) {
	const hud = rewardWindow( t, {}, u10 ), { f } = hud;
	f.state.entities.push( {
		gid: NPC_GID,
		kind: "npc",
		regionId: 1,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		name: "Tina",
		mountedOn: 0
	} );
	return {
		...hud,
		row( symbol ) {
			f.state.gameplay = {
				...f.state.gameplay,
				target: NPC_GID,
				targetCapabilities: 2,
				npcConversation: {
					phase: "ready",
					gid: NPC_GID,
					dialogueRevision: 1,
					dialogue: { kind: 4, prompt: "Thanks", options: [ { choice: 5, symbol } ] }
				}
			};
			hud.settle();
			hud.press( NPC_ROW );
		}
	};
}

test("the NPC's reward reply opens the reward window of the quest that was asked about", t => {
	const hud = talkAtNpc( t );
	hud.row( SECOND_TITLE );
	hud.row( STORY_REPLY );
	assert.ok( !hud.has( "quest-reward" ), "the quest's row and its story open nothing" );
	hud.row( NPC_REWARD_REPLY );
	hud.press( "quest-choice:" + SECOND_ITEM );
	hud.press( "quest-reward" );
	hud.press( "quest-reward-yes" );
	assert.deepEqual( hud.answers(), [ { kind: "quest-reward", refId: SECOND_QUEST, picks: [ SECOND_ITEM ] } ] );
	assert.deepEqual(
		hud.sent.map( row => row.command ).filter( command => command?.kind === "npc-choice" ),
		Array( 3 ).fill( { kind: "npc-choice", choice: 5 } )
	);
});

test("the NPC's reward reply opens nothing for a quest the character no longer has", t => {
	const hud = talkAtNpc( t );
	hud.row( SECOND_TITLE );
	hud.drop( SECOND_QUEST );
	hud.row( NPC_REWARD_REPLY );
	assert.ok( !hud.has( "quest-reward" ) && !hud.has( "quest-abandon" ) );
});

test("a reward picked for one quest is not carried into the next", t => {
	const hud = rewardWindow( t );
	hud.press( "quest-list-content:" + FIRST_QUEST );
	hud.press( "quest-choice:" + FIRST_ITEM );
	hud.press( "quest-details-close" );
	hud.press( "quest-list-content:" + SECOND_QUEST );
	hud.press( "quest-choice:" + SECOND_ITEM );
	hud.press( "quest-reward" );
	hud.press( "quest-reward-yes" );
	assert.deepEqual( hud.answers(), [ { kind: "quest-reward", refId: SECOND_QUEST, picks: [ SECOND_ITEM ] } ] );
});

test("a claim without a pick asks for one instead of sending", t => {
	const hud = rewardWindow( t );
	hud.press( "quest-list-content:" + FIRST_QUEST );
	hud.press( "quest-reward" );
	assert.equal( hud.has( "quest-reward-yes" ), false );
	assert.deepEqual( hud.answers(), [] );
});

for ( const flexibleGameWindows of [ true, false ] ) {
	test(`Escape answers the take-reward question with no (movable windows ${flexibleGameWindows})`, t => {
		const hud = rewardWindow( t, { flexibleGameWindows } );
		hud.press( "quest-list-content:" + FIRST_QUEST );
		hud.press( "quest-choice:" + FIRST_ITEM );
		hud.press( "quest-reward" );
		assert.ok( hud.has( "quest-reward-yes" ) );
		hud.key( "Escape" );
		hud.settle();
		assert.equal( hud.has( "quest-reward-yes" ), false );
		assert.ok( hud.has( "quest-details-close" ), "the window stays, with its pick" );
		hud.press( "quest-details-close" );
		assert.equal( hud.has( "quest-details-close" ), false, "clicks still work" );
		hud.press( "quest-list-content:" + SECOND_QUEST );
		assert.equal( hud.has( "quest-reward-yes" ), false, "the next quest opens without the question" );
		assert.deepEqual( hud.answers(), [] );
	});
}

for ( const flexibleGameWindows of [ true, false ] ) {
	test(`a late yes answers nothing (movable windows ${flexibleGameWindows})`, t => {
		const hud = rewardWindow( t, { flexibleGameWindows } );
		hud.press( "quest-list-content:" + FIRST_QUEST );
		hud.press( "quest-choice:" + FIRST_ITEM );
		hud.press( "quest-reward" );
		hud.key( "Escape" );
		hud.stale( "quest-reward-yes" );
		hud.settle();
		assert.deepEqual( hud.answers(), [], "after Escape" );
		hud.press( "quest-reward" );
		hud.key( "Enter" );
		hud.stale( "quest-reward-yes", "quest-reward-yes", "quest-reward" );
		hud.settle();
		assert.deepEqual( hud.answers(), [ { kind: "quest-reward", refId: FIRST_QUEST, picks: [ FIRST_ITEM ] } ] );
	});
	test(`a question goes with its quest (movable windows ${flexibleGameWindows})`, t => {
		const hud = rewardWindow( t, { flexibleGameWindows } );
		hud.press( "quest-list-content:" + FIRST_QUEST );
		hud.press( "quest-choice:" + FIRST_ITEM );
		hud.press( "quest-reward" );
		hud.drop( FIRST_QUEST );
		assert.equal( hud.has( "quest-reward-yes" ), false );
		hud.key( "Enter" );
		hud.stale( "quest-reward-yes" );
		assert.deepEqual( hud.answers(), [] );
	});
}

test("a late yes to giving up one quest does not give up the next", t => {
	const hud = rewardWindow( t, { flexibleGameWindows: true }, UNDER_WAY );
	hud.press( "quest-list-content:" + FIRST_QUEST );
	hud.press( "quest-abandon" );
	hud.stale( "quest-list-content:" + SECOND_QUEST, "quest-abandon-yes" );
	hud.settle();
	assert.deepEqual( hud.answers(), [] );
	hud.press( "quest-abandon" );
	hud.press( "quest-abandon-yes" );
	assert.deepEqual( hud.answers(), [ { kind: "quest-abandon", refId: SECOND_QUEST } ] );
});

test("changing the pick withdraws the question asked about it", t => {
	const hud = rewardWindow( t, { flexibleGameWindows: true } );
	hud.press( "quest-list-content:" + FIRST_QUEST );
	hud.press( "quest-choice:" + FIRST_ITEM );
	hud.press( "quest-reward" );
	hud.press( "quest-choice:" + FIRST_OTHER_ITEM );
	assert.ok( hud.has( "quest-reward-yes" ), "a refused second pick changes nothing" );
	hud.stale( "quest-choice:" + FIRST_ITEM, "quest-reward-yes" );
	hud.settle();
	assert.equal( hud.has( "quest-reward-yes" ), false );
	hud.stale( "quest-choice:" + FIRST_OTHER_ITEM, "quest-reward-yes" );
	hud.settle();
	assert.deepEqual( hud.answers(), [] );
	hud.press( "quest-reward" );
	hud.press( "quest-reward-yes" );
	assert.deepEqual( hud.answers(), [ { kind: "quest-reward", refId: FIRST_QUEST, picks: [ FIRST_OTHER_ITEM ] } ] );
});

test("answering no keeps the pick", t => {
	const hud = rewardWindow( t );
	hud.press( "quest-list-content:" + FIRST_QUEST );
	hud.press( "quest-choice:" + FIRST_ITEM );
	hud.press( "quest-reward" );
	hud.press( "quest-reward-no" );
	hud.press( "quest-reward" );
	assert.ok( hud.has( "quest-reward-yes" ), "the pick still stands" );
});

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
	const hud = rewardWindow( t, {}, READY_TO_CLAIM, {
		assets: { [QUEST_DATA_PATH]: countryQuestData() },
		country: CHINESE
	} );
	hud.press( "quest-list-content:" + FIRST_QUEST );
	assert.ok( hud.has( "quest-choice:" + FIRST_ITEM ) );
	assert.equal( hud.has( "quest-choice:" + EUROPEAN_ITEM ), false );
	hud.press( "quest-details-close" );
	hud.press( "quest-list-content:" + SECOND_QUEST );
	assert.equal( hud.has( "quest-choice:" + SECOND_ITEM ), false, "a European weapon" );
	assert.ok( hud.has( "quest-choice:" + SECOND_CHINESE_ITEM ), "a Chinese weapon" );
});

test("a fixed quest question keeps shortcuts out of the world", t => {
	const hud = rewardWindow( t, { flexibleGameWindows: false } );
	hud.press( "quest-list-content:" + FIRST_QUEST );
	hud.press( "quest-choice:" + FIRST_ITEM );
	hud.press( "quest-reward" );
	const before = hud.sent.length;
	hud.key( "KeyN" );
	hud.settle();
	assert.ok( hud.has( "quest-reward-yes" ) );
	assert.deepEqual( hud.sent.slice( before ), [] );
});

test("a covered quest cannot claim or lose its chosen reward", t => {
	const hud = rewardWindow( t, { flexibleGameWindows: true } );
	hud.press( "quest-list-content:" + SECOND_QUEST );
	hud.press( "quest-choice:" + SECOND_ITEM );
	hud.press( "quest-reward" );
	coverQuestion( hud.f, hud.settle, "quest-reward-yes" );
	assert.deepEqual( hud.answers(), [] );
	hud.key( "Enter" );
	assert.deepEqual( hud.answers(), [ { kind: "quest-reward", refId: SECOND_QUEST, picks: [ SECOND_ITEM ] } ] );
});

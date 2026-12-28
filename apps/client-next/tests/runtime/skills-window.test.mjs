/*
===========================================================================

skills-window.test.mjs - the mastery board in its two windows

The popup's page offers the next rank of a skill. The restoration window
shows the same board and offers the learned rank back, for a potion.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { coverQuestion, enableMovableWindows } from "../helpers/covered-question.mjs";

const SETTLE_STEPS = 6;
const STEP_MS = 100;
// Two Chinese weapon masteries and the potion an NPC's restoration spends.
const SWORD = 257;
const SPEAR = 258;
const POTION = 3673;
const POTION_SLOT = 20;
const LEARNED_RANK = 3;
const NO_REQUIREMENT = { ID: 0, Level: 0 };

/*
================
catalogRow

The published board's skill as the server's catalogue lists it.
================
*/
function catalogRow( skill ) {
	return {
		id: skill.id,
		group: skill.group,
		level: skill.level,
		name: skill.name,
		icon: skill.icon,
		spCost: 1,
		trainable: true,
		targetRequired: true,
		cooldownMs: 0,
		masteries: [ { ID: skill.mastery, Level: 1 }, NO_REQUIREMENT ],
		prerequisites: [ NO_REQUIREMENT, NO_REQUIREMENT, NO_REQUIREMENT ]
	};
}

/*
================
board

A character with two masteries at rank three of every group.
================
*/
function board( t, potions = 1 ) {
	const sent = [], f = uiFixture( c => c.kind === "gameplay" && sent.push( c.command.kind ) );
	const game = f.state.gameplay;
	t.after( () => f.dispose() );
	const { skills } = readPublishedAssetJsonSync( "/assets/data/skillUi.json" );
	const learned = skills.filter( s => s.level === LEARNED_RANK && [ SWORD, SPEAR ].includes( s.mastery ) );
	Object.assign( game, {
		skillCatalog: skills.map( catalogRow ),
		skills: learned.map( s => s.id ),
		masteryTotalOverride: 300,
		progression: { level: 90, skillPoints: 1000, masteries: [ SWORD, SPEAR ].map( id => ({ id, level: 40 }) ) }
	} );
	if ( potions ) {
		const potion = { slot: POTION_SLOT, refObjId: POTION, quantity: potions, name: "Potion", icon: "" };
		const row = { ...potion, typeFlags: 0, plus: 0, durability: 0, variance: "0", magic: [] };
		game.inventory = [ ...game.inventory, row ];
	}
	let now = 0;
	const step = () => {
		for ( let i = 0; i < SETTLE_STEPS; i++ ) f.ui.step( f.state, now += STEP_MS );
	};
	const starting = prefix => f.presented()?.controls.filter( c => c.id.startsWith( prefix ) ) ?? [];
	step();
	const click = id => event( { kind: "activate", id } );
	const event = input => {
		f.ui.event( input );
		step();
	};
	return { f, sent, game, learned, step, click, starting, event };
}

test("the Skills page offers the next rank and never a restoration", t => {
	const { click, starting } = board( t );
	click( "open-window:Skills" );
	assert.ok( starting( "skill-learn:" ).length );
	assert.equal( starting( "mastery:" + SWORD ).length, 1 );
	assert.equal( starting( "withdrawal-" ).length, 0 );
	click( "skill-mastery:" + SPEAR );
	assert.deepEqual( starting( "mastery:" ).map( c => c.id ), [ "mastery:" + SPEAR ] );
});

test("the restoration window offers learned ranks back, over an open Skills page too", t => {
	const { game, learned, step, click, starting } = board( t );
	click( "open-window:Skills" );
	game.restorationRevision = 1;
	step();
	const offers = starting( "withdrawal-choice:skill-withdraw:" );
	const own = learned.map( s => "withdrawal-choice:skill-withdraw:" + s.id );
	assert.ok( offers.length );
	assert.ok( offers.every( c => own.includes( c.id ) && !c.disabled ) );
	assert.equal( starting( "skill-learn:" ).length, 0 );
	click( "withdrawal-close" );
	assert.equal( starting( "withdrawal-" ).length, 0 );
	assert.ok( starting( "skill-learn:" ).length, "the Skills page is back" );
});

test("the confirmation takes ranks one by one and leaves nothing behind it clickable", t => {
	const { game, sent, event, step, click, starting } = board( t, 2 );
	game.progression = { ...game.progression, gold: "987654321" };
	game.restorationRevision = 1;
	step();
	const off = id => starting( id )[0]?.disabled;
	click( starting( "withdrawal-choice:skill-withdraw:" )[0].id );
	assert.equal( starting( "withdrawal-choice:" ).length, 0, "the page behind the box" );
	assert.equal( off( "withdrawal-confirm" ), true, "no rank picked yet" );
	assert.equal( off( "withdrawal-recover" ), true );
	click( "withdrawal-decrease" );
	assert.equal( off( "withdrawal-confirm" ), false );
	assert.equal( off( "withdrawal-recover" ), false );
	event( { kind: "key", code: "KeyN" } );
	assert.deepEqual( sent, [], "a fixed restoration question captures shortcuts without confirming" );
	click( "withdrawal-decrease" );
	assert.equal( off( "withdrawal-decrease" ), true, "two potions, two ranks" );
	click( "withdrawal-cancel" );
	assert.equal( starting( "withdrawal-confirm" ).length, 0 );
	assert.ok( starting( "withdrawal-choice:" ).length );
});

test("a restoration without a potion shows its choices switched off", t => {
	const { game, step, starting } = board( t, 0 );
	game.restorationRevision = 1;
	step();
	const offers = starting( "withdrawal-choice:" );
	assert.ok( offers.length );
	assert.ok( offers.every( c => c.disabled ) );
});

test("the skill board scrolls by wheel and thumb without requiring the Skills popup", t => {
	const { game, step, click, starting, event } = board( t );
	game.restorationRevision = 1;
	step();
	const thumb = () => starting( "skill-scroll-thumb" )[0].rect;
	const [x, top, , height] = thumb();
	const bottom = starting( "skill-scroll-down" )[0].rect[1] - height;
	const wheel = { kind: "scroll", x, y: top, delta: 1 };
	const drag = { kind: "drag", id: "skill-scroll-thumb", x, y: top, dx: 0, dy: bottom - top };
	event( { ...wheel, x: 0 } );
	assert.equal( thumb()[1], top, "wheel outside the board" );
	event( wheel );
	assert.ok( thumb()[1] > top, "wheel over the standalone board" );
	event( drag );
	assert.equal( thumb()[1], bottom );
	event( { ...drag, dy: -drag.dy } );
	assert.equal( thumb()[1], top );
	click( "withdrawal-close" );
	event( drag );
	click( "open-window:Skills" );
	const [sx, sy, , arrow] = starting( "skill-scroll-up" )[0].rect;
	assert.equal( thumb()[1], sy + arrow, "a stale drag after closing did not move the board" );
	event( drag );
	const last = starting( "skill-scroll-down" )[0].rect[1] - height;
	assert.equal( thumb()[1], last, "ordinary Skills still drags" );
	event( { ...wheel, x: sx, y: sy + arrow, delta: -1 } );
	assert.ok( thumb()[1] < last );
});

test("a covered restoration cannot take a rank or spend a potion", t => {
	const { f, sent, game, step, click, starting, event } = board( t );
	enableMovableWindows( f );
	game.progression = { ...game.progression, gold: "987654321" };
	game.restorationRevision = 1;
	step();
	click( starting( "withdrawal-choice:skill-withdraw:" )[0].id );
	click( "withdrawal-decrease" );
	coverQuestion( f, step, "withdrawal-confirm" );
	assert.deepEqual( sent, [ "social-consent" ] );
	event( { kind: "key", code: "Enter" } );
	assert.deepEqual( sent, [ "social-consent", "skill-withdraw" ] );
});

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
	const f = uiFixture(), game = f.state.gameplay;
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
	const click = id => {
		f.ui.event( { kind: "activate", id } );
		step();
	};
	const starting = prefix => f.presented()?.controls.filter( c => c.id.startsWith( prefix ) ) ?? [];
	step();
	return { game, learned, step, click, starting };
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

test("a restoration without a potion shows its choices switched off", t => {
	const { game, step, starting } = board( t, 0 );
	game.restorationRevision = 1;
	step();
	const offers = starting( "withdrawal-choice:" );
	assert.ok( offers.length );
	assert.ok( offers.every( c => c.disabled ) );
});

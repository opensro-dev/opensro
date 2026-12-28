/*
===========================================================================
training-face.test.mjs - what the training box says about its pick
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { masteryFace, skillFace } = await import( "../../src/engine/runtime/ui/hud/training-face.ts" );

const SWORD = 257;
const RANK_FIVE_COST = 77;

/*
================
hudData

The tables both faces read, with a price for leaving rank five only.
================
*/
function hudData() {
	return /** @type {Parameters<typeof masteryFace>[2]} */ (/** @type {unknown} */ ({
		skillUi: { skills: [ { id: 3, study: "STUDY" } ] },
		tooltipMasteries: new Map( [ [ SWORD, { id: SWORD, name: "NAME", description: "ABOUT" } ] ] ),
		masteryCosts: { 5: RANK_FIVE_COST }
	}));
}

/*
================
mastery

The sword mastery's face for a character at that level; none without one.
================
*/
function mastery( level ) {
	const masteries = level === undefined ? [] : [ { id: SWORD, level } ];
	const game = /** @type {Parameters<typeof masteryFace>[1]} */ (/** @type {unknown} */ ({
		progression: { masteries }
	}));
	return masteryFace( SWORD, game, hudData(), key => "[" + key + "]" );
}

test("a mastery's face asks for the next rank at that rank's price", () => {
	const words = { name: "[NAME]", next: "UIIT_STT_SKILL_LEARN" };
	assert.deepEqual( mastery( 5 ).words, { ...words, nextLevel: 6, cost: RANK_FIVE_COST } );
	assert.deepEqual( mastery( 0 ).words, { ...words, nextLevel: 1, cost: 0 }, "the first rank is free" );
});

test("a mastery without a price or a level says nothing about one", () => {
	assert.equal( mastery( 6 ).words, null );
	assert.equal( mastery( undefined ).words, null );
	assert.equal( mastery( 6 ).description(), "[ABOUT]" );
});

test("a skill's first rank is learned and every later one reinforced", () => {
	const row = { id: 3, level: 1, name: "Slash", nameSymbol: "SN", icon: "a.ddj", spCost: 9 };
	const read = level =>
		skillFace(
			/** @type {Parameters<typeof skillFace>[0]} */ (/** @type {unknown} */ ({ ...row, level })),
			hudData(),
			( symbol, fallback ) => symbol ?? fallback,
			icon => icon ?? null
		);
	const { description, ...face } = read( 1 ),
		words = { name: "SN", next: "UIIT_STT_SKILL_LEARN", nextLevel: 1, cost: 9 };
	assert.deepEqual( face, { kind: "skill", icon: "a.ddj", words } );
	assert.equal( description(), "STUDY" );
	assert.equal( read( 2 ).words?.next, "UIIT_STT_SKILL_REINFORCEMENT_MSG" );
});

test("a skill's text is searched only when the box shows it", () => {
	let searches = 0;
	const data = hudData();
	const { skills } = data.skillUi;
	Object.defineProperty( data.skillUi, "skills", {
		get: () => {
			searches++;
			return skills;
		}
	} );
	const face = skillFace(
		/** @type {Parameters<typeof skillFace>[0]} */ (/** @type {unknown} */ ({ id: 3, level: 2, name: "Slash" })),
		data,
		( symbol, fallback ) => symbol ?? fallback,
		() => null
	);
	assert.equal( searches, 0 );
	assert.equal( face.description(), "STUDY" );
	assert.equal( searches, 1 );
});

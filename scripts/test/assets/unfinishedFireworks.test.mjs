/*
===========================================================================

unfinishedFireworks.test.mjs - the spin and spray fireworks get a record

===========================================================================
*/
import test from "node:test";
import assert from "node:assert/strict";
import { addUnfinishedFireworks } from "../../build/char/unfinishedFireworks.mjs";

const TEMPLATE = "ITEM_ETC_FIREWORK_STAR_SHOWER";
const SPIN = "ITEM_ETC_FIREWORK_SPIN";
const SPRAY = "ITEM_ETC_FIREWORK_SPRAY";

/*
================
tables
================
*/
function tables() {
	const stage = {
		skillEffectId: TEMPLATE,
		createCount: 1,
		move: { kind: "MOV_NONE", delay: 0, startSpeed: 0, endSpeed: 0 },
		startOffset: [ 0, 0, 0 ],
		objectResourcePath: "system/firework_star_shower.efp"
	};
	return {
		ani: new Map( [ [ TEMPLATE, { baseName: TEMPLATE, aniGroup: "DEFAULT" } ] ] ),
		effects: new Map( [ [ TEMPLATE, [ stage, { ...stage, objectResourcePath: null } ] ] ] )
	};
}

test("both unfinished fireworks spark on their model's own bones and play their sound", () => {
	const { ani, effects } = tables();
	addUnfinishedFireworks( ani, effects, sound => "/sound/" + sound );
	for (
		const [name, part, bones] of [
			[ SPIN, "firework_spin", [ "Bone03", "Bone04", "Bone05" ] ],
			[ SPRAY, "firework_spray", [ "Bone02" ] ]
		]
	) {
		assert.equal( ani.get( name ).baseName, name );
		const stages = effects.get( name );
		assert.ok( stages.every( stage => stage.objectResourcePath === `system/item_${part}.efp` ), name );
		assert.ok( stages.every( stage => stage.actionType === "AT_ONE_FOLLOW" ), name );
		assert.equal( stages[0].soundBeginPublicPath, `/sound/firework/${part}.wav` );
		for ( const bone of bones ) {
			const delays = stages.filter( stage => stage.startBone === bone ).map( stage => stage.move.delay );
			assert.equal( delays.length, stages.length / bones.length );
			assert.deepEqual( delays, delays.map( ( _, burst ) => burst * 1000 ), "bursts follow each other" );
		}
		const sounding = stages.filter( stage => stage.soundBeginPublicPath ).map( stage => stage.move.delay );
		assert.equal( new Set( sounding ).size, sounding.length, "one sound a burst, not one a bone" );
	}
	assert.equal( effects.get( TEMPLATE )[0].move.delay, 0, "the template keeps its own row" );
});

test("a table that authors a firework keeps its own record", () => {
	const { ani, effects } = tables();
	const own = { baseName: SPIN };
	ani.set( SPIN, own );
	addUnfinishedFireworks( ani, effects, () => null );
	assert.equal( ani.get( SPIN ), own );
	assert.equal( effects.has( SPIN ), false );
	assert.ok( effects.has( SPRAY ) );
});

test("a table that authors only the stages of a firework keeps them", () => {
	const { ani, effects } = tables();
	const own = [ { skillEffectId: SPIN } ];
	effects.set( SPIN, own );
	addUnfinishedFireworks( ani, effects, () => null );
	assert.equal( effects.get( SPIN ), own );
	assert.equal( ani.has( SPIN ), false );
	assert.ok( ani.has( SPRAY ) && effects.has( SPRAY ), "the other firework still gets its record" );
});

test("tables without the template firework stay as they are", () => {
	const ani = new Map(), effects = new Map();
	addUnfinishedFireworks( ani, effects, () => null );
	assert.equal( ani.size + effects.size, 0 );
});

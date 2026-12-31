/*
===========================================================================

tavern-dialogue.test.mjs - Black Gull menu isolation, riddles and replay.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { createTavernTalk } = await import( "../../src/engine/foundation/gameplay/tavern.ts" );
const BRAM = 289601, KALI = 289602;

test("Bram explains the harbour and Kali offers match advice without spoiling her invitation", () => {
	const talk = createTavernTalk();
	function follow( gid, key, expected ) {
		assert.ok( talk.choose( gid, "npc-inn:" + key ) );
		const page = talk.page( gid );
		assert.ok( page );
		assert.match( page.prompt, expected );
		assert.doesNotMatch( JSON.stringify( page ), /69|invitation/i );
	}
	talk.observe( BRAM );
	follow( BRAM, "ferry", /four.*500 gold.*250 per launch.*100 gold/ );
	follow( BRAM, "crew", /Board.*captain/ );
	follow( BRAM, "dock", /Dock at Black Gull.*ten.*Walk ashore/ );
	follow( BRAM, "tally", /watchman/ );
	follow( BRAM, "home", /Dumplings/ );
	follow( BRAM, "service", /bench.*bell.*pay/ );
	talk.observe( KALI );
	follow( KALI, "tune", /Ten Lights/ );
	follow( KALI, "last", /Bram/ );
	follow( KALI, "home", /pipa/ );
	follow( KALI, "match", /Open 501 match.*Join.*Challenge/ );
	follow( KALI, "duel", /double/ );
	follow( KALI, "aim", /green/ );
});

test("Only the current inn resident accepts replies, and leaving clears the page", () => {
	const talk = createTavernTalk();
	talk.observe( undefined );
	assert.equal( talk.page( BRAM ), undefined );
	talk.observe( 42 );
	assert.equal( talk.page( 42 ), undefined );
	talk.observe( KALI );
	assert.equal( talk.choose( KALI, "npc-inn:play" ), false );
	assert.equal( talk.choose( BRAM, "npc-inn:duel" ), false );
	assert.ok( talk.choose( KALI, "npc-inn:duel" ) );
	assert.match( talk.page( KALI )?.prompt ?? "", /501/ );
	talk.observe( KALI );
	assert.ok( talk.choose( KALI, "npc-inn:checkout" ) );
	assert.ok( talk.choose( KALI, "npc-inn:home" ) );
	talk.observe( BRAM );
	assert.equal( talk.page( KALI ), undefined );
	assert.ok( talk.choose( BRAM, "npc-inn:gull" ) );
	assert.ok( talk.choose( BRAM, "npc-inn:coin" ) );
	assert.ok( talk.choose( BRAM, "npc-inn:play" ) );
	talk.observe( undefined );
	talk.observe( BRAM );
	assert.equal( talk.choose( BRAM, "npc-inn:guess-0" ), false );
});

test("Three Lanterns reads all nine slips before repeating, scores once and resets on replay", () => {
	// Keep the initial order so the first reply is always correct.
	const talk = createTavernTalk( () => 0.999 );
	talk.observe( BRAM );
	const clues = new Set();
	for ( const wins of [ 3, 0, 2 ] ) {
		assert.ok( talk.choose( BRAM, "npc-inn:play" ) );
		for ( let n = 0; n < 3; ++n ) {
			if ( n ) assert.ok( talk.choose( BRAM, "npc-inn:next" ) );
			const page = talk.page( BRAM );
			assert.ok( page );
			clues.add( page.prompt.split( "lit.   " )[1] );
			assert.equal( page.rows.length, 3 );
			const guess = n < wins ? "npc-inn:guess-0" : "npc-inn:guess-2";
			assert.ok( talk.choose( BRAM, guess ) );
			assert.equal( talk.choose( BRAM, guess ), false );
			assert.match( talk.page( BRAM )?.prompt ?? "", n < wins ? /^Right!/ : /^No luck/ );
		}
		assert.ok( talk.page( BRAM )?.prompt.includes( wins + " of 3 lit." ) );
	}
	assert.equal( clues.size, 9 );
	assert.ok( talk.choose( BRAM, "npc-inn:play" ) );
	assert.ok( talk.page( BRAM )?.prompt.includes( "0 lit." ) );
});

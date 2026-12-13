/*
===========================================================================

pvp-duel-side-mark.test.mjs - the duel side emblem over a fighter's name

Port-only, custom (server SRO_PVP_QUEUE): while a ranked duel runs, each
fighter wears their side's emblem where a fortress war's mark rides, red
for the first side and blue for the other, as the score pill shows them.
Without a match (the shard's queue off) the stack is the native one.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { duelNameSpans, overheadLayout, PVP_DUEL_OUR_MARK, PVP_DUEL_THEIR_MARK } = await import(
	"../../src/engine/foundation/ui/overhead-layout.ts"
);
const { nativeImage } = await import( "../../src/engine/foundation/assets/native-image-path.ts" );
const { defaultGameOptions } = await import( "../../src/engine/foundation/gameplay/game-options.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );

const options = defaultGameOptions();
const local = {
	gid: 1,
	refObjId: 1907,
	kind: "local-player",
	name: "Watcher",
	heading: 0,
	regionId: 257,
	x: 0,
	y: 0,
	z: 0
};
const red = { ...local, gid: 2, kind: "player", name: "RedOne" };
const blue = { ...local, gid: 3, kind: "player", name: "BlueOne" };
const passer = { ...local, gid: 4, kind: "player", name: "Passer" };

/*
================
duelGame

A spectator's gameplay: the watched match seen from its first side.
================
*/
function duelGame( match = true, phase = "fight" ) {
	const fighters = [ { ours: true, name: "RedOne", rating: 1000 }, { ours: false, name: "BlueOne", rating: 1000 } ];
	return {
		localGid: 1,
		social: emptySocial( "Watcher" ),
		vitals: [],
		pvpDuel: match ? { match: { phase, fighters } } : null
	};
}

/*
================
layoutFor
================
*/
function layoutFor( entity, game ) {
	return overheadLayout( entity, local, /** @type {any} */ (game), options );
}

test("a running duel puts the blue emblem on the first side and the red on the other", () => {
	const game = duelGame();
	assert.equal( layoutFor( red, game ).duelMark?.path, nativeImage( PVP_DUEL_OUR_MARK ) );
	assert.equal( layoutFor( blue, game ).duelMark?.path, nativeImage( PVP_DUEL_THEIR_MARK ) );
	assert.equal( layoutFor( passer, game ).duelMark, null, "a passer-by wears no emblem" );
	assert.equal( layoutFor( local, game ).duelMark, null, "nor the spectator" );
});

test("the emblem is inline at the score pill size", () => {
	const mark = layoutFor( red, duelGame() ).duelMark;
	assert.ok( mark );
	assert.equal( mark.size, 19 );
	assert.equal( "y" in mark, false );
});

test("with no match, or a decided one, the native stack carries no emblem", () => {
	assert.equal( layoutFor( red, duelGame( false ) ).duelMark, null );
	assert.equal( layoutFor( red, duelGame( true, "over" ) ).duelMark, null, "a decided match marks nobody" );
	assert.equal( layoutFor( blue, { localGid: 1, social: emptySocial( "Watcher" ), vitals: [] } ).duelMark, null );
});

test("a side emblem follows the visible title and precedes the full name", () => {
	for (
		const [format, line] of [ [ undefined, "Rebrax" ], [ "Contributor %s", "Contributor Rebrax" ], [
			"King %s",
			"King Rebrax"
		], [ "%s the King", "Rebrax the King" ] ]
	) {
		assert.ok( line );
		const spans = duelNameSpans( line, format, "Rebrax" );
		assert.equal( spans.map( r => r.text ).join( "" ), line );
		assert.equal( spans.find( r => r.emblem )?.text.startsWith( "Rebrax" ), true );
	}
});

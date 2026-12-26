/*
===========================================================================

join-progress-hud.test.mjs - the time a join request waits

A party's request and an Academy's move the same gauge and end the same way.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { createJoinProgressHud, joinProgress } = await import(
	"../../src/engine/runtime/ui/hud/join-progress-hud.ts"
);

const SINCE = 1000;
const party = { partyMatching: { joining: { name: "Leader", since: SINCE } } };
const academy = {
	academy: { rows: [ { id: 4, name: "Camp" } ], request: { kind: "join", id: 4 }, joinStarted: SINCE }
};

for ( const [kind, game, name] of [ [ "party", party, "Leader" ], [ "academy", academy, "Camp" ] ] ) {
	test(`a ${kind} join counts to ten seconds in 200 ms steps`, () => {
		const hud = createJoinProgressHud(), at = /** @type {any} */ (game);
		assert.deepEqual( joinProgress( at, SINCE + 250 ), { name, elapsed: 250 } );
		assert.deepEqual(
			joinProgress( at, SINCE - 50 ),
			{ name, elapsed: 0 },
			"a clock behind the start has not begun"
		);
		assert.deepEqual( [ 0, 199, 200, 9999, 10_000, 10_500 ].map( t => hud.advance( at, SINCE + t ) ), [
			true,
			false,
			true,
			true,
			true,
			false
		] );
		assert.equal( joinProgress( at, SINCE + 10_000 ), null );
	});
}

test("nothing waits without a join under way", () => {
	const hud = createJoinProgressHud();
	const paging = { academy: { ...academy.academy, request: { kind: "page", id: 1 } } };
	for ( const game of [ null, undefined, {}, paging ] ) {
		assert.equal( joinProgress( /** @type {any} */ (game), SINCE ), null );
		assert.equal( hud.advance( /** @type {any} */ (game), SINCE ), false );
	}
});

/*
===========================================================================

fortressFlagRosterShipped.test.mjs - the shipped force_addobject.txt banners

The v1.150 file holds twelve fortress_flag.bsr rows, all FORTRESS_JANGAN,
type 0 (crest holders), six wearing the guild crest and six the union's:
three gates at the fortress and three at the Jangan town gates, a guild
and a union banner each.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadFortressFlagRoster } from "../../build/char/fortressFlagRoster.mjs";

test("the shipped table places twelve Jangan crest banners, six guild and six union", () => {
	const roster = loadFortressFlagRoster();
	assert.deepEqual( roster.map( row => row.bsrPath ), [ "res/artifact/guild/flag/fortress_flag.bsr" ] );
	const placements = roster[0].fields.placements;
	assert.equal( placements.length, 12 );
	assert.ok( placements.every( row => row.fortress === "FORTRESS_JANGAN" && row.type === 0 ) );
	assert.equal( placements.filter( row => row.union === 1 ).length, 6 );
	assert.equal( placements.filter( row => row.union === 0 ).length, 6 );
});

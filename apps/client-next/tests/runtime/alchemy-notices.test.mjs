/*
===========================================================================

alchemy-notices.test.mjs - refused alchemy answers name their reason

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";

const { alchemyNotice } = await import( "../../src/engine/foundation/gameplay/alchemy-notices.ts" );

/*
================
astral refusal
================
*/
test("a refused Astral stone shows the Astral rule (0xB651 [2, 0x24])", () => {
	assert.equal( alchemyNotice( 0xb651, Uint8Array.of( 2, 0x24 ) )?.key, "UIIT_MSG_STRGERR_ASTRAL" );
});

/*
================
elixir refusal
================
*/
test("a refused elixir reinforcement shows its category 0x12 reason", () => {
	assert.equal( alchemyNotice( 0xb373, Uint8Array.of( 2, 0x14 ) )?.key, "UIIT_MSG_REINFORCERR_INVALID_ITEM_SLOT" );
});

/*
================
compound refusal
================
*/
test("a refused stone compound shows its category 0x17 reason (0xB16F [2, 9])", () => {
	assert.equal( alchemyNotice( 0xb16f, Uint8Array.of( 2, 9 ) )?.key, "UIIT_MSG_ENCHANT_FAILED" );
});

/*
================
batch compound refusal
================
*/
test("a refused batch compound step shows the same category 0x17 reason (0x3359 [2, 6])", () => {
	// v1.150 registers 0x3359 on 0xB16F's handler (74FF50), refusal arm included.
	const batch = alchemyNotice( 0x3359, Uint8Array.of( 2, 6 ) );
	assert.ok( batch, "a refused batch step must raise a notice" );
	assert.deepEqual( batch, alchemyNotice( 0xb16f, Uint8Array.of( 2, 6 ) ) );
	assert.equal( alchemyNotice( 0x3359, Uint8Array.of( 1, 0 ) ), null );
});

/*
================
dissolve refusal
================
*/
test("a refused dissolve shows its category 0x17 reason (0xB549 [2, 8])", () => {
	assert.equal( alchemyNotice( 0xb549, Uint8Array.of( 2, 8 ) )?.key, "UIIT_MSG_ALCHEMY_NOT_ENOUGH_INVENTORY" );
});

/*
================
too few Rondos
================
*/
test("a refusal for too few Rondos names the Rondo ([2, 7])", () => {
	assert.equal( alchemyNotice( 0xb549, Uint8Array.of( 2, 7 ) )?.key, "UIIT_MSG_ENCHANTERR_RONDO2_INSUFFICIENCY" );
	for ( const opcode of [ 0xb16f, 0x3359 ] ) {
		assert.equal( alchemyNotice( opcode, Uint8Array.of( 2, 7 ) )?.key, "UIIT_MSG_ENCHANTERR_RONDO1_INSUFFICIENCY" );
	}
	// The elixir answer's code 7 is another refusal.
	assert.notEqual( alchemyNotice( 0xb373, Uint8Array.of( 2, 7 ) )?.key, "UIIT_MSG_ENCHANTERR_RONDO2_INSUFFICIENCY" );
});

/*
================
silent answers
================
*/
test("a failed magic roll, a success and other frames show no notice", () => {
	assert.equal( alchemyNotice( 0xb651, Uint8Array.of( 2, 0x23 ) ), null );
	assert.equal( alchemyNotice( 0xb651, Uint8Array.of( 1, 1, 13 ) ), null );
	assert.equal( alchemyNotice( 0xb06d, Uint8Array.of( 2, 0x24 ) ), null );
	assert.equal( alchemyNotice( 0xb16f, Uint8Array.of( 1, 1 ) ), null );
	assert.equal( alchemyNotice( 0xb16f, Uint8Array.of( 1, 0, 5, 0, 0, 0 ) ), null );
	assert.equal( alchemyNotice( 0xb549, Uint8Array.of( 1 ) ), null );
	assert.equal( alchemyNotice( 0xb16f, Uint8Array.of( 2, 0x40 ) ), null );
});

/*
================
full item refusal
================
*/
test("a stone refused on an item full of magic options says so (0xB651 [2, 2])", () => {
	// Silent in the original client: the stone looked dead (owner 2026-11-21).
	assert.equal( alchemyNotice( 0xb651, Uint8Array.of( 2, 2 ) )?.key, "UIIT_MSG_AVATAR_MAGICOPTION_ADD_ERORR" );
	// The elixir answer's code 2 keeps its own (silent) category 0x12 row.
	assert.equal( alchemyNotice( 0xb373, Uint8Array.of( 2, 2 ) ), null );
});

/*
===========================================================================

gear-exchange-copy.test.mjs - tests for gear-exchange-copy.ts

The server's gear exchange sends keys (server
action/gearexchange.go); the talk window words them. Loads the TypeScript
sources through the shared native loader.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { gearExchangeCopy } = await import( "../../src/engine/foundation/ui/gear-exchange-copy.ts" );
const { npcDialogueCaption } = await import( "../../src/engine/foundation/ui/npc-talk.ts" );

const KEY = "UIIT_PORT_GEAR_EXCHANGE:";
const NAMES = { SN_LIGHT: "Dragon Armor", SN_PROTECTOR: "Lion Protector", PARAM_RARE_SECOND: "Seal of Moon" };
const copy = symbol => NAMES[symbol] ?? symbol;
const FACTS = "|34|5|40000000|SN_LIGHT|PARAM_RARE_SECOND|SN_PROTECTOR";

test("a piece row names the piece, its plus, seal, fee and place in the bag", () => {
	assert.equal(
		npcDialogueCaption( KEY + "PIECE" + FACTS, copy ),
		"Dragon Armor (+5), Seal of Moon - 40,000,000 gold (page 2, slot 2)"
	);
});

test("a piece without plus names none", () => {
	const line = npcDialogueCaption( KEY + "PIECE|32|0|5000|SN_LIGHT|PARAM_RARE_SECOND|SN_PROTECTOR", copy );
	assert.equal( line, "Dragon Armor, Seal of Moon - 5,000 gold (page 1, slot 32)" );
});

test("a piece without a seal names none", () => {
	const line = npcDialogueCaption( KEY + "PIECE|1|3|5000|SN_LIGHT||SN_PROTECTOR", copy );
	assert.equal( line, "Dragon Armor (+3) - 5,000 gold (page 1, slot 1)" );
});

test("the question names both pieces and the fee", () => {
	const ask = gearExchangeCopy( KEY + "ASK" + FACTS, copy );
	for ( const part of [ "Dragon Armor (+5)", "Lion Protector (+5)", "40,000,000 gold", "cannot be undone" ] ) {
		assert.ok( ask !== null && ask.includes( part ), part );
	}
});

test("every fixed line has its own text", () => {
	const lines = [ "ROW", "CHOOSE", "LEAVE", "NOTHING", "NOGOLD", "BUSY", "CHANGED", "DONE" ]
		.map( line => npcDialogueCaption( KEY + line, copy ) );
	assert.ok( lines.every( line => line && !line.includes( KEY ) ) );
	assert.equal( new Set( lines ).size, lines.length );
});

test("a malformed exchange key shows as it came, and other symbols fall through", () => {
	for ( const symbol of [ KEY + "PIECE|1|2", KEY + "OTHER" + FACTS, KEY + "toString" ] ) {
		assert.equal( gearExchangeCopy( symbol, copy ), symbol );
	}
	assert.equal( gearExchangeCopy( "SN_LIGHT", copy ), null );
	assert.equal( npcDialogueCaption( "SN_LIGHT", copy ), "Dragon Armor" );
});

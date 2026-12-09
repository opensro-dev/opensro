/*
===========================================================================

trade-chat-command.test.mjs - /Exchange, /Stall, /Acquire, /Fight and the
lines around them

Pins what 6AD990 makes of each command, the trade request's line (6FE9F1)
and the camera view line (680840).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";

const { tradeChatCommand, tradeChatOrder } = await import(
	"../../src/engine/foundation/gameplay/trade-chat-command.ts"
);
const { exchangeAskingNotice } = await import( "../../src/engine/foundation/gameplay/exchange.ts" );
const { sightLineKey } = await import( "../../src/engine/foundation/rendering/camera-options.ts" );

const TEXT = {
	UIIT_STT_CHAT_COMMAND_TRADE: "/Exchange",
	UIIT_STT_CHAT_COMMAND_STREETSTORE: "/Stall",
	UIIT_STT_CHAT_COMMAND_FINDUSER: "/Acquire",
	UIIT_STT_CHAT_COMMAND_PVP_PROPOSAL: "/Fight"
};
const copy = key => TEXT[key] ?? key;

test("/Exchange name asks that player, by the name as typed", () => {
	const command = tradeChatCommand( "/exchange Merchant_1", copy );
	assert.deepEqual( command, { kind: "exchange", name: "Merchant_1" } );
	assert.deepEqual( tradeChatOrder( command ), { kind: "exchange-request-named", name: "Merchant_1" } );
});

test("/Exchange without a name is swallowed and sends nothing", () => {
	const command = tradeChatCommand( "/Exchange", copy );
	assert.deepEqual( command, { kind: "reserved" } );
	assert.equal( tradeChatOrder( command ), null );
});

test("/Stall opens the stall through action 1009", () => {
	const command = defined( tradeChatCommand( "/Stall", copy ), "stall command" );
	assert.deepEqual( tradeChatOrder( command ), { kind: "action-command", id: 1009 } );
});

test("/Acquire and /Fight are swallowed", () => {
	for ( const line of [ "/Acquire", "/Fight someone" ] ) {
		const command = tradeChatCommand( line, copy );
		assert.deepEqual( command, { kind: "reserved" } );
		assert.equal( tradeChatOrder( command ), null );
	}
});

test("other lines are not these commands", () => {
	for ( const line of [ "hello", "/Invite to party Bob", "/Exchanges", "" ] ) {
		assert.equal( tradeChatCommand( line, copy ), null );
	}
});

test("the trade request line names the asked player as a type-5 line", () => {
	assert.deepEqual( exchangeAskingNotice( "Bob" ), {
		key: "UIIT_MSG_DEAL_ASKING",
		value: 0,
		arguments: [ "Bob" ],
		nativeType: 5
	} );
});

test("each view mode has its own changed-view line", () => {
	/** @type {(0 | 1 | 2)[]} */
	const modes = [ 0, 1, 2 ];
	assert.deepEqual( modes.map( mode => sightLineKey( mode ) ), [
		"UIIT_STT_CHANGED_SIGHT_FREE_DESC",
		"UIIT_STT_CHANGED_SIGHT_THIRD_PERSON_DESC",
		"UIIT_STT_CHANGED_SIGHT_QUARTER_VIEW_DESC"
	] );
});

test("the world core asks nobody when the named player is not in view", async () => {
	const { createWorldCore } = await import( "../../src/engine/runtime/simulation/worker/session/world/core.ts" );
	const sent = [], core = createWorldCore( frame => sent.push( frame ) );
	core.bootstrap( {
		protocolVersion: 3,
		nativeResult: 1,
		refObjSnapshot: [],
		refItemSnapshot: [],
		localPlayerEntry: { modelRef: 1907, startProfile: { regionId: 257, x: 0, y: 0, z: 0, angle: 0 } }
	} );
	core.receive( { opcode: 0x32a6, payload: Uint8Array.of( 1, 0, 0, 0, 0, 0, 0, 0 ) }, 0 );
	sent.length = 0;
	core.command( { kind: "exchange-request-named", name: "Nobody" }, 0 );
	assert.deepEqual( sent, [] );
	core.dispose();
});

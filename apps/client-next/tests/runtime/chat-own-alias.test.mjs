/*
===========================================================================

chat-own-alias.test.mjs - a suited player's own lines wear the job alias

Every member's copy of a suited author's line names the job alias (the
server stamps the display name on each channel), so the author's own
receipt echo must name it too. #6444: party chat showed the real name.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createChat } = await import( "../../src/engine/runtime/simulation/worker/session/world/gameplay/chat/chat.ts" );

const PARTY_CHANNEL = 4;
const CHAT_ACK_OPCODE = 0xb367;
// The trader suit's type word and the job suit slot (beta-global-chat.test.mjs).
const TRADER_SUIT_FLAGS = 0xbac;
const JOB_SUIT_SLOT = 8;

/*
================
suitedChat
================
*/
function suitedChat() {
	const chat = createChat( () => {} );
	chat.bootstrap( {
		character: { name: "Local" },
		localPlayerEntry: { jobAlias: "TraderJo" },
		equipItems: [],
		refItemSnapshot: []
	} );
	return chat;
}

/*
================
sendParty

One party line through the native receipt.
================
*/
function sendParty( chat, text ) {
	chat.request( PARTY_CHANNEL, text, "", 0 );
	chat.receive( { opcode: CHAT_ACK_OPCODE, payload: Uint8Array.of( 1, PARTY_CHANNEL, 255 ) }, 1 );
	return chat.state().lines.at( -1 );
}

test("a suited author's own party line names the job alias", () => {
	const chat = suitedChat();
	assert.equal( sendParty( chat, "unsuited" )?.name, "Local" );
	chat.equipment( [ { slot: JOB_SUIT_SLOT, typeFlags: TRADER_SUIT_FLAGS } ] );
	assert.equal( sendParty( chat, "suited" )?.name, "TraderJo" );
	chat.equipment( [] );
	assert.equal( sendParty( chat, "suit off" )?.name, "Local" );
});

test("the display name party matching reads follows the suit", () => {
	const chat = suitedChat();
	assert.equal( chat.displayName(), "Local" );
	chat.equipment( [ { slot: JOB_SUIT_SLOT, typeFlags: TRADER_SUIT_FLAGS } ] );
	assert.equal( chat.displayName(), "TraderJo" );
});

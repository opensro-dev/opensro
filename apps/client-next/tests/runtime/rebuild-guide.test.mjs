/*
===========================================================================

rebuild-guide.test.mjs - private, explicit confirmation of refunded SP

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { serverNotification, GUIDE_NOTICE_CHANNEL, STATUS_NOTICE_CHANNEL } = await import(
	"../../src/engine/foundation/gameplay/system-notices.ts"
);
const { CHAT_BROADCAST_OPCODE } = await import( "../../src/engine/contracts/opcodes.ts" );
const COMMAND = "/rebuild confirm";
const GUIDE = "SP locked. Stop auto-training first. Type " + COMMAND + " in All chat to unlock.";
const SERVER = new URL( "../../../server/internal/game/item/wire/rebuild.go", import.meta.url );

/*
================
notice
================
*/
function notice( channel, message ) {
	const payload = Buffer.concat( [
		Buffer.from( [ channel, message.length, 0 ] ),
		Buffer.from( message, "utf16le" )
	] );
	return serverNotification( CHAT_BROADCAST_OPCODE, payload );
}

test("only the exact private guide offers the fixed command and Later sends nothing", () => {
	const server = readFileSync( SERVER, "utf8" );
	assert.ok( server.includes( '"' + COMMAND + '"' ) );
	assert.ok( server.includes( '"' + GUIDE.replace( COMMAND, '" + RebuildCommand + "' ) + '"' ) );
	const prompt = notice( GUIDE_NOTICE_CHANNEL, GUIDE );
	assert.ok( prompt?.dialog?.answers );
	assert.equal( prompt.text, GUIDE );
	assert.equal( prompt.dialog.answers.confirmChat, COMMAND );
	assert.ok( prompt.dialog.answers.cancelLabel );
	assert.equal( prompt.dialog.answers.cancelChat, undefined );
	assert.equal( notice( STATUS_NOTICE_CHANNEL, GUIDE )?.dialog, undefined );
	assert.equal( notice( GUIDE_NOTICE_CHANNEL, GUIDE + "!" )?.dialog, undefined );
	assert.equal( notice( GUIDE_NOTICE_CHANNEL, "Mastery reset" )?.dialog, undefined );
});

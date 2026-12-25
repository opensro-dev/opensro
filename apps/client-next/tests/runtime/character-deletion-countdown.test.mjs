/*
===========================================================================

character-deletion-countdown.test.mjs - the select screen counts down the server's window

The countdown spans the reservation to the server's deleteMaturesAt (the
shard's SRO_QUICK_CHARACTER_DELETE day, or the native seven days), and an
older server that names no maturity keeps the native seven days.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { deletionWarning, deletionWindowMs } = await import( "../../src/engine/runtime/ui/title/deletion-window.ts" );

const { dialogText } = await import( "../../src/engine/runtime/ui/title/draw/dock-dialog.ts" );
const { createCharacterDialog } = await import( "../../src/engine/runtime/frontend/dialog/dialog.ts" );

const DAY_MS = 24 * 3600000;

test("the countdown spans the server's deletion window", () => {
	const reserved = Date.parse( "2026-11-27T10:00:00Z" );
	assert.equal( deletionWindowMs( reserved, Date.parse( "2026-11-28T10:00:00Z" ) ), DAY_MS );
	assert.equal( deletionWindowMs( reserved, reserved + 7 * DAY_MS ), 7 * DAY_MS );
});

test("no maturity from the server keeps the native seven days", () => {
	const reserved = Date.parse( "2026-11-27T10:00:00Z" );
	assert.equal( deletionWindowMs( reserved, Number.NaN ), 7 * DAY_MS );
	assert.equal(
		deletionWindowMs( reserved, reserved ),
		7 * DAY_MS,
		"a maturity at or before the reservation is ignored"
	);
});

test("the delete warning names a shard's own wait and keeps the shipped text for seven days", () => {
	assert.match( deletionWarning( 24 ) ?? "", /restore it for 24 hours\./ );
	assert.equal( deletionWarning( 7 * 24 ), undefined );
	assert.equal( deletionWarning( undefined ), undefined, "an older server names no wait" );
});

test("the popup shows the wait its character's row named, and restoring keeps the shipped text", () => {
	const text = { UIO_STT_CHAR_DEL_CONFIRM: "7 days", UIO_STT_CHAR_RECOVERY_CONFIRM: "Restore?" };
	const frame = /** @type {any} */ ({ data: { text } }), info = /** @type {any} */ ({ name: "GDR_TB_INFO" });
	/** @param {object} row */
	const question = row => {
		const dialog = createCharacterDialog( () => {} );
		dialog.open( /** @type {any} */ ({ id: 1, name: "Scratch", deletePending: false, ...row }) );
		const state = dialog.snapshot();
		assert.ok( state );
		return dialogText( frame, info, state );
	};
	assert.match( question( { deletionWindowHours: 24 } ), /24 hours/ );
	assert.equal( question( { deletionWindowHours: 7 * 24 } ), "7 days" );
	assert.equal( question( {} ), "7 days" );
	assert.equal( question( { deletePending: true, deletionWindowHours: 24 } ), "Restore?" );
});

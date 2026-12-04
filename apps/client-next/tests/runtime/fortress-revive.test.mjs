/*
===========================================================================

fortress-revive.test.mjs - a fortress war death's rebirth box and revive count

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { fortressBootstrap } = await import( "../../src/engine/foundation/gameplay/fortress.ts" );
const { fortressReviveLines, fortressReviveNotice } = await import(
	"../../src/engine/foundation/ui/fortress-revive.ts"
);
const { rebirthDialog } = await import( "../../src/engine/foundation/ui/rebirth-dialog.ts" );
const { createNoticeBanner } = await import( "../../src/engine/runtime/ui/hud/unique-banner.ts" );

const HOLDER = { id: 11, name: "Holder" }, ALLY = { id: 12, name: "Ally" }, ATTACKER = { id: 13, name: "Raider" };

/*
================
war

Jangan's fortress world with its war flag set (or not) and the holder and
its ally registered in the war.
================
*/
function war( flags = 1 ) {
	return {
		...fortressBootstrap( {} ),
		worldId: 7,
		worlds: [ { id: 7, code: "FORTRESS_JANGAN" } ],
		fortresses: [ { id: 1, code: "FORTRESS_JANGAN" } ],
		wars: [ { id: 1, name: HOLDER.name, flags } ],
		registered: [ HOLDER.id, ALLY.id ]
	};
}

/*
================
copy
================
*/
function copy( key ) {
	return key === "UIIT_MSG_FORT_REVIVE_COUNT" ? "%d seconds till resurrection" : key;
}

test("a siege death's rebirth box reads the fortress revive texts by side", () => {
	const penalty = [ "UIIT_MSG_FORT_REVIVE_PENALTY_TEXT_01", "UIIT_MSG_FORT_REVIVE_PENALTY_TEXT_02" ];
	assert.deepEqual( fortressReviveLines( war(), HOLDER ), [ "UIIT_MSG_FORT_REVIVE_TEXT_03", ...penalty ] );
	assert.deepEqual( fortressReviveLines( war(), ALLY ), [ "UIIT_MSG_FORT_REVIVE_TEXT_04", ...penalty ] );
	const attacker = [ "UIIT_MSG_FORT_REVIVE_TEXT_01", "UIIT_MSG_FORT_REVIVE_TEXT_02", ...penalty ];
	assert.deepEqual( fortressReviveLines( war(), ATTACKER ), attacker );
	assert.deepEqual( fortressReviveLines( war(), undefined ), attacker );
	assert.equal( fortressReviveLines( war( 0 ), HOLDER ), undefined );
	assert.equal( fortressReviveLines( { ...war(), worldId: 1 }, HOLDER ), undefined );
});

test("a siege death shows the revive count from 15 in the notice window", () => {
	assert.equal( fortressReviveNotice( war( 0 ) ), undefined );
	assert.equal( fortressReviveNotice( undefined ), undefined );
	const notice = fortressReviveNotice( war() ), banner = createNoticeBanner( "notificationBanner" );
	assert.ok( notice?.notificationBanner );
	banner.show( notice );
	assert.equal( banner.step( [], 1000, true, copy ), true );
	assert.equal( banner.value( copy ), "15 seconds till resurrection" );
	assert.ok( banner.alpha() > 0 );
});

test("the war's rebirth box is 0x20 taller with four lines and lower buttons", () => {
	const plain = rebirthDialog( 1280, 720, [ 100, 100 ] ), siege = rebirthDialog( 1280, 720, [ 100, 100 ], true );
	assert.equal( plain.frame[3], 210 );
	assert.equal( siege.frame[3], 242 );
	assert.deepEqual( siege.lines.map( r => r[1] - siege.frame[1] ), [ 134, 150, 166, 182 ] );
	assert.equal( plain.point[1] - plain.frame[1], 168 );
	assert.equal( siege.point[1] - siege.frame[1], 200 );
	assert.equal( siege.alternate[1], siege.point[1] );
});

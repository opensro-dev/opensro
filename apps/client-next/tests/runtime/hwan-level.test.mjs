/*
===========================================================================

hwan-level.test.mjs - the Blue Berserk level frame (port-only 0x3FCB)

The worker decodes the frame whole or not at all, keeps the latest level per
object, and drops an object told level 0.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createHwanLevel, OP_HWAN_LEVEL, HWAN_LEVEL_MAX } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/hwan-level/hwan-level.ts"
);

function levelFrame( gid, level ) {
	const payload = new Uint8Array( 5 );
	new DataView( payload.buffer ).setUint32( 0, gid, true );
	payload[4] = level;
	return { opcode: OP_HWAN_LEVEL, payload };
}

test("the level frame is 0x3FCB, five bytes: object id then level", () => {
	assert.equal( OP_HWAN_LEVEL, 0x3fcb );
	const owner = createHwanLevel();
	assert.equal( owner.receive( { opcode: 0x3fba, payload: new Uint8Array( 5 ) } ), false );
	assert.equal( owner.receive( levelFrame( 0x01020304, 3 ) ), true );
	assert.equal( owner.levelOf( 0x01020304 ), 3 );
	assert.equal( owner.levelOf( 7 ), 0 );
});

test("a later frame replaces the level, and level 0 forgets the object", () => {
	const owner = createHwanLevel();
	owner.receive( levelFrame( 9, 1 ) );
	owner.receive( levelFrame( 9, 4 ) );
	assert.equal( owner.levelOf( 9 ), 4 );
	owner.receive( levelFrame( 9, 0 ) );
	assert.equal( owner.levelOf( 9 ), 0 );
	owner.receive( levelFrame( 9, HWAN_LEVEL_MAX ) );
	owner.clear();
	assert.equal( owner.levelOf( 9 ), 0 );
});

test("a malformed level frame is a protocol error", () => {
	const owner = createHwanLevel();
	assert.throws( () => owner.receive( { opcode: OP_HWAN_LEVEL, payload: new Uint8Array( 4 ) } ), /length/ );
	assert.throws( () => owner.receive( levelFrame( 1, HWAN_LEVEL_MAX + 1 ) ), /level/ );
});

const { hwanSkin } = await import( "../../src/engine/foundation/gameplay/hwan-skin.ts" );

test("a Blue Berserk names the blue twin of every gauge picture, and nothing else", () => {
	const root = "/assets/images/Media_extracted/interface/playerminiinfo/";
	for (
		const name of [
			"pmi_jahwan",
			"pmi_jahwan_burn",
			"pmi_jahwan_face",
			"pmi_jahwan_glow",
			"pmi_jahwan_button_focus"
		]
	) {
		const blue = hwanSkin( root + name + ".png", 2 );
		assert.equal( blue, root + name.replace( "pmi_jahwan", "pmi_jahwan_02" ) + ".png" );
		assert.equal( hwanSkin( blue, 2 ), blue, "already blue" );
		assert.equal( hwanSkin( root + name + ".png", 0 ), root + name + ".png" );
		assert.equal( hwanSkin( root + name + ".png", undefined ), root + name + ".png" );
	}
	assert.equal(
		hwanSkin( "/assets/images/Media_extracted/interface/playerminiinfo/pmi_hp.texture", 3 ),
		"/assets/images/Media_extracted/interface/playerminiinfo/pmi_hp.texture"
	);
});

test("the level frame does not share an opcode with another port frame", async () => {
	const { OP_CARAVAN_STARS } = await import(
		"../../src/engine/runtime/simulation/worker/session/world/gameplay/caravan-stars/caravan-stars.ts"
	);
	assert.notEqual( OP_HWAN_LEVEL, OP_CARAVAN_STARS );
});

test("the title symbol follows the level and the race, and is empty below level 1", async () => {
	const { hwanTitleKey } = await import( "../../src/engine/foundation/gameplay/hwan-skin.ts" );
	assert.equal( hwanTitleKey( 1, 1 ), "UIO_SECOND_HWAN_EU_NAME_LEVEL_1" );
	assert.equal( hwanTitleKey( 6, 0 ), "UIO_SECOND_HWAN_CH_NAME_LEVEL_6" );
	assert.equal( hwanTitleKey( 0, 1 ), "" );
	assert.equal( hwanTitleKey( undefined, 0 ), "" );
});

test("the roster keeps every player's level and drops one told as 0", () => {
	const levels = createHwanLevel();
	levels.receive( levelFrame( 7, 3 ) );
	levels.receive( levelFrame( 9, 1 ) );
	assert.deepEqual( levels.all(), { 7: 3, 9: 1 } );
	levels.receive( levelFrame( 7, 0 ) );
	assert.deepEqual( levels.all(), { 9: 1 } );
	levels.clear();
	assert.deepEqual( levels.all(), {} );
});

const { overheadLayout, titledNameRow, TITLE_NAME_GAP, HWAN_TITLE_COLOR, withoutBoardPass } = await import(
	"../../src/engine/foundation/ui/overhead-layout.ts"
);
const { defaultGameOptions } = await import( "../../src/engine/foundation/gameplay/game-options.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );

const titleCopy = key => ({
	UIO_SECOND_HWAN_CH_NAME_LEVEL_6: "General Lord",
	UIO_SECOND_HWAN_EU_NAME_LEVEL_1: "Knight"
}[key] ?? key);
const selfEntity = {
	gid: 1,
	refObjId: 1907,
	kind: "local-player",
	name: "Me",
	heading: 0,
	regionId: 257,
	x: 0,
	y: 0,
	z: 0,
	countryByte9c: 0
};
const euPlayer = { ...selfEntity, gid: 5, kind: "player", name: "Hero", countryByte9c: 1 };

/*
================
hwanLayoutFor

The overhead layout for one entity under a roster, with the text
catalog standing in for the two title words these tests resolve.
================
*/
function hwanLayoutFor( entity, hwanLevels ) {
	const game = { localGid: 1, social: emptySocial( "Me" ), vitals: [], hwanLevels };
	return overheadLayout( entity, selfEntity, /** @type {any} */ (game), defaultGameOptions(), titleCopy );
}

test("the name board carries the roster level's title word, per race", () => {
	const knight = hwanLayoutFor( euPlayer, { 5: 1 } );
	assert.equal( knight.hwanText, "Knight" );
	assert.deepEqual( knight.hwanColor, HWAN_TITLE_COLOR );
	// The local player's own title shows too, from its own roster entry.
	assert.equal( hwanLayoutFor( selfEntity, { 1: 6 } ).hwanText, "General Lord" );
	// No level told, no title: an untold player and a monster alike.
	assert.equal( hwanLayoutFor( euPlayer, {} ).hwanText, "" );
	assert.equal( hwanLayoutFor( euPlayer, { 5: 0 } ).hwanText, "" );
	assert.equal( hwanLayoutFor( { ...euPlayer, kind: "monster" }, { 5: 3 } ).hwanText, "" );
	// The /id-off pass hides it with the rest of the name board.
	assert.equal( withoutBoardPass( knight ).hwanText, "" );
});

test("a titled name line centres every title and the name as one board", () => {
	// Contributor 60, tier 40, Hwan 30, name 100: the board's lead is
	// the three titles with a gap between each pair, and the Hwan title
	// ends one gap before the name.
	const lead = 60 + TITLE_NAME_GAP + 40 + TITLE_NAME_GAP + 30;
	const row = titledNameRow( lead, 100 );
	assert.equal( row.total, lead + TITLE_NAME_GAP + 100 );
	assert.equal( row.nameLeft, row.left + lead + TITLE_NAME_GAP );
	assert.ok( row.left < row.nameLeft );
	// No title at all: the name alone, centred exactly as before.
	assert.deepEqual( titledNameRow( 0, 40 ), { left: -20, nameLeft: -20, total: 40 } );
});

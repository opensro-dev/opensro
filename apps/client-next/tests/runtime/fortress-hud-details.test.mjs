/*
===========================================================================

fortress-hud-details.test.mjs - the fortress war's HUD and tooltip details

The war schedule notices on the banner and in chat (76C870 subtypes 1-6
and 9), the zone hit points a repair (0xB1E1 0x0C) and a demolition (0x17)
leave (754A40), the "Return to fortress" action's cooldown line (558A90),
and the fortress items' use restriction rows (568500, 569945).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { fortressNotice } = await import( "../../src/engine/foundation/gameplay/system-notices.ts" );
const fortress = await import( "../../src/engine/foundation/gameplay/fortress.ts" );
const { actionTooltipKey, fortressPortalTooltipLine } = await import(
	"../../src/engine/foundation/ui/tooltip-target.ts"
);
const { itemTooltipFortress, fortressItemViewer } = await import(
	"../../src/engine/foundation/ui/item-tooltip-fortress.ts"
);
const { itemTooltip } = await import( "../../src/engine/foundation/ui/item-tooltip.ts" );
const { createNoticeBanner } = await import( "../../src/engine/runtime/ui/hud/unique-banner.ts" );
const { createHudMessages } = await import( "../../src/engine/runtime/ui/hud/messages.ts" );

const JANGAN = 1;
const RED = 0xffff4a4a;
const WHITE = 0xffffffff;
// TypeID 3/3/3/6, a fortress tablet; 3/1/6/16, a siege weapon.
const TABLET_TYPE = 0x6c | 3 << 7 | 6 << 11;
const SIEGE_WEAPON_TYPE = 0x2c | 6 << 7 | 16 << 11;

/*
================
baseState

Jangan's fortress world with one zone (91) standing at 600 HP.
================
*/
function baseState() {
	return {
		...fortress.fortressBootstrap( {
			gameWorldData: [ { gameWorldId: 7, warName: "FORTRESS_JANGAN" } ],
			siegeFortressData: [ { fortressId: JANGAN, codeName: "FORTRESS_JANGAN" } ]
		} ),
		worldId: 7,
		zones: [ { zone: 91, ref: 11, hp: 600, state: 0, guild: "", minutes: 0 } ]
	};
}

/*
================
item

An inventory item of the given type word with these ref fields.
================
*/
function item( typeFlags, fields ) {
	return /** @type {any} */ ({ name: "Item", typeFlags, plus: 0, magic: [], quantity: 1, tooltip: { fields } });
}

/*
================
copy

Text lookup that returns the symbol, so rows read as their keys.
================
*/
const copy = /** @param {string} key */ key => key;

test("a war schedule notice raises the top banner and keeps its chat line", () => {
	const notice = { ...defined( fortressNotice( 0x3887, Uint8Array.of( 2 ) ) ), sequence: 1 };
	const banner = createNoticeBanner();
	assert.equal( banner.step( [ notice ], 0, true, copy ), true );
	assert.equal( banner.value( copy ), "UIIT_MSG_FORT_WAR_BEGIN" );
	const chat = createHudMessages( () => 0 ).step( 0, [], 1, 0, [ notice ], copy, false );
	assert.deepEqual( chat.map( row => row.value ), [ "UIIT_MSG_FORT_WAR_BEGIN" ] );
	for ( const subtype of [ 1, 2, 3, 4, 5, 6, 9 ] ) {
		assert.equal( fortressNotice( 0x3887, Uint8Array.of( subtype ) )?.banner, true, "subtype " + subtype );
	}
});

test("a repair reply writes the zone's new HP and a demolition zeroes it, keeping the record", () => {
	// 0xB1E1 0x0C: action, result 1, fortress, zone 91, hp 750.
	const repair = Uint8Array.of( 0x0c, 1, JANGAN, 0, 0, 0, 91, 0, 0, 0, 0xee, 2, 0, 0 );
	let state = defined( fortress.fortressPacket( baseState(), { opcode: 0xb1e1, payload: repair } ) );
	assert.deepEqual( defined( state.zones ).map( r => [ r.zone, r.ref, r.hp ] ), [ [ 91, 11, 750 ] ] );
	// 0xB1E1 0x17: action, result 1, zone 91.
	const demolish = Uint8Array.of( 0x17, 1, 91, 0, 0, 0 );
	state = defined( fortress.fortressPacket( state, { opcode: 0xb1e1, payload: demolish } ) );
	assert.deepEqual( defined( state.zones ).map( r => [ r.zone, r.ref, r.hp ] ), [ [ 91, 11, 0 ] ] );
	// A zone with no record stays unrecorded.
	const elsewhere = Uint8Array.of( 0x17, 1, 85, 0, 0, 0 );
	state = defined( fortress.fortressPacket( state, { opcode: 0xb1e1, payload: elsewhere } ) );
	assert.deepEqual( defined( state.zones ).map( r => r.zone ), [ 91 ] );
});

test("the return-to-fortress action shows its name and the portal's remaining time", () => {
	const actions = /** @type {any} */ ([ { id: 1015, name: "UIIT_CTL_FORTRESS_RETURN" } ]),
		game = /** @type {any} */ ({
			quickSlots: [ { slot: 3, kind: 0x4a, payload: 1015 } ],
			fortressPortalUntilMs: 10_000 + 125_000
		});
	assert.equal( actionTooltipKey( "action:1015", game, actions, 0 ), "UIIT_CTL_FORTRESS_RETURN" );
	const text = key =>
		({
			UIIT_STT_ITEM_FORMAT_COOLTIME: "Reuse time",
			UIIT_STT_FORT_PORTALACTION_REMAINTIME: "%d minute %d second"
		})[key];
	assert.equal( fortressPortalTooltipLine( "action:1015", game, 10_000, text ), "Reuse time: 2 minute 5 second" );
	assert.equal( fortressPortalTooltipLine( "hotbar:3", game, 134_500, text ), "Reuse time: 0 minute 1 second" );
	assert.equal( fortressPortalTooltipLine( "action:1015", game, 135_000, text ), undefined, "no cooldown" );
	assert.equal( fortressPortalTooltipLine( "action:4000", game, 10_000, text ), undefined );
});

test("a tablet's tooltip lists who, where and when it may be used", () => {
	// Native Param5 1 (commander), Param2 1 (inside), Param3 1 (in the war).
	const tablet = item( TABLET_TYPE, { itemParam2_2a0: 1, itemParam3_2a4: 1, itemParam5_2ac: 1 } );
	const commander = { role: 1, inFortress: true, guildWar: true };
	const rows = itemTooltipFortress( tablet, copy, commander );
	assert.deepEqual( rows.map( r => [ r.value, r.color ] ), [
		[ " ", 0 ],
		[ "UIIT_STT_ITEM_FORMAT_FORT_USEGRADE: UIIT_STT_FORT_GUILD_COMMANDER", WHITE ],
		[ "UIIT_STT_ITEM_FORMAT_FORT_USESPOT: UIIT_STT_FORT_ITEMUSE_CONDITION_PLACE_FORTIN", WHITE ],
		[ "UIIT_STT_ITEM_FORMAT_FORT_USETIME: UIIT_STT_FORT_ITEMUSE_CONDITION_TIME_FORTPERIOD", WHITE ]
	] );
	const outsider = itemTooltipFortress( tablet, copy, { role: 4, inFortress: false, guildWar: false } );
	assert.deepEqual( outsider.slice( 1 ).map( r => r.color ), [ RED, RED, RED ] );
	assert.ok(
		itemTooltip( tablet, { masteries: [] }, copy, { fortress: commander } ).some( r =>
			r.value === "UIIT_STT_ITEM_FORMAT_FORT_USEGRADE: UIIT_STT_FORT_GUILD_COMMANDER"
		),
		"the item tooltip carries the block"
	);
});

test("a siege weapon lists only its roles; an empty mask reads all; other items have no block", () => {
	const hammer = item( SIEGE_WEAPON_TYPE, { itemParam2_2a0: 0, itemParam3_2a4: 0, itemParam5_2ac: 35 } );
	assert.deepEqual( itemTooltipFortress( hammer, copy, { role: 32, inFortress: true } ).map( r => r.value ), [
		" ",
		"UIIT_STT_ITEM_FORMAT_FORT_USEGRADE: UIIT_STT_FORT_GUILD_COMMANDER, UIIT_STT_FORT_GUILD_SUBCOMMANDER, UIIT_STT_FORT_GUILD_ENGINEER"
	] );
	const bomb = item( 0x6c | 6 << 7 | 2 << 11, { itemParam5_2ac: 0 } );
	const rows = itemTooltipFortress( bomb, copy, { role: 0, inFortress: false } );
	assert.equal( rows[1].value, "UIIT_STT_ITEM_FORMAT_FORT_USEGRADE: UIIT_CTL_PARTYMATCH_PSEARCH_OBJECTALL" );
	assert.equal( rows[1].color, WHITE, "any member meets an empty mask" );
	assert.equal( rows[2].value, "UIIT_STT_ITEM_FORMAT_FORT_USESPOT: UIIT_STT_QUEST_UNLIMITED" );
	assert.equal( itemTooltipFortress( bomb, copy, { inFortress: false } )[1].color, RED, "no guild, no use" );
	assert.deepEqual(
		itemTooltipFortress( item( 0x6c, {} ), copy, { inFortress: false } ),
		[]
	);
});

test("the viewer reads the guild role, the fortress world and the guild fortress's war flag", () => {
	const state = { ...baseState(), listId: JANGAN, wars: [ { id: JANGAN, name: "", flags: 1 } ] },
		social = /** @type {any} */ ({ localName: "Me", guild: { members: [ { name: "Me", role: 2 } ] } });
	assert.deepEqual( fortressItemViewer( state, social ), { role: 2, inFortress: true, guildWar: true } );
	assert.deepEqual( fortressItemViewer( { ...state, worldId: 0x10001 }, null ), { inFortress: false } );
});

/*
================
siege quest scroll lost
================
*/
test("a siege scroll without room in the bag says so", () => {
	assert.deepEqual( fortressNotice( 0x3887, Uint8Array.of( 0x18 ) ), {
		key: "UIIT_MSG_STRGERR_INVENTORY_FULL",
		value: 0
	} );
	assert.deepEqual( fortressNotice( 0x3887, Uint8Array.of( 0x18, 1 ) ), {
		key: "",
		text: "The siege reward was lost: your stall or exchange was open.",
		value: 0
	} );
	assert.equal( fortressNotice( 0x3887, Uint8Array.of( 0x18, 2 ) ), null );
	assert.equal( fortressNotice( 0x3888, Uint8Array.of( 0x18 ) ), null );
});

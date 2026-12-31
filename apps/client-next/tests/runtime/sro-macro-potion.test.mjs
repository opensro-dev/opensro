/*
===========================================================================

sro-macro-potion.test.mjs - the SRO Macro's character and pet auto-potion

Port-only, not native (#3907): the v1.696 auto-potion rows (character
00692e00..006930a0, pet 00691c70..00691b60), the executor's order and
500 ms re-arm (006931b0), binding a bag item to a row, and the worker
running one loop for SRO Macro or unified T with the server's Auto-Potion ON.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { macroAnswer, macroReplay } from "../helpers/sro-macro-frames.mjs";

const codec = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const loop = await import( "../../src/engine/foundation/gameplay/sro-macro-potion.ts" );
const { createSroMacroHud } = await import( "../../src/engine/runtime/ui/hud/sro-macro-hud.ts" );
const { macroPotionStock } = await import( "../../src/engine/runtime/ui/hud/sro-macro-window.ts" );
const { experimentalGameplay, experimentalOptions } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const {
	MACRO_ROW_HP,
	MACRO_ROW_MP,
	MACRO_ROW_CURE,
	MACRO_ROW_BUFF_ITEM,
	MACRO_ROW_PET_HP,
	MACRO_ROW_PET_HUNGER,
	MACRO_ROW_PET_CURE,
	MACRO_ROW_PET_RESURRECT,
	MACRO_ROW_PET_SUMMON
} = codec;

const POTION_REF = 7;
const OTHER_REF = 8;
// PackTypeFlags(3,3,1,tid4): HP=1 → 0x8ec, MP=2 → 0x10ec (ITEM_ETC_*_POTION_05).
const CONSUMABLE_TYPE = 0x8ec;
const MP_POTION_TYPE = 0x10ec;
const ITEM_USE_OPCODE = 0x75bd;
const ITEM_USE_RESULT_OPCODE = 0xb5bd;

/*
================
row

A potion block with one row set.
================
*/
/**
 * @param {number} index
 * @param {{ item: number, a: number, b: number }} slot
 * @param {readonly number[]} [potion]
 */
function row( index, slot, potion = codec.defaultMacroSettings().potion ) {
	return codec.withPotionSlot( potion, index, slot );
}

/*
================
facts
================
*/
/** @param {Partial<import("../../src/engine/foundation/gameplay/auto-potion.ts").AutoPotionFacts>} [over] */
function facts( over = {} ) {
	return { alive: true, hp: 100, mp: 100, maxHp: 100, maxMp: 100, abnormal: 0, ...over };
}

test("Vigor shares HP and MP readers but only accepts combined potions", () => {
	const vigor = { item: POTION_REF, on: true, hp: 45, mp: 30 };
	for ( const suffix of [ "POTION_01", "POTION_02", "POTION_03", "POTION_04", "POTION_05", "SPOTION_01" ] ) {
		assert.equal( loop.macroPotionAdmits( 9, 0x18ec, "ITEM_ETC_ALL_" + suffix ), true );
	}
	assert.equal( loop.macroPotionAdmits( 9, 0x18ec, "ITEM_QNO_RM_MEETROC_ECT_1_01" ), false );
	assert.equal( loop.macroPotionAdmits( 9, 0x18ec, "ITEM_ETC_E051003_GARLIC" ), false );
	assert.equal( loop.macroPotionAdmits( 9, MP_POTION_TYPE ), false );
	assert.equal( loop.macroPotionAdmits( 9, CONSUMABLE_TYPE ), false );
	assert.equal( loop.vigorWants( vigor, facts( { hp: 46, mp: 31 } ) ), false );
	assert.equal( loop.vigorWants( vigor, facts( { hp: 45 } ) ), true );
	assert.equal( loop.vigorWants( vigor, facts( { hp: 45, abnormal: 0x20 } ) ), false );
	assert.equal( loop.vigorWants( vigor, facts( { mp: 30, abnormal: 0x20 } ) ), true );
	assert.equal( loop.vigorWants( vigor, facts( { hp: 1, alive: false } ) ), false );
	assert.equal( loop.vigorWants( { ...vigor, on: false }, facts( { hp: 1 } ) ), false );
});

test("Vigor preferences survive JSON by character, stay dormant off and discard malformed rows", () => {
	const vigor = { item: POTION_REF, on: true, hp: 45, mp: 30 };
	const stored = { macroVigor: { Alice: vigor, Bob: { ...vigor, hp: -1 }, Eve: { ...vigor, on: 1 } } };
	const off = experimentalOptions( JSON.parse( JSON.stringify( stored ) ) );
	assert.deepEqual( off.macroVigor, { Alice: vigor } );
	assert.equal( experimentalGameplay( off ).macroVigor, undefined );
	const on = experimentalOptions( { ...off, macroPotionSliders: true } );
	assert.deepEqual( experimentalGameplay( on ).macroVigor, { Alice: vigor } );
});

test("T migrates old thresholds and gates both Vigor triggers independently", () => {
	const old = { item: POTION_REF, on: true, hp: 0, mp: 100 };
	const saved = experimentalOptions( { unifiedPotionRecovery: true, macroVigor: { Alice: old } } );
	assert.deepEqual( saved.macroVigor?.Alice, { ...old, hp: 1, mp: 99 } );
	for ( const on of [ true, false ] ) {
		for ( const mpOn of [ true, false ] ) {
			const v = { ...old, on, mpOn, hp: 42, mp: 47 };
			assert.equal( loop.vigorWants( v, facts( { hp: 42 } ) ), on );
			assert.equal( loop.vigorWants( v, facts( { mp: 47 } ) ), mpOn );
			assert.deepEqual(
				experimentalOptions( JSON.parse( JSON.stringify( { macroVigor: { Alice: v } } ) ) ).macroVigor?.Alice,
				v
			);
		}
	}
});
test("Vigor binds, clears and edits locally without touching a legacy byte", () => {
	const hud = createSroMacroHud();
	const live = { ...codec.defaultMacroSettings(), available: 7 };
	const saved = experimentalOptions( { macroPotionSliders: true } );
	const item = { typeFlags: 0x18ec, refObjId: POTION_REF, codename: "ITEM_ETC_ALL_SPOTION_01" };
	const id = "sro-macro:item:9";
	hud.click( "sro-macro:options:0", live );
	assert.equal( hud.bindItem( id, item ), false );
	hud.close();
	hud.click( "sro-macro:options:0", live, [], [], undefined, { saved, name: "Alice" } );
	assert.equal( hud.bindItem( id, item ), true );
	assert.equal( hud.bindItem( id, { ...item, typeFlags: MP_POTION_TYPE } ), false );
	assert.equal( hud.potionItemRef( id ), POTION_REF );
	assert.equal( hud.clearItem( id ), true );
	assert.equal( hud.potionItemRef( id ), 0 );
	hud.bindItem( id, item );
	hud.click( "sro-macro:check:9", live );
	hud.slidePotion( "sro-macro:slider:hp", 67 );
	hud.slidePotion( "sro-macro:slider:mp", 32 );
	hud.click( "sro-macro:percent:mp:-1", live );
	assert.deepEqual( hud.preferences( saved ), {
		macroVigor: { Alice: { item: POTION_REF, on: true, hp: 67, mp: 27 } }
	} );
	assert.deepEqual( hud.state().draft?.potion, live.potion );
	hud.click( "sro-macro:cancel", live );
	assert.deepEqual( hud.preferences( saved ), {} );
});

test("a gauge row is on by its second byte and a check-box row by its first", () => {
	const gauge = row( MACRO_ROW_HP, { item: 1, a: 50, b: 0 } );
	assert.equal( codec.potionRowOn( gauge, MACRO_ROW_HP ), false );
	assert.equal( codec.potionRowOn( row( MACRO_ROW_HP, { item: 1, a: 0, b: 1 } ), MACRO_ROW_HP ), true );
	assert.equal( codec.potionRowOn( row( MACRO_ROW_CURE, { item: 1, a: 1, b: 0 } ), MACRO_ROW_CURE ), true );
	assert.equal( codec.potionRowOn( row( MACRO_ROW_CURE, { item: 1, a: 0, b: 1 } ), MACRO_ROW_CURE ), false );

	const on = codec.withPotionRowOn( codec.defaultMacroSettings().potion, MACRO_ROW_MP, true, 50 );
	assert.deepEqual( codec.potionSlot( on, MACRO_ROW_MP ), { item: 0, a: 50, b: 1 } );
	const kept = codec.withPotionRowOn( codec.withPotionRowPercent( on, MACRO_ROW_MP, 30 ), MACRO_ROW_MP, false, 50 );
	assert.deepEqual( codec.potionSlot( kept, MACRO_ROW_MP ), { item: 0, a: 30, b: 0 } );
	const bound = codec.withPotionRowItem( kept, MACRO_ROW_MP, 0x01020304 );
	assert.equal( codec.potionSlot( bound, MACRO_ROW_MP ).item, 0x01020304 );
});

test("HP and MP fire at or under their percent; HP waits out the blocking abnormal bit", () => {
	const potion = row( MACRO_ROW_MP, { item: 2, a: 40, b: 1 }, row( MACRO_ROW_HP, { item: 1, a: 50, b: 1 } ) );
	assert.equal( loop.macroPotionWants( potion, MACRO_ROW_HP, facts( { hp: 50 } ) ), true );
	assert.equal( loop.macroPotionWants( potion, MACRO_ROW_HP, facts( { hp: 51 } ) ), false );
	assert.equal( loop.macroPotionWants( potion, MACRO_ROW_HP, facts( { hp: 10, abnormal: 0x20 } ) ), false );
	assert.equal( loop.macroPotionWants( potion, MACRO_ROW_MP, facts( { mp: 40, abnormal: 0x20 } ) ), true );
	assert.equal( loop.macroPotionWants( potion, MACRO_ROW_MP, facts( { mp: 41 } ) ), false );
	assert.equal( loop.macroPotionWants( potion, MACRO_ROW_HP, facts( { hp: 10, alive: false } ) ), false );
});

test("a dead player's pet rows wait: the server refuses their items to the dead", () => {
	const living = { ...loop.emptyMacroPetFacts(), present: true, hp: 1, maxHp: 100, satiety: 0, abnormal: 1 };
	const away = { ...loop.emptyMacroPetFacts(), summonState: 1 };
	for (
		const [petRow, pet] of /** @type {const} */ ([
			[ MACRO_ROW_PET_HP, living ],
			[ MACRO_ROW_PET_HUNGER, living ],
			[ MACRO_ROW_PET_CURE, living ],
			[ MACRO_ROW_PET_SUMMON, away ]
		])
	) {
		const potion = row( petRow, { item: OTHER_REF, a: 50, b: 1 } );
		assert.equal( loop.macroPotionWants( potion, petRow, facts(), 0, pet ), true, `row ${petRow} alive` );
		assert.equal( loop.macroPotionWants( potion, petRow, facts( { alive: false } ), 0, pet ), false );
	}
});

test("cure fires on any curable abnormal bit; an off or empty row never fires", () => {
	const cure = row( MACRO_ROW_CURE, { item: 3, a: 1, b: 0 } );
	assert.equal( loop.macroPotionWants( cure, MACRO_ROW_CURE, facts() ), false );
	assert.equal( loop.macroPotionWants( cure, MACRO_ROW_CURE, facts( { abnormal: 1 } ) ), true );
	assert.equal( loop.macroPotionWants( cure, MACRO_ROW_CURE, facts( { abnormal: 0x4000 } ) ), false );
	const off = row( MACRO_ROW_HP, { item: 1, a: 50, b: 0 } );
	assert.equal( loop.macroPotionWants( off, MACRO_ROW_HP, facts( { hp: 1 } ) ), false );
	const empty = row( MACRO_ROW_HP, { item: 0, a: 50, b: 1 } );
	assert.equal( loop.macroPotionWants( empty, MACRO_ROW_HP, facts( { hp: 1 } ) ), false );
});

test("a fired row sits out its re-arm, then rejoins at the back of the order", () => {
	let queue = loop.emptyMacroPotionQueue();
	assert.deepEqual( queue.ready, loop.MACRO_POTION_ORDER );
	queue = loop.macroPotionFired( queue, MACRO_ROW_HP, 0 );
	queue = loop.macroPotionFired( queue, MACRO_ROW_MP, 10 );
	assert.deepEqual(
		queue.ready,
		[
			MACRO_ROW_CURE,
			MACRO_ROW_BUFF_ITEM,
			MACRO_ROW_PET_HP,
			MACRO_ROW_PET_HUNGER,
			MACRO_ROW_PET_CURE,
			MACRO_ROW_PET_RESURRECT,
			MACRO_ROW_PET_SUMMON
		]
	);
	assert.equal( loop.rearmMacroPotion( queue, 499 ), queue, "nothing has re-armed yet" );
	queue = loop.rearmMacroPotion( queue, 600 );
	assert.deepEqual(
		queue.ready,
		[
			MACRO_ROW_CURE,
			MACRO_ROW_BUFF_ITEM,
			MACRO_ROW_PET_HP,
			MACRO_ROW_PET_HUNGER,
			MACRO_ROW_PET_CURE,
			MACRO_ROW_PET_RESURRECT,
			MACRO_ROW_PET_SUMMON,
			MACRO_ROW_HP
		],
		"one row returns per tick"
	);
	queue = loop.rearmMacroPotion( queue, 600 );
	assert.deepEqual( queue.ready.at( -1 ), MACRO_ROW_MP );
	assert.deepEqual( queue.waiting, [] );
});

test("buff-item row fires only while its associated skill is absent (006930a0)", () => {
	const potion = row( MACRO_ROW_BUFF_ITEM, { item: OTHER_REF, a: 1, b: 0 } );
	const skillId = 4242;
	assert.equal( loop.macroPotionWants( potion, MACRO_ROW_BUFF_ITEM, facts(), 0 ), false, "no skill id" );
	assert.equal(
		loop.macroPotionWants( potion, MACRO_ROW_BUFF_ITEM, facts(), skillId ),
		true,
		"buff absent"
	);
	assert.equal(
		loop.macroPotionWants(
			potion,
			MACRO_ROW_BUFF_ITEM,
			facts( { activeBuffSkills: [ skillId ] } ),
			skillId
		),
		false,
		"buff live"
	);
	assert.equal(
		loop.macroPotionWants(
			potion,
			MACRO_ROW_BUFF_ITEM,
			facts( { activeBuffSkills: [ 7 ] } ),
			skillId
		),
		true,
		"other buff does not block"
	);
	const off = row( MACRO_ROW_BUFF_ITEM, { item: OTHER_REF, a: 0, b: 0 } );
	assert.equal( loop.macroPotionWants( off, MACRO_ROW_BUFF_ITEM, facts(), skillId ), false );
});

test("buff-item skill id comes from the bag stack's associatedSkillId", () => {
	const potion = row( MACRO_ROW_BUFF_ITEM, { item: OTHER_REF, a: 1, b: 0 } );
	assert.equal( loop.macroPotionBuffSkillId( potion, [] ), 0 );
	assert.equal(
		loop.macroPotionBuffSkillId( potion, [
			{ slot: 5, refObjId: OTHER_REF, nativeFields: { associatedSkillId: 99 } },
			{ slot: 14, refObjId: OTHER_REF, nativeFields: { associatedSkillId: 55 } }
		] ),
		55,
		"first bag stack, not equipment"
	);
	assert.equal(
		loop.macroPotionBuffSkillId( potion, [
			{ slot: 14, refObjId: OTHER_REF, nativeFields: {} }
		] ),
		0
	);
});

test("a row uses the first bag stack of its item, never an equipment socket", () => {
	const potion = row( MACRO_ROW_HP, { item: POTION_REF, a: 50, b: 1 } );
	const inventory = [
		{ slot: 5, refObjId: POTION_REF },
		{ slot: 20, refObjId: POTION_REF },
		{ slot: 14, refObjId: POTION_REF },
		{ slot: 13, refObjId: OTHER_REF }
	];
	assert.equal( loop.macroPotionBagSlot( potion, MACRO_ROW_HP, inventory ), 14 );
	assert.equal( loop.macroPotionBagSlot( potion, MACRO_ROW_MP, inventory ), undefined );
	assert.equal( loop.macroPotionBagSlot( potion, MACRO_ROW_HP, [ { slot: 3, refObjId: POTION_REF } ] ), undefined );
});

/*
================
optionsHud

The options window open on the potion tab over a fresh replay.
================
*/
function optionsHud() {
	const live = codec.decodeMacroConfig( macroReplay().payload, codec.defaultMacroSettings() );
	const hud = createSroMacroHud();
	hud.toggleMenu( live, true );
	hud.click( "sro-macro:options:0", live );
	return { hud, live };
}

test("HP/MP rows admit by potion mid-byte then TID4 (690f30 / 690b70 / 690bf0)", () => {
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_HP, 0x8ec ), true, "HP recovery (tid4=1)" );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_MP, 0x10ec ), true, "MP recovery (tid4=2)" );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_HP, 0x10ec ), false, "MP refuses HP row" );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_MP, 0x8ec ), false, "HP refuses MP row" );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_HP, 0x18ec ), true, "universal tid4=3 on HP" );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_MP, 0x18ec ), true, "universal tid4=3 on MP" );
	// Pill family (TID3=2 / 0x16c): mid-byte helper 690ec0, not the potion helper.
	const CURE_PILL_TID4_1 = 0x16c | 1 << 11;
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_HP, CURE_PILL_TID4_1 ), false, "pill refuses HP" );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_MP, 0x16c ), false );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_CURE, CURE_PILL_TID4_1 ), true );
});

test("a consumable dropped on a row binds its item; a click on the slot clears it", () => {
	const { hud, live } = optionsHud();
	assert.equal( hud.bindItem( "slot:13", { refObjId: POTION_REF, typeFlags: CONSUMABLE_TYPE } ), false );
	assert.equal( hud.bindItem( "sro-macro:item:0", { refObjId: POTION_REF, typeFlags: CONSUMABLE_TYPE } ), true );
	assert.equal( hud.bindItem( "sro-macro:item:1", { refObjId: OTHER_REF, typeFlags: MP_POTION_TYPE } ), true );
	let draft = hud.state().draft;
	assert.ok( draft );
	assert.equal( codec.potionSlot( draft.potion, MACRO_ROW_HP ).item, POTION_REF );
	assert.equal( codec.potionSlot( draft.potion, MACRO_ROW_MP ).item, OTHER_REF );

	assert.equal( hud.bindItem( "sro-macro:item:0", { refObjId: OTHER_REF, typeFlags: 0x1 } ), false );
	// Equipment shares class 0x0c but sits in band 0x20 (press-admission).
	const EQUIPMENT_TYPE = 0x2c;
	assert.equal( loop.macroPotionAdmits( 2, EQUIPMENT_TYPE ), false );
	assert.equal( hud.bindItem( "sro-macro:item:2", { refObjId: OTHER_REF, typeFlags: EQUIPMENT_TYPE } ), false );
	assert.equal( hud.bindItem( "sro-macro:item:3", { refObjId: OTHER_REF, typeFlags: EQUIPMENT_TYPE } ), false );
	// Alchemy stones / elixirs (TID3 10/11) on the anomaly rows.
	const MAGIC_STONE_TYPE = 0x0dec;
	const ELIXIR_TYPE = 0x0d6c;
	assert.equal( loop.macroPotionAdmits( 2, MAGIC_STONE_TYPE ), false );
	assert.equal( loop.macroPotionAdmits( 3, ELIXIR_TYPE ), false );
	assert.equal( hud.bindItem( "sro-macro:item:2", { refObjId: OTHER_REF, typeFlags: MAGIC_STONE_TYPE } ), false );
	assert.equal( hud.bindItem( "sro-macro:item:3", { refObjId: OTHER_REF, typeFlags: ELIXIR_TYPE } ), false );
	// Universal pill (0x16c, TID4 1) binds the Chinese anomaly row only.
	const CURE_PILL_TYPE = 0x16c | 1 << 11;
	assert.equal( loop.macroPotionAdmits( 2, CURE_PILL_TYPE ), true );
	assert.equal( loop.macroPotionAdmits( 3, CURE_PILL_TYPE ), false );
	// 690c70: row 3 admits only the speed-scroll CodeName whitelist.
	const SPEED_CODE = "ITEM_ETC_SPEED_UP_BASIC";
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_BUFF_ITEM, ELIXIR_TYPE ), false, "no CodeName" );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_BUFF_ITEM, ELIXIR_TYPE, "ITEM_FAKE" ), false );
	// 524a60 compares the whole CodeName: a name that only extends a
	// whitelist entry is refused (a prefix match would admit it).
	assert.equal(
		loop.macroPotionAdmits( MACRO_ROW_BUFF_ITEM, ELIXIR_TYPE, SPEED_CODE + "_2" ),
		false,
		"exact CodeName match, not a prefix"
	);
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_BUFF_ITEM, ELIXIR_TYPE, SPEED_CODE ), true );
	for ( const code of loop.MACRO_BUFF_ITEM_CODENAMES ) {
		assert.equal(
			loop.macroPotionAdmits( MACRO_ROW_BUFF_ITEM, ELIXIR_TYPE, code ),
			true,
			`${code} must admit on the buff-item row`
		);
	}
	assert.equal(
		hud.bindItem( "sro-macro:item:3", { refObjId: OTHER_REF, typeFlags: ELIXIR_TYPE, codename: SPEED_CODE } ),
		true,
		"whitelisted CodeName binds Moving-speed row"
	);
	const dirty = codec.withPotionRowItem(
		codec.withPotionRowItem( codec.defaultMacroSettings().potion, 2, OTHER_REF ),
		3,
		OTHER_REF
	);
	const scrubbed = loop.scrubMacroPotion(
		{ ...codec.defaultMacroSettings(), potion: dirty },
		[ { slot: 13, refObjId: OTHER_REF, typeFlags: EQUIPMENT_TYPE } ]
	);
	assert.equal( codec.potionSlot( scrubbed.potion, 2 ).item, 0 );
	assert.equal( codec.potionSlot( scrubbed.potion, 3 ).item, 0 );
	assert.equal(
		hud.bindItem( "sro-macro:item:0", { refObjId: OTHER_REF, typeFlags: MP_POTION_TYPE } ),
		false,
		"MP potion refuses the HP row"
	);
	assert.equal(
		hud.bindItem( "sro-macro:item:1", { refObjId: POTION_REF, typeFlags: CONSUMABLE_TYPE } ),
		false,
		"HP potion refuses the MP row"
	);
	draft = hud.state().draft;
	assert.ok( draft );
	assert.equal( codec.potionSlot( draft.potion, MACRO_ROW_HP ).item, POTION_REF, "equipment is refused" );
	assert.equal( hud.isPotionItemSlot( "sro-macro:item:1" ), true );
	assert.equal( hud.isPotionItemSlot( "sro-macro:check:1" ), false );

	hud.click( "sro-macro:item:1", live );
	draft = hud.state().draft;
	assert.ok( draft );
	assert.equal( codec.potionSlot( draft.potion, MACRO_ROW_MP ).item, 0 );

	assert.equal( hud.bindItem( "sro-macro:item:1", { refObjId: OTHER_REF, typeFlags: MP_POTION_TYPE } ), true );
	assert.equal( hud.potionItemRef( "sro-macro:item:1" ), OTHER_REF );
	assert.equal( hud.clearItem( "sro-macro:item:1" ), true );
	assert.equal( hud.potionItemRef( "sro-macro:item:1" ), 0 );
	assert.equal( hud.clearItem( "sro-macro:item:1" ), false );

	hud.click( "sro-macro:tab:2", live );
	assert.equal( hud.bindItem( "sro-macro:item:1", { refObjId: OTHER_REF, typeFlags: MP_POTION_TYPE } ), false );
});

test("the row's stock sums the bag's stacks of one item", () => {
	const stock = macroPotionStock( [
		{ slot: 13, refObjId: POTION_REF, quantity: 10, icon: "a.ddj" },
		{ slot: 20, refObjId: POTION_REF, quantity: 5 },
		{ slot: 2, refObjId: POTION_REF, quantity: 99 }
	], icon => icon ? "/icons/" + icon : null );
	assert.deepEqual( stock.get( POTION_REF ), { icon: "/icons/a.ddj", quantity: 15 } );
});

/*
================
macroWorld

A world where the v1.150 auto-potion defaults off, one potion stack sits in the
first bag slot and the character is at 40 of 100 HP.
================
*/
/** @param {{ row: boolean, potionOn: number, vigorType?: number, belt?: boolean, speedSkill?: number, body?: number[] }} setup */
function macroWorld( setup ) {
	/** @type {{ opcode: number, payload: Uint8Array }[]} */
	const sent = [];
	const g = createGameplay( /** @param {{ opcode: number, payload: Uint8Array }} f */ f => sent.push( f ) );
	const local = {
		gid: 1,
		refObjId: 1907,
		kind: /** @type {const} */ ("local-player"),
		name: "macro",
		countryByte9c: 0,
		regionId: 257,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	};
	g.bootstrap( {
		character: {
			name: local.name,
			hp: 40,
			mp: 100,
			maxHp: 100,
			maxMp: 100,
			autoPotion: { hp: setup.belt ? 0xb211 : 0x3211, mp: 0x3212, cure: 0x13, timing: 0x8a },
			quickSlots: [ { slot: 1, kind: 0x46, payload: 0 } ]
		},
		refItemSnapshot: [ {
			refObjId: POTION_REF,
			typeFlags: setup.speedSkill ? 0x6c | 13 << 7 | 1 << 11 : setup.vigorType ?? CONSUMABLE_TYPE,
			nativeFields: setup.speedSkill ? { associatedSkillId: setup.speedSkill } : {},
			codename: setup.speedSkill ?
				"ITEM_ETC_SPEED_UP_BASIC" :
				setup.vigorType ?
				"ITEM_ETC_ALL_SPOTION_01" :
				"ITEM_ETC_HP_POTION_04"
		} ],
		// The body leads with the RefItem ID (u32), then the stack count.
		equipItems: [ { slot: 13, refObjId: POTION_REF, body: setup.body ?? [ POTION_REF, 0, 0, 0, 10, 0 ] } ]
	} );
	g.worldReady();
	g.seed( local );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: setup.row } ) ) );
	const potion = row( MACRO_ROW_HP, { item: setup.vigorType ? 0 : POTION_REF, a: 50, b: 1 } );
	g.receive( macroReplay( { potion, potionOn: setup.potionOn } ), 0 );
	return { sent, g, local };
}

test("T waits for the first binding to save before switching recovery on", () => {
	for ( const ok of [ false, true ] ) {
		const { sent, g } = macroWorld( { row: false, potionOn: 0 } );
		g.experimental( experimentalGameplay( experimentalOptions( { unifiedPotionRecovery: true } ) ) );
		g.receive( macroReplay( { potionOn: 0 } ), 0 );
		const potion = row( MACRO_ROW_HP, { item: POTION_REF, a: 50, b: 1 } );
		const settings = { ...codec.defaultMacroSettings(), available: 7, potion };
		assert.ok( g.command( { kind: "macro-save", macro: 0, settings }, 1, undefined ) );
		g.command( { kind: "macro-switch", macro: 0, on: true }, 2, undefined );
		const actions = () => sent.filter( f => f.opcode === 0x7554 ).map( f => f.payload[0] );
		assert.deepEqual( actions(), [ 1 ] );
		g.receive( macroAnswer( 1, 0, ok ? 1 : 2, 0 ), 3 );
		assert.deepEqual( actions(), ok ? [ 1, 0 ] : [ 1 ] );
		g.dispose();
	}
});

test("unified recovery uses the shared queue with both windows closed and the Macro HUD off", () => {
	for ( const vigor of [ false, true ] ) {
		const { sent, g, local } = macroWorld( { row: false, potionOn: 1, vigorType: vigor ? 0x18ec : undefined } );
		g.experimental( experimentalGameplay( experimentalOptions( {
			sroMacro: false,
			unifiedPotionRecovery: true,
			macroVigor: { macro: { item: POTION_REF, on: true, hp: 40, mp: 30 } }
		} ) ) );
		g.step( 0, local );
		assert.deepEqual( sent.filter( f => f.opcode === ITEM_USE_OPCODE ).map( f => f.payload[0] ), [ 13 ] );
		g.dispose();
	}
});

test("unified recovery silences native belt vitals and armed retries even with Auto-Potion OFF", () => {
	const { sent, g, local } = macroWorld( { row: false, potionOn: 0, belt: true } );
	const low = { opcode: 0x33a6, payload: Uint8Array.of( 1, 0, 0, 0, 0, 0, 1, 40, 0, 0, 0 ) };
	const uses = () => sent.filter( f => f.opcode === ITEM_USE_OPCODE ).length;
	g.receive( low, 0 );
	assert.equal( uses(), 1 );
	g.receive( { opcode: 0xb5bd, payload: Uint8Array.of( 2, 1 ) }, 1 );
	g.experimental( experimentalGameplay( experimentalOptions( { unifiedPotionRecovery: true } ) ) );
	g.step( 1000, local );
	assert.equal( uses(), 1 );
	g.receive( low, 1001 );
	assert.equal( uses(), 1 );
	g.experimental( experimentalGameplay( experimentalOptions( { unifiedPotionRecovery: false } ) ) );
	g.receive( low, 1002 );
	assert.equal( uses(), 2 );
	g.dispose();
});

test("unified pet recovery skips riding and transport COS without changing the general pet selection", () => {
	const horse = { gid: 1, band: 1, hp: 10, dead: false };
	const transport = { gid: 2, band: 2, hp: 10, dead: false };
	const attack = { gid: 3, band: 3, hp: 10, dead: false };
	const records = [ horse, transport, attack ];
	for ( const selected of [ horse, transport ] ) {
		assert.equal( loop.macroPetLiving( records, selected.gid ), selected.gid );
		assert.equal( loop.macroPetLiving( records, selected.gid, true ), attack.gid );
		assert.equal( loop.macroPetLiving( [ selected, { ...attack, dead: true } ], selected.gid, true ), 0 );
	}
});

test("unified recovery waits for the local moving-speed effect to expire", () => {
	const speedSkill = 55;
	const { sent, g, local } = macroWorld( { row: false, potionOn: 1, speedSkill } );
	g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: false, unifiedPotionRecovery: true } ) ) );
	const potion = row( MACRO_ROW_BUFF_ITEM, { item: POTION_REF, a: 1, b: 0 } );
	g.receive( macroReplay( { potion, potionOn: 1 } ), 0 );
	g.entityLifecycle( {
		kind: "spawn",
		entity: { ...local, spawnSkills: [ { id: speedSkill, token: 1, status: 2, remaining: 1000 } ] }
	} );
	const uses = () => sent.filter( f => f.opcode === ITEM_USE_OPCODE ).length;
	g.step( 999, local );
	assert.equal( uses(), 0 );
	g.step( 1000, local );
	assert.equal( uses(), 1 );
	g.dispose();
});

test("worker drinks only this character's Vigor, rechecking bag family and both switches", () => {
	for (
		const [name, type, enabled, potionOn, uses] of /** @type {const} */ ([
			[ "macro", 0x18ec, true, 1, 1 ],
			[ "other", 0x18ec, true, 1, 0 ],
			[ "macro", CONSUMABLE_TYPE, true, 1, 0 ],
			[ "macro", 0x18ec, false, 1, 0 ],
			[ "macro", 0x18ec, true, 0, 0 ]
		])
	) {
		const { sent, g, local } = macroWorld( { row: true, potionOn, vigorType: type } );
		const macroVigor = { [name]: { item: POTION_REF, on: true, hp: 40, mp: 30 } };
		g.experimental( experimentalGameplay( experimentalOptions( { macroVigor, macroPotionSliders: enabled } ) ) );
		g.step( 0, local );
		assert.equal( sent.filter( frame => frame.opcode === ITEM_USE_OPCODE ).length, uses );
		if ( !potionOn ) assert.ok( g.command( { kind: "macro-switch", macro: 0, on: true }, 0, undefined ) );
		g.dispose();
	}
});

test("the worker drinks a bound potion only with the row on and Auto-Potion ON", () => {
	for (
		const [setup, uses] of /** @type {const} */ ([
			[ { row: true, potionOn: 1 }, 1 ],
			[ { row: false, potionOn: 1 }, 0 ],
			[ { row: true, potionOn: 0 }, 0 ]
		])
	) {
		const { sent, g, local } = macroWorld( setup );
		g.step( 0, local );
		const used = sent.filter( frame => frame.opcode === ITEM_USE_OPCODE );
		assert.equal( used.length, uses, JSON.stringify( setup ) );
		if ( uses ) assert.equal( used[0]?.payload[0], 13 );
		g.dispose();
	}
});

// #5176: the executor's readers gate on vitals and the abnormal word
// only (006931b0 / 00692e00): neither a blocking return scroll (mode 1)
// nor the Bandit Den scroll (mode 2) latches the loop, and combat-sourced
// 0x33A6 refreshes lower wire HP during teleport so low HP triggers healing.
for (
	const scroll of [
		{ label: "return scroll", mode: 1, typeFlags: 0x9ec, fields: { itemParam1_29c: 30000, itemParam2_2a0: 1 } },
		{
			label: "reverse return scroll",
			mode: 1,
			typeFlags: 0x19ec,
			reverseChoice: 2,
			fields: { itemParam1_29c: 30000, itemParam2_2a0: 1 }
		},
		{
			label: "Bandit Den return scroll",
			mode: 2,
			typeFlags: 0x9ec,
			fields: { itemParam1_29c: 300000, itemParam2_2a0: 0 }
		}
	]
) {
	test(`a ${scroll.label} teleport heals when monster hits drop HP below threshold`, () => {
		const SCROLL_REF = 61;
		/** @type {{ opcode: number, payload: Uint8Array }[]} */
		const sent = [];
		const g = createGameplay( /** @param {{ opcode: number, payload: Uint8Array }} f */ f => sent.push( f ) );
		const local = {
			gid: 1,
			refObjId: 1907,
			kind: /** @type {const} */ ("local-player"),
			name: "macro",
			countryByte9c: 0,
			regionId: 257,
			x: 0,
			y: 0,
			z: 0,
			heading: 0,
			appearanceState: [ 1, 0, 0 ]
		};
		g.bootstrap( {
			character: {
				hp: 100,
				mp: 100,
				maxHp: 100,
				maxMp: 100,
				autoPotion: { hp: 0x3211, mp: 0x3212, cure: 0x13, timing: 0x8a }
			},
			refItemSnapshot: [
				{ refObjId: POTION_REF, typeFlags: CONSUMABLE_TYPE, nativeFields: { useCooldownDuration528: 500 } },
				{
					refObjId: SCROLL_REF,
					typeFlags: scroll.typeFlags,
					name: scroll.label,
					nativeFields: scroll.fields
				}
			],
			equipItems: [
				{ slot: 13, refObjId: POTION_REF, body: [ POTION_REF, 0, 0, 0, 10, 0 ] },
				{ slot: 14, refObjId: SCROLL_REF, body: [ SCROLL_REF, 0, 0, 0, 1, 0 ] }
			]
		} );
		g.worldReady();
		g.seed( local );
		g.experimental( experimentalGameplay( experimentalOptions( { sroMacro: true } ) ) );
		const potion = row( MACRO_ROW_HP, { item: POTION_REF, a: 50, b: 1 } );
		g.receive( macroReplay( { potion, potionOn: 1, huntOn: 1 } ), 0 );
		const uses = () => sent.filter( frame => frame.opcode === ITEM_USE_OPCODE && frame.payload[0] === 13 );
		g.command(
			{
				kind: "item-use",
				slot: 14,
				...(scroll.reverseChoice !== undefined ? { reverseChoice: scroll.reverseChoice } : {})
			},
			0,
			undefined
		);
		g.receive( { opcode: 0x3122, payload: Uint8Array.of( 1, 0, 0, 0, 11, scroll.mode ) }, 0 );
		g.receive(
			{
				opcode: 0xb5bd,
				payload: Uint8Array.of( 1, 14, 0, 0, scroll.typeFlags & 0xff, scroll.typeFlags >>> 8 )
			},
			1
		);
		assert.ok( g.take()?.returnScroll, "the scroll cast is in flight" );
		g.step( 50, local );
		assert.equal( uses().length, 0, "stays idle while teleporting at full HP" );

		// Monster hit B245 + victim-private combat 0x33A6 (sourceFlags=4, 100 -> 40).
		const hitPayload = new Uint8Array( 34 ), hitView = new DataView( hitPayload.buffer );
		hitPayload[0] = 1;
		hitView.setUint32( 2, 7, true );
		hitView.setUint32( 6, 5, true );
		hitView.setUint32( 10, 9, true );
		hitView.setUint32( 14, 1, true );
		hitPayload[18] = 1;
		hitPayload[19] = 1;
		hitPayload[20] = 1;
		hitView.setUint32( 21, 1, true );
		hitView.setUint32( 26, 60 << 8, true );
		const hpPayload = new Uint8Array( 11 ), hpView = new DataView( hpPayload.buffer );
		hpView.setUint32( 0, 1, true );
		hpView.setUint16( 4, 4, true );
		hpPayload[6] = 1;
		hpView.setUint32( 7, 40, true );
		g.receive( { opcode: 0xb245, payload: hitPayload }, 80 );
		g.receive( { opcode: 0x33a6, payload: hpPayload }, 80 );

		const consumed = ( /** @type {number} */ left, /** @type {number} */ at ) =>
			g.receive( { opcode: 0xb5bd, payload: Uint8Array.of( 1, 13, left, 0, 0xec, 8 ) }, at );
		g.step( 100, local );
		assert.equal( uses().length, 1, "heals immediately when hit to low HP during teleport" );
		consumed( 9, 101 );
		g.step( 1200, local );
		assert.equal( uses().length, 2, "keeps drinking during teleport while HP stays below threshold" );
		consumed( 8, 1201 );
		g.receive( { opcode: 0x3122, payload: Uint8Array.of( 1, 0, 0, 0, 11, 0 ) }, 2000 );
		assert.equal( g.take()?.returnScroll, undefined, "arrival clears the cast" );
		g.step( 2600, local );
		assert.equal( uses().length, 3, "keeps drinking after arrival" );
		g.dispose();
	});
}

// PackTypeFlags ETC 3/3/1/tid4: pet HP=4, hunger=9, grass=6; pill 0x16c tid4=7.
const PET_HP_TYPE = 0x6c | 1 << 7 | 4 << 11;
const PET_HUNGER_TYPE = 0x6c | 1 << 7 | 9 << 11;
const PET_CURE_TYPE = 0x16c | 7 << 11;
const PET_GRASS_TYPE = 0x6c | 1 << 7 | 6 << 11;
const PET_SUMMONER_TYPE = 0x8cc;

/*
================
pet
================
*/
/** @param {Partial<import("../../src/engine/foundation/gameplay/sro-macro-potion.ts").MacroPetFacts>} [over] */
function pet( over = {} ) {
	return { ...loop.emptyMacroPetFacts(), ...over };
}

test("pet rows admit by mid-byte helpers then TID4 (690f30 / 690ec0 / 6908e0)", () => {
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_PET_HP, PET_HP_TYPE ), true );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_PET_HP, PET_HUNGER_TYPE ), false );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_PET_HUNGER, PET_HUNGER_TYPE ), true );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_PET_CURE, PET_CURE_TYPE ), true );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_PET_CURE, PET_HP_TYPE ), false );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_PET_RESURRECT, PET_GRASS_TYPE ), true );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_PET_SUMMON, PET_SUMMONER_TYPE ), true );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_PET_SUMMON, PET_HP_TYPE ), false );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_HP, PET_HP_TYPE ), false, "pet HP refuses character row" );
	// Pill mid-byte (690ec0) never binds a potion-helper pet row.
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_PET_HP, PET_CURE_TYPE ), false );
	assert.equal(
		loop.macroPotionAdmits( MACRO_ROW_PET_RESURRECT, 0x16c | 6 << 11 ),
		false,
		"pill tid4=6 is not Grass"
	);
	// Summoner helper (6908e0) then high 1/2/3 only (690aa0 / 690880).
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_PET_SUMMON, 0xcc | 2 << 11 ), true );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_PET_SUMMON, 0xcc | 3 << 11 ), true );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_PET_SUMMON, 0xcc | 4 << 11 ), false, "summoner tid4=4 refused" );
	assert.equal( loop.macroPotionAdmits( MACRO_ROW_PET_SUMMON, 0x18ec ), false, "potion tid4=3 is not a summoner" );
});

test("pet HP / hunger / cure fire from the companion's vitals (00691c70 / 00691e20 / 00691a20)", () => {
	const potion = row(
		MACRO_ROW_PET_CURE,
		{ item: 3, a: 1, b: 0 },
		row(
			MACRO_ROW_PET_HUNGER,
			{ item: 2, a: 50, b: 1 },
			row( MACRO_ROW_PET_HP, { item: 1, a: 50, b: 1 } )
		)
	);
	const living = pet( { present: true, hp: 40, maxHp: 100, satiety: 4000 } );
	assert.equal( loop.macroPotionWants( potion, MACRO_ROW_PET_HP, facts(), 0, living ), true );
	assert.equal(
		loop.macroPotionWants( potion, MACRO_ROW_PET_HP, facts(), 0, pet( { present: true, hp: 51, maxHp: 100 } ) ),
		false
	);
	assert.equal(
		loop.macroPotionWants(
			potion,
			MACRO_ROW_PET_HP,
			facts(),
			0,
			pet( { present: true, hp: 10, maxHp: 100, abnormal: 0x20 } )
		),
		false,
		"pet HP waits out abnormal bit 0x20"
	);
	assert.equal( loop.macroPotionWants( potion, MACRO_ROW_PET_HUNGER, facts(), 0, living ), true );
	assert.equal(
		loop.macroPotionWants(
			potion,
			MACRO_ROW_PET_HUNGER,
			facts(),
			0,
			pet( { present: true, hp: 100, maxHp: 100, satiety: 5001 } )
		),
		false
	);
	assert.equal(
		loop.macroPotionWants(
			potion,
			MACRO_ROW_PET_CURE,
			facts(),
			0,
			pet( { present: true, hp: 100, maxHp: 100, abnormal: 1 } )
		),
		true
	);
	assert.equal(
		loop.macroPotionWants( potion, MACRO_ROW_PET_HP, facts(), 0, pet() ),
		false,
		"no companion out"
	);
});

test("pet resurrect and summon need the summoner state and no living pet (006921a0 / 00691b60)", () => {
	const potion = row(
		MACRO_ROW_PET_SUMMON,
		{ item: 9, a: 1, b: 0 },
		row( MACRO_ROW_PET_RESURRECT, { item: 8, a: 1, b: 0 } )
	);
	assert.equal(
		loop.macroPotionWants(
			potion,
			MACRO_ROW_PET_RESURRECT,
			facts(),
			0,
			pet( { summonState: loop.PET_SUMMON_STATE_DEAD } )
		),
		true
	);
	assert.equal(
		loop.macroPotionWants(
			potion,
			MACRO_ROW_PET_RESURRECT,
			facts(),
			0,
			pet( { present: true, hp: 10, maxHp: 100, summonState: loop.PET_SUMMON_STATE_DEAD } )
		),
		false,
		"pet already out"
	);
	assert.equal(
		loop.macroPotionWants( potion, MACRO_ROW_PET_RESURRECT, facts(), 0, pet( { summonState: 1 } ) ),
		false
	);
	assert.equal(
		loop.macroPotionWants( potion, MACRO_ROW_PET_SUMMON, facts(), 0, pet( { summonState: 1 } ) ),
		true
	);
	assert.equal(
		loop.macroPotionWants( potion, MACRO_ROW_PET_SUMMON, facts(), 0, pet( { summonState: 3 } ) ),
		true
	);
	assert.equal(
		loop.macroPotionWants( potion, MACRO_ROW_PET_SUMMON, facts(), 0, pet( { summonState: 2 } ) ),
		false
	);
});

test("macroPetFacts prefers the selected living companion and falls back to the summoner state", () => {
	const records = [
		{ gid: 1, band: 3, hp: 0, dead: true, satiety: 0 },
		{ gid: 2, band: 3, hp: 40, dead: false, satiety: 2500, inventorySlot: 14 }
	];
	const bag = [
		{ slot: 14, refObjId: 9, typeFlags: PET_SUMMONER_TYPE, summon: { state: 1 } },
		{ slot: 15, refObjId: 9, typeFlags: PET_SUMMONER_TYPE, summon: { state: 4 } }
	];
	const out = loop.macroPetFacts( {
		records,
		selectedGid: 2,
		vitals: [ { gid: 2, hp: 40, maxHp: 100, abnormal: 2, satiety: 2500 } ],
		bag,
		summonRef: 9
	} );
	assert.equal( out.present, true );
	assert.equal( out.hp, 40 );
	assert.equal( out.maxHp, 100 );
	assert.equal( out.satiety, 2500 );
	assert.equal( out.abnormal, 2 );
	assert.equal( out.summonState, 1, "linked inventory slot wins" );

	const fromCatalog = loop.macroPetFacts( {
		records: [ { gid: 2, band: 3, hp: 40, dead: false, maxHp: 200 } ],
		selectedGid: 2,
		vitals: [ { gid: 2, hp: 40 } ],
		bag: [],
		summonRef: 0
	} );
	assert.equal( fromCatalog.maxHp, 200, "COS vitals omit maxHp; the catalog stamp fills it" );

	const idle = loop.macroPetFacts( {
		records: [ { gid: 1, band: 3, hp: 0, dead: true } ],
		selectedGid: 0,
		vitals: [],
		bag,
		summonRef: 9
	} );
	assert.equal( idle.present, false );
	assert.equal( idle.summonState, 1, "first bag stack of the summon ref" );
});

test("the hunger row never feeds a transport (BR-261211-1251-8C63)", () => {
	// A selected trade transport carries no satiety. Read as 0 it was always
	// hungry, and the server refuses HGP food to anything but an attack pet,
	// so the row sent a refused use every re-arm: "Cannot find target" twice
	// a second.
	const potion = row( MACRO_ROW_PET_HUNGER, { item: 2, a: 50, b: 1 } );
	const transport = loop.macroPetFacts( {
		records: [ { gid: 7, band: 2, hp: 71000, dead: false, maxHp: 71000 } ],
		selectedGid: 7,
		vitals: [ { gid: 7, hp: 71000 } ],
		bag: [],
		summonRef: 0
	} );
	assert.equal( transport.present, true, "the transport still answers the HP and cure rows" );
	assert.equal( loop.macroPotionWants( potion, MACRO_ROW_PET_HUNGER, facts(), 0, transport ), false );
	const attackPet = loop.macroPetFacts( {
		records: [ { gid: 8, band: 3, hp: 400, dead: false, maxHp: 400, satiety: 1000 } ],
		selectedGid: 8,
		vitals: [ { gid: 8, hp: 400 } ],
		bag: [],
		summonRef: 0
	} );
	assert.equal( loop.macroPotionWants( potion, MACRO_ROW_PET_HUNGER, facts(), 0, attackPet ), true );
});

test("combat pet recovery timer holds both growth pet macro steps", () => {
	const payload = new Uint8Array( 4 );
	const v = new DataView( payload.buffer );
	v.setUint32( 0, 60000, true );
	assert.equal( loop.combatPetRecoveryMs( { opcode: 0x3ff2, payload } ), 60000 );
	assert.equal( loop.combatPetRecoveryMs( { opcode: 0xb5bd, payload } ), null );
	assert.throws( () => loop.combatPetRecoveryMs( { opcode: 0x3ff2, payload: payload.subarray( 0, 2 ) } ) );
	const growthPet = 0xcc | 1 << 11;
	const pickupPet = 0xcc | 2 << 11;
	assert.equal( loop.macroCombatPetRecoveryBlocks( MACRO_ROW_PET_RESURRECT, growthPet ), true );
	assert.equal( loop.macroCombatPetRecoveryBlocks( MACRO_ROW_PET_SUMMON, growthPet ), true );
	assert.equal( loop.macroCombatPetRecoveryBlocks( MACRO_ROW_HP, growthPet ), false );
	assert.equal( loop.macroCombatPetRecoveryBlocks( MACRO_ROW_PET_SUMMON, pickupPet ), false );
});

test("a fight slows the pet summon row down, and its end lets the row ask at once", () => {
	const fired = loop.macroPotionFired( loop.emptyMacroPotionQueue(), MACRO_ROW_PET_SUMMON, 0, true );
	const asks = ( queue, at ) => loop.rearmMacroPotion( queue, at ).ready.includes( MACRO_ROW_PET_SUMMON );
	assert.equal( asks( fired, 500 ), false );
	assert.equal( asks( fired, 5000 ), true );
	assert.equal( asks( loop.macroPotionBattleOver( fired, 700 ), 700 ), true );
	const calm = loop.macroPotionFired( loop.emptyMacroPotionQueue(), MACRO_ROW_PET_SUMMON, 0 );
	assert.equal( asks( calm, 500 ), true );
	const potion = loop.macroPotionFired( loop.emptyMacroPotionQueue(), MACRO_ROW_HP, 0, true );
	assert.ok( loop.rearmMacroPotion( potion, 500 ).ready.includes( MACRO_ROW_HP ) );
});

test("the worker asks for a pet seldom in battle and at once when the battle ends", () => {
	// A growth pet's item that was never summoned: its RefItem ID, then state 1.
	const { sent, g, local } = macroWorld( {
		row: true,
		potionOn: 0,
		vigorType: 0xcc | 1 << 11,
		body: [ POTION_REF, 0, 0, 0, 1 ]
	} );
	const potion = row( MACRO_ROW_PET_SUMMON, { item: POTION_REF, a: 1, b: 0 } );
	g.receive( macroReplay( { potion, potionOn: 1 } ), 0 );
	const battle = value => g.receive( { opcode: 0x3122, payload: Uint8Array.of( local.gid, 0, 0, 0, 8, value ) }, 0 );
	const asked = at => {
		const before = sent.length;
		g.step( at, local );
		const uses = sent.slice( before ).filter( frame => frame.opcode === ITEM_USE_OPCODE );
		// The server's answer in a fight: refused, 0x78.
		if ( uses.length ) g.receive( { opcode: ITEM_USE_RESULT_OPCODE, payload: Uint8Array.of( 2, 0x78 ) }, at );
		return uses.length;
	};
	battle( 1 );
	assert.equal( asked( 0 ), 1 );
	assert.equal( asked( 1000 ), 0 );
	assert.equal( asked( 5000 ), 1 );
	battle( 0 );
	assert.equal( asked( 5100 ), 1 );
	assert.equal( asked( 5700 ), 1 );
	g.dispose();
});

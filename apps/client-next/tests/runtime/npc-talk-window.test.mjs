/*
===========================================================================

npc-talk-window.test.mjs - what an NPC offers, and the window it talks in

npcTalkMenu read on its own for the rules that hang on more than one
capability bit, and drawNpcTalkWindow with painters that only note their
calls. npc-talk-fit.test.mjs has the window on small screens.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { layout, node, painted, PLACED } from "../helpers/noted-paint.mjs";
const { npcTalkMenu } = await import( "../../src/engine/runtime/ui/hud/npc-talk-menu.ts" );
const { drawNpcTalkWindow } = await import( "../../src/engine/runtime/ui/hud/npc-talk-window.ts" );

const NPC = 7;
const TALK = 0x2, SHOP = 0x801, STORAGE = 0x4, TELEPORT = 0x80, REVERSE_RETURN = 0x20000000;
const EVENT_EXCHANGE = 0x40000, FORTRESS_MANAGER = 0x400000, GATE_PULLEY = 0x40000000;
const FORTRESS_AIDE = 0x1000000, FORTRESS_SMITH = 0x2000000, FORTRESS_TRAINER = 0x4000000;
const HIRED_AIDE = 1, HIRED_SMITH = 2, HIRED_TRAINER = 4;
const ACADEMY_LEVEL = 60;
const REWARD = 1234567;
// An arena word that opens the job mode with both rules.
const ARENA_WORD = 0x33;
const SHUT = {
	arena: null,
	outcome: false,
	noVoucher: false,
	soldiers: false,
	staff: false,
	blessings: false,
	destinations: null
};
const OUTSIDER = { fortress: 1, holder: false, ally: false, commander: false, member: undefined, flags: 0 };
const BLESSING = { id: 3, fortress: 1, skill: "SKILL", gold: 1000, points: 5, nameSymbol: "SN_SKILL" };

/*
================
menu

The menu of an NPC with those capabilities; more is the game's state, and
view the rest of the menu's input.
================
*/
function menu( targetCapabilities, more = {}, view = {} ) {
	const conversation = { phase: "menu", gid: NPC, dialogueRevision: 0 };
	return npcTalkMenu(
		/** @type {any} */ ({
			game: { target: NPC, targetCapabilities, npcConversation: conversation, ...more },
			conversation,
			target: { gid: NPC, kind: "npc", name: "Smith", refObjId: 1 },
			hud: { portals: { destinations: [], links: [] }, zones: {} },
			pages: SHUT,
			staff: OUTSIDER,
			blessings: [],
			options: { fortressIntroduction: false, guildGpHistory: false },
			copy: key => key,
			skillName: row => row.skill,
			questLevel: () => undefined,
			...view
		})
	);
}

test("the Cave of Discipline's exit greets over its own row", () => {
	const npc = codename => ({ target: { gid: NPC, kind: "npc", name: "Exit", refObjId: 1, codename } });
	const cave = menu( 0, {}, npc( "NPC_SIEGE_DUNGEON_TELEPORT" ) );
	assert.equal( cave.prompt, "SN_NPC_SIEGE_DUNGEON_TELEPORT_BS" );
	assert.deepEqual( cave.attendantRows?.map( row => row.id ), [ "npc-instance-exit" ] );
	assert.equal( menu( 0, {}, npc( "NPC_INS_EXIT_TELEPORT" ) ).prompt, "" );
});

test("each service needs its own capability", () => {
	const none = menu( 0 ), all = menu( TALK | SHOP | STORAGE | TELEPORT );
	assert.deepEqual( [ none.canTalk, none.canShop, none.canStorage, none.canPortal ], [ false, false, false, false ] );
	assert.deepEqual( [ all.canTalk, all.canShop, all.canStorage, all.canPortal ], [ true, true, true, true ] );
	// Either shop bit opens the shop.
	assert.ok( menu( 1 ).canShop && menu( 0x800 ).canShop );
});

test("a standing exchange answer greets in place of every service", () => {
	const answered = menu( TALK | SHOP | EVENT_EXCHANGE, { npcEventGreeting: "SN_THANKS" } );
	assert.equal( answered.prompt, "SN_THANKS" );
	assert.deepEqual( [ answered.canTalk, answered.canShop, answered.canEventExchange ], [ false, false, false ] );
	assert.equal( menu( EVENT_EXCHANGE ).prompt, "UIIT_MSG_XMAS_EVENT_SO-OK" );
});

test("only a person offers the reverse return, and only a gate says its name", () => {
	const gate = { target: { gid: NPC, kind: "teleport", name: "Jangan Gate", refObjId: 1 } };
	assert.equal( menu( REVERSE_RETURN ).canReverseReturn, true );
	assert.equal( menu( REVERSE_RETURN, {}, gate ).canReverseReturn, false );
	assert.equal( menu( TALK ).prompt, "" );
	assert.equal( menu( TELEPORT, {}, gate ).prompt, "Jangan Gate" );
});

test("the storage keeper opens an academy from level 60 for a player without one", () => {
	const at = ( level, academy = {} ) => menu( STORAGE, { progression: { level }, academy } ).canAcademyOpen;
	assert.equal( at( ACADEMY_LEVEL - 1 ), false );
	assert.equal( at( ACADEMY_LEVEL ), true );
	assert.equal( at( ACADEMY_LEVEL, { member: { id: 1 } } ), false );
	assert.equal( menu( TALK, { progression: { level: ACADEMY_LEVEL } } ).canAcademyOpen, false );
});

test("the market row needs the storage keeper and a shard that runs the market", () => {
	assert.equal( menu( STORAGE, { consignment: true } ).canMarket, true );
	assert.equal( menu( STORAGE ).canMarket, false );
	assert.equal( menu( TALK, { consignment: true } ).canMarket, false );
});

test("an NPC teaches recipes only when one names it", () => {
	const craftRecipes = [ { lessons: { NPC_CH_ACCESSORY: 0 } } ];
	const row = codename =>
		menu( SHOP, { craftRecipes }, { target: { gid: NPC, kind: "npc", name: "Smith", refObjId: 1, codename } } )
			.craftRow;
	assert.deepEqual( row( "NPC_CH_ACCESSORY" ), { id: "craft-lesson-open", label: "UIIT_CTL_MK_RC_LEARN" } );
	assert.equal( row( "NPC_CH_SMITH" ), null );
	assert.equal( menu( SHOP ).craftRow, null );
});

test("a caravan is hired only from the NPC it was offered by", () => {
	const offer = gid => menu( TALK, { caravanHireNpc: { gid, label: "Hire" } } ).caravanHireRow;
	assert.equal( offer( NPC ), "Hire" );
	assert.equal( offer( NPC + 1 ), undefined );
});

test("the fortress manager serves the holder and its union, and only the holder hires", () => {
	const as = staff => {
		const { canFortressManager, canFortressHire } = menu( FORTRESS_MANAGER, {}, {
			staff: { ...OUTSIDER, ...staff }
		} );
		return [ canFortressManager, canFortressHire ];
	};
	assert.deepEqual( as( {} ), [ false, false ] );
	assert.deepEqual( as( { ally: true } ), [ true, false ] );
	assert.deepEqual( as( { holder: true } ), [ true, true ] );
});

test("each hired helper opens its own row, for the holder alone", () => {
	const word = FORTRESS_AIDE | FORTRESS_SMITH | FORTRESS_TRAINER;
	const rows = ( flags, holder = true ) => {
		const m = menu( word, {}, { staff: { ...OUTSIDER, holder, flags } } );
		return [ m.canFortressAide, m.canFortressSmith, m.canFortressTrainer ];
	};
	assert.deepEqual( rows( HIRED_AIDE ), [ true, false, false ] );
	assert.deepEqual( rows( HIRED_SMITH ), [ false, true, false ] );
	assert.deepEqual( rows( HIRED_TRAINER ), [ false, false, true ] );
	assert.deepEqual( rows( HIRED_AIDE | HIRED_SMITH | HIRED_TRAINER, false ), [ false, false, false ] );
});

test("the gate pulley shows to the holder and works for its operators", () => {
	const pulley = staff =>
		menu( GATE_PULLEY, { targetGateState: 2 }, { staff: { ...OUTSIDER, ...staff } } ).gatePulley;
	assert.equal( pulley( { member: { role: 1 } } ), undefined );
	assert.deepEqual( pulley( { holder: true, member: { role: 1 } } ), { state: 2, allowed: true } );
	assert.deepEqual( pulley( { holder: true, member: { role: 8 } } ), { state: 2, allowed: false } );
	assert.deepEqual( pulley( { holder: true } ), { state: 2, allowed: false } );
});

test("a fortress's NPC prints the tax it takes", () => {
	const fortress = { fortresses: [ { id: 1, nameStrId: "Jangan" } ] };
	const copy = key => key === "SN_FORTRESS_SHOP_TAX" ? "%s %d%%" : key;
	const line = more => menu( SHOP, { fortress, targetTaxRate: 20, ...more }, { copy } ).taxLine;
	assert.equal( line( {} ), "" );
	assert.match( line( { targetTaxFortress: 1 } ) ?? "", /Jangan.*20/ );
});

test("an opened page speaks for itself and lists its own rows", () => {
	const page = ( pages, more = {}, view = {} ) => menu( TALK, more, { pages: { ...SHUT, ...pages }, ...view } );
	const shut = page( {} );
	for (
		const rows of /** @type {const} */ ([
			"portalRows",
			"guildSoldierRows",
			"fortressStaffRows",
			"fortressBlessingRows",
			"battleArenaPageRows"
		])
	) assert.equal( shut[rows], null, rows );
	const soldiers = page( { soldiers: true } );
	assert.equal( soldiers.guildSoldierRows?.length, 5 );
	assert.notEqual( soldiers.prompt, "" );
	const staff = page( { staff: true } );
	assert.equal( staff.prompt, "UIIT_STT_FORT_MANAGER_HIRE" );
	assert.equal( staff.fortressStaffRows?.[0]?.id, "npc-fortress-hire:1" );
	const blessings = page( { blessings: true }, {}, { blessings: [ BLESSING ] } );
	assert.equal( blessings.prompt, "UIIT_MSG_FORTRESS_BUFF_SELECT" );
	assert.equal( blessings.fortressBlessing, true );
	assert.deepEqual( blessings.fortressBlessingRows?.map( row => row.id ), [ "npc-fortress-bless:3" ] );
	assert.match( blessings.fortressBlessingRows?.[0]?.label ?? "", /SKILL/ );
	assert.equal( page( { noVoucher: true } ).prompt, "SN_TALK_CH_GACHA_OPERATOR_3" );
	assert.deepEqual( page( { destinations: "" } ).portalRows, [] );
});

test("a helper is hired by the commander, once", () => {
	const hire = staff =>
		menu( FORTRESS_MANAGER, {}, { pages: { ...SHUT, staff: true }, staff: { ...OUTSIDER, ...staff } } )
			.fortressStaffRows?.[0]?.disabled;
	assert.equal( hire( {} ), true );
	assert.equal( hire( { commander: true } ), false );
	assert.equal( hire( { commander: true, flags: HIRED_AIDE } ), true );
});

test("the outcome page names the player and collects only a reward", () => {
	const copy = key => key === "UIIT_STT_OUTCOME_WINDOW" ? "%s earned %s" : key;
	const page = reward =>
		menu( TALK, { jobOutcome: { reward }, job: { type: 3 }, social: { localName: "Player" } }, {
			pages: { ...SHUT, outcome: true },
			copy
		} );
	assert.equal( page( REWARD ).prompt, "Player earned 1,234,567" );
	assert.deepEqual( page( REWARD ).guildSoldierRows?.map( row => row.id ), [ "npc-job-collect:3" ] );
	assert.deepEqual( page( 0 ).guildSoldierRows, [] );
});

test("the arena manager offers a mode only while the shard runs the arena", () => {
	const at = ( battleArenaOn, targetArenaManager ) => menu( TALK, { battleArenaOn, targetArenaManager } );
	assert.equal( at( false, ARENA_WORD ).battleArenaRow, null );
	assert.equal( at( true, undefined ).battleArenaRow, null );
	assert.equal( at( true, ARENA_WORD ).battleArenaRow?.id, "npc-battle-arena-mode" );
	assert.equal( at( true, 0x8000 ).battleArenaRow?.id, "npc-battle-arena-cancel" );
	assert.equal( at( true, ARENA_WORD ).prompt, "SN_NPC_SD_ARENA_MANAGER_BS" );
	const chosen = menu( TALK, { battleArenaOn: true, targetArenaManager: ARENA_WORD }, {
		pages: { ...SHUT, arena: { mode: 3 } }
	} );
	assert.notEqual( chosen.prompt, "SN_NPC_SD_ARENA_MANAGER_BS" );
	assert.ok( chosen.battleArenaPageRows?.length );
});

/*
================
fitting

Those painters with a window ending that leaves the parent frame at shown,
or holds the window back when shown is null.
================
*/
const fitting = ( frame, draw, shown ) =>
	Object.assign( Object.create( draw ), {
		beginWindow: () => [ 0, 0, frame.blocks.length, 0 ],
		endWindow: () => frame.blocks.push( ...(shown ? [ shown ] : []) )
	} );

/*
================
talkWindow

The window with a menu of one row, left at shown by its ending.
================
*/
function talkWindow( shown ) {
	const hud = /** @type {any} */ ({
		root: { GDR_NPCWINDOW: node( 1, { rect: [ 0, 0, 400, 440 ] } ) },
		windows: {
			if_npcwindow: { GDR_NW_NPCTALK: node( 2, { rect: [ 10, 30, 364, 391 ] } ) },
			if_npctalk: layout(
				node( 6, { name: "GDR_NT_TALKBOX", rect: [ 20, 20, 300, 342 ] } ),
				node( 10, { name: "GDR_NPCTALK_SCROLL", rect: [ 330, 20, 16, 342 ] } )
			)
		}
	});
	const view = {
		hud,
		conversation: /** @type {any} */ ({ phase: "menu", gid: NPC, dialogueRevision: 0 }),
		name: "Smith",
		menu: menu( SHOP ),
		copy: key => key,
		top: 0
	};
	return painted( ( frame, draw ) => drawNpcTalkWindow( frame, fitting( frame, draw, shown ), view ) );
}

test("the window carries the NPC's name and closes the talk", () => {
	const { calls, control } = talkWindow( [ ...PLACED ] );
	assert.equal( calls.windowOrigin[0].id, "npc-drag" );
	assert.deepEqual( [ calls.nativeFrame[0].caption, calls.nativeFrame[0].closeId ], [ "Smith", "npc-close" ] );
	assert.ok( control( "shop-open" ) && control( "npc-talkend" ) );
	assert.equal( control( "npc-talk" ), undefined );
});

test("scrolling works on the place and size the window has on screen", () => {
	const held = talkWindow( null ).result, half = talkWindow( [ 40, 50, 200, 220 ] ).result;
	// The text box is 30, 50 into the frame.
	assert.deepEqual( held.bounds, [ PLACED[0] + 30, PLACED[1] + 50, 300, 342 ] );
	assert.deepEqual( half.bounds, [ 40 + 15, 50 + 25, 150, 171 ] );
	assert.ok( held.travel > 0 );
	assert.equal( half.travel, held.travel / 2 );
	assert.equal( half.range, held.range );
});

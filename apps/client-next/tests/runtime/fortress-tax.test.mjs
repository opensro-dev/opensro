/*
===========================================================================

fortress-tax.test.mjs - the fortress manager's tax management window

The manager's rows (5D7AD0 action 0x33), the 0x71E1 query, rate and
collection requests, CIFTaxManagement's fill (665470) and its two confirm
boxes (665BA0, 664CE0), through the production HUD and the 0xB1E1 notices.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fontAtlas, uiFixture } from "../helpers/ui-fixture.mjs";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";
const fortress = await import( "../../src/engine/foundation/gameplay/fortress.ts" );
const services = await import( "../../src/engine/foundation/gameplay/fortress-services.ts" );
const taxNotice = await import( "../../src/engine/foundation/gameplay/fortress-tax-notice.ts" );
const { createPortCopy } = await import( "../../src/engine/foundation/ui/port-copy.ts" );
const { noticeText } = await import( "../../src/engine/foundation/ui/notice-text.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );
const { fortressTaxAmount } = await import( "../../src/engine/runtime/ui/hud/fortress-tax-hud.ts" );
const { fortressWarFormat } = await import( "../../src/engine/foundation/ui/fortress-war-apply.ts" );
const TEXT_FILE = readPublishedAssetJsonSync( "/assets/text/textuisystem.en.json" );
const TEXT = TEXT_FILE.entries ?? TEXT_FILE;

const SCHEDULE = new URL( "../../../server/internal/game/siege/data/schedule.cfg", import.meta.url );
// schedule.cfg counts weekdays from Sunday.
const WEEKDAYS = [ "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday" ];
const TAX_DAYS = createPortCopy()( "UIIT_PORT_FORTRESS_TAX_PERIOD" );
const MANAGER = 23;
// Jangan's forge group with a row in each staff vector, and Bandit's
// smith-only group (#5433: the v1.188 Bandit list has no trainer items).
const MANAGER_FORGE = [
	{ fortress: 1, refObjId: 19231, gold: 1, gp: 1, minutes: 1, staff: "smith" },
	{ fortress: 1, refObjId: 19569, gold: 1, gp: 1, minutes: 1, staff: "trainer" },
	{ fortress: 6, refObjId: 19570, gold: 1, gp: 1, minutes: 1, staff: "trainer" }
];
const SELF = 5;
const COPY = {
	SN_FORTRESS_JANGAN: "Jangan",
	UIIT_MSG_FORT_MANAGER_TAXCHANGE_COMPLETE: "Tax rate of [%s] has been changed to [%d]%%.",
	UIIT_MSG_FORT_MANAGER_TAXLEVY_COMPLETE: "[%d] gold was levied as the tax."
};

/*
================
taxState

A world at Jangan whose fortress the local guild (or its ally) holds.
================
*/
function taxState( holder ) {
	return {
		...fortress.fortressBootstrap( {
			gameWorldData: [ { gameWorldId: 7, warName: "FORTRESS_JANGAN" } ],
			siegeFortressData: [ {
				fortressId: 1,
				codeName: "FORTRESS_JANGAN",
				nameStrId: "SN_FORTRESS_JANGAN",
				requestFee: 5000000,
				taxTargets: 63
			} ]
		} ),
		worldId: 7,
		wars: holder ? [ { id: 1, name: holder, flags: 0 } ] : [],
		serviceSequence: 0
	};
}

/*
================
managerFixture

An open talk menu with a fortress manager (capability 0x400000).
================
*/
function managerFixture( t, holder, alliances = [], role = 1, forge = MANAGER_FORGE ) {
	const sent = [];
	const f = uiFixture( message => {
		if ( message.kind === "gameplay" ) sent.push( message.command );
	} );
	t.after( () => f.dispose() );
	f.state.entities.push( { ...f.state.entities[0], gid: MANAGER, refObjId: 2100, kind: "npc", name: "Manager" } );
	Object.assign( f.state.gameplay, {
		target: MANAGER,
		targetCapabilities: 0x400000,
		npcConversation: { phase: "menu", gid: MANAGER },
		fortressForge: forge,
		fortress: taxState( holder ),
		social: {
			...emptySocial( "Player" ),
			self: SELF,
			guild: {
				id: 9,
				name: "Holders",
				level: 3,
				gp: 0,
				subject: "",
				contents: "",
				crest: 0,
				members: [ { id: SELF, name: "Player", grade: 0, role, level: 60, permissions: 31 } ]
			},
			alliances
		}
	} );
	let now = 0, last = null;
	const step = () => {
		for ( let i = 0; i < 16; i++ ) last = f.ui.step( f.state, now += 100 ) ?? last;
		return last;
	};
	const answer = service => {
		const state = f.state.gameplay.fortress;
		f.state.gameplay.fortress = { ...state, serviceSequence: state.serviceSequence + 1, service };
		return step();
	};
	return { f, sent, step, answer };
}

/*
================
rows
================
*/
function rows( presentation ) {
	return presentation.controls.filter( c => c.id.startsWith( "npc-fortress-" ) ).map( c => [ c.id, !!c.disabled ] );
}

test("the manager lists tax, staff and service for the holder and its allies only", t => {
	const holder = managerFixture( t, "Holders" );
	// The cave row (#5880) rides the same list, after the service row.
	assert.deepEqual( rows( holder.step() ), [
		[ "npc-fortress-tax", false ],
		[ "npc-fortress-staff", false ],
		[ "npc-fortress-schedule", false ],
		[ "npc-fortress-dungeon", false ]
	] );
	// 5D7AD0 draws an ally's staff row red and 5D8930 ignores it.
	const ally = managerFixture( t, "Friends", [ {
		id: 4,
		name: "Friends",
		level: 1,
		master: "",
		model: 0,
		flags: 0
	} ] );
	assert.deepEqual( rows( ally.step() ), [
		[ "npc-fortress-tax", false ],
		[ "npc-fortress-staff", true ],
		[ "npc-fortress-schedule", false ],
		[ "npc-fortress-dungeon", false ]
	] );
	assert.deepEqual( rows( managerFixture( t, "Strangers" ).step() ), [] );
});

test("the tax row queries the fortress and the answer fills the window", t => {
	const { f, sent, step, answer } = managerFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-tax" } );
	assert.deepEqual( sent.at( -1 ), { kind: "fortress-tax", gid: MANAGER, fortress: 1 } );
	// Native shows the window before the answer, its buttons inert.
	let shown = step();
	assert.equal( shown.controls.find( c => c.id === "fortress-tax-modify" )?.disabled, true );
	shown = answer( { action: 0, result: 1, fortress: 1, taxRate: 10, gold: "4294967396" } );
	assert.equal( shown.controls.find( c => c.id === "fortress-tax-modify" )?.disabled, false );
	assert.equal( shown.controls.find( c => c.id === "fortress-tax-rate" )?.value, "30" );
	// The whole treasury, not 665470's low 32 bits (port-only).
	assert.ok( f.hasText( "4294967396" ) );
	assert.ok( f.hasText( "10" ) );
	assert.ok( shown.controls.some( c => c.id === "fortress-tax-help:19" && c.helpText ) );
});

test("the cave row queries, the answer fills the window and its buttons send the doors", t => {
	const { f, sent, step, answer } = managerFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-dungeon" } );
	assert.deepEqual( sent.at( -1 ), { kind: "fortress-dungeon-query", gid: MANAGER, fortress: 1 } );
	// The window shows before the answer, its buttons inert.
	let shown = step();
	assert.ok( f.hasText( "Asking the manager..." ) );
	assert.equal( shown.controls.find( c => c.id === "fortress-dungeon-create" ), undefined );
	shown = answer( { action: 0x1d, result: 1, creations: 1, dungeonOpen: false, freeAdmission: false } );
	assert.ok( f.hasText( "The cave is closed." ) );
	assert.ok( f.hasText( "Created today: 1" ) );
	// The commander creates; the window stands the cave up in place.
	f.ui.event( { kind: "activate", id: "fortress-dungeon-create" } );
	assert.deepEqual( sent.at( -1 ), { kind: "fortress-dungeon-create", gid: MANAGER, fortress: 1 } );
	shown = answer( { action: 0x1e, result: 1, created: true } );
	assert.ok( f.hasText( "The cave is open." ) );
	assert.ok( f.hasText( "Players inside: 0" ) );
	assert.ok( f.hasText( "Entry costs you 600,000 gold and your guild 3,000 GP." ) );
	// Entering sends the door and the entry answer closes the window.
	f.ui.event( { kind: "activate", id: "fortress-dungeon-enter" } );
	assert.deepEqual( sent.at( -1 ), { kind: "fortress-dungeon-enter", gid: MANAGER, fortress: 1 } );
	shown = answer( { action: 0x1f, result: 1 } );
	assert.equal( shown.controls.find( c => c.id === "fortress-dungeon-enter" ), undefined );
});

test("the seven tax target boxes are ticked from the fortress and drawn disabled at half alpha", t => {
	const { f, step, answer } = managerFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-tax" } );
	step();
	answer( { action: 0, result: 1, fortress: 1, taxRate: 10, gold: "100" } );
	const boxes = f.scenes.at( -1 ).quads.filter( q => /\/com_checkbutton_o(n|ff)\.texture$/.test( q.texture ) );
	assert.equal( boxes.length, 7 );
	// taxTargets 63 ticks boxes 0..5; box 6 stays off.
	assert.equal( boxes.filter( q => q.texture.endsWith( "_on.texture" ) ).length, 6 );
	// 665470 disables every box through CIFButton_SetEnabledWithFaceAlpha
	// (541640), whose disabled face alpha is 0x80.
	for ( const box of boxes ) assert.equal( box.color[3], 0x80 / 255 );
});

test("an unchanged rate is refused locally and a moved slider sends action 1", t => {
	const { f, sent, step, answer } = managerFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-tax" } );
	answer( { action: 0, result: 1, fortress: 1, taxRate: 10, gold: "500" } );
	const before = sent.length;
	f.ui.event( { kind: "activate", id: "fortress-tax-modify" } );
	step();
	f.ui.event( { kind: "activate", id: "fortress-tax-yes" } );
	step();
	assert.equal( sent.length, before, "664CE0 never sends an unchanged ratio" );
	f.ui.event( { kind: "edit", id: "fortress-tax-rate", value: "35", start: 2, end: 2, composing: false } );
	f.ui.event( { kind: "activate", id: "fortress-tax-modify" } );
	step();
	assert.ok( f.hasText( "Current tax rate [10]%" ) && f.hasText( "Changed tax rate [15]%" ) );
	f.ui.event( { kind: "activate", id: "fortress-tax-yes" } );
	assert.deepEqual( sent.at( -1 ), { kind: "fortress-tax-rate", gid: MANAGER, fortress: 1, rate: 15 } );
	const shown = answer( { action: 1, result: 1, taxRate: 15 } );
	assert.equal( shown.controls.find( c => c.id === "fortress-tax-rate" )?.value, "35" );
});

test("collection asks for an amount capped at the treasury and sends action 2", t => {
	const { f, sent, step, answer } = managerFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-tax" } );
	answer( { action: 0, result: 1, fortress: 1, taxRate: 0, gold: "1234" } );
	f.ui.event( { kind: "activate", id: "fortress-tax-collect" } );
	let shown = step();
	assert.equal( shown.controls.find( c => c.id === "fortress-tax-amount" )?.value, "1234" );
	f.ui.event( { kind: "edit", id: "fortress-tax-amount", value: "99999", start: 5, end: 5, composing: false } );
	shown = step();
	assert.equal( shown.controls.find( c => c.id === "fortress-tax-amount" )?.value, "1234" );
	f.ui.event( { kind: "edit", id: "fortress-tax-amount", value: "200", start: 3, end: 3, composing: false } );
	f.ui.event( { kind: "activate", id: "fortress-tax-yes" } );
	assert.deepEqual( sent.at( -1 ), { kind: "fortress-tax-collect", gid: MANAGER, fortress: 1, gold: "200" } );
	answer( { action: 2, result: 1, gold: "200" } );
	assert.ok( f.hasText( "1034" ) );
});

test("only the fortress commander may press the tax buttons", t => {
	// 665470 tests GuildMember_IsFortressRole1, not the guild grade: the
	// leader without the commander role is refused.
	const { f, step, answer } = managerFixture( t, "Holders", [], 0 );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-tax" } );
	const shown = answer( { action: 0, result: 1, fortress: 1, taxRate: 0, gold: "1" } );
	assert.equal( shown.controls.find( c => c.id === "fortress-tax-modify" )?.disabled, true );
	assert.equal( shown.controls.find( c => c.id === "fortress-tax-collect" )?.disabled, true );
});

test("leaving the manager closes the window", t => {
	const { f, step, answer } = managerFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-tax" } );
	answer( { action: 0, result: 1, fortress: 1, taxRate: 0, gold: "1" } );
	f.state.gameplay.npcConversation = null;
	const shown = step();
	assert.ok( !shown.controls.some( c => c.id === "fortress-tax-modify" ) );
});

test("the levy edit keeps digits and never exceeds the treasury", () => {
	assert.equal( fortressTaxAmount( "12a3", "500" ), "123" );
	assert.equal( fortressTaxAmount( "0007", "500" ), "7" );
	assert.equal( fortressTaxAmount( "9999", "500" ), "500" );
	assert.equal( fortressTaxAmount( "", "500" ), "" );
});

test("rate and levy answers report through the native messages", () => {
	const copy = key => COPY[key] ?? key;
	/** @type {import("../../src/engine/foundation/gameplay/fortress.ts").FortressState} */
	let state = taxState( "Holders" );
	/** @type {number | null} */
	let tracked = null;
	const fold = bytes => {
		state = {
			...state,
			...fortress.fortressPacket( state, { opcode: 0xb1e1, payload: Uint8Array.from( bytes ) } )
		};
		const result = taxNotice.fortressTaxNotice( state, tracked );
		tracked = result.fortress;
		return result.notice && noticeText( copy, result.notice );
	};
	// A rate answer before any query fills no window: 665730 stays silent.
	assert.equal( fold( [ 1, 1, 5, 0 ] ), null );
	assert.equal( fold( [ 0, 1, 1, 0, 0, 0, 10, 0, 0x10, 0x27, 0, 0, 0, 0, 0, 0 ] ), null );
	assert.equal( tracked, 1 );
	assert.equal( fold( [ 1, 1, 0xfb, 0xff ] ), "Tax rate of [Jangan] has been changed to [-5]%." );
	assert.equal( fold( [ 2, 1, 0x10, 0x27, 0, 0, 0, 0, 0, 0 ] ), "[10000] gold was levied as the tax." );
});

test("the window names the tax period before anyone asks", t => {
	const { f, step } = managerFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-tax" } );
	step();
	assert.ok( f.hasText( "Period of tax levying" ) );
	assert.ok( f.hasText( TAX_DAYS ) );
});

/*
================
taxWeekdays

The weekdays of a schedule.cfg text's own tax job, or undefined when that
block does not run every week. Another job's days never count.
================
*/
function taxWeekdays( schedule ) {
	const job = /Schedule AllowSiegeTaxJob\s*\{([^]*?)\n\}/.exec( schedule )?.[1] ?? "";
	const days = /Weekly\s+1,\s*\{([^}]*)\}/.exec( job )?.[1];
	return days?.split( "," ).map( day => day.trim() ).filter( Boolean ).map( day => WEEKDAYS[Number( day )] );
}

test("the named tax day is the server schedule's", () => {
	const schedule = readFileSync( SCHEDULE, "utf8" );
	assert.deepEqual( taxWeekdays( schedule ), [ "Wednesday" ] );
	assert.ok( TAX_DAYS.startsWith( "Wednesday" ) );
	// The jobs after it run on Wednesdays too and must not answer for it.
	const start = schedule.indexOf( "Schedule AllowSiegeTaxJob" );
	const changed = line => schedule.slice( 0, start ) + schedule.slice( start ).replace( /\tWeekly.*/, line );
	for ( const line of [ "", "\tWeekly\t\t2, {3, }", "\tDaily\t\t1,1" ] ) {
		assert.notEqual( changed( line ), schedule );
		assert.equal( taxWeekdays( changed( line ) ), undefined );
	}
	assert.deepEqual( taxWeekdays( changed( "\tWeekly\t\t1, {6, }" ) ), [ "Saturday" ] );
});

test("a refusal on the wrong day names the tax day", () => {
	const portCopy = createPortCopy();
	const said = bytes => {
		const { service } = fortress.fortressPacket(
			taxState( "Holders" ),
			{ opcode: 0xb1e1, payload: Uint8Array.from( bytes ) }
		) ?? {};
		const notice = taxNotice.fortressTaxRefusal( service );
		return notice && noticeText( portCopy, notice );
	};
	const day = "Fortress taxes can only be changed or collected on Wednesdays (server time).";
	assert.equal( said( [ 1, 2, 8 ] ), day );
	assert.equal( said( [ 2, 2, 8 ] ), day );
	// Another refusal, another service's code 8 and a done answer keep their
	// own lines.
	assert.equal( said( [ 2, 2, 6 ] ), null );
	assert.equal( said( [ 3, 2, 8 ] ), null );
	assert.equal( said( [ 2, 1, 0x10, 0x27, 0, 0, 0, 0, 0, 0 ] ), null );
	assert.equal( taxNotice.fortressTaxRefusal( undefined ), null );
});

test("the tax requests are 0x71E1 actions 0, 1 and 2", () => {
	const frame = request => [ ...services.fortressServiceRequest( request ).payload ];
	assert.deepEqual( frame( { target: MANAGER, action: 0, fortress: 1 } ), [ 23, 0, 0, 0, 0, 1, 0, 0, 0 ] );
	assert.deepEqual( frame( { target: MANAGER, action: 1, fortress: 1, word: -5 } ), [
		23,
		0,
		0,
		0,
		1,
		1,
		0,
		0,
		0,
		0xfb,
		0xff
	] );
	assert.deepEqual( frame( { target: MANAGER, action: 2, fortress: 1, gold: "200" } ), [
		23,
		0,
		0,
		0,
		2,
		1,
		0,
		0,
		0,
		200,
		0,
		0,
		0,
		0,
		0,
		0,
		0
	] );
});

test("the staff employ question grows to its widest line, as 52BCF0 grows the box", t => {
	const { f, step } = managerFixture( t, "Holders" );
	step();
	// 5D8930 opens the staff window (its target) before a hire row asks.
	f.ui.event( { kind: "activate", id: "npc-fortress-staff" } );
	step();
	// 5D3880 shows UIIT_MSG_FORT_MANAGER_EMPLOY_WINDOW in a plain simple box.
	f.ui.event( { kind: "activate", id: "npc-fortress-hire:1" } );
	const presentation = step();
	assert.ok( presentation?.controls.some( c => c.id === "fortress-staff-yes" ), "the question is up" );
	const frame = f.scenes.at( -1 ).quads.filter( q => q.texture.includes( "messagebox" ) );
	assert.ok( frame.length > 0, "the box frame is drawn" );
	const width = Math.max( ...frame.map( q => q.rect[0] + q.rect[2] ) ) - Math.min( ...frame.map( q => q.rect[0] ) );
	// 6888C0 seeds 360; 52BCF0 widens to the widest line plus 60.
	const glyphs = fontAtlas.fonts["0"].glyphs;
	const advance = line =>
		Array.from( line ).reduce( ( sum, c ) => sum + (glyphs[c.codePointAt( 0 )] ?? glyphs["63"]).advanceX, 0 );
	const lines = fortressWarFormat( TEXT.UIIT_MSG_FORT_MANAGER_EMPLOY_WINDOW, [
		TEXT.SN_FORTRESS_MANAGER_NPC_NAME_BATTLEAID,
		30000,
		3000
	] ).split( "\n" );
	const widest = Math.max( ...lines.map( advance ) );
	assert.ok( widest + 60 > 360, "the employ text is wider than the minimum box's body" );
	assert.equal( width, Math.ceil( widest ) + 60 );
});

test("a fortress whose forge group has no trainer rows offers no trainer hire, as 5D7AD0 skips it", t => {
	const { f, step } = managerFixture( t, "Holders", [], 1, MANAGER_FORGE.filter( item => item.staff === "smith" ) );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-staff" } );
	const ids = step()?.controls.map( c => c.id ).filter( id => id.startsWith( "npc-fortress-hire:" ) );
	assert.deepEqual( ids, [ "npc-fortress-hire:1", "npc-fortress-hire:2" ] );
});

test("a fortress the forge table does not name offers the battle aide alone", t => {
	const { f, step } = managerFixture( t, "Holders", [], 1, MANAGER_FORGE.filter( item => item.fortress !== 1 ) );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-staff" } );
	const ids = step()?.controls.map( c => c.id ).filter( id => id.startsWith( "npc-fortress-hire:" ) );
	assert.deepEqual( ids, [ "npc-fortress-hire:1" ] );
});

test("the staff hire rows quote the filled fee, as 5D7AD0 prints it", t => {
	const { f, step } = managerFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-staff" } );
	const presentation = step();
	const rows = [ 1, 2, 4 ].map( flag => presentation?.controls.find( c => c.id === "npc-fortress-hire:" + flag ) );
	assert.ok( rows.every( Boolean ), "the three hire rows" );
	// 5D7AD0 swprintfs SN_FORTRESS_MANAGER_EMPLOY_FEE with 0x7530 and 0xBB8.
	const fee = fortressWarFormat( TEXT.SN_FORTRESS_MANAGER_EMPLOY_FEE, [ 30000, 3000 ] );
	for ( const row of rows ) {
		assert.ok( row.label.endsWith( " " + fee ), row.label );
		assert.ok( !row.label.includes( "%d" ), row.label );
	}
});

test("the blessing row lists the fortress's priced buffs and one click sends one", t => {
	const { f, sent, step } = managerFixture( t, "Holders" );
	// A build without the blessing skills shows no row (the first manager test).
	f.state.gameplay.skillCatalog = [ [ 11, "PHYSICAL_DMG_UP" ], [ 12, "HIT" ] ].map( ( [id, code] ) => ({
		id,
		name: `SKILL_FORT_BUFF_${code}_01`,
		nameSymbol: `SN_SKILL_FORT_BUFF_${code}_01`
	}) );
	assert.deepEqual( rows( step() ).map( row => row[0] ), [
		"npc-fortress-tax",
		"npc-fortress-staff",
		"npc-fortress-schedule",
		"npc-fortress-blessing",
		"npc-fortress-dungeon"
	] );
	f.ui.event( { kind: "activate", id: "npc-fortress-blessing" } );
	const listed = step().controls.filter( c => c.id.startsWith( "npc-fortress-bless:" ) );
	assert.deepEqual( listed.map( c => c.id ), [ "npc-fortress-bless:1", "npc-fortress-bless:3" ] );
	assert.ok( listed[0].label.endsWith( " Buff (700000 Gold, 1800 GP req'd)" ), listed[0].label );
	const before = sent.length;
	f.ui.event( { kind: "activate", id: "npc-fortress-bless:3" } );
	f.ui.event( { kind: "activate", id: "npc-fortress-bless:3" } );
	assert.deepEqual( sent.slice( before ), [ {
		kind: "fortress-blessing",
		gid: MANAGER,
		fortress: 1,
		blessing: 3
	} ] );
	assert.ok( step().controls.some( c => c.id === "npc-fortress-tax" ), "back at the manager's rows" );
});

test("the war schedule's applicant list is CIFScrollManager 554 with its scroll bar (651450, 6F3620)", t => {
	const { f, step, answer } = managerFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-schedule" } );
	const applicants = Array.from( { length: 12 }, ( _, i ) => ({ name: "G" + i, level: 1, side: i % 2 }) );
	let shown = answer( {
		action: 5,
		result: 1,
		schedules: [ Array( 8 ).fill( 0 ), Array( 8 ).fill( 0 ) ],
		applicants
	} );
	const rect = id => shown.controls.find( c => c.id === id )?.rect;
	const list = rect( "fortress-schedule-list" ), frame = rect( "fortress-schedule-close" );
	assert.ok( list && frame, "the applicant list region is laid out" );
	// iffortressbusiness.txt id 554: 305 x 185; zero header and insets put the
	// bar at the right edge, the down arrow ending at the list's bottom.
	assert.deepEqual( list.slice( 2 ), [ 305, 185 ] );
	const [lx, ly, lw, lh] = list;
	assert.deepEqual( rect( "fortress-schedule-up" ), [ lx + lw - 16, ly, 16, 16 ] );
	assert.deepEqual( rect( "fortress-schedule-thumb" ), [ lx + lw - 16, ly + 16, 16, 16 ] );
	assert.deepEqual( rect( "fortress-schedule-down" ), [ lx + lw - 16, ly + lh - 16, 16, 16 ] );
	assert.equal(
		shown.controls.some( c => c.id === "fortress-schedule-prev" || c.id === "fortress-schedule-next" ),
		false
	);
	// 651450: eight 23-pixel rows show; the arrow moves one row.
	f.ui.event( { kind: "activate", id: "fortress-schedule-down" } );
	shown = step();
	assert.deepEqual( rect( "fortress-schedule-thumb" ).slice( 0, 1 ), [ lx + lw - 16 ] );
	assert.ok( rect( "fortress-schedule-thumb" )[1] > ly + 16, "the thumb follows the first shown row" );
	f.ui.event( { kind: "scroll", x: lx + 10, y: ly + 10, delta: 1 } );
	f.ui.event( { kind: "scroll", x: lx + 10, y: ly + 10, delta: 1 } );
	f.ui.event( { kind: "scroll", x: lx + 10, y: ly + 10, delta: 1 } );
	shown = step();
	assert.deepEqual(
		rect( "fortress-schedule-thumb" ),
		[ lx + lw - 16, ly + lh - 32, 16, 16 ],
		"four rows down is the end of twelve"
	);
});

test("the war schedule writes its texts as native does (656140, iffortressbusiness.txt)", t => {
	const { f, step, answer } = managerFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-schedule" } );
	answer( {
		action: 5,
		result: 1,
		schedules: [ Array( 8 ).fill( 0 ), Array( 8 ).fill( 0 ) ],
		applicants: [ { name: "Sieger", level: 3, side: 0 }, { name: "Helper", level: 4, side: 1 } ]
	} );
	// CIFFortressBusinessSlot (656140): "LV%d", then RESPECT_WAR for a
	// side-0 guild and RESPECT_ALLY for side 1, in the slot's 84-pixel static.
	for ( const key of [ "UIIT_STT_GUILD_RESPECT_WAR", "UIIT_STT_GUILD_RESPECT_ALLY" ] ) {
		assert.ok( f.hasText( TEXT[key] ), key );
	}
	assert.ok( f.hasText( "LV3" ) && f.hasText( "LV4" ) );
	assert.equal( f.hasText( TEXT.UIIT_CTL_FORT_OFFICAL_OCCUPYAPPLY ), false );
	// The applicant label (31,227,142,14) is one line, as CIFStatic draws it.
	assert.ok( f.hasText( TEXT.UIIT_STT_FORT_MANAGER_WAR_APPLYGUILD ) );
});

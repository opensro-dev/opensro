/*
===========================================================================

fortress-production.test.mjs - the smith's and trainer's production window

The talk rows (5D8C86), the 0x71E1 query whose answer opens
CIFFortressMakeItemWnd, the make and cancel boxes (MsgBoxMakeItem /
MsgBoxMakeItemCancel), the local countdown (65A5E0) and the collect
request, through the production HUD.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
const fortress = await import( "../../src/engine/foundation/gameplay/fortress.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );

// The holder hired its aide, smith and trainer (staffFlags bits 1, 2, 4;
// #5355: staff serve only once hired).
const STAFF_HIRED = 7;
const production = await import( "../../src/engine/foundation/gameplay/fortress-production.ts" );

const SMITH = 31;
const SELF = 5;
const ITEM = 9001;
const SMITH_CAPABILITY = 0x2000000;
const COPY = {
	UIIT_STT_REMAIN_TIME: "Remaining time",
	UIIT_STT_HOUR: "Hours",
	UIIT_STT_MINUTE: "Minutes",
	PARAM_DAY: "Day",
	PARAM_SECOND: "Second"
};

/*
================
smithFixture

An open talk menu with a fortress smith; the local guild holds Jangan when
holder is "Holders". Role 1 is the fortress commander, 8 the smith.
================
*/
function smithFixture( t, holder, member = { grade: 2, role: 1 } ) {
	const sent = [];
	const f = uiFixture( message => {
		if ( message.kind !== "gameplay" ) return;
		sent.push( message.command );
		const command = message.command;
		if ( command.kind === "fortress-production" && command.queryId !== undefined ) {
			const state = f.state.gameplay.fortress;
			f.state.gameplay.fortress = {
				...state,
				production: production.fortressProductionQuery(
					state.production,
					command.action === 0x11 ? "trainer" : "smith",
					command.queryId,
					command.fortress
				)
			};
		}
	} );
	t.after( () => f.dispose() );
	f.state.entities.push( { ...f.state.entities[0], gid: SMITH, refObjId: 2101, kind: "npc", name: "Smith" } );
	Object.assign( f.state.gameplay, {
		target: SMITH,
		targetCapabilities: SMITH_CAPABILITY,
		npcConversation: { phase: "menu", gid: SMITH },
		fortressForge: [
			{
				fortress: 1,
				refObjId: ITEM,
				gold: 100,
				gp: 10,
				minutes: 2,
				staff: "smith",
				name: "Siege Ram",
				maxStack: 5
			},
			{ fortress: 1, refObjId: 9002, gold: 100, gp: 10, minutes: 2, staff: "trainer", name: "Cart" },
			// Another fortress's row never shows here (5D7DF9 keys by fortress).
			{ fortress: 6, refObjId: 9003, gold: 100, gp: 10, minutes: 2, staff: "smith", name: "Bandit Flag" }
		],
		fortress: {
			...fortress.fortressBootstrap( {
				gameWorldData: [ { gameWorldId: 7, warName: "FORTRESS_JANGAN" } ],
				siegeFortressData: [ {
					fortressId: 1,
					codeName: "FORTRESS_JANGAN",
					nameStrId: "SN_FORTRESS_JANGAN",
					requestFee: 1,
					taxTargets: 63
				} ]
			} ),
			worldId: 7,
			staffFlags: STAFF_HIRED,
			wars: [ { id: 1, name: holder, flags: 0 } ],
			serviceSequence: 0
		},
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
				members: [ { id: SELF, name: "Player", level: 60, permissions: 31, ...member } ]
			}
		}
	} );
	let now = 0, last = null;
	const step = ( ms = 100 ) => {
		for ( let i = 0; i < 16; i++ ) last = f.ui.step( f.state, now += ms ) ?? last;
		return last;
	};
	const answer = service => {
		const state = f.state.gameplay.fortress;
		const sequence = state.serviceSequence + 1;
		f.state.gameplay.fortress = {
			...state,
			serviceSequence: sequence,
			service,
			production: production.fortressProductionSnapshot( state.production, service, sequence, now )
		};
		return step();
	};
	const receive = ( hex, receivedAt = now ) => {
		const next = fortress.fortressPacket( f.state.gameplay.fortress, {
			opcode: 0xb1e1,
			payload: Uint8Array.from( Buffer.from( hex, "hex" ) )
		}, receivedAt );
		assert.ok( next );
		f.state.gameplay.fortress = next;
	};
	return { f, sent, step, answer, receive };
}

/*
================
control
================
*/
function control( presentation, id ) {
	return presentation.controls.find( c => c.id === id );
}

test("the remaining time reads days, hours, rounded-up minutes, then seconds", () => {
	const copy = key => COPY[key] ?? key;
	assert.equal( production.fortressProductionTimeText( 90061, copy ), "Remaining time : 1Day 1Hours 1Minutes " );
	assert.equal( production.fortressProductionTimeText( 3660, copy ), "Remaining time : 1Hours 1Minutes " );
	assert.equal( production.fortressProductionTimeText( 61, copy ), "Remaining time : 2 Minutes" );
	assert.equal( production.fortressProductionTimeText( 59, copy ), "Remaining time : 59 Second" );
});

test("the count edit keeps two digits capped at twenty", () => {
	assert.equal( production.fortressProductionCount( "7" ), "7" );
	assert.equal( production.fortressProductionCount( "35" ), "20" );
	assert.equal( production.fortressProductionCount( "0a5" ), "5" );
	assert.equal( production.fortressProductionCount( "" ), "" );
});

test("the commander or the exact staff role may operate the window", () => {
	assert.equal( production.fortressProductionMayOperate( { role: 1 }, "smith" ), true );
	// 659D50 never reads the guild grade: a leader without a role may not.
	assert.equal( production.fortressProductionMayOperate( { role: 0 }, "smith" ), false );
	assert.equal( production.fortressProductionMayOperate( { role: 8 }, "smith" ), true );
	assert.equal( production.fortressProductionMayOperate( { role: 8 }, "trainer" ), false );
	assert.equal( production.fortressProductionMayOperate( { role: 0x18 }, "smith" ), false );
	assert.equal( production.fortressProductionMayOperate( undefined, "smith" ), false );
});

test("the smith's row is not offered to a guild that does not hold the fortress", t => {
	// #5355: staff serve only the holding guild that hired them, so a
	// stranger's talk lists no production row and sends nothing.
	const { sent, step } = smithFixture( t, "Strangers" );
	assert.equal( control( step(), "npc-fortress-production:smith" ), undefined );
	assert.equal( sent.length, 0 );
});

test("the query answer opens the window, and make, cancel and collect follow the order", t => {
	const { f, sent, step, answer } = smithFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-production:smith" } );
	assert.deepEqual( sent.at( -1 ), {
		kind: "fortress-production",
		queryId: 1,
		gid: SMITH,
		fortress: 1,
		action: 0x0d
	} );
	// Unlike the tax window, nothing shows before the answer.
	assert.equal( control( step(), "fortress-production-make:" + ITEM ), undefined );
	let shown = answer( { action: 0x0d, result: 1, fortress: 1, producing: false } );
	assert.equal( control( shown, "fortress-production-make:" + ITEM )?.disabled, false );
	assert.equal( control( shown, "fortress-production-make:9002" ), undefined, "the trainer's rows stay out" );

	f.ui.event( { kind: "activate", id: "fortress-production-make:" + ITEM } );
	step();
	f.ui.event( { kind: "edit", id: "fortress-production-count", value: "3", start: 1, end: 1, composing: false } );
	f.ui.event( { kind: "activate", id: "fortress-production-yes" } );
	assert.deepEqual( sent.at( -1 ), {
		kind: "fortress-production",
		gid: SMITH,
		fortress: 1,
		action: 0x0e,
		reference: ITEM,
		count: 3
	} );
	shown = answer( { action: 0x0e, result: 1, fortress: 1, reference: ITEM, quantity: 3, productionTime: "30" } );
	assert.equal( control( shown, "fortress-production-make:" + ITEM )?.disabled, true );
	assert.equal( control( shown, "fortress-production-cancel" )?.disabled, false );
	assert.equal( control( shown, "fortress-production-complete" ), undefined );

	f.ui.event( { kind: "activate", id: "fortress-production-cancel" } );
	step();
	f.ui.event( { kind: "activate", id: "fortress-production-yes" } );
	assert.deepEqual( sent.at( -1 ), {
		kind: "fortress-production",
		gid: SMITH,
		fortress: 1,
		action: 0x0f,
		reference: ITEM
	} );

	// 65A5E0 completes the order locally once its time runs out.
	step( 1000 );
	step( 1000 );
	shown = step( 1000 );
	f.ui.event( { kind: "activate", id: "fortress-production-complete" } );
	assert.deepEqual( sent.at( -1 ), {
		kind: "fortress-production",
		gid: SMITH,
		fortress: 1,
		action: 0x10,
		reference: ITEM,
		count: 3,
		stackLimit: 5
	} );
	answer( { action: 0x10, result: 1, fortress: 1, reference: ITEM, quantity: 3 } );
	shown = step();
	assert.equal( control( shown, "fortress-production-make:" + ITEM )?.disabled, false );
});

test("a member without the staff role sees the window but cannot make", t => {
	const { f, step, answer } = smithFixture( t, "Holders", { grade: 0, role: 0 } );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-production:smith" } );
	const shown = answer( { action: 0x0d, result: 1, fortress: 1, producing: false } );
	assert.equal( control( shown, "fortress-production-make:" + ITEM )?.disabled, true );
});

test("a refused query opens nothing and leaving the smith closes the window", t => {
	const { f, step, answer } = smithFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-production:smith" } );
	assert.equal( control( answer( { action: 0x0d, result: 2, code: 1 } ), "fortress-production-close" ), undefined );
	f.ui.event( { kind: "activate", id: "npc-fortress-production:smith" } );
	assert.ok(
		control( answer( { action: 0x0d, result: 1, fortress: 1, producing: false } ), "fortress-production-close" )
	);
	f.state.gameplay.target = 0;
	assert.equal( control( step(), "fortress-production-close" ), undefined );
});

test("two collection replies before one UI observation remove both items", t => {
	const { f, step, receive } = smithFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-production:smith" } );
	// Query: fortress 1, item 9001, two completed items, zero seconds left.
	receive( "0d010100000001292300000200010000000000000000" );
	assert.ok( control( step(), "fortress-production-complete" ) );
	receive( "100101000000292300000100" );
	receive( "100101000000292300000100" );
	const shown = step();
	assert.equal( control( shown, "fortress-production-complete" ), undefined );
	assert.equal( control( shown, "fortress-production-make:" + ITEM )?.disabled, false );
});

test("reopening waits for its query despite an earlier mutation refusal", t => {
	const { f, step, receive } = smithFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-production:smith" } );
	receive( "0d010100000000" );
	step();
	f.ui.event( { kind: "activate", id: "fortress-production-close" } );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-production:smith" } );
	receive( "100209" );
	assert.equal( control( step(), "fortress-production-close" ), undefined );
	// A successful query for another fortress cannot open this window.
	receive( "0d010200000000" );
	assert.equal( control( step(), "fortress-production-close" ), undefined );
	receive( "0d010100000000" );
	// Another service reply in the same drain cannot hide the correct query.
	receive( "11010100000000" );
	assert.ok( control( step(), "fortress-production-close" ) );
});

test("every role dialog choice sends its native role, including clear", t => {
	const { f, sent, step } = smithFixture( t, "Holders", { grade: 0, role: 1 } );
	f.state.gameplay.social.guild.members.push( {
		id: 22,
		name: "Other",
		level: 60,
		grade: 10,
		permissions: 0,
		role: 0
	} );
	for ( const member of f.state.gameplay.social.guild.members ) Object.assign( member, { grant: "", donated: 0 } );
	step();
	f.ui.event( { kind: "activate", id: "open-window:Guild" } );
	step();
	f.ui.event( { kind: "activate", id: "social-member:22" } );
	f.ui.event( { kind: "activate", id: "guild-dialog:role" } );
	step();
	for ( const [index, role] of [ 2, 4, 8, 16, 32, 0 ].entries() ) {
		f.ui.event( { kind: "activate", id: "guild-role-choice:" + index } );
		const shown = step();
		assert.equal( control( shown, "guild-role-choice:" + index )?.selected, true );
		f.ui.event( { kind: "activate", id: "guild-role" } );
		assert.deepEqual( sent.at( -1 ), { kind: "guild-role", id: 22, role } );
	}
});

test("a guild without a fortress cannot pick the manager radios", t => {
	const { f, sent, step } = smithFixture( t, "Others", { grade: 0, role: 1 } );
	f.state.gameplay.social.guild.members.push( {
		id: 22,
		name: "Other",
		level: 60,
		grade: 10,
		permissions: 0,
		role: 0
	} );
	for ( const member of f.state.gameplay.social.guild.members ) Object.assign( member, { grant: "", donated: 0 } );
	step();
	f.ui.event( { kind: "activate", id: "open-window:Guild" } );
	step();
	f.ui.event( { kind: "activate", id: "social-member:22" } );
	f.ui.event( { kind: "activate", id: "guild-dialog:role" } );
	const shown = step();
	assert.deepEqual(
		[ 0, 1, 2, 3, 4 ].map( index => control( shown, "guild-role-choice:" + index )?.disabled ),
		[ false, true, true, true, false ]
	);
	f.ui.event( { kind: "activate", id: "guild-role-choice:1" } );
	f.ui.event( { kind: "activate", id: "guild-role" } );
	assert.notDeepEqual( sent.at( -1 ), { kind: "guild-role", id: 22, role: 4 } );
});

test("a closed interaction's query refusal cannot cancel the next query", t => {
	const { f, sent, step, receive } = smithFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-production:smith" } );
	assert.equal( sent.at( -1 ).queryId, 1 );
	f.state.gameplay.target = 0;
	step();
	f.state.gameplay.target = SMITH;
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-production:smith" } );
	assert.equal( sent.at( -1 ).queryId, 2 );
	// Query A's refusal arrives after B was dispatched, but before B's reply.
	receive( "0d0203" );
	assert.equal( control( step(), "fortress-production-close" ), undefined );
	receive( "0d010100000000" );
	assert.ok( control( step(), "fortress-production-close" ) );
});

test("the trainer countdown uses simulation time even when UI time differs", t => {
	const { f, sent, step, receive } = smithFixture( t, "Holders", { grade: 10, role: 16 } );
	Object.assign( f.state, { simulationTimeMs: 1000 } );
	f.state.gameplay.targetCapabilities = 0x4000000;
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-production:trainer" } );
	assert.deepEqual( sent.at( -1 ), {
		kind: "fortress-production",
		queryId: 1,
		gid: SMITH,
		fortress: 1,
		action: 0x11
	} );
	// Trainer item 9002, one item, two seconds from simulation time 500.
	receive( "110101000000012a2300000100000200000000000000", 500 );
	assert.ok( control( step(), "fortress-production-cancel" ) );
	assert.equal( control( step( 1000 ), "fortress-production-complete" ), undefined );
	Object.assign( f.state, { simulationTimeMs: 2500 } );
	assert.equal( control( step(), "fortress-production-complete" )?.disabled, false );
	f.ui.event( { kind: "activate", id: "fortress-production-complete" } );
	assert.deepEqual( sent.at( -1 ), {
		kind: "fortress-production",
		gid: SMITH,
		fortress: 1,
		action: 0x14,
		reference: 9002,
		count: 1,
		stackLimit: 1
	} );
});

/*
================
bagShown

The main popup's bag: its first bag slot (slot 13, after the 13 equipment
slots) is a control while the inventory is drawn.
================
*/
function bagShown( presentation ) {
	return presentation.controls.some( c => c.id === "slot:13" );
}

test("the inventory key opens the bag beside the production window and closes it again", t => {
	const { f, step, answer } = smithFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-production:smith" } );
	let shown = answer( { action: 0x0d, result: 1, fortress: 1, producing: false } );
	assert.equal( bagShown( shown ), false, "the window opens without the bag" );
	// 680C7A -> CGInterface_ToggleInventoryTab (69C8B0) toggles the main
	// popup and looks at no other window.
	f.ui.event( { kind: "key", code: "KeyI" } );
	shown = step();
	assert.ok( control( shown, "fortress-production-close" ), "the production window stays open" );
	assert.ok( bagShown( shown ), "the bag opens beside it" );
	f.ui.event( { kind: "key", code: "KeyI" } );
	shown = step();
	assert.ok( control( shown, "fortress-production-close" ) );
	assert.equal( bagShown( shown ), false, "the key closes the bag again" );
	f.ui.event( { kind: "key", code: "KeyI" } );
	step();
	f.ui.event( { kind: "activate", id: "companion-close" } );
	shown = step();
	assert.ok( control( shown, "fortress-production-close" ), "the bag's close leaves the production window" );
	assert.equal( bagShown( shown ), false, "and shuts the bag" );
});

test("a main popup tab beside the production window leaves the production window open", t => {
	const { f, step, answer } = smithFixture( t, "Holders" );
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-production:smith" } );
	answer( { action: 0x0d, result: 1, fortress: 1, producing: false } );
	f.ui.event( { kind: "key", code: "KeyI" } );
	step();
	// CIFMainPopup_ShowTab (589960) shows and hides only the popup's own
	// panes; CIFFortressMakeItemWnd is not one of them.
	f.ui.event( { kind: "activate", id: "select-window:Character" } );
	let shown = step();
	assert.ok( control( shown, "fortress-production-close" ), "the production window stays open" );
	assert.equal( bagShown( shown ), false, "the popup shows the character page" );
	f.ui.event( { kind: "activate", id: "select-window:Inventory" } );
	shown = step();
	assert.ok( control( shown, "fortress-production-close" ) );
	assert.ok( bagShown( shown ), "back on the bag" );
	// The production window's own close leaves the popup.
	f.ui.event( { kind: "activate", id: "fortress-production-close" } );
	shown = step();
	assert.equal( control( shown, "fortress-production-close" ), undefined );
	assert.ok( bagShown( shown ), "the bag stays open" );
});

test("the siege weapon list scrolls by its arrows, the wheel and the thumb", t => {
	const { f, step, answer } = smithFixture( t, "Holders" );
	// Ten smith rows: three more than the seven the list shows.
	for ( let i = 1; i < 10; i++ ) {
		f.state.gameplay.fortressForge.push( {
			fortress: 1,
			refObjId: ITEM + 100 + i,
			gold: 100,
			gp: 10,
			minutes: 2,
			staff: "smith",
			name: "Row " + i
		} );
	}
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-production:smith" } );
	let shown = answer( { action: 0x0d, result: 1, fortress: 1, producing: false } );
	const first = presentation => presentation.controls.find( c => c.id.startsWith( "fortress-production-item:" ) )?.id;
	// CIFScrollManager_OnCreate (6F3990) creates its GDR_VSCROLL (id 10).
	for ( const part of [ "up", "down", "thumb" ] ) {
		assert.ok( control( shown, "fortress-production-" + part ), "the list has its scroll " + part );
	}
	// CIFControlList_SetInsets (6F3620) with the window's zero insets and header
	// (65AF21, 65AF32) puts the scroll at the manager's right edge, 16 below its
	// top, H - 48 tall; the up arrow sits 16 above it (ifverticalscroll id 0) and
	// SetVerticalRangeAndBounds (544C10) puts the down arrow 16 below the track.
	const [lx, ly, lw, lh] = control( shown, "fortress-production-list" ).rect;
	assert.deepEqual( [ lw, lh ], [ 357, 226 ], "the list is the authored scroll manager" );
	assert.deepEqual( control( shown, "fortress-production-up" ).rect, [ lx + lw - 16, ly, 16, 16 ] );
	assert.deepEqual( control( shown, "fortress-production-down" ).rect, [ lx + lw - 16, ly + lh - 16, 16, 16 ] );
	assert.deepEqual( control( shown, "fortress-production-thumb" ).rect, [ lx + lw - 16, ly + 16, 16, 16 ] );
	assert.equal( first( shown ), "fortress-production-item:" + ITEM );
	f.ui.event( { kind: "activate", id: "fortress-production-down" } );
	assert.equal( first( shown = step() ), "fortress-production-item:" + (ITEM + 101) );
	f.ui.event( { kind: "activate", id: "fortress-production-up" } );
	assert.equal( first( shown = step() ), "fortress-production-item:" + ITEM );
	const list = control( shown, "fortress-production-item:" + ITEM ).rect;
	f.ui.event( { kind: "scroll", x: list[0] + 4, y: list[1] + 4, delta: 1 } );
	assert.equal( first( shown = step() ), "fortress-production-item:" + (ITEM + 101) );
	f.ui.event( { kind: "drag", id: "fortress-production-thumb", dx: 0, dy: 1000 } );
	f.ui.event( { kind: "drag-end", id: "fortress-production-thumb", x: 0, y: 0 } );
	assert.equal( first( step() ), "fortress-production-item:" + (ITEM + 103), "the thumb stops at the last page" );
});

test("worker query correlation follows accepted dispatches without changing native bytes", async t => {
	const { createGameplay } = await import(
		"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
	);
	const sent = [];
	let blocked = false;
	const game = createGameplay( frame => {
		if ( blocked ) throw Error( "backpressure" );
		sent.push( frame );
	} );
	t.after( () => game.dispose() );
	const pose = { regionId: 0x6b4f, x: 60, y: 10, z: 100, angle: 0 };
	game.bootstrap( {} );
	game.seed( { ...pose, gid: SELF, refObjId: 1907, kind: "player", name: "Player", heading: 0 } );
	game.command( { kind: "select", gid: SMITH }, 0, {
		...pose,
		gid: SMITH,
		refObjId: 2101,
		kind: "npc",
		name: "Smith",
		heading: 0
	} );
	const grant = Buffer.alloc( 11 );
	grant[0] = 1;
	grant.writeUInt32LE( SMITH, 1 );
	grant.writeUInt32LE( SMITH_CAPABILITY, 6 );
	game.receive( { opcode: 0xb45a, payload: grant }, 1 );
	const query = id =>
		game.command(
			{
				kind: "fortress-production",
				gid: SMITH,
				fortress: 1,
				action: 0x0d,
				queryId: id
			},
			2,
			undefined
		);
	query( 1 );
	blocked = true;
	assert.throws( () => query( 2 ), /backpressure/ );
	blocked = false;
	query( 3 );
	assert.deepEqual(
		sent.slice( 1 ).map( frame => [ frame.opcode, Buffer.from( frame.payload ).toString( "hex" ) ] ),
		[
			[ 0x71e1, "1f0000000d01000000" ],
			[ 0x71e1, "1f0000000d01000000" ]
		]
	);
	game.receive( { opcode: 0xb1e1, payload: Uint8Array.from( [ 0x0d, 2, 3 ] ) }, 3 );
	assert.equal( game.take()?.fortress?.production?.smith?.query?.id, 1 );
	game.receive( { opcode: 0xb1e1, payload: Uint8Array.from( [ 0x0d, 1, 1, 0, 0, 0, 0 ] ) }, 4 );
	const state = game.take();
	assert.equal( state?.fortress?.production?.smith?.query?.id, 3 );
	assert.deepEqual( state?.fortress?.production?.smith?.pending, [] );
	game.bootstrap( {} );
	assert.equal( game.take()?.fortress?.production, undefined );
});

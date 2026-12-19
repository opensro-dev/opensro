/*
===========================================================================

chat-layout.test.mjs - native and compact chat geometry

Check the published controls, wrapping and editor bounds together so a
smaller viewport cannot leave input geometry behind the visible artwork.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";

const { chatLayout } = await import( "../../src/engine/foundation/ui/chat-layout.ts" );
const { decodeAuthoredLayout } = await import( "../../src/engine/foundation/ui/authored-layout.ts" );
const layout = decodeAuthoredLayout(
	readPublishedAssetJsonSync( "/assets/cif/layouts/ifchatviewer.json" )
);

/*
================
input
================
*/
/**
 * @param {Partial<import('../../src/engine/foundation/ui/chat-layout.ts').ChatLayoutInput>} overrides
 * @returns {import('../../src/engine/foundation/ui/chat-layout.ts').ChatLayoutInput}
 */
function input( overrides = {} ) {
	return {
		layout,
		width: 1024,
		height: 768,
		rows: 2,
		tab: 0,
		input: "",
		lines: [],
		welcome: "Welcome",
		copy: key => key,
		size: () => [ 16, 16 ],
		text: () => [],
		hover: null,
		pressed: null,
		measure: value => value.length * 7,
		...overrides
	};
}

test("omitted compact preserves native geometry even in a narrow viewport", () => {
	for ( const width of [ 375, 1024 ] ) {
		const result = chatLayout( input( { width } ) );
		assert.deepEqual( result.scrolling.bounds, [ 0, 542, 399, 154 ] );
		assert.deepEqual( result.controls.find( c => c.id === "chat-text" )?.rect, [ 22, 699, 373, 14 ] );
		assert.deepEqual( result.controls.find( c => c.id === "chat-tab:3" )?.rect, [ 198, 542, 52, 20 ] );
		assert.ok( result.blocks.some( r => r.join() === "18,696,381,20" ) );
	}
	const native = chatLayout( input() );
	assert.deepEqual( chatLayout( input( { compact: { bottom: 52, maxRows: 6 } } ) ), native );
});

test("compact portrait fits chrome, controls and editor above the reserved bottom", () => {
	const state = input( {
		width: 375,
		height: 667,
		rows: 6,
		compact: { bottom: 140, maxRows: 2 },
		input: "x".repeat( 90 ),
		editState: { focused: true, start: 85, end: 90, composing: true }
	} );
	const result = chatLayout( state );
	assert.equal( state.rows, 6 );
	assert.deepEqual( result.scrolling.bounds, [ 0, 353, 375, 154 ] );
	const edit = result.controls.find( c => c.id === "chat-text" );
	assert.deepEqual( edit?.rect, [ 22, 510, 349, 14 ] );
	for ( const r of [ ...result.blocks, ...result.controls.map( c => c.rect ) ] ) {
		assert.ok( r[0] >= 0 && r[1] >= 0 );
		assert.ok( r[0] + r[2] <= 375 && r[1] + r[3] <= 527, JSON.stringify( r ) );
	}
	const ink = result.quads.filter( q => q.texture === "" );
	assert.ok( ink.length >= 3, "selection, caret and composition remain clipped to the resized editor" );
	for ( const q of ink ) assert.deepEqual( q.clip, edit?.rect );
});

test("compact wrapping retains sender identity and scrolls by displayed rows", () => {
	const lines = Array.from( { length: 10 }, () => ({
		channel: 6,
		name: "Peer",
		text: "x".repeat( 46 ),
		outgoing: false
	}) );
	const native = chatLayout( input( { lines, welcome: "" } ) );
	const state = input( {
		width: 375,
		height: 667,
		lines,
		welcome: "",
		compact: { bottom: 100, maxRows: 1 }
	} );
	const compact = chatLayout( state );
	const visible = compact.controls.filter( c => c.id.startsWith( "chat-line:" ) );
	assert.equal( visible.length, 4 );
	assert.ok( compact.scrolling.range > native.scrolling.range );
	for ( const row of visible ) {
		assert.equal( row.whisperTarget, "Peer" );
		assert.equal( row.rect[2], 341 );
		assert.ok( state.measure( row.label ) <= row.rect[2] );
	}
	const older = chatLayout( { ...state, offset: 999 } );
	assert.equal( older.controls.filter( c => c.id.startsWith( "chat-line:" ) ).length, 4 );
});

test("kept wraps rebuild identically while measuring only the new line (#3176)", () => {
	const lines = Array.from( { length: 128 }, ( _, i ) => ({
		channel: 6,
		name: "Peer" + (i % 7),
		text: ("silk road caravan talk " + i + " ").repeat( 3 ).trim(),
		outgoing: false
	}) );
	const wrapCache = new Map();
	let measured = 0;
	const counting = value => {
		measured += value.length;
		return value.length * 7;
	};
	const first = chatLayout( input( { lines, welcome: "", wrapCache, measure: counting } ) );
	const firstCost = measured;
	const grown = [ ...lines.slice( 1 ), {
		channel: 6,
		name: "Peer1",
		text: "one fresh line over the road",
		outgoing: false
	} ];
	const second = chatLayout( input( { lines: grown, welcome: "", wrapCache, measure: counting } ) );
	// The rebuild wrapped only the fresh line: nowhere near the whole
	// log's glyphs again (the eight displayed rows still measure their
	// hover widths, one new line's worth beside).
	assert.ok(
		measured - firstCost < firstCost / 4,
		`rebuild measured ${measured - firstCost} of ${firstCost} glyphs`
	);
	// And what it shows is the uncached layout, row for row.
	const plain = chatLayout( input( { lines: grown, welcome: "" } ) );
	assert.deepEqual( second.controls, plain.controls );
	assert.deepEqual( second.quads, plain.quads );
	assert.ok( first.controls.length > 0 );
});

test("compact landscape limits row groups by height without changing the requested size", () => {
	const state = input( { width: 667, height: 375, rows: 6, compact: { bottom: 140, maxRows: 6 } } );
	const result = chatLayout( state );
	assert.equal( state.rows, 6 );
	assert.deepEqual( result.scrolling.bounds, [ 0, 5, 399, 210 ] );
	assert.deepEqual( result.controls.find( c => c.id === "chat-text" )?.rect, [ 22, 218, 373, 14 ] );
	assert.deepEqual( chatLayout( { ...state, height: 667 } ).scrolling.bounds, [ 0, 129, 399, 378 ] );
});

const EVENT_LINES = [
	{ channel: 1, name: "Peer", text: "hello all", outgoing: false },
	{ channel: 4, name: "Peer", text: "hello party", outgoing: false },
	{
		channel: 7,
		name: "",
		text: "Looter has dropped D6 Star Blade (Seal Of Star) from Tiger Girl",
		outgoing: false,
		// The drop notice arrives on the port-only 0x81 channel.
		event: true
	},
	// The operator's restart warning, a native type-7 notice.
	{ channel: 7, name: "", text: "Server restart in two minutes.", outgoing: false }
];

const TAB_LINES = [
	{ channel: 1, name: "Peer", text: "hello everyone", outgoing: false },
	{ channel: 2, name: "Pal", text: "psst, still there?", outgoing: false },
	{ channel: 4, name: "Peer", text: "hello party", outgoing: false },
	{ channel: 5, name: "Peer", text: "hello guild", outgoing: false },
	{ channel: 11, name: "Peer", text: "hello ally", outgoing: false },
	{ channel: 3, name: "", gid: 7, text: "gm speaking", outgoing: false },
	{ channel: 10, name: "", text: "type ten line", outgoing: false },
	{ channel: 0xff, name: "", text: "type ff line", outgoing: false }
];

/*
================
visibleLabels
================
*/
/** @param {ReturnType<typeof chatLayout>} result */
function visibleLabels( result ) {
	return result.controls.filter( c => c.id.startsWith( "chat-line:" ) ).map( c => c.label );
}

test("without the Event tab the four native tabs keep notices in All", () => {
	const result = chatLayout( input( { lines: EVENT_LINES, welcome: "" } ) );
	assert.deepEqual(
		result.controls.filter( c => c.id.startsWith( "chat-tab:" ) ).map( c => c.id ),
		[ "chat-tab:0", "chat-tab:1", "chat-tab:2", "chat-tab:3" ]
	);
	assert.ok( visibleLabels( result ).some( label => label.includes( "Seal Of Star" ) ) );
});

// Native filings put a whisper, a GM line and the type 10 and 0xff lines
// on every native tab (6ad280 files types 2, 3, 0xa and 0xff into the
// All, Party, Guild and Ally lists alike), so each channel tab shows its
// own channel beside them and nothing else; the port-only Event tab
// stays notice-only, those lines included out (#3356, #3370).
test("whisper, GM and type 10 lines show on every native chat tab beside the tab's own channel", () => {
	for ( const eventTab of [ false, true ] ) {
		const shows = ( tab, text ) =>
			visibleLabels( chatLayout( input( { lines: TAB_LINES, welcome: "", eventTab, tab, rows: 12 } ) ) )
				.some( label => label.includes( text ) );
		// The addressed sender prefix pins the whisper row even where its
		// text wraps onto a second displayed row.
		const everyTab = [
			"Pal(UIIT_CHATERR_WHISPER_FROM_MESSAGE):psst",
			"gm speaking",
			"type ten line",
			"type ff line"
		];
		for ( const text of everyTab ) {
			for ( const tab of [ 0, 1, 2, 3 ] ) assert.ok( shows( tab, text ), `${text} on tab ${tab}` );
			if ( eventTab ) assert.ok( !shows( 4, text ), `${text}: the Event tab stays notice-only` );
		}
		assert.ok( shows( 1, "hello party" ) && !shows( 1, "hello guild" ) && !shows( 1, "hello ally" ) );
		assert.ok( shows( 2, "hello guild" ) && !shows( 2, "hello party" ) );
		assert.ok( shows( 3, "hello ally" ) && !shows( 3, "hello party" ) );
		for ( const tab of [ 1, 2, 3 ] ) {
			assert.ok( !shows( tab, "hello everyone" ), `general chat stays off tab ${tab}` );
		}
	}
});

test("the Academy tab uses the later menu key and the line uses the window key", () => {
	const lines = [ { channel: 16, name: "Mira", text: "hello", outgoing: false } ];
	const copy = key => {
		if ( key === "UIIT_CTL_CHATMENU_TRAININGCAMP" ) return "";
		if ( key === "UIIT_CTL_TC_TRAININGCAMP" ) return "Academy";
		return "";
	};
	const missing = chatLayout( input( { lines, tab: 4, academyTab: true, eventTab: true, copy } ) );
	const academy = missing.controls.find( c => c.id === "chat-tab:4" );
	const event = missing.controls.find( c => c.id === "chat-tab:5" );
	assert.ok( academy && event );
	assert.equal( academy.label, "Academy" );
	assert.equal( event.label, "Event" );
	assert.deepEqual( visibleLabels( missing ), [ "Mira(Academy):hello" ] );
	const present = chatLayout( input( {
		lines,
		tab: 4,
		academyTab: true,
		eventTab: true,
		copy: key => key === "UIIT_CTL_CHATMENU_TRAININGCAMP" ? "&Academy" : copy( key )
	} ) );
	const tab = present.controls.find( c => c.id === "chat-tab:4" );
	assert.ok( tab );
	assert.equal( tab.label, "&Academy" );
	assert.ok( tab.rect[2] - 5 >= input().measure( "&Academy", { fontStyle: 2 } ) );
	assert.deepEqual( visibleLabels( present ), [ "Mira(Academy):hello" ] );
});

test("the Event tab holds channel-7 notices and All skips the event notices", () => {
	const tabs = chatLayout( input( { lines: EVENT_LINES, welcome: "", eventTab: true } ) );
	assert.deepEqual(
		tabs.controls.filter( c => c.id.startsWith( "chat-tab:" ) ).map( c => [ c.id, c.label ] ),
		[
			[ "chat-tab:0", "UIIT_CTL_CHAT_ALL" ],
			[ "chat-tab:1", "UIIT_CTL_PARTY" ],
			[ "chat-tab:2", "UIIT_CTL_GUILD" ],
			[ "chat-tab:3", "UIIT_STT_GUILD_RESPECT_ALLY" ],
			[ "chat-tab:4", "Event" ]
		]
	);
	const all = visibleLabels( chatLayout( input( { lines: EVENT_LINES, welcome: "", eventTab: true, tab: 0 } ) ) );
	assert.ok( all.some( label => label.includes( "hello all" ) ) );
	assert.ok( !all.some( label => label.includes( "Seal Of Star" ) ) );
	assert.ok( all.some( label => label.includes( "Server restart" ) ), "All keeps the restart warning" );
	const party = visibleLabels( chatLayout( input( { lines: EVENT_LINES, welcome: "", eventTab: true, tab: 1 } ) ) );
	assert.deepEqual( party.filter( label => label.includes( "hello" ) ).length, 1 );
	assert.ok( !party.some( label => label.includes( "Seal Of Star" ) ) );
	const event = visibleLabels( chatLayout( input( { lines: EVENT_LINES, welcome: "", eventTab: true, tab: 4 } ) ) );
	assert.ok( event.length >= 1 );
	assert.ok( event.some( label => label.includes( "Seal Of Star" ) ) );
	assert.ok( event.some( label => label.includes( "Server restart" ) ) );
	assert.ok( !event.some( label => label.includes( "hello" ) ) );
});

test("a saved Event selection clamps when the row is off, and five tabs fit narrow chat", () => {
	const clamped = chatLayout( input( { lines: EVENT_LINES, welcome: "", tab: 4 } ) );
	assert.equal( clamped.controls.find( c => c.id === "chat-tab:3" )?.selected, true );
	const narrow = chatLayout( input( {
		width: 375,
		height: 667,
		lines: EVENT_LINES,
		welcome: "",
		eventTab: true,
		tab: 4,
		compact: { bottom: 100, maxRows: 1 }
	} ) );
	const tabRects = narrow.controls.filter( c => c.id.startsWith( "chat-tab:" ) ).map( c => c.rect );
	assert.equal( tabRects.length, 5 );
	for ( const r of tabRects ) assert.ok( r[0] >= 0 && r[0] + r[2] <= 375, JSON.stringify( r ) );
	const desktop = chatLayout( input( { lines: EVENT_LINES, welcome: "", eventTab: true, tab: 4 } ) );
	const last = desktop.controls.find( c => c.id === "chat-tab:4" )?.rect;
	assert.ok( last && last[0] + last[2] <= 399, JSON.stringify( last ) );
});

test("zero displayed rows keeps only the input strip and preserves requested history size", () => {
	for ( const maxRows of [ 0, -1 ] ) {
		const state = input( { width: 375, height: 667, rows: 6, compact: { bottom: 140, maxRows } } );
		const result = chatLayout( state );
		assert.equal( state.rows, 6 );
		assert.deepEqual( result.controls.map( c => c.id ), [ "chat-size", "chat-text" ] );
		assert.equal( result.scrolling.range, 0 );
		assert.deepEqual( result.blocks, [ [ 0, 507, 16, 20 ], [ 18, 507, 357, 20 ] ] );
	}
});

test("only server queue invites offer a clickable link and PvP follows Event", () => {
	const message = {
		channel: 7,
		name: "",
		text: "Astra is queuing for 1v1 PvP! Click here to join!",
		sequence: 33,
		outgoing: false
	};
	const draw = ( queueInvite, tab = 0 ) =>
		chatLayout(
			input( { tab, lines: [ { ...message, queueInvite } ], welcome: "", eventTab: true, pvpTab: true, rows: 4 } )
		);
	const controls = draw( true ).controls;
	const tab = controls.find( c => c.label === "PvP" );
	assert.ok( tab );
	for ( const rows of [ controls, draw( true, Number( tab.id.split( ":" )[1] ) ).controls ] ) {
		const links = rows.filter( c => c.id.startsWith( "chat-pvp:" ) );
		assert.equal( links.reduce( ( n, c ) => n + c.rect[2], 0 ), "Click here".length * 7 );
	}
	assert.equal( draw( false ).controls.some( c => c.id.startsWith( "chat-pvp:" ) ), false );
	const labels = controls.map( c => c.label );
	assert.ok( labels.includes( "Event" ) );
	assert.equal( labels.indexOf( "PvP" ), labels.indexOf( "Event" ) + 1 );
});

test("a GM ad queues 1v1 directly only on the dedicated invitation channel", async () => {
	const message = {
		channel: 7,
		name: "",
		text: "PVP Arena is open! Click here to queue up",
		sequence: 76,
		outgoing: false
	};
	const draw = ( queueInvite ) =>
		chatLayout(
			input( { lines: [ { ...message, queueInvite } ], welcome: "", eventTab: true, pvpTab: true, rows: 4 } )
		).controls.find( c => c.label === "Queue for 1v1 PvP" );
	assert.equal( draw( false ), undefined );
	const link = draw( true );
	assert.ok( link );
	const { createPvpDuelHud } = await import( "../../src/engine/runtime/ui/hud/pvp-duel-hud.ts" );
	const hud = createPvpDuelHud( {
		experimental: { state: () => ({ saved: { pvpQueue: true } }) },
		overlayBottom: () => 0
	} );
	assert.deepEqual( hud.click( link.id, 0 ), { kind: "pvp-duel-join", mode: 1 } );
});

test("an event call (port-only channel 0x88) links Click here to its join and nothing else", async () => {
	const { createChat } = await import(
		"../../src/engine/runtime/simulation/worker/session/world/gameplay/chat/chat.ts"
	);
	const { eventCallCommand, eventJoinRequest, eventCallFromId } = await import(
		"../../src/engine/foundation/gameplay/event-calls.ts"
	);
	const text = "Battle Arena (Party, Score) is open! Click here to join!";
	const units = Buffer.from( text, "utf16le" );
	const payload = Buffer.concat( [ Buffer.from( [ 0x88, 2, 1, text.length, 0 ] ), units ] );
	const chat = createChat( () => {} );
	chat.bootstrap( { character: { name: "Me" } } );
	chat.receive( { opcode: 0x3667, payload }, 1 );
	const line = chat.state().lines.at( -1 );
	assert.ok( line );
	assert.deepEqual( line.eventCall, { event: 2, option: 1 } );
	assert.equal( line.channel, 7 );
	assert.equal( line.event, undefined, "a public call is not an Event-only notice" );
	assert.equal( line.queueInvite, undefined );
	// A trailing byte is a malformed frame, never a guessed link.
	assert.throws( () => chat.receive( { opcode: 0x3667, payload: Buffer.concat( [ payload, Buffer.of( 0 ) ] ) }, 1 ) );

	const draw = eventCall =>
		chatLayout( input( { lines: [ { ...line, sequence: 9, eventCall } ], welcome: "", rows: 4 } ) ).controls
			.filter( c => c.id.startsWith( "event-call:" ) );
	const links = draw( line.eventCall );
	assert.equal( links.length, 1 );
	assert.equal( links[0].rect[2], "Click here".length * 7 );
	assert.deepEqual( eventCallCommand( links[0].id ), { kind: "event-join", event: 2, option: 1 } );
	assert.deepEqual( draw( undefined ), [] );
	assert.deepEqual( eventJoinRequest( { event: 2, option: 1 } ), {
		opcode: 0x7fe2,
		payload: Uint8Array.of( 2, 1 )
	} );
	for (
		const id of [ "event-call:", "event-call::", "event-call:x:1:9:0", "event-call:1:256:9:0", "chat-pvp:9:0" ]
	) {
		assert.equal( eventCallFromId( id ), null, id );
	}
});

test("private event links cancel only the registration named by the server, including wrapped links", async () => {
	const { createChat } = await import(
		"../../src/engine/runtime/simulation/worker/session/world/gameplay/chat/chat.ts"
	);
	const { eventCallCommand, eventJoinRequest } = await import(
		"../../src/engine/foundation/gameplay/event-calls.ts"
	);
	const chat = createChat( () => {} );
	chat.bootstrap( { character: { name: "Me" } } );
	const text = "Capture the Flag: registered. Click here to cancel!";
	const payload = Buffer.concat( [
		Buffer.of( 0x89, 1, 0, 4, 3, 2, 1, text.length, 0 ),
		Buffer.from( text, "utf16le" )
	] );
	chat.receive( { opcode: 0x3667, payload }, 1 );
	const line = chat.state().lines.at( -1 );
	assert.deepEqual( line?.eventCall, { event: 1, option: 0, registration: 0x01020304 } );
	const links = eventCall =>
		chatLayout( input( { width: 235, lines: [ { ...line, sequence: 9, eventCall } ], welcome: "", rows: 5 } ) )
			.controls
			.filter( control => control.id.startsWith( "event-call:" ) );
	assert.deepEqual( links( undefined ), [] );
	assert.ok( links( line.eventCall ).length );
	for ( const link of links( line.eventCall ) ) {
		const command = eventCallCommand( link.id );
		assert.equal( command?.kind, "event-join" );
		assert.deepEqual( eventJoinRequest( command ), { opcode: 0x7fe2, payload: Uint8Array.of( 1, 0, 4, 3, 2, 1 ) } );
	}
	for ( const bad of [ "0", "-1", "no", "4294967296" ] ) {
		assert.equal( eventCallCommand( "event-call:cancel:" + bad + ":1:0:9:0" ), null );
	}
	payload.fill( 0, 3, 7 );
	const before = chat.state().lines.length;
	chat.receive( { opcode: 0x3667, payload }, 2 );
	assert.equal( chat.state().lines.length, before );
});

test("chat leaves trailing ink inside the scissor on full-width and compact rows", () => {
	for ( const width of [ 399, 375 ] ) {
		const last = " goods and are";
		const text = "x".repeat( width - 34 - last.length ) + last;
		const state = input( {
			width,
			compact: { bottom: 52, maxRows: 6 },
			welcome: text,
			measure: value => value.length
		} );
		const lines = chatLayout( state ).controls.filter( c => c.id.startsWith( "chat-line:" ) );
		assert.equal( lines.at( -1 )?.label, "are" );
		assert.equal( lines.map( row => row.label ).join( " " ), text );
	}
});

test("live sign-ups reach All and Event and click through the gameplay worker from the field", async () => {
	const { createGameplay } = await import(
		"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
	);
	const { eventCallCommand, OP_EVENT_JOIN_REQUEST } = await import(
		"../../src/engine/foundation/gameplay/event-calls.ts"
	);
	const { storedChatLines } = await import( "../../src/engine/foundation/gameplay/chat-history.ts" );
	const sent = /** @type {number[][]} */ ([]);
	const game = createGameplay( frame => {
		if ( frame.opcode === OP_EVENT_JOIN_REQUEST ) sent.push( Array.from( frame.payload ) );
	} );
	try {
		game.bootstrap( { simulationProtocolVersion: 1, character: { name: "Me" } } );
		game.seed(
			/** @type {Parameters<typeof game.seed>[0]} */ (
				{ gid: 1, regionId: 0x62a6, x: 0, y: 0, z: 0, heading: 0 }
			)
		);
		game.worldReady();
		const calls = [
			{ event: 1, option: 0, name: "Capture the Flag starts in 1 minute!" },
			{ event: 2, option: 1, name: "Battle Arena (Party, Score) closes in 5 minutes!" },
			{ event: 3, option: 0, name: "Styria Clash starts in 1 minute!" },
			{ event: 1, option: 0, name: "Someone registered for Capture the Flag!" }
		];
		for ( const { event, option, name } of calls ) {
			const text = name + " Click here to join!";
			const payload = Buffer.concat( [
				Buffer.from( [ 0x88, event, option, text.length, 0 ] ),
				Buffer.from( text, "utf16le" )
			] );
			game.receive( { opcode: 0x3667, payload }, 1 );
			const line = game.take()?.chat?.lines.at( -1 );
			assert.ok( line );
			assert.equal( line.text, text );
			const links = ( tab, eventTab = true, academyTab = false, pvpTab = false ) =>
				chatLayout( input( { lines: [ line ], welcome: "", tab, rows: 5, eventTab, academyTab, pvpTab } ) )
					.controls.filter( c => c.id.startsWith( "event-call:" ) );
			const all = links( 0 );
			assert.ok( all.length, name + " missing from All with Event enabled" );
			assert.ok( links( 0, false ).length );
			assert.ok( links( 4 ).length );
			assert.ok( links( 5, true, true, true ).length );
			assert.equal( links( 4, true, true, true ).length, 0, "Academy" );
			assert.equal( links( 6, true, true, true ).length, 0, "PvP" );
			assert.equal( links( 1 ).length, 0, "Party" );
			const command = eventCallCommand( all[0].id );
			assert.ok( command );
			game.command( command, 1, undefined );
			assert.deepEqual( sent.splice( 0 ), [ [ event, option ] ] );
			assert.deepEqual( storedChatLines( [ line ] ), [], "never replay a dead join prompt on refresh" );
		}
	} finally {
		game.dispose();
	}
});

test("live recruitment repaints one link and reports only a visible action", async () => {
	const { createChat } = await import(
		"../../src/engine/runtime/simulation/worker/session/world/gameplay/chat/chat.ts"
	);
	const { createEventViews, liveEventLines } = await import(
		"../../src/engine/foundation/gameplay/event-progress.ts"
	);
	const { eventJoinRequest } = await import( "../../src/engine/foundation/gameplay/event-calls.ts" );
	const channel = 0x8a, seconds = 135, event = 1, mode = 0, opcode = 0x3667;
	const decoded = [];
	const chat = createChat( frame => decoded.push( frame ) );
	chat.bootstrap( { character: { name: "Me" } } );
	const receipt = [];
	const views = createEventViews();
	/** @param {import("../../src/engine/contracts/gameplay.ts").GameplayCommand} command */
	const encode = command => {
		assert.equal( command.kind, "event-join" );
		assert.ok( command.observation );
		return eventJoinRequest( command );
	};
	const report = ( controls, lines, now, hidden = false ) =>
		receipt.push( ...views( controls, lines, now, hidden ).map( encode ) );
	for ( const n of [ 2, 3 ] ) {
		const title = "Capture the Flag · " + n + "/4 ready";
		const payload = Buffer.concat( [
			Buffer.of( channel, event, mode, seconds, 0, n === 3 ? 1 : 0, 17, 0, 0, 0, title.length, 0 ),
			Buffer.from( title, "utf16le" )
		] );
		chat.receive( { opcode, payload }, 1 );
	}
	const lines = chat.state().lines;
	assert.equal( lines.length, 1 );
	assert.ok( lines[0].eventCall?.progress );
	const expires = lines[0].eventCall.progress.expires, now = expires - seconds * 1000;
	const live = liveEventLines( lines, now );
	assert.equal( live[0].text, "Capture the Flag · 3/4 ready · 02:15 remaining Click here to join!" );
	assert.match( liveEventLines( lines, now + 1000 )[0].text, /02:14/ );
	const draw = overrides => chatLayout( input( { lines: live, welcome: "", ...overrides } ) ).controls;
	const frame = stage => ({ opcode: 0x7fe2, payload: Uint8Array.of( event, mode, 0xec, stage, 17, 0, 0, 0 ) });
	assert.deepEqual( decoded, [ frame( 0 ) ] );
	assert.deepEqual( createEventViews()( draw( {} ), lines, now, false, true, true ).map( encode ), [
		frame( 5 )
	] );
	assert.deepEqual( createEventViews()( draw( { tab: 1 } ), lines, now, false, false ).map( encode ), [
		frame( 3 )
	] );
	assert.deepEqual( createEventViews()( [], lines, now ).map( encode ), [ frame( 4 ) ] );
	report( draw( { hidden: true } ), lines, now, true );
	report( draw( { tab: 1 } ), lines, now );
	assert.deepEqual( receipt, [ frame( 2 ) ] );
	report( draw( {} ), lines, now );
	report( draw( { eventTab: true, tab: 4 } ), lines, now );
	assert.deepEqual( receipt, [ frame( 2 ), frame( 1 ) ] );
	const registered = "Capture the Flag: registered. Click here to cancel!";
	const withdrawn = "Capture the Flag: registration cancelled. Click here to join!";
	chat.receive( {
		opcode,
		payload: Buffer.concat( [
			Buffer.of( 0x89, event, mode, 1, 0, 0, 0, registered.length, 0 ),
			Buffer.from( registered, "utf16le" )
		] )
	}, 4 );
	const joined = chat.state().lines;
	assert.ok( joined.some( l => l.eventCall?.registration ) );
	assert.ok( !draw( { lines: liveEventLines( joined, expires ) } ).some( c => c.id.startsWith( "event-call:" ) ) );
	chat.receive( {
		opcode,
		payload: Buffer.concat( [
			Buffer.of( 0x88, event, mode, withdrawn.length, 0 ),
			Buffer.from( withdrawn, "utf16le" )
		] )
	}, 5 );
	const after = chat.state().lines;
	assert.equal( after.filter( l => l.eventCall ).length, 1 );
	assert.ok( after.some( l => l.eventCall?.progress ) );
	assert.ok( !after.some( l => l.eventCall?.registration ) );
	assert.ok( !draw( { lines: liveEventLines( lines, expires ) } ).some( c => c.id.startsWith( "event-call:" ) ) );
});

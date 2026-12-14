/*
===========================================================================

server-notification.test.mjs - tests for gameplay.ts, system-notices.ts,
unique-banner.ts, chat-presentation.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { serverNotification, EVENT_NOTICE_COLOR_ARGB } = await import(
	"../../src/engine/foundation/gameplay/system-notices.ts"
);
const {
	createNoticeBanner,
	notificationBannerPaths
} = await import( "../../src/engine/runtime/ui/hud/unique-banner.ts" );
const { chatLineText, chatLineColor } = await import( "../../src/engine/foundation/ui/chat-presentation.ts" );
test("pet trainer receipts reach the system log without entering chat or banners", async () => {
	const { createHudMessages } = await import( "../../src/engine/runtime/ui/hud/messages.ts" );
	const name = Buffer.from( "Pet trainer" ), text = "This row is on cooldown.";
	const payload = Buffer.concat( [
		Buffer.from( [ 2, name.length, 0 ] ),
		name,
		Buffer.from( [ text.length, 0 ] ),
		Buffer.from( text, "utf16le" )
	] );
	const game = createGameplay( () => {} );
	game.receive( { opcode: 0x3667, payload }, 100 );
	const state = defined( game.take() );
	assert.equal( state.chat?.lines.some( line => line.name === "Pet trainer" ), false );
	const notice = defined( state.notices?.at( -1 ) );
	assert.equal( notice.text, text );
	assert.equal( notice.notificationBanner, undefined );
	assert.equal( createHudMessages( () => 0 ).step( 100, [], 1, 0, [ notice ], () => "", false )[0]?.value, text );
	assert.throws( () => serverNotification( 0x3667, payload.subarray( 0, payload.length - 1 ) ) );
	assert.equal(
		serverNotification(
			0x3667,
			Buffer.concat( [
				Buffer.from( [ 2, 3, 0 ] ),
				Buffer.from( "Bob" ),
				Buffer.from( [ text.length, 0 ] ),
				Buffer.from( text, "utf16le" )
			] )
		),
		null
	);
});
test("guide notices reach only the message log, in the [Guide] tips' blue", async () => {
	const { createHudMessages } = await import( "../../src/engine/runtime/ui/hud/messages.ts" );
	const text = "Hot route this hour: Jangan to Donwhang - job honor on this route pays x1.5.";
	const payload = Buffer.concat( [ Buffer.from( [ 0x84, text.length, 0 ] ), Buffer.from( text, "utf16le" ) ] );
	const game = createGameplay( () => {} );
	game.receive( { opcode: 0x3667, payload }, 100 );
	const state = defined( game.take() );
	assert.equal( state.chat?.lines.some( line => line.text === text ) ?? false, false );
	const notice = defined( state.notices?.at( -1 ) );
	assert.equal( notice.text, text );
	assert.equal( notice.notificationBanner, undefined );
	assert.equal( notice.bannerOnly, undefined );
	const row = createHudMessages( () => 0 ).step( 100, [], 1, 0, [ notice ], () => "", false )[0];
	assert.equal( row?.value, text );
	assert.equal( row?.colorArgb, 0xffbacff2 );
	assert.throws( () => serverNotification( 0x3667, payload.subarray( 0, payload.length - 1 ) ) );
});
test("status lines reach only the message log, as gain lines with no sender to whisper", async () => {
	const { createHudMessages } = await import( "../../src/engine/runtime/ui/hud/messages.ts" );
	const text = "You earned 12 Honor Points. This week: 40, balance: 300.";
	const payload = Buffer.concat( [ Buffer.from( [ 0x85, text.length, 0 ] ), Buffer.from( text, "utf16le" ) ] );
	const game = createGameplay( () => {} );
	game.receive( { opcode: 0x3667, payload }, 100 );
	const state = defined( game.take() );
	assert.equal( state.chat?.lines.some( line => line.text === text ) ?? false, false );
	const notice = defined( state.notices?.at( -1 ) );
	assert.equal( notice.text, text );
	assert.equal( notice.nativeType, 1 );
	assert.equal( notice.notificationBanner, undefined );
	assert.equal( notice.bannerOnly, undefined );
	const row = createHudMessages( () => 0 ).step( 100, [], 1, 0, [ notice ], () => "", false )[0];
	assert.equal( row?.value, text );
	assert.equal( row?.category, "gain" );
	assert.equal( row?.colorArgb, 0xff72f1c0 );
	for (
		const line of [
			"You earned 1 Activity Honor Point.",
			"You spent 3 Activity Honor Points.",
			"Activity Honor: 4"
		]
	) {
		const bytes = Buffer.concat( [ Buffer.from( [ 0x85, line.length, 0 ] ), Buffer.from( line, "utf16le" ) ] );
		assert.equal( serverNotification( 0x3667, bytes )?.colorArgb, 0xff72f1c0 );
	}
	assert.throws( () => serverNotification( 0x3667, payload.subarray( 0, payload.length - 1 ) ) );
});
test("a Server Mission notice reaches the centre banner and the blue message log, never chat", async () => {
	const { createHudMessages } = await import( "../../src/engine/runtime/ui/hud/messages.ts" );
	const text = "Server Mission: make an item +3. 0/3";
	const payload = Buffer.concat( [ Buffer.from( [ 0x86, text.length, 0 ] ), Buffer.from( text, "utf16le" ) ] );
	const game = createGameplay( () => {} );
	game.receive( { opcode: 0x3667, payload }, 100 );
	const state = defined( game.take() );
	assert.equal( state.chat?.lines.some( line => line.text === text ) ?? false, false );
	const notice = defined( state.notices?.at( -1 ) );
	assert.equal( notice.text, text );
	assert.equal( notice.missionNotice, true );
	assert.equal( notice.notificationBanner, true );
	assert.equal( notice.bannerOnly, undefined, "the message log keeps it too" );
	const row = createHudMessages( () => 0 ).step( 100, [], 1, 0, [ notice ], () => "", false )[0];
	assert.equal( row?.value, text );
	assert.equal( row?.colorArgb, 0xffbacff2 );
	const banner = createNoticeBanner( "notificationBanner" );
	banner.step( [ notice ], 100, true );
	assert.equal( banner.value( () => "" ), text );
	assert.equal( banner.missionNotice(), true );
});
test("a step's Server Mission lines show in turn on the centre banner; a later one replaces", () => {
	const line = ( text, sequence ) => ({
		key: "",
		value: 0,
		text,
		notificationBanner: /** @type {const} */ (true),
		missionNotice: /** @type {const} */ (true),
		sequence
	});
	const started = "Blacksmith's Blessing has started!";
	const bonus = "Equipment reinforcement success rates increased by 3 percentage points for 60 minutes!";
	const banner = createNoticeBanner( "notificationBanner" );
	banner.step( [ line( started, 1 ), line( bonus, 2 ) ], 1000, true );
	assert.equal( banner.value( () => "" ), started, "the start line is not erased by its own step's bonus line" );
	banner.step( [], 7000, true );
	assert.equal( banner.value( () => "" ), started, "it keeps its whole native time" );
	banner.step( [], 8000, true );
	assert.equal( banner.value( () => "" ), bonus, "the bonus line follows once it faded" );
	const split = createNoticeBanner( "notificationBanner" );
	split.step( [ line( started, 1 ) ], 1000, true );
	split.step( [ line( bonus, 2 ) ], 1100, true );
	assert.equal( split.value( () => "" ), started, "a step's lines split across two frames still wait" );
	const later = createNoticeBanner( "notificationBanner" );
	later.step( [ line( started, 1 ) ], 1000, true );
	later.step( [ line( "Blacksmith's Blessing ends in 10 minutes!", 2 ) ], 4000, true );
	assert.equal(
		later.value( () => "" ),
		"Blacksmith's Blessing ends in 10 minutes!",
		"a later step's line replaces"
	);
	const plain = createNoticeBanner( "notificationBanner" );
	plain.step(
		[ { ...line( "a", 1 ), missionNotice: undefined }, { ...line( "b", 2 ), missionNotice: undefined } ],
		1000,
		true
	);
	assert.equal( plain.value( () => "" ), "b", "other lines still replace at once" );
});
test("server refusal reaches the independent native red notice and pink chat log", () => {
	const text = "This skill is not implemented yet.",
		bytes = Buffer.from( text, "utf16le" ),
		payload = Buffer.concat( [ Buffer.from( [ 7, text.length, 0 ] ), bytes ] );
	const game = createGameplay( () => {} );
	game.receive( { opcode: 0x3667, payload }, 100 );
	const state = game.take(),
		notice = defined( defined( state ).notices ).at( -1 ),
		line = defined( defined( state ).chat ).lines.at( -1 );
	assert.equal( defined( notice ).notificationBanner, true );
	assert.equal( defined( notice ).questBanner, undefined );
	assert.equal( defined( line ).text, text );
	assert.equal( chatLineText( line, () => "Notify" ), "(Notify):" + text );
	assert.deepEqual( chatLineColor( defined( line ).channel ), [ 1, 174 / 255, 195 / 255, 1 ] );
	const banner = createNoticeBanner( "notificationBanner" ), warning = createNoticeBanner();
	banner.step( defined( state ).notices, 100, true );
	warning.step( defined( state ).notices, 100, true );
	assert.equal( banner.value( () => "" ), text );
	assert.equal( banner.alpha(), 1 );
	assert.equal( warning.alpha(), 0 );
	assert.ok( notificationBannerPaths.every( p => p.includes( "/com_notice_" ) ) );
	banner.step( [], 6100, true );
	assert.equal( banner.alpha(), 127 / 255 );
	banner.step( [], 7100, true );
	assert.equal( banner.alpha(), 0 );
	for ( let n = 1; n < payload.length; n++ ) {
		assert.throws( () => serverNotification( 0x3667, payload.subarray( 0, n ) ) );
	}
	assert.throws( () => serverNotification( 0x3667, Buffer.concat( [ payload, Buffer.from( [ 0 ] ) ] ) ) );
});

test("a job-kill notice (port-only channel 0x80) shows like channel 7 unless the Experimental row is off", () => {
	const text = "[leChiffre] killed [ES_Tip]",
		payload = Buffer.concat( [ Buffer.from( [ 0x80, text.length, 0 ] ), Buffer.from( text, "utf16le" ) ] );
	const notice = defined( serverNotification( 0x3667, payload ) );
	assert.equal( notice.jobKill, true );
	assert.equal( notice.text, text );
	assert.equal(
		serverNotification( 0x3667, Buffer.concat( [ Buffer.from( [ 7 ] ), payload.subarray( 1 ) ] ) )?.jobKill,
		undefined
	);
	// On by default: the banner notice and a (Notify): chat line, colored as channel 7.
	const shown = createGameplay( () => {} );
	shown.receive( { opcode: 0x3667, payload }, 100 );
	const state = defined( shown.take() ),
		line = defined( defined( state.chat ).lines.at( -1 ) );
	assert.equal( defined( defined( state.notices ).at( -1 ) ).text, text );
	assert.equal( line.channel, 7 );
	assert.equal( chatLineText( line, () => "Notify" ), "(Notify):" + text );
	// Off: neither the banner nor the chat log sees it; a plain notice still shows.
	const hidden = createGameplay( () => {} );
	hidden.experimental( {
		predictedRunUp: false,
		jobKillNotices: false,
		dropPlusNotices: true,
		breakNotices: true
	} );
	hidden.receive( { opcode: 0x3667, payload }, 100 );
	const quiet = hidden.take();
	assert.equal( quiet?.notices?.some( n => n.text === text ) ?? false, false );
	assert.equal( quiet?.chat?.lines.some( l => l.text === text ) ?? false, false );
	const plain = Buffer.concat( [ Buffer.from( [ 7, 5, 0 ] ), Buffer.from( "Hello", "utf16le" ) ] );
	hidden.receive( { opcode: 0x3667, payload: plain }, 200 );
	assert.equal( defined( defined( hidden.take() ).notices ).at( -1 )?.text, "Hello" );
});

test("a drop or plus notice (port-only channel 0x81) shows like channel 7 unless its own row is off", () => {
	const text = "Looter advanced Blade to +9",
		payload = Buffer.concat( [ Buffer.from( [ 0x81, text.length, 0 ] ), Buffer.from( text, "utf16le" ) ] );
	const notice = defined( serverNotification( 0x3667, payload ) );
	assert.equal( notice.dropPlus, true );
	assert.equal( notice.jobKill, undefined );
	// On by default: the banner notice and a (Notify): chat line, colored as channel 7.
	const shown = createGameplay( () => {} );
	shown.receive( { opcode: 0x3667, payload }, 100 );
	const state = defined( shown.take() ),
		line = defined( defined( state.chat ).lines.at( -1 ) );
	assert.equal( defined( defined( state.notices ).at( -1 ) ).text, text );
	assert.equal( line.channel, 7 );
	assert.equal( chatLineText( line, () => "Notify" ), "(Notify):" + text );
	// Off: neither the banner nor the chat log sees it; a job-kill notice still shows.
	const hidden = createGameplay( () => {} );
	hidden.experimental( {
		predictedRunUp: false,
		jobKillNotices: true,
		dropPlusNotices: false,
		breakNotices: true
	} );
	hidden.receive( { opcode: 0x3667, payload }, 100 );
	const quiet = hidden.take();
	assert.equal( quiet?.notices?.some( n => n.text === text ) ?? false, false );
	assert.equal( quiet?.chat?.lines.some( l => l.text === text ) ?? false, false );
	const kill = Buffer.concat( [ Buffer.from( [ 0x80, 5, 0 ] ), Buffer.from( "Hello", "utf16le" ) ] );
	hidden.receive( { opcode: 0x3667, payload: kill }, 200 );
	assert.equal( defined( defined( hidden.take() ).notices ).at( -1 )?.text, "Hello" );
});

test("a plus notice for a +7 item (channel 0x81) is a drop/plus notice: the +7 row is retired (#3681)", () => {
	// The announced item's body as ItemBody.Encode writes it: RefObjID,
	// the plus byte, then the rest of the fixed 18-byte header. The server
	// announces +8 and up (#3493); a +7 frame from an older server reads as
	// any other plus notice and answers to the drop/plus row.
	const body = Buffer.alloc( 18 );
	body.writeUInt32LE( 1234, 0 );
	body[4] = 7;
	const text = "Looter advanced Blade to +7",
		payload = Buffer.concat( [
			Buffer.from( [ 0x81, text.length, 0 ] ),
			Buffer.from( text, "utf16le" ),
			Buffer.from( [ 2, 0 ] ),
			Buffer.from( "Ab", "ascii" ),
			Buffer.from( [ body.length, 0 ] ),
			body
		] );
	const notice = defined( serverNotification( 0x3667, payload ) );
	assert.equal( notice.dropPlus, true );
	assert.equal( "plusSeven" in notice, false );
	const hidden = createGameplay( () => {} );
	hidden.experimental( {
		predictedRunUp: false,
		jobKillNotices: true,
		dropPlusNotices: false,
		breakNotices: true
	} );
	hidden.receive( { opcode: 0x3667, payload }, 100 );
	const quiet = hidden.take();
	assert.equal( quiet?.notices?.some( n => n.text === text ) ?? false, false );
	// No further channel was introduced: an 0x87 frame is not a notice
	// (0x82 is the item-break channel, #1738; 0x83 the rename channel, #1689;
	// 0x84 the guide channel; 0x85 the status channel; 0x86 the Server
	// Mission channel).
	assert.equal(
		serverNotification(
			0x3667,
			Buffer.concat( [ Buffer.from( [ 0x87, 5, 0 ] ), Buffer.from( "Hello", "utf16le" ) ] )
		),
		null
	);
});

test("an item break notice (port-only channel 0x82) shows like channel 7 unless the Experimental row is off", () => {
	const text = "leChiffre broke Blade (Seal Of Sun)",
		payload = Buffer.concat( [ Buffer.from( [ 0x82, text.length, 0 ] ), Buffer.from( text, "utf16le" ) ] );
	const notice = defined( serverNotification( 0x3667, payload ) );
	assert.equal( notice.itemBreak, true );
	assert.equal( notice.jobKill, undefined );
	assert.equal( notice.dropPlus, undefined );
	assert.equal( notice.text, text );
	// On by default: the banner notice and a (Notify): chat line, colored as channel 7.
	const shown = createGameplay( () => {} );
	shown.receive( { opcode: 0x3667, payload }, 100 );
	const state = defined( shown.take() );
	assert.equal( defined( defined( state.notices ).at( -1 ) ).text, text );
	assert.equal( defined( defined( state.chat ).lines.at( -1 ) ).text, text );
	// Off: neither the banner nor the chat log sees it; the other notice rows are untouched.
	const hidden = createGameplay( () => {} );
	hidden.experimental( {
		predictedRunUp: false,
		jobKillNotices: true,
		dropPlusNotices: true,
		breakNotices: false
	} );
	hidden.receive( { opcode: 0x3667, payload }, 100 );
	const quiet = hidden.take();
	assert.equal( quiet?.notices?.some( n => n.text === text ) ?? false, false );
	assert.equal( quiet?.chat?.lines.some( l => l.text === text ) ?? false, false );
	// The job-kill row off never widens or narrows this one.
	const stillShown = createGameplay( () => {} );
	stillShown.experimental( {
		predictedRunUp: false,
		jobKillNotices: false,
		dropPlusNotices: true,
		breakNotices: true
	} );
	stillShown.receive( { opcode: 0x3667, payload }, 100 );
	assert.equal( defined( defined( stillShown.take() ).notices ).at( -1 )?.text, text );
});

test("a failed-reinforce notice (channel 0x82, #3260) links its item and keeps the break row", () => {
	// The announced item's body as ItemBody.Encode writes it: RefObjID,
	// the plus byte, then the rest of the fixed 18-byte header. The link
	// section names no player: an empty name, then the body.
	const item = Buffer.alloc( 18 );
	item.writeUInt32LE( 1234, 0 );
	item[4] = 8;
	const text = "[leChiffre] has failed in augmenting <<Blade>> to [+9]: destroyed.",
		payload = Buffer.concat( [
			Buffer.from( [ 0x82, text.length, 0 ] ),
			Buffer.from( text, "utf16le" ),
			Buffer.from( [ 0, 0, item.length, 0 ] ),
			item
		] );
	// The frame reads as a break notice (never a plus one, whatever the
	// linked item's plus byte), its text verbatim.
	const notice = defined( serverNotification( 0x3667, payload ) );
	assert.equal( notice.itemBreak, true );
	assert.equal( "plusSeven" in notice, false );
	assert.equal( notice.dropPlus, undefined );
	assert.equal( notice.text, text );
	// On by default: the banner notice and a (Notify): chat line.
	const shown = createGameplay( () => {} );
	shown.receive( { opcode: 0x3667, payload }, 100 );
	const state = defined( shown.take() );
	assert.equal( defined( defined( state.notices ).at( -1 ) ).text, text );
	assert.equal( defined( defined( state.chat ).lines.at( -1 ) ).text, text );
	// The break row off hides it; the drop/plus row never widens or
	// narrows this one.
	const hidden = createGameplay( () => {} );
	hidden.experimental( {
		predictedRunUp: false,
		jobKillNotices: true,
		dropPlusNotices: true,
		breakNotices: false
	} );
	hidden.receive( { opcode: 0x3667, payload }, 100 );
	const quiet = hidden.take();
	assert.equal( quiet?.notices?.some( n => n.text === text ) ?? false, false );
	assert.equal( quiet?.chat?.lines.some( l => l.text === text ) ?? false, false );
	const stillShown = createGameplay( () => {} );
	stillShown.experimental( {
		predictedRunUp: false,
		jobKillNotices: true,
		dropPlusNotices: false,
		breakNotices: true
	} );
	stillShown.receive( { opcode: 0x3667, payload }, 100 );
	assert.equal( defined( defined( stillShown.take() ).notices ).at( -1 )?.text, text );
});

test("a plus notice above +11 (channel 0x81) renders its text verbatim; the client caps no plus", () => {
	const text = "Looter advanced Blade to +13",
		payload = Buffer.concat( [ Buffer.from( [ 0x81, text.length, 0 ] ), Buffer.from( text, "utf16le" ) ] );
	assert.equal( defined( serverNotification( 0x3667, payload ) ).text, text );
	const shown = createGameplay( () => {} );
	shown.receive( { opcode: 0x3667, payload }, 100 );
	const state = defined( shown.take() );
	assert.equal( defined( defined( state.notices ).at( -1 ) ).text, text );
	assert.equal( defined( defined( state.chat ).lines.at( -1 ) ).text, text );
});

test("a tiered plus notice (channel 0x81, #1739) keeps the plain drop/plus rendering and the 100-unit budget", () => {
	// The announced item's body as ItemBody.Encode writes it: RefObjID,
	// the plus byte, then the rest of the fixed 18-byte header.
	const body = plus => {
			const b = Buffer.alloc( 18 );
			b.writeUInt32LE( 1234, 0 );
			b[4] = plus;
			return b;
		},
		linked = ( text, plus ) =>
			Buffer.concat( [
				Buffer.from( [ 0x81, text.length, 0 ] ),
				Buffer.from( text, "utf16le" ),
				Buffer.from( [ 2, 0 ] ),
				Buffer.from( "Ab", "ascii" ),
				Buffer.from( [ 18, 0 ] ),
				body( plus )
			] );
	// The tier is wording only: the line answers to the drop/plus row,
	// its colour still rides the linked item's seal tier, and no Sun
	// highlight is claimed (the text never says "has dropped").
	for (
		const [text, plus] of [
			[ "Great success! Looter advanced Blade (Seal Of Sun) to +10", 10 ],
			[ "LEGENDARY! Looter advanced Blade (Seal Of Sun) to +11", 11 ]
		]
	) {
		const notice = defined( serverNotification( 0x3667, linked( text, plus ) ) );
		assert.equal( notice.dropPlus, true );
		assert.equal( "plusSeven" in notice, false );
		assert.equal( notice.sunDrop, undefined );
		assert.equal( notice.text, text );
	}
	const shown = createGameplay( () => {} ),
		text = "LEGENDARY! Looter advanced Blade to +11";
	shown.receive( { opcode: 0x3667, payload: linked( text, 11 ) }, 100 );
	assert.equal( defined( defined( shown.take() ).notices ).at( -1 )?.text, text );
	// The banner's budget is the wire's: a tiered line at exactly 100
	// UTF-16 units decodes whole.
	const longest = "LEGENDARY! " + "A".repeat( 89 );
	assert.equal( longest.length, 100 );
	assert.equal( defined( serverNotification( 0x3667, linked( longest, 11 ) ) ).text, longest );
});

test("a Seal of Sun drop notice (channel 0x81) flags sunDrop on the banner while Star, Moon and plus stay unchanged", () => {
	const frame = ( channel, text ) =>
		Buffer.concat( [ Buffer.from( [ channel, text.length, 0 ] ), Buffer.from( text, "utf16le" ) ] );
	const sunText = "Looter has dropped Heaven's Cloud Spear (Seal Of Sun) from Tiger Girl",
		starText = "Looter has dropped Heaven's Cloud Spear (Seal Of Star) from Tiger Girl",
		moonText = "Looter has dropped Heaven's Cloud Spear (Seal Of Moon) from Tiger Girl",
		plusText = "Looter advanced Heaven's Cloud Spear (Seal Of Sun) to +8";
	const sunNotice = defined( serverNotification( 0x3667, frame( 0x81, sunText ) ) );
	assert.equal( sunNotice.dropPlus, true );
	assert.equal( sunNotice.sunDrop, true );
	for ( const other of [ starText, moonText, plusText ] ) {
		const notice = defined( serverNotification( 0x3667, frame( 0x81, other ) ) );
		assert.equal( notice.dropPlus, true );
		assert.equal( notice.sunDrop, undefined, other );
	}
	// Channel 7 never sets sunDrop even if its text mentions (Seal Of Sun).
	assert.equal( defined( serverNotification( 0x3667, frame( 7, sunText ) ) ).sunDrop, undefined );
	const banner = createNoticeBanner( "notificationBanner" );
	banner.step( [ { ...sunNotice, sequence: 1 } ], 100, true );
	assert.equal( banner.sunDrop(), true );
	assert.equal( banner.sealTier(), 2 );
	const moonNotice = defined( serverNotification( 0x3667, frame( 0x81, moonText ) ) );
	banner.step( [], 8000, true );
	banner.step( [ { ...moonNotice, sequence: 2 } ], 8100, true );
	assert.equal( banner.sunDrop(), false );
	assert.equal( banner.sealTier(), 1 );
});

test("a Seal of Star drop notice keeps its chat line but never takes the top-centre banner (owner decision 2026-11-01)", () => {
	const frame = text => Buffer.concat( [ Buffer.from( [ 0x81, text.length, 0 ] ), Buffer.from( text, "utf16le" ) ] );
	const starText = "Looter has dropped Heaven's Cloud Spear (Seal Of Star) from Tiger Girl",
		moonText = "Looter has dropped Heaven's Cloud Spear (Seal Of Moon) from Tiger Girl",
		sunText = "Looter has dropped Heaven's Cloud Spear (Seal Of Sun) from Tiger Girl",
		starPlusText = "Looter advanced Heaven's Cloud Spear (Seal Of Star) to +8";
	// Only the Star drop loses the banner; Moon, Sun and a plus line
	// naming a Star all keep it.
	assert.equal( defined( serverNotification( 0x3667, frame( starText ) ) ).notificationBanner, undefined );
	assert.equal( defined( serverNotification( 0x3667, frame( moonText ) ) ).notificationBanner, true );
	assert.equal( defined( serverNotification( 0x3667, frame( sunText ) ) ).notificationBanner, true );
	assert.equal( defined( serverNotification( 0x3667, frame( starPlusText ) ) ).notificationBanner, true );
	// The banner queue steps over the Star and still takes the Moon.
	const banner = createNoticeBanner( "notificationBanner" );
	const star = defined( serverNotification( 0x3667, frame( starText ) ) ),
		moon = defined( serverNotification( 0x3667, frame( moonText ) ) );
	banner.step( [ { ...star, sequence: 1 } ], 100, true );
	assert.equal( banner.alpha(), 0 );
	assert.equal( banner.value( () => "" ), "" );
	banner.step( [ { ...moon, sequence: 2 } ], 200, true );
	assert.equal( banner.sealTier(), 1 );
	// In play the Star line still reaches the chat log.
	const shown = createGameplay( () => {} );
	shown.receive( { opcode: 0x3667, payload: frame( starText ) }, 100 );
	const state = defined( shown.take() );
	assert.equal( defined( defined( state.notices ).at( -1 ) ).text, starText );
	assert.equal( defined( defined( state.chat ).lines.at( -1 ) ).text, starText );
});

test("a shard event notice (Halloween wave) prints in the bottom-right message log as well as the banner", async () => {
	const { createHudMessages } = await import( "../../src/engine/runtime/ui/hud/messages.ts" );
	// A drop/plus frame with an empty link section: no player, no item.
	const frame = ( text, link ) =>
		Buffer.concat( [ Buffer.from( [ 0x81, text.length, 0 ] ), Buffer.from( text, "utf16le" ), link ] );
	const waveText = "Halloween: Gourds land near Jangan in 10 minutes",
		dropText = "Looter has dropped Heaven's Cloud Spear (Seal Of Moon) from Tiger Girl";
	const wave = defined( serverNotification( 0x3667, frame( waveText, Buffer.from( [ 0, 0, 0, 0 ] ) ) ) );
	assert.equal( wave.notificationBanner, true );
	assert.equal( wave.bannerOnly, undefined );
	assert.equal( wave.shardEvent, true );
	// A seal drop names its dropper, so it stays banner and chat only.
	const name = Buffer.from( "Looter", "ascii" ),
		dropLink = Buffer.concat( [ Buffer.from( [ name.length, 0 ] ), name, Buffer.from( [ 0, 0 ] ) ] );
	const drop = defined( serverNotification( 0x3667, frame( dropText, dropLink ) ) );
	assert.equal( drop.bannerOnly, true );
	assert.equal( drop.shardEvent, undefined );
	// Through the gameplay owner and the HUD log: the wave lands under the
	// game tab, the drop does not appear.
	const game = createGameplay( () => {} );
	game.receive( { opcode: 0x3667, payload: frame( waveText, Buffer.from( [ 0, 0, 0, 0 ] ) ) }, 100 );
	game.receive( { opcode: 0x3667, payload: frame( dropText, dropLink ) }, 110 );
	const notices = defined( defined( game.take() ).notices );
	const rows = createHudMessages( () => 0 ).step( 200, [], 1, undefined, notices, key => key, false );
	assert.deepEqual( rows.map( r => [ r.value, r.category ] ), [ [ waveText, "game" ] ] );
});

test("a shard event notice prints in the event colour while the Highlight row is on, beige while off (#2727)", async () => {
	const { createHudMessages } = await import( "../../src/engine/runtime/ui/hud/messages.ts" );
	const frame = text =>
		Buffer.concat( [
			Buffer.from( [ 0x81, text.length, 0 ] ),
			Buffer.from( text, "utf16le" ),
			Buffer.from( [
				0,
				0,
				0,
				0
			] )
		] );
	const waveText = "Halloween: Gourds land near Jangan in 10 minutes";
	// Both the shard event and the Fortress War warning are highlighted.
	const game = createGameplay( () => {} );
	game.receive( { opcode: 0x3667, payload: frame( waveText ) }, 100 );
	game.receive( { opcode: 0x3887, payload: Buffer.from( [ 1 ] ) }, 110 );
	const notices = defined( defined( game.take() ).notices ),
		wave = defined( notices.find( n => n.text === waveText ) );
	assert.equal( wave.colorArgb, EVENT_NOTICE_COLOR_ARGB );
	const rows = createHudMessages( () => 0 ).step( 200, [], 1, undefined, notices, key => key, false ),
		waveRow = defined( rows.find( r => r.value === waveText ) ),
		fortressRow = defined( rows.find( r => r.value === "UIIT_MSG_FORT_WAR_BEFOREBEGIN" ) );
	assert.equal( waveRow.colorArgb, EVENT_NOTICE_COLOR_ARGB );
	assert.equal( fortressRow.colorArgb, EVENT_NOTICE_COLOR_ARGB );
	// Row off: the line still prints (the Drop & plus row owns hiding),
	// in the native beige, and the banner is untouched either way.
	const quiet = createGameplay( () => {} );
	quiet.experimental( {
		predictedRunUp: false,
		jobKillNotices: true,
		dropPlusNotices: true,
		breakNotices: true,
		highlightEventNotices: false
	} );
	quiet.receive( { opcode: 0x3667, payload: frame( waveText ) }, 100 );
	const quietNotices = defined( defined( quiet.take() ).notices ),
		quietWave = defined( quietNotices.find( n => n.text === waveText ) );
	assert.equal( quietWave.colorArgb, undefined );
	assert.equal( quietWave.notificationBanner, true );
	const quietRows = createHudMessages( () => 0 ).step( 200, [], 1, undefined, quietNotices, key => key, false );
	assert.equal( defined( quietRows.find( r => r.value === waveText ) ).colorArgb, 0xffdbc99b );
});

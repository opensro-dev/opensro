/*
===========================================================================

unique-notices.test.mjs - tests for unique-notices.ts, gameplay.ts,
messages.ts, unique-banner.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { defined } from "../helpers/defined.mjs";
import path from "node:path";
import { serverGameDataRoot } from "../../../../scripts/build/world/paths.mjs";
import { EXPANDED_BUILD } from "../helpers/expanded-build.mjs";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";
const { isSpecialtySellEnd, uniqueNotice, uniqueReferences } = await import(
	"../../src/engine/foundation/gameplay/unique-notices.ts"
);
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { noticeText, createHudMessages } = await import( "../../src/engine/runtime/ui/hud/messages.ts" );
const { createUniqueBanner } = await import( "../../src/engine/runtime/ui/hud/unique-banner.ts" );
const { createPortCopy } = await import( "../../src/engine/foundation/ui/port-copy.ts" );
const portCopy = createPortCopy();
// The rank-3 MOB_ rows of the native characterdata (v1.150 server data):
// an expanded build must keep every one of them.
const NATIVE_UNIQUE_CODES = [
	"MOB_AM_IVY",
	"MOB_AM_IVY_L3",
	"MOB_CH_TIGERWOMAN",
	"MOB_CH_TIGERWOMAN_L2",
	"MOB_CH_TIGERWOMAN_L3",
	"MOB_EU_KERBEROS",
	"MOB_EU_KERBEROS_L3",
	"MOB_KK_ISYUTARU",
	"MOB_KK_ISYUTARU_L2",
	"MOB_KK_ISYUTARU_L3",
	"MOB_OA_URUCHI",
	"MOB_OA_URUCHI_L2",
	"MOB_OA_URUCHI_L3",
	"MOB_RM_TAHOMET",
	"MOB_RM_TAHOMET_L2",
	"MOB_RM_TAHOMET_L3",
	"MOB_TK_BONELORD",
	"MOB_TK_BONELORD_L2",
	"MOB_TK_BONELORD_L3"
];
const symbols = [ "CH_TIGERWOMAN", "KK_ISYUTARU", "OA_URUCHI", "TK_BONELORD", "RM_TAHOMET", "EU_KERBEROS" ];
const refObjSnapshot = symbols.map( ( s, i ) => ({
	refObjId: i + 1,
	kind: "monster",
	nameStrId: "SN_MOB_" + s,
	name: "Monster " + i
}) );
const refs = uniqueReferences( { refObjSnapshot } );
/*
================
packet
================
*/
function packet( kind, id, killer = "asd2" ) {
	const name = new TextEncoder().encode( killer );
	return Uint8Array.from( [ kind, id, 0, 0, 0, ...(kind === 6 ? [ name.length, 0, ...name ] : []) ] );
}

test("every shipped unique reference resolves appearance and death text without a visible entity", async () => {
	const dir = path.join( serverGameDataRoot, "textdata" );
	const names = readPublishedAssetJsonSync( "/assets/text/textdataname.en.json" )
		.entries;
	const copy = readPublishedAssetJsonSync( "/assets/text/textuisystem.en.json" )
		.entries;
	const rows = [];
	for ( const file of (await readdir( dir )).filter( f => /^characterdata_.*\.txt$/.test( f ) ) ) {
		for (
			const line of (await readFile( dir + "/" + file )).toString( "utf16le" ).replace( /^\uFEFF/, "" ).split(
				/\r?\n/
			)
		) {
			const f = line.split( "\t" );
			if ( f[0] === "1" && f[2]?.startsWith( "MOB_" ) && Number( f[15] ) === 3 ) {
				rows.push( {
					refObjId: Number( f[1] ),
					kind: "monster",
					nameStrId: f[5],
					name: names[f[5]],
					code: f[2]
				} );
			}
		}
	}
	// The native data ships 19 uniques. An expanded build adds later ones
	// (Arabia's Karkadann, Mad General and Mustafa); every row, added or
	// native, must still resolve its notices below.
	const codes = rows.map( row => row.code );
	if ( !EXPANDED_BUILD ) assert.deepEqual( [ ...codes ].sort(), NATIVE_UNIQUE_CODES );
	else assert.deepEqual( NATIVE_UNIQUE_CODES.filter( code => !codes.includes( code ) ), [] );
	const refs = uniqueReferences( { refObjSnapshot: rows } );
	for ( const row of rows ) {
		for ( const [kind, killer] of [ [ 5, "" ], [ 6, "asd2" ], [ 6, "???" ] ] ) {
			const p = packet( kind, 0, killer );
			new DataView( p.buffer ).setUint32( 1, row.refObjId, true );
			const n = uniqueNotice( 0x3058, p, refs );
			assert.ok( n, row.nameStrId );
			assert.ok( copy[n.key], n.key );
			const rendered = noticeText( key => copy[key], n );
			assert.ok( rendered.trim() );
			assert.ok( !rendered.includes( "%s" ) );
			assert.ok( !rendered.includes( "undefined" ) );
		}
	}
});
test("all five native special branches and generic appear, kill, disappear wording", () => {
	const suffix = [ "TIGER_GIRL", "IYUTARU", "URRUCHI", "BONELORD", "TAHOMET", "UNIC" ];
	for ( let i = 0; i < 6; i++ ) {
		const born = uniqueNotice( 0x3058, packet( 5, i + 1 ), refs ),
			kill = uniqueNotice( 0x3058, packet( 6, i + 1 ), refs ),
			gone = uniqueNotice( 0x3058, packet( 6, i + 1, "???" ), refs );
		assert.equal( defined( born ).key, "UIIT_MSG_APPEAR_" + suffix[i] );
		assert.equal( defined( kill ).key, "UIIT_MSG_ANYONE_DEAD_" + suffix[i] );
		assert.equal( defined( gone ).key, "UIIT_MSG_DEAD_" + suffix[i] );
		assert.deepEqual( defined( kill ).arguments, i === 5 ? [ "asd2", "Monster 5" ] : [ "asd2" ] );
	}
	assert.equal(
		noticeText( () => "[%s]has killed [%s].", uniqueNotice( 0x3058, packet( 6, 6, "a%s" ), refs ) ),
		"[a%s]has killed [Monster 5]."
	);
	assert.equal( defined( uniqueNotice( 0x3058, packet( 6, 6, "?" ), refs ) ).key, "UIIT_MSG_ANYONE_DEAD_UNIC" );
});
test("truncations and trailing bytes reject before any gameplay notice is published", () => {
	const g = createGameplay( () => {} );
	g.bootstrap( { refObjSnapshot } );
	for ( const full of [ packet( 5, 1 ), packet( 6, 6 ) ] ) {
		for ( let n = 0; n < full.length; n++ ) {
			assert.throws( () => g.receive( { opcode: 0x3058, payload: full.subarray( 0, n ) }, 0 ) );
		}
		assert.throws( () => g.receive( { opcode: 0x3058, payload: Uint8Array.from( [ ...full, 0 ] ) }, 0 ) );
	}
	assert.deepEqual( defined( g.take() ).notices, [] );
	assert.equal( uniqueNotice( 0x3058, packet( 5, 99 ), refs ), null );
	g.receive( { opcode: 0x3058, payload: packet( 6, 6 ) }, 0 );
	const notices = defined( g.take() ).notices;
	assert.equal( defined( notices ).length, 1 );
	assert.equal( defined( notices )[0].banner, true );
	const log = createHudMessages( () => 0 );
	const copy = () => "[%s]has killed [%s].";
	assert.equal( log.step( 0, [], 1, 0, notices, copy ).length, 1 );
	assert.equal( log.step( 100, [], 1, 0, notices, copy ).length, 1 );
});
test("banner waits for assets, replaces rather than queues, fades and resets across sessions", () => {
	const b = createUniqueBanner(), n = { ...uniqueNotice( 0x3058, packet( 5, 1 ), refs ), sequence: 1 };
	b.step( [ n ], 0, false );
	b.step( [ n ], 10000, false );
	assert.equal( b.alpha(), 0 );
	b.step( [ n ], 10000, true );
	assert.equal( b.alpha(), 1 );
	b.step( [ n ], 16000, true );
	assert.equal( b.alpha(), 127 / 255 );
	b.step( [ { ...n, sequence: 2 } ], 16000, true );
	assert.equal( b.alpha(), 1 );
	b.step( [ { ...n, sequence: 2 } ], 23000, true );
	assert.equal( b.alpha(), 0 );
	b.reset();
	assert.equal( b.value( x => x ), "" );
	b.step( [ n ], 24000, true );
	assert.equal( b.alpha(), 1 );
});
test("kind 10 alone is the specialty sell-end that closes the shop", () => {
	assert.equal( isSpecialtySellEnd( 0x3058, Uint8Array.of( 10 ) ), true );
	assert.equal( isSpecialtySellEnd( 0x3058, Uint8Array.of( 10, 9, 9 ) ), true );
	for ( const kind of [ 1, 5, 6, 7, 8, 9, 11 ] ) {
		assert.equal( isSpecialtySellEnd( 0x3058, Uint8Array.of( kind ) ), false );
	}
	assert.equal( isSpecialtySellEnd( 0x3059, Uint8Array.of( 10 ) ), false );
	assert.equal( isSpecialtySellEnd( 0x3058, new Uint8Array( 0 ) ), false );
});
/*
================
enragedPacket

Port-only, custom (SRO_SERVER_MISSIONS, F37): the native kind 5 with the
Enraged tail, [u8 build][u16 len][zone utf8].
================
*/
function enragedPacket( id, build, zone ) {
	const text = new TextEncoder().encode( zone );
	return Uint8Array.from( [ 5, id, 0, 0, 0, build, text.length, 0, ...text ] );
}

test("an Enraged appearance is one line with its name (build included) and its zone, never a coordinate", () => {
	const enraged = uniqueReferences( {
		refObjSnapshot: [ {
			refObjId: 7,
			kind: "monster",
			nameStrId: "SN_MOB_CH_TIGERWOMAN_ENRAGED_STR",
			name: "[STR] Enraged Tiger Girl"
		} ]
	} );
	const str = defined( uniqueNotice( 0x3058, enragedPacket( 7, 1, "Taklamakan Desert" ), enraged ) );
	assert.equal( str.banner, true );
	assert.equal( str.key, "UIIT_PORT_ENRAGED_UNIQUE_APPEAR" );
	assert.equal( noticeText( portCopy, str ), "[STR] Enraged Tiger Girl has appeared in Taklamakan Desert!" );
	const int = defined( uniqueNotice( 0x3058, enragedPacket( 7, 2, "Hotan" ), enraged ) );
	assert.equal( noticeText( portCopy, int ), "[STR] Enraged Tiger Girl has appeared in Hotan!" );
	// The native five-byte kind 5 keeps its own wording.
	assert.equal( defined( uniqueNotice( 0x3058, packet( 5, 1 ), refs ) ).key, "UIIT_MSG_APPEAR_TIGER_GIRL" );
	assert.equal( uniqueNotice( 0x3058, enragedPacket( 99, 1, "Hotan" ), enraged ), null );
	const full = enragedPacket( 7, 1, "Hotan" );
	for ( let n = 6; n < full.length; n++ ) {
		assert.throws( () => uniqueNotice( 0x3058, full.subarray( 0, n ), enraged ) );
	}
	assert.throws( () => uniqueNotice( 0x3058, Uint8Array.from( [ ...full, 0 ] ), enraged ) );
	assert.throws( () => uniqueNotice( 0x3058, enragedPacket( 7, 3, "Hotan" ), enraged ) );
	assert.throws( () => uniqueNotice( 0x3058, Uint8Array.from( [ 5, 7, 0, 0, 0, 1, 1, 0, 0xff ] ), enraged ) );
});

test("other 0x3058 kinds show their category 0x11 notice, kind 10 included", () => {
	// 7508C0: kind 1 is the thief's stolen-goods rule (#721).
	assert.equal(
		defined( uniqueNotice( 0x3058, Uint8Array.of( 1 ), refs ) ).key,
		"UIIT_MSG_JSERR_ROBBER_CANT_ENTER_TOWN_WITH_CART"
	);
	// The kind is the whole notice: native reads nothing after it.
	assert.equal(
		defined( uniqueNotice( 0x3058, Uint8Array.of( 1, 9, 9 ), refs ) ).key,
		"UIIT_MSG_JSERR_ROBBER_CANT_ENTER_TOWN_WITH_CART"
	);
	// 751155 via the 75118C table: kinds 8, 9 and 10 are the specialty
	// sell announcements, banner notices like the unique ones.
	for (
		const [kind, key] of [
			[ 8, "UIIT_MSG_SPECIALTY_ANNOUNCE_SELL_READY" ],
			[ 9, "UIIT_MSG_SPECIALTY_ANNOUNCE_SELL_START" ],
			[ 10, "UIIT_MSG_SPECIALTY_ANNOUNCE_SELL_END" ]
		]
	) {
		const notice = defined( uniqueNotice( 0x3058, Uint8Array.of( kind ), refs ) );
		assert.equal( notice.key, key );
		assert.equal( notice.banner, true );
	}
});
/*
================
badgePacket

A kind-7 frame: badge byte, then the length-prefixed guild name.
================
*/
function badgePacket( badge, name = "Haneul" ) {
	const bytes = new TextEncoder().encode( name );
	return Uint8Array.from( [ 7, badge, bytes.length, 0, ...bytes ] );
}
test("kind 7 prints the badge event line for bytes 1..4 and nothing outside them", async () => {
	const copy = readPublishedAssetJsonSync( "/assets/text/textuisystem.en.json" ).entries;
	const keys = [
		"UIIT_MSG_EVENT_051021_BADGEGAIN_BLUEDRAGON",
		"UIIT_MSG_EVENT_051021_BADGEGAIN_PHOENIX",
		"UIIT_MSG_EVENT_051021_BADGEGAIN_WHITETIGER",
		"UIIT_MSG_EVENT_051021_BADGEGAIN_TURTLE"
	];
	for ( let badge = 1; badge <= 4; badge++ ) {
		const n = defined( uniqueNotice( 0x3058, badgePacket( badge ), refs ) );
		assert.equal( n.key, keys[badge - 1] );
		assert.equal( n.banner, true );
		assert.deepEqual( n.arguments, [ "Haneul" ] );
		assert.ok( copy[n.key], n.key );
		const rendered = noticeText( key => copy[key], n );
		assert.ok( rendered.startsWith( "Haneul guild obtained" ), rendered );
		assert.ok( !rendered.includes( "%s" ), rendered );
	}
	// 750FE7: a badge byte outside 1..4 formats nothing.
	for ( const badge of [ 0, 5, 255 ] ) {
		assert.equal( uniqueNotice( 0x3058, badgePacket( badge ), refs ), null );
	}
	// The name read is as strict as the killer read: no truncation, no tail.
	assert.throws( () => uniqueNotice( 0x3058, Uint8Array.of( 7 ), refs ) );
	assert.throws( () => uniqueNotice( 0x3058, Uint8Array.of( 7, 1, 9 ), refs ) );
	assert.throws( () => uniqueNotice( 0x3058, Uint8Array.from( [ ...badgePacket( 1 ), 0 ] ), refs ) );
});
test("kinds 0x14 and 0x15 count the Roc down as the later client shows them", async () => {
	const copy = readPublishedAssetJsonSync( "/assets/text/textuisystem.en.json" ).entries;
	// v1.696 0xD9E91F: 0 is _START, 0xFF _AGAIN, any other byte the count.
	const berserk = defined( uniqueNotice( 0x3058, Uint8Array.of( 0x14, 15 ), refs ) );
	assert.equal( berserk.key, "UIIT_MSG_QUEST_ROC_BERSERKER" );
	assert.equal( berserk.banner, true );
	assert.equal( noticeText( key => copy[key], berserk ), copy[berserk.key].replace( "%d", "15" ) );
	assert.equal(
		defined( uniqueNotice( 0x3058, Uint8Array.of( 0x14, 0 ), refs ) ).key,
		"UIIT_MSG_QUEST_ROC_BERSERKER_START"
	);
	assert.equal(
		defined( uniqueNotice( 0x3058, Uint8Array.of( 0x14, 0xff ), refs ) ).key,
		"UIIT_MSG_QUEST_ROC_BERSERKER_AGAIN"
	);
	// 0xD9EAF2: the departure carries its count whatever the byte.
	const leaving = defined( uniqueNotice( 0x3058, Uint8Array.of( 0x15, 3 ), refs ) );
	assert.equal( leaving.key, "UIIT_MSG_QUEST_ROC_BYEBYE" );
	assert.equal( noticeText( key => copy[key], leaving ), copy[leaving.key].replace( "%d", "3" ) );
	for ( const bad of [ [ 0x14 ], [ 0x15 ], [ 0x14, 1, 0 ] ] ) {
		assert.throws( () => uniqueNotice( 0x3058, Uint8Array.from( bad ), refs ), /Invalid Roc countdown/ );
	}
	// The kinds beside them keep their category 0x11 notice.
	for ( const kind of [ 0x13, 0x16 ] ) {
		const notice = uniqueNotice( 0x3058, Uint8Array.of( kind ), refs );
		assert.ok( notice === null || !notice.key.startsWith( "UIIT_MSG_QUEST_ROC" ), String( kind ) );
	}
});
test("kinds 0x10 and 0x11 announce the Sarin gate as the later client shows them", async () => {
	const copy = readPublishedAssetJsonSync( "/assets/text/textuisystem.en.json" ).entries;
	// v1.696 0xDA07B8 and 0xDA082B: the banner and the chat line.
	for (
		const [kind, key] of [
			[ 0x10, "UIIT_TQ_F4_TELEPORT_OPEN" ],
			[ 0x11, "UIIT_TQ_F4_TELEPORT_CLOSE" ]
		]
	) {
		const notice = defined( uniqueNotice( 0x3058, Uint8Array.of( kind ), refs ) );
		assert.equal( notice.key, key );
		assert.equal( notice.banner, true );
		assert.ok( copy[key], `${key} has v1.150 text` );
	}
});
test("kind 0x18 keeps the temple gate countdown in the port's schedule pair order", () => {
	const pairs = [ "Selkis & Neith", "Anubis & Isis", "Haroeris & Seth" ];
	assert.equal(
		portCopy( "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_ALARM" ),
		"[%s] entering has only %d minutes left."
	);
	for ( const [pair, minutes] of [ [ 0, 30 ], [ 1, 10 ], [ 2, 5 ] ] ) {
		const notice = defined( uniqueNotice( 0x3058, Uint8Array.of( 0x18, pair, minutes ), refs ) );
		assert.equal( notice.key, "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_ALARM" );
		assert.equal( notice.banner, true );
		assert.equal(
			noticeText( portCopy, notice ),
			`[${pairs[pair]}] entering has only ${minutes} minutes left.`
		);
	}
	assert.equal( uniqueNotice( 0x3058, Uint8Array.of( 0x18, 3, 30 ), refs ), null );
	for ( const bad of [ [ 0x18 ], [ 0x18, 0 ], [ 0x18, 0, 30, 0 ] ] ) {
		assert.throws( () => uniqueNotice( 0x3058, Uint8Array.from( bad ), refs ), /Invalid temple countdown/ );
	}
});
test("kind 0x17 announces the union entrance state in the native pair order", () => {
	assert.equal(
		portCopy( "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_UNION_ALARM_01" ),
		"%s can enter %s."
	);
	assert.equal(
		portCopy( "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_UNION_ALARM_04" ),
		"The guilds are tied, so no one can enter %s."
	);
	const stamps = [ 12, 5, 20, 30, 12, 6, 4, 0 ];
	const limited = defined(
		uniqueNotice( 0x3058, Uint8Array.from( [ 0x17, 0, 1, ...stamps ] ), refs )
	);
	assert.equal( limited.key, "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_UNION_ALARM_01" );
	assert.equal( limited.banner, true );
	assert.equal( noticeText( portCopy, limited ), "Hunter Guild can enter Anubis & Isis." );
	// Pair 1 in state 0 is the tie: no one enters, as the window's Not
	// Possible says.
	const special = defined(
		uniqueNotice( 0x3058, Uint8Array.from( [ 0x17, 1, 0, ...stamps ] ), refs )
	);
	assert.equal( special.key, "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_UNION_ALARM_04" );
	assert.equal( noticeText( portCopy, special ), "The guilds are tied, so no one can enter Haroeris & Seth." );
	// Selkis & Neith carries no stamps and always shows Show all.
	const selkis = defined( uniqueNotice( 0x3058, Uint8Array.of( 0x17, 2, 3 ), refs ) );
	assert.equal( selkis.key, "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_UNION_ALARM_01" );
	assert.equal( noticeText( portCopy, selkis ), "Show all can enter Selkis & Neith." );
	assert.equal( uniqueNotice( 0x3058, Uint8Array.of( 0x17, 3, 3 ), refs ), null );
	assert.equal( uniqueNotice( 0x3058, Uint8Array.of( 0x17, 0, 4, ...stamps ), refs ), null );
	for (
		const bad of [
			[ 0x17 ],
			[ 0x17, 0 ],
			[ 0x17, 0, 1, ...stamps.slice( 0, 7 ) ],
			[ 0x17, 0, 1, ...stamps, 0 ],
			[ 0x17, 2, 3, 0 ]
		]
	) {
		assert.throws( () => uniqueNotice( 0x3058, Uint8Array.from( bad ), refs ), /Invalid temple union notice/ );
	}
});
test("kind 0x19 closes the temple union state without a notice", () => {
	assert.equal( uniqueNotice( 0x3058, Uint8Array.of( 0x19, 0, 0 ), refs ), null );
	assert.equal( uniqueNotice( 0x3058, Uint8Array.of( 0x19, 1, 0 ), refs ), null );
	assert.throws( () => uniqueNotice( 0x3058, Uint8Array.of( 0x19, 0 ), refs ), /Invalid temple close notice/ );
});

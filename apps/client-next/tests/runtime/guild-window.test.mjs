/*
===========================================================================

guild-window.test.mjs - the guild member list's rules and the guild window

The rules every guild window shares (guild-members.ts), the list's state
(guild-list-hud.ts), and drawGuildWindow with painters that only note their
calls. guild-window-input.test.mjs has the wheel and the small screens.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { layout, node, painted, PLACED } from "../helpers/noted-paint.mjs";
const {
	guildAuthorityKey,
	guildCommandAllowed,
	guildMemberCaption,
	guildNameColumnKey,
	nextGuildNameMode,
	sortedGuildMembers
} = await import( "../../src/engine/foundation/gameplay/guild-members.ts" );
const { createGuildListHud } = await import( "../../src/engine/runtime/ui/hud/guild-list-hud.ts" );
const { drawGuildWindow } = await import( "../../src/engine/runtime/ui/hud/guild-window.ts" );

const NAME = 121, LEVEL = 122, GRADE = 123, DONATED = 124;
const MASTER = 0, MEMBER = 10;
const INVITE = 1, EXPEL = 2, NOTICE = 16;
const PAGE = [ PLACED[0] + 13, PLACED[1] + 61 ];
const LIST = [ 17, 163, 330, 144 ];
const INFO_TAB = 0, LETTERS_TAB = 5;
const BODY = "Guild-body";
const COMMANDS = /** @type {const} */ ([
	"guild-invite",
	"guild-dialog:authority",
	"guild-kick",
	"guild-dialog:title",
	"guild-dialog:role",
	"guild-dialog:donate",
	"guild-dialog:notice"
]);

/*
================
member
================
*/
const member = ( id, more = {} ) => ({
	id,
	name: "M" + id,
	grant: "Smith",
	role: 0,
	level: 40 + id,
	grade: MEMBER,
	donated: 100 - id,
	permissions: 0,
	model: 1907,
	offline: 0,
	...more
});
const ROSTER = [
	member( 1, { grade: MASTER, permissions: 31 } ),
	...[ 2, 3, 4, 5, 6, 7, 8 ].map( id => member( id ) )
];

const WINDOWS = {
	ifcommunity: { GDR_COMMUNITY_GUILD: node( 1, { type: "CIFNormalTile" } ) },
	ifguild: layout(
		...[ 1, 2, 3, 34, 38, 39, 40, 41, 42, 44, 45, 62, 63, 101, 102, 103, 105, 106, 121, 122, 123, 124, 126 ]
			.map( id => node( id ) ),
		node( 61, { rect: [ 6, 110, 430, 24 ] } ),
		node( 82, { rect: LIST } )
	),
	ifguildmemberslot: layout(
		node( 9, { texture: "contact_off.ddj" } ),
		node( 10, { texture: "com_kindred_china16.ddj" } ),
		...[ 11, 12, 13, 14 ].map( id => node( id ) )
	),
	ifguildgrantpower: layout( ...[ 4, 5, 6, 11, 12, 13, 14, 15, 16 ].map( id => node( id ) ) ),
	ifguildgrantpowerslot: layout( ...[ 10, 11, 12, 13, 14, 15 ].map( id => node( id ) ) ),
	ifguildrelations: layout( node( 9 ), node( 10 ) ),
	ifwarstate: layout( node( 1 ) ),
	ifletter: layout( node( 1 ) ),
	ifletterslot: layout( node( 2 ) )
};

/*
================
drawn

The window with that tab open. guild false stands for a player without one;
info changes the page's input and view the rest of the window's.
================
*/
function drawn( tab, { guild = true, self = "M1", info = {}, view = {} } = {} ) {
	const social = {
		localName: self,
		guild: guild ?
			{ id: 1, name: "Holders", level: 5, gp: 70, subject: "Hello", contents: "Body", members: ROSTER } :
			null
	};
	return painted( ( frame, draw ) =>
		drawGuildWindow(
			frame,
			draw,
			/** @type {any} */ ({
				tab,
				hudData: {
					root: { GDR_COMMUNITY: node( 1, { rect: [ 0, 0, 477, 393 ] } ) },
					windows: WINDOWS,
					countries: { 1907: 0, 14717: 1 }
				},
				social,
				socialMember: 0,
				friends: { rows: [], selected: 4, offset: 2 },
				info: {
					list: { sort: NAME, descending: false, nameMode: 0, offset: 0 },
					noticeOpen: false,
					noticePanel: () => {},
					grantOpen: false,
					grantRows: () => [],
					grantRowCount: 5,
					grantRights: [ 1, 2, 4, 8, 16 ],
					...info
				},
				copy: key => key,
				...view
			})
		)
	);
}

/*
================
ids

The ids of the drawn controls that start with prefix, without it.
================
*/
const ids = ( window, prefix ) =>
	window.frame.controls.filter( c => c.id.startsWith( prefix ) ).map( c => c.id.slice( prefix.length ) );
const labeled = ( window, id ) => (window.calls.authoredLabeledButton ?? []).find( b => b.id === id );

test("the member list sorts by each column, both ways, and leaves the roster alone", () => {
	const rows = [ member( 1, { name: "B", grade: MASTER } ), member( 2, { name: "a", grade: 5, donated: 900 } ) ];
	const order = ( sort, descending = false ) => sortedGuildMembers( rows, sort, descending ).map( r => r.id );
	assert.deepEqual( order( NAME ), [ 2, 1 ] );
	assert.deepEqual( rows.map( r => r.id ), [ 1, 2 ] );
	assert.deepEqual( [ LEVEL, GRADE, DONATED ].map( sort => order( sort ) ), [ [ 1, 2 ], [ 1, 2 ], [ 1, 2 ] ] );
	assert.deepEqual( [ NAME, LEVEL ].map( sort => order( sort, true ) ), [ [ 1, 2 ], [ 2, 1 ] ] );
});

test("the first column shows the name, the title or the position, and its head says which", () => {
	const row = member( 1, { role: 8 } ), copy = key => "<" + key + ">";
	assert.deepEqual( [ 0, 1, 2 ].map( mode => guildMemberCaption( row, mode, copy ) ), [
		"M1",
		"Smith",
		"<UIIT_STT_FORT_GUILD_PRODUCTMANAGER>"
	] );
	assert.equal( guildMemberCaption( member( 2 ), 2, copy ), "", "no position, no words" );
	assert.equal( guildMemberCaption( member( 2, { role: 3 } ), 2, copy ), "", "two bits are no position" );
	assert.deepEqual( [ 0, 1, 2 ].map( guildNameColumnKey ), [
		"UIIT_STT_GUILDSMAN",
		"UIIT_STT_TITLE",
		"UIIT_STT_GUILD_POSITION"
	] );
	assert.deepEqual( [ 0, 1, 2 ].map( nextGuildNameMode ), [ 1, 2, 0 ] );
});

test("each command needs its own right, and titles a guild of level four", () => {
	const allowed = ( self, level = 5 ) => COMMANDS.filter( command => guildCommandAllowed( command, self, level ) );
	const anyone = [ "guild-dialog:authority", "guild-dialog:donate" ];
	assert.deepEqual( allowed( undefined ), [ "guild-dialog:authority" ] );
	assert.deepEqual( allowed( member( 2 ) ), anyone );
	assert.deepEqual( allowed( member( 2, { permissions: INVITE } ) ), [ "guild-invite", ...anyone ] );
	assert.deepEqual( allowed( member( 2, { permissions: EXPEL } ) ), [
		"guild-dialog:authority",
		"guild-kick",
		"guild-dialog:donate"
	] );
	assert.deepEqual( allowed( member( 2, { permissions: NOTICE } ) ), [ ...anyone, "guild-dialog:notice" ] );
	const master = member( 1, { grade: MASTER } );
	assert.deepEqual( allowed( master, 4 ), [
		"guild-dialog:authority",
		"guild-dialog:title",
		"guild-dialog:role",
		"guild-dialog:donate"
	] );
	assert.ok( !allowed( master, 3 ).includes( "guild-dialog:title" ) );
	assert.notEqual( guildAuthorityKey( master ), guildAuthorityKey( member( 2 ) ) );
	assert.equal( guildAuthorityKey( undefined ), guildAuthorityKey( member( 2 ) ) );
});

test("a column head sorts, turns around on the second press, and starts at the top", () => {
	const list = createGuildListHud();
	list.scroll( 3 );
	assert.equal( list.press( "guild-sort:122" ), true );
	assert.deepEqual( list.state(), { sort: LEVEL, descending: false, nameMode: 0, offset: 0 } );
	list.press( "guild-sort:122" );
	assert.equal( list.state().descending, true );
	list.press( "guild-sort:122" );
	assert.equal( list.state().descending, false );
	list.press( "guild-sort:122" );
	list.press( "guild-sort:121" );
	assert.deepEqual( list.state(), { sort: NAME, descending: false, nameMode: 0, offset: 0 } );
});

test("the name switch keeps the order and the scroll", () => {
	const list = createGuildListHud();
	list.scroll( 2 );
	assert.equal( list.press( "guild-sort:126" ), true );
	assert.deepEqual( list.state(), { sort: NAME, descending: false, nameMode: 1, offset: 2 } );
	assert.equal( list.sortsBy( "guild-sort:126" ), false );
	assert.equal( list.sortsBy( "guild-sort:123" ), true );
	assert.equal( list.sortsBy( "guild-kick" ), false );
	assert.equal( list.press( "guild-kick" ), false, "another control is not the list's" );
});

test("the arrows, the wheel and the thumb move the list and stop at its ends", () => {
	const list = createGuildListHud(), at = () => list.state().offset;
	list.press( "guild-member-up" );
	assert.equal( at(), 0 );
	list.press( "guild-member-down" );
	assert.equal( at(), 1 );
	list.scroll( -5 );
	assert.equal( at(), 0 );
	list.drag( 45, 4, 90 );
	assert.equal( at(), 2 );
	list.drag( 900, 4, 90 );
	assert.equal( at(), 4 );
	list.drag( -900, 4, 90 );
	assert.equal( at(), 0 );
	list.settle( 3 );
	assert.equal( at(), 3 );
	list.top();
	assert.equal( at(), 0 );
});

test("the window has six tabs, the open one lit, and a ring drawn as a frame", () => {
	const window = drawn( INFO_TAB );
	assert.deepEqual(
		(window.calls.nativeTab ?? []).map( t => [ t.id, t.selected ] ),
		[ 0, 1, 2, 3, 4, 5 ].map( i => [
			"guild-tab:" + i,
			i === INFO_TAB
		] )
	);
	assert.equal( window.calls.authoredChrome[0].node.type, "CIFFrame" );
	assert.deepEqual( window.calls.windowOrigin[0], { name: "Guild", initial: [ 561.5, 253.5, 477, 393 ] } );
	assert.equal( window.calls.nativeFrame[0].closeId, "close-window:Guild" );
	assert.equal( window.calls.endWindow.length, 1 );
	const [body] = window.frame.controls;
	assert.deepEqual( [ body?.id, body?.kind, body?.rect ], [ BODY, "region", [ PLACED[0], PLACED[1], 477, 393 ] ] );
});

test("the guild page shows the guild and six members from the offset on", () => {
	const window = drawn( INFO_TAB, { info: { list: { sort: NAME, descending: false, nameMode: 0, offset: 1.4 } } } );
	assert.deepEqual( ids( window, "social-member:" ), [ "2", "3", "4", "5", "6", "7" ] );
	assert.deepEqual( window.result, { memberOffset: 1.4, friendSelected: 4, friendOffset: 2 } );
	const texts = (window.calls.authoredText ?? []).map( t => t.value );
	for ( const line of [ "Holders", "5", "M1", "8/50", "70", "Hello" ] ) {
		assert.ok( texts.some( t => t.replaceAll( " ", "" ) === line ), line );
	}
	const rows = window.frame.controls.filter( c => c.id.startsWith( "social-member:" ) );
	assert.deepEqual( rows.map( c => c.rect[1] - rows[0].rect[1] ), [ 0, 23, 46, 69, 92, 115 ] );
	const order = window.frame.controls.map( c => c.id );
	assert.ok(
		order.indexOf( "guild-list" ) < order.indexOf( "social-member:2" ),
		"a row wins over the list under it"
	);
});

test("an offset past the last page comes back clamped", () => {
	const window = drawn( INFO_TAB, { info: { list: { sort: NAME, descending: false, nameMode: 0, offset: 99 } } } );
	assert.equal( window.result.memberOffset, 2 );
	assert.deepEqual( ids( window, "social-member:" ).at( -1 ), "8" );
});

test("a row shows its member's race, presence and choice", () => {
	const window = drawn( INFO_TAB, { view: { socialMember: 3 } } );
	const art = (window.calls.authoredImage ?? []).map( i => i.path );
	assert.ok( art.includes( "contact_on.ddj" ) && art.includes( "com_kindred_china16.ddj" ) );
	assert.deepEqual( window.frame.controls.filter( c => c.selected ).map( c => c.id ), [ "social-member:3" ] );
	assert.equal( (window.calls.image ?? []).filter( i => i.path.includes( "bar02_select" ) ).length, 1 );
	const row = { ...ROSTER[0], model: 14717, offline: 1 };
	ROSTER[0] = row;
	const away = (drawn( INFO_TAB ).calls.authoredImage ?? []).map( i => i.path );
	ROSTER[0] = { ...row, model: 1907, offline: 0 };
	assert.ok( away.includes( "contact_off.ddj" ) && away.includes( "com_kindred_europe16.ddj" ) );
});

test("a title or position is fitted into the column, and a name stays in its field", () => {
	const named = drawn( INFO_TAB );
	assert.equal( named.calls.fittedLabel, undefined );
	const list = { sort: NAME, descending: false, nameMode: 1, offset: 0 },
		titled = drawn( INFO_TAB, { info: { list } } );
	const fits = titled.calls.fittedLabel ?? [];
	assert.equal( fits.length, 6 );
	assert.deepEqual( fits[0].values, [ "Smith" ] );
	const [x, y] = [ PAGE[0] + LIST[0], PAGE[1] + LIST[1] ];
	assert.deepEqual( fits[0].room, [ x + 54, y + 3, 104, 22 ] );
	assert.equal( labeled( titled, "guild-sort:121" ).caption, "UIIT_STT_TITLE" );
});

test("the commands follow the player's rights", () => {
	const disabled = window => COMMANDS.filter( id => labeled( window, id )?.disabled );
	assert.deepEqual( disabled( drawn( INFO_TAB ) ), [] );
	assert.deepEqual( disabled( drawn( INFO_TAB, { self: "M2" } ) ), [
		"guild-invite",
		"guild-kick",
		"guild-dialog:title",
		"guild-dialog:role",
		"guild-dialog:notice"
	] );
	assert.equal( labeled( drawn( INFO_TAB ), "guild-dialog:authority" ).caption, guildAuthorityKey( ROSTER[0] ) );
	assert.deepEqual( labeled( drawn( INFO_TAB ), "guild-dialog:title" ).node.rect, [ 353, 223, 0, 0 ] );
});

test("without a guild the page keeps its heads and has nothing to press", () => {
	const window = drawn( INFO_TAB, { guild: false } );
	assert.ok( labeled( window, "guild-sort:121" ) );
	assert.deepEqual( window.frame.controls.map( c => c.id ), [ BODY ] );
	assert.deepEqual( COMMANDS.filter( id => labeled( window, id ) ), [] );
	assert.equal( window.texts[38], "UIIT_STT_NO_GUILD" );
	const empty = (window.calls.image ?? []).map( i => i.r[1] - PAGE[1] );
	assert.deepEqual( empty, [ 163, 186, 209, 232, 255, 278 ], "six empty rows" );
	assert.equal( window.result.memberOffset, 0 );
});

test("the notice reader takes the list's place and keeps two commands", () => {
	const placed = [];
	const window = drawn( INFO_TAB, { info: { noticeOpen: true, noticePanel: ( ...r ) => placed.push( r ) } } );
	assert.deepEqual( placed, [ [ PAGE[0] + 6, PAGE[1] + 138, 440, 177 ] ] );
	assert.deepEqual( ids( window, "social-member:" ), [] );
	assert.deepEqual( COMMANDS.filter( id => labeled( window, id ) ), [
		"guild-dialog:donate",
		"guild-dialog:notice"
	] );
	assert.equal( labeled( window, "guild-sort:121" ), undefined );
	assert.ok( window.calls.nativePage[0].exclude.includes( 82 ) );
});

test("the rights panel takes the list's place and every command", () => {
	const row = { row: { id: 2, name: "M2" }, mask: 1 }, info = { grantOpen: true, grantRows: () => [ row ] };
	const window = drawn( INFO_TAB, { info } );
	assert.deepEqual( ids( window, "guild-grant:" ), [ "2:1", "2:2", "2:4", "2:8", "2:16" ] );
	assert.deepEqual( ids( window, "social-member:" ), [] );
	assert.deepEqual( COMMANDS.filter( id => labeled( window, id ) ), [] );
	const editable = w => w.frame.controls.filter( c => c.id.startsWith( "guild-grant:" ) ).every( c => !c.disabled );
	assert.equal( editable( window ), true );
	assert.equal( editable( drawn( INFO_TAB, { info, self: "M2" } ) ), false, "only the master changes a right" );
});

test("the letter tab hands its owner the page and where it stands", () => {
	const asked = [];
	const window = drawn( LETTERS_TAB, { view: { letters: { page: ( ...args ) => asked.push( args.slice( 3 ) ) } } } );
	assert.deepEqual( asked, [ [ WINDOWS.ifletter, WINDOWS.ifletterslot, ...PAGE ] ] );
	assert.deepEqual( window.result, { memberOffset: 0, friendSelected: 4, friendOffset: 2 } );
});

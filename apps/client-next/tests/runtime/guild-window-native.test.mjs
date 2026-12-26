/*
===========================================================================

guild-window-native.test.mjs - the guild window's commands as the original

The BN button audit (research ui-button-audit/guild-union.md): Withdraw
bans on the click (5E4C30 → 703DD0); here it asks first (port-only, the
owner's choice 2026-10-15, the default with no row since 2026-11-21); the worker refuses the master or oneself with notice
0x10/0x1F before any question; the authority button reads "Give authority" for the
master and "Check authority" for a member (5E1E80); an invite goes to the
selected player or a selected mounted pet's rider (700B50).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";

const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );
const { targetPlayer } = await import( "../../src/engine/foundation/gameplay/target-player.ts" );
const { guildBanRefused } = await import( "../../src/engine/foundation/gameplay/guild-manager.ts" );
const { constantNativeNotice } = await import( "../../src/engine/foundation/gameplay/native-notice.ts" );

const SELF = 5;

/*
================
member
================
*/
function member( id, name, grade ) {
	return { id, name, grade, level: 40, permissions: 31, grant: "", donated: 0, model: 1907, role: 0, offline: 0 };
}

/*
================
guildWindow

The Guild window's member list for a player of grade selfGrade, with Other
selected, plus any extra members.
================
*/
function guildWindow( t, selfGrade, extra = [] ) {
	const sent = [];
	const f = uiFixture( message => {
		if ( message.kind === "gameplay" ) sent.push( message.command );
	} );
	t.after( () => f.dispose() );
	Object.assign( f.state.gameplay, {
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
				members: [
					member( SELF, "Player", selfGrade ),
					member( 6, "Boss", 0 ),
					member( 7, "Other", 2 ),
					...extra
				]
			}
		}
	} );
	let now = 1000, last = null;
	const step = () => {
		for ( let i = 0; i < 6; i++ ) last = f.ui.step( f.state, now += 100 ) ?? last;
		return defined( last );
	};
	step();
	f.ui.event( { kind: "activate", id: "open-window:Guild" } );
	step();
	return { f, sent, step };
}

test("Withdraw asks first, port-only", t => {
	const { f, sent, step } = guildWindow( t, 1 );
	f.ui.event( { kind: "activate", id: "social-member:7" } );
	step();
	f.ui.event( { kind: "activate", id: "guild-kick" } );
	let out = step();
	assert.ok( out.controls.some( c => c.id === "social-confirm-yes" ), "the question shows" );
	assert.equal( sent.length, 0 );
	f.ui.event( { kind: "activate", id: "social-confirm-no" } );
	step();
	assert.equal( sent.length, 0, "No drops the ban" );
	f.ui.event( { kind: "activate", id: "guild-kick" } );
	step();
	f.ui.event( { kind: "activate", id: "social-confirm-yes" } );
	assert.deepEqual( sent.pop(), { kind: "guild-kick", name: "Other" } );
	// The master and oneself are refused before any question: the worker
	// answers the click with 0x10/0x1F.
	for ( const [id, name] of [ [ 6, "Boss" ], [ SELF, "Player" ] ] ) {
		f.ui.event( { kind: "activate", id: "social-member:" + id } );
		step();
		f.ui.event( { kind: "activate", id: "guild-kick" } );
		out = step();
		assert.ok( !out.controls.some( c => c.id === "social-confirm-yes" ), "no question for " + name );
		assert.deepEqual( sent.pop(), { kind: "guild-kick", name } );
	}
});

test("the worker refuses a ban of the master or oneself with notice 0x10/0x1F", () => {
	const guild = { members: [ member( 6, "Master", 0 ), member( SELF, "Player", 1 ), member( 7, "Other", 2 ) ] };
	assert.equal( guildBanRefused( guild, "Player", "Master" ), true );
	assert.equal( guildBanRefused( guild, "Player", "Player" ), true );
	assert.equal( guildBanRefused( guild, "Player", "Other" ), false );
	assert.equal( guildBanRefused( guild, "Player", "Gone" ), false, "the server answers a name no longer listed" );
	assert.equal( guildBanRefused( null, "Player", "Other" ), false );
	assert.equal( constantNativeNotice( 0x10, 0x1f )?.key, "UIIT_MSG_GUILD_EXPULSION_NOTEXP" );
});

test("the authority button reads Give for the master and Check for a member (5E1E80)", t => {
	// UIIT_CTL_GUILD_UNION_CHAT_GRANT / _CONFIRM; the layout's own
	// UIIT_CTL_AUTHORITY_GRANT ("Grant authority") never shows.
	for ( const [grade, label] of [ [ 0, "Give authority" ], [ 1, "Check authority" ] ] ) {
		const { step } = guildWindow( t, grade );
		const button = defined( step().controls.find( c => c.id === "guild-dialog:authority" ) );
		assert.equal( button.label, label );
	}
});

test("an invite goes to the selected player or a mounted pet's rider (700B50)", () => {
	const entities = [
		{ gid: 1, kind: "player", name: "Player" },
		{ gid: 2, kind: "player", name: "Berk" },
		{ gid: 4, kind: "cos" },
		{ gid: 5, kind: "player", name: "Cale", mountedOn: 4 },
		{ gid: 6, kind: "monster" }
	];
	assert.equal( targetPlayer( 2, entities, 1 )?.gid, 2 );
	assert.equal( targetPlayer( 4, entities, 1 )?.gid, 5, "the rider, not the transport" );
	assert.equal( targetPlayer( 6, entities, 1 ), undefined );
	assert.equal( targetPlayer( 1, entities, 1 ), undefined, "never oneself" );
});

test("Invite on a selected mounted pet invites its rider, and nothing for a monster", t => {
	const { f, sent, step } = guildWindow( t, 0 );
	const base = f.state.entities[0];
	f.state.entities.push(
		{ ...base, gid: 40, kind: "cos", name: "" },
		{ ...base, gid: 41, kind: "player", name: "Cale", mountedOn: 40 },
		{ ...base, gid: 42, kind: "monster", name: "Tiger" }
	);
	f.state.gameplay = { ...f.state.gameplay, target: 40 };
	step();
	f.ui.event( { kind: "activate", id: "guild-invite" } );
	assert.deepEqual( sent.pop(), { kind: "guild-invite", gid: 41 } );
	f.state.gameplay = { ...f.state.gameplay, target: 42 };
	step();
	f.ui.event( { kind: "activate", id: "guild-invite" } );
	assert.equal( sent.length, 0, "a monster is not invited" );
});

/*
================
memberRows

The member names the list draws, in order.
================
*/
function memberRows( out ) {
	return out.controls.filter( c => c.id.startsWith( "social-member:" ) ).map( c => c.label );
}

test("a member list longer than six rows scrolls one row at a time (ifguild id 82)", t => {
	// Thirteen members, named to sort after Boss, Other and Player.
	const extra = Array.from( { length: 10 }, ( _, i ) => member( 100 + i, "Z" + String( i ).padStart( 2, "0" ), 2 ) );
	const { f, step } = guildWindow( t, 1, extra );
	let out = step();
	assert.deepEqual( memberRows( out ), [ "Boss", "Other", "Player", "Z00", "Z01", "Z02" ] );
	for ( const id of [ "guild-member-up", "guild-member-down", "guild-member-thumb" ] ) {
		assert.ok( out.controls.some( c => c.id === id ), id + " is drawn" );
	}
	f.ui.event( { kind: "activate", id: "guild-member-down" } );
	out = step();
	assert.deepEqual( memberRows( out ), [ "Other", "Player", "Z00", "Z01", "Z02", "Z03" ] );
	const list = defined( out.controls.find( c => c.id === "guild-list" ) );
	f.ui.event( { kind: "scroll", x: list.rect[0] + 5, y: list.rect[1] + 5, delta: 1 } );
	out = step();
	assert.equal( memberRows( out )[0], "Player", "the wheel moves one row" );
	for ( let i = 0; i < 20; i++ ) f.ui.event( { kind: "activate", id: "guild-member-down" } );
	out = step();
	assert.deepEqual( memberRows( out ), [ "Z04", "Z05", "Z06", "Z07", "Z08", "Z09" ], "stops at the last row" );
	f.ui.event( { kind: "activate", id: "guild-member-up" } );
	out = step();
	assert.equal( memberRows( out )[0], "Z03" );
});

test("the member list's scroll fits the list (ifguild id 82, 6F3620)", t => {
	const { step } = guildWindow( t, 1 );
	const out = step(), at = id => defined( out.controls.find( c => c.id === id ) ).rect;
	// CIFControlList_SetInsets (6F3620) with the zero header and insets of
	// CIFGuildMember_OnCreate (5EAEA2, 5EAEB1): up arrow at the list's top,
	// the thumb 16 below, the down arrow ending at the list's bottom.
	const [lx, ly, lw, lh] = at( "guild-list" );
	assert.deepEqual( [ lw, lh ], [ 328, 139 ] );
	assert.deepEqual( at( "guild-member-up" ), [ lx + lw - 16, ly, 16, 16 ] );
	assert.deepEqual( at( "guild-member-thumb" ), [ lx + lw - 16, ly + 16, 16, 16 ] );
	assert.deepEqual( at( "guild-member-down" ), [ lx + lw - 16, ly + lh - 16, 16, 16 ] );
});

test("a member list that fits keeps the scroll at the top", t => {
	const { f, step } = guildWindow( t, 1 );
	f.ui.event( { kind: "activate", id: "guild-member-down" } );
	const out = step();
	assert.deepEqual( memberRows( out ), [ "Boss", "Other", "Player" ] );
	assert.ok( out.controls.some( c => c.id === "guild-member-thumb" ), "the scroll is always drawn" );
});

test("the union list draws its scroll even though eight guilds fit its nine rows (ifallianceguild id 62)", t => {
	const { f, step } = guildWindow( t, 1 );
	f.ui.event( { kind: "activate", id: "guild-tab:1" } );
	const out = step();
	const thumb = defined( out.controls.find( c => c.id === "union-scroll-thumb" ) );
	const up = defined( out.controls.find( c => c.id === "union-scroll-up" ) );
	assert.equal( thumb.rect[1], up.rect[1] + 16, "the thumb rests at the top" );
	assert.ok( out.controls.some( c => c.id === "union-scroll-down" ) );
});

test("another pick withdraws the role and nickname boxes, which name nobody", t => {
	const { f, sent, step } = guildWindow( t, 0, [ member( 8, "Third", 2 ) ] );
	// Nicknames start at guild level 4.
	f.state.gameplay.social.guild.level = 4;
	f.ui.event( { kind: "experimental-preferences", value: experimentalOptions( { flexibleGameWindows: true } ) } );
	const press = id => {
		f.ui.event( { kind: "activate", id } );
		return step();
	};
	for ( const [dialog, confirm] of [ [ "role", "guild-role" ], [ "title", "social-name" ] ] ) {
		press( "social-member:7" );
		assert.ok( press( "guild-dialog:" + dialog ).controls.some( c => c.id === confirm ), dialog );
		assert.ok( !press( "social-member:8" ).controls.some( c => c.id === confirm ), dialog );
	}
	press( "social-member:7" );
	press( "guild-dialog:donate" );
	assert.ok( press( "social-member:8" ).controls.some( c => c.id === "guild-donate" ), "a gift is about no member" );
	assert.deepEqual( sent, [] );
});

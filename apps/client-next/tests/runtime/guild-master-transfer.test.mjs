/*
===========================================================================

guild-master-transfer.test.mjs - choosing the new guild master

The guild manager lists the members. The list scrolls by its arrows and its
thumb, a click chooses a member, and a confirmed choice is sent. The same
must hold when windows can be moved, as they always can on a phone: there a
box in front sees only the clicks on its own controls. Enter and Escape name
no control, so they go to the box in front alone.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );

const GUILD_MANAGER = 23, GUILD_CAPABILITY = 0x4000, SELF = 5, FIRST = 20, MEMBERS = 12, SHOWN = 7;
const ROW = "guild-transfer-member:";
const MASTER_GRADE = 0, MEMBER_GRADE = 10, GUILD_INVITATION = 1;

const member = ( id, name, grade ) => ({
	id,
	name,
	grade,
	level: 40,
	donated: 0,
	permissions: 31,
	grant: "",
	model: 1907,
	role: 0,
	offline: 0
});

/*
================
transferList

The guild manager's list open for a master of twelve members.
================
*/
function transferList( t, movable ) {
	const sent = [], f = uiFixture( message => message.kind === "gameplay" && sent.push( message.command ) );
	t.after( () => f.dispose() );
	f.ui.event( { kind: "activate", id: "mall-notice-close" } );
	f.ui.event( {
		kind: "experimental-preferences",
		value: experimentalOptions( { flexibleGameWindows: movable } )
	} );
	f.state.entities.push( { ...f.state.entities[0], gid: GUILD_MANAGER, refObjId: 2101, kind: "npc", name: "Npc" } );
	const members = Array.from( { length: MEMBERS }, ( _, i ) => member( FIRST + i, "Member" + i, MEMBER_GRADE ) );
	Object.assign( f.state.gameplay, {
		target: GUILD_MANAGER,
		targetCapabilities: GUILD_CAPABILITY,
		npcConversation: { phase: "menu", gid: GUILD_MANAGER },
		social: {
			...emptySocial( "Player" ),
			self: SELF,
			guild: {
				id: 9,
				name: "Lanterns",
				level: 2,
				gp: 0,
				subject: "",
				contents: "",
				crest: 0,
				members: [ member( SELF, "Player", MASTER_GRADE ), ...members ]
			}
		}
	} );
	let now = 0, last = null;
	const controls = () => {
		for ( let i = 0; i < 8; i++ ) last = f.ui.step( f.state, now += 100 ) ?? last;
		return defined( last ).controls;
	};
	const click = id => {
		f.ui.event( { kind: "activate", id } );
		return controls();
	};
	controls();
	click( "npc-guild:master-leave" );
	const firstShown = () => Number( defined( controls().find( c => c.id.startsWith( ROW ) ) ).id.slice( ROW.length ) );
	const press = code => {
		f.ui.event( { kind: "key", code } );
		return controls();
	};
	const invite = invitation => {
		f.state.gameplay = { ...f.state.gameplay, social: { ...f.state.gameplay.social, invitation } };
		return controls();
	};
	const transfers = () => sent.filter( command => command.kind === "guild-master-leave" );
	return { ui: f.ui, controls, click, press, invite, transfers, firstShown };
}

for ( const movable of [ false, true ] ) {
	const windows = movable ? "movable" : "fixed";
	test(`the member list scrolls with ${windows} windows`, t => {
		const list = transferList( t, movable );
		assert.equal( list.firstShown(), FIRST );
		list.click( "guild-transfer-down" );
		assert.equal( list.firstShown(), FIRST + 1 );
		list.click( "guild-transfer-up" );
		assert.equal( list.firstShown(), FIRST );
		list.ui.event( { kind: "drag", id: "guild-transfer-thumb", dx: 0, dy: 200 } );
		assert.equal( list.firstShown(), FIRST + MEMBERS - SHOWN );
	});

	test(`the chosen member becomes the master with ${windows} windows`, t => {
		const list = transferList( t, movable ), chosen = ROW + (FIRST + 2);
		const refused = controls => defined( controls.find( c => c.id === "guild-manager-yes" ) ).disabled;
		assert.equal( refused( list.controls() ), true );
		const picked = list.click( chosen );
		assert.equal( defined( picked.find( c => c.id === chosen ) ).selected, true );
		assert.equal( refused( picked ), false );
		// The list's OK opens the question, whose Yes sends the transfer.
		list.click( "guild-manager-yes" );
		assert.deepEqual( list.transfers(), [] );
		list.click( "guild-manager-yes" );
		assert.deepEqual( list.transfers(), [
			{ kind: "guild-master-leave", gid: GUILD_MANAGER, id: FIRST + 2 }
		] );
	});
}

test("neither key reaches the transfer question behind an invitation", t => {
	const list = transferList( t, true ), asks = controls => controls.some( c => c.id === "guild-manager-yes" );
	list.click( ROW + (FIRST + 2) );
	list.click( "guild-manager-yes" );
	const covered = list.invite( { type: GUILD_INVITATION, gid: 9 } );
	assert.ok( covered.some( c => c.id === "invite-accept" ) );
	assert.ok( asks( covered ) );
	assert.ok( asks( list.press( "Enter" ) ) );
	assert.ok( asks( list.press( "Escape" ) ) );
	assert.deepEqual( list.transfers(), [] );
	// The invitation is gone: the question takes the keys again.
	list.invite( null );
	assert.equal( asks( list.press( "Enter" ) ), false );
	assert.equal( list.transfers().length, 1 );
});

test("the visible question is confirmed by Enter and dropped by Escape", t => {
	for ( const [code, sent] of /** @type {const} */ ([ [ "Enter", 1 ], [ "Escape", 0 ] ]) ) {
		const list = transferList( t, true );
		list.click( ROW + (FIRST + 2) );
		list.click( "guild-manager-yes" );
		const after = list.press( code );
		assert.equal( after.some( c => c.id === "guild-manager-yes" ), false, code );
		assert.equal( list.transfers().length, sent, code );
	}
});

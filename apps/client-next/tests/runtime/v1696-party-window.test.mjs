/*
===========================================================================

v1696-party-window.test.mjs - optional party window controls and placement

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";

// Full party rows make the tests independent of roster decoder defaults.
const SELF = {
	id: 11,
	name: "Player",
	model: 1907,
	level: 40,
	status: 0xaa,
	country: 0,
	region: 1,
	x: 0,
	y: 0,
	z: 0,
	war: 0x10001,
	guild: "Home"
};
const PEER = {
	id: 22,
	name: "Friend",
	model: 1907,
	level: 35,
	status: 0x85,
	country: 1,
	region: 1,
	x: 0,
	y: 0,
	z: 0,
	war: 0x10001,
	guild: "Other"
};

for ( const [width, height] of [ [ 1024, 768 ], [ 1920, 1080 ] ] ) {
	for ( const on of [ false, true ] ) {
		test(`party window at ${width}x${height}, later skin ${on}`, () => {
			const f = uiFixture();
			try {
				f.state.width = width;
				f.state.height = height;
				/** @type {any} */ (f.state.gameplay).social = {
					localName: "Player",
					self: 11,
					leader: 11,
					options: 3,
					members: [ SELF, PEER ],
					guild: null,
					invitation: null,
					error: null
				};
				f.state.gameplay.vitals = /** @type {any} */ ([ { gid: 1, hp: 50, maxHp: 100, mp: 30, maxMp: 60 } ]);
				f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: on } }) );
				for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 1000 + i * 50 );
				f.ui.event( { kind: "activate", id: "open-window:Party" } );
				let semantics = null;
				for ( let i = 0; i < 80; i++ ) semantics = f.ui.step( f.state, 5000 + i * 50 ) ?? semantics;
				assert.ok( semantics );
				for (
					const id of [
						"party-invite",
						"party-settings",
						"open-window:Party Matching",
						"party-member-kick:22",
						"party-disband"
					]
				) {
					assert.ok( semantics.controls.some( c => c.id === id ), id );
				}
				assert.equal( semantics.controls.find( c => c.id === "party-settings" )?.disabled, true );
				assert.equal( semantics.controls.find( c => c.id === "party-disband" )?.disabled, false );
				assert.equal( semantics.controls.some( c => c.id === "window-drag:party-v1696" ), on );
				assert.equal( semantics.controls.some( c => c.id === "main-popup-drag" ), !on );
				if ( !on ) return;
				assert.ok( semantics.controls.some( c => c.id === "close-window:Party" ) );
				const x = Math.trunc( (width - 388) / 2 ), y = Math.trunc( (height - 408) / 2 );
				assert.deepEqual( semantics.controls.find( c => c.id === "window-drag:party-v1696" )?.rect, [
					x + 10,
					y,
					358,
					30
				] );
				assert.ok( !semantics.controls.some( c => /union/i.test( c.id ) || /appoint/i.test( c.id ) ) );
				const quads = f.scenes.at( -1 )?.quads ?? [];
				// Appoint keeps the original's face (org_ss/party_menu.png), with no action.
				assert.ok(
					quads.some( q =>
						q.texture.endsWith( "/com_button.texture" ) &&
						q.rect[0] === x + 293 && q.rect[1] === y + 374 && q.rect[2] === 76 && q.rect[3] === 24
					),
					"appoint is drawn without an action"
				);
				// The union tab draws as in the original, with no control.
				assert.ok( quads.some( q =>
					q.texture.endsWith( "/pt_tabicon_uni.texture" ) && q.color[3] === 1 &&
					q.rect[0] === x - 28 && q.rect[1] === y + 125
				) );
				// All seven slots draw their CNIFBarWnd (slot child 312, com_bar01), filled or empty.
				for ( let slot = 0; slot < 7; slot++ ) {
					assert.ok(
						quads.some( q =>
							q.texture.endsWith( "/com_bar01_mid.texture" ) && q.rect[1] === y + 106 + slot * 33
						),
						"slot " + slot
					);
				}
				// The leader is Chinese, the member European: both race marks show.
				assert.ok( quads.some( q => q.texture.endsWith( "/com_kindred_china16.texture" ) ), "china mark" );
				assert.ok( quads.some( q => q.texture.endsWith( "/com_kindred_europe16.texture" ) ), "europe mark" );
				assert.ok( quads.some( q =>
					q.portraitGid === f.state.gameplay.localGid &&
					q.rect[0] === x + 23 && q.rect[1] === y + 71
				) );
			} finally {
				f.dispose();
			}
		});
	}
}

test("later party window keeps kick controls leader-only", () => {
	const f = uiFixture();
	try {
		/** @type {any} */ (f.state.gameplay).social = {
			localName: "Player",
			self: 11,
			leader: 22,
			options: 0,
			members: [ SELF, PEER ],
			guild: null,
			invitation: null,
			error: null
		};
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 1000 + i * 50 );
		f.ui.event( { kind: "activate", id: "open-window:Party" } );
		let semantics = null;
		for ( let i = 0; i < 80; i++ ) semantics = f.ui.step( f.state, 5000 + i * 50 ) ?? semantics;
		assert.ok( semantics );
		assert.equal( semantics.controls.find( c => c.id === "party-leave" )?.disabled, false );
		assert.ok( !semantics.controls.some( c => c.id === "party-disband" ) );
		assert.ok( !semantics.controls.some( c => c.id.startsWith( "party-member-kick:" ) ) );
	} finally {
		f.dispose();
	}
});

test("party settings remain native and missing later data falls back", () => {
	const f = uiFixture( undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
		"/assets/data/res-ui-v1696/union.json": { absent: true }
	} );
	try {
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 1000 + i * 50 );
		f.ui.event( { kind: "activate", id: "open-window:Party" } );
		let semantics = null;
		for ( let i = 0; i < 80; i++ ) semantics = f.ui.step( f.state, 5000 + i * 50 ) ?? semantics;
		assert.ok( semantics?.controls.some( c => c.id === "main-popup-drag" ) );
		assert.ok( !semantics?.controls.some( c => c.id === "window-drag:party-v1696" ) );
		f.ui.event( { kind: "activate", id: "party-settings" } );
		for ( let i = 0; i < 30; i++ ) semantics = f.ui.step( f.state, 10000 + i * 50 ) ?? semantics;
		assert.ok( semantics?.controls.some( c => c.id === "party-settings-ok" ) );
	} finally {
		f.dispose();
	}
});

test("later party window opens the existing settings dialog", () => {
	const f = uiFixture();
	try {
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 1000 + i * 50 );
		f.ui.event( { kind: "activate", id: "open-window:Party" } );
		let semantics = null;
		for ( let i = 0; i < 80; i++ ) semantics = f.ui.step( f.state, 5000 + i * 50 ) ?? semantics;
		assert.ok( semantics?.controls.some( c => c.id === "window-drag:party-v1696" ) );
		assert.equal( semantics?.controls.find( c => c.id === "party-settings" )?.disabled, false );
		f.ui.event( { kind: "activate", id: "party-settings" } );
		for ( let i = 0; i < 30; i++ ) semantics = f.ui.step( f.state, 10000 + i * 50 ) ?? semantics;
		assert.ok( semantics?.controls.some( c => c.id === "party-settings-ok" ) );
		assert.ok( !semantics?.controls.some( c => c.id === "party-invite" ) );
	} finally {
		f.dispose();
	}
});

test("job-party rows use masked names and the local player leads the header", () => {
	const f = uiFixture();
	try {
		/** @type {any} */ (f.state.gameplay).social = {
			localName: "Player",
			self: 11,
			leader: 22,
			options: 3,
			jobParty: true,
			members: [ SELF, PEER ],
			guild: null,
			invitation: null,
			error: null
		};
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 1000 + i * 50 );
		f.ui.event( { kind: "activate", id: "open-window:Party" } );
		for ( let i = 0; i < 80; i++ ) f.ui.step( f.state, 5000 + i * 50 );
		assert.ok( f.hasText( "*Player" ) );
		assert.ok( f.hasText( "*Friend" ) );
		assert.ok( !f.hasText( "Home" ) );
	} finally {
		f.dispose();
	}
});

test("later party settings lock while an own matching listing exists", () => {
	const f = uiFixture();
	try {
		/** @type {any} */ (f.state.gameplay).partyMatching = {
			auto: [],
			page: 1,
			pages: 0,
			rows: [],
			request: null,
			pending: null,
			result: null,
			own: {
				id: 99,
				party: 0,
				name: "Player",
				race: 0,
				members: 1,
				type: 0,
				purpose: 0,
				min: 1,
				max: 90,
				title: "Our party"
			}
		};
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 1000 + i * 50 );
		f.ui.event( { kind: "activate", id: "open-window:Party" } );
		let semantics = null;
		for ( let i = 0; i < 80; i++ ) semantics = f.ui.step( f.state, 5000 + i * 50 ) ?? semantics;
		assert.ok( semantics?.controls.some( c => c.id === "window-drag:party-v1696" ) );
		assert.equal( semantics?.controls.find( c => c.id === "party-settings" )?.disabled, true );
	} finally {
		f.dispose();
	}
});

test("later party window uses its own draggable placement", () => {
	const f = uiFixture();
	try {
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 1000 + i * 50 );
		f.ui.event( { kind: "activate", id: "open-window:Party" } );
		let semantics = null;
		for ( let i = 0; i < 80; i++ ) semantics = f.ui.step( f.state, 5000 + i * 50 ) ?? semantics;
		const before = semantics?.controls.find( c => c.id === "window-drag:party-v1696" );
		assert.ok( before );
		f.ui.event( { kind: "drag", id: before.id, dx: 35, dy: 20 } );
		for ( let i = 0; i < 10; i++ ) semantics = f.ui.step( f.state, 10000 + i * 50 ) ?? semantics;
		const after = semantics?.controls.find( c => c.id === before.id );
		assert.ok( after );
		assert.deepEqual( after.rect, [ before.rect[0] + 35, before.rect[1] + 20, before.rect[2], before.rect[3] ] );
	} finally {
		f.dispose();
	}
});

test("classic Appoint follows the current target until confirmation opens", t => {
	/** @type {any[]} */
	const sent = [];
	const f = uiFixture( action => {
		if ( action.kind === "gameplay" ) sent.push( action.command );
	} );
	t.after( () => f.dispose() );
	const game = /** @type {any} */ (f.state.gameplay);
	game.v1696Social = true;
	game.social = {
		localName: "Player",
		self: 11,
		leader: 11,
		options: 3,
		members: [ SELF, PEER, { ...PEER, id: 33, name: "Other" } ],
		guild: null,
		invitation: null,
		error: null
	};
	game.target = 22;
	for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 1000 + i * 50 );
	f.ui.event( { kind: "activate", id: "open-window:Party" } );
	for ( let i = 0; i < 80; i++ ) f.ui.step( f.state, 5000 + i * 50 );
	game.target = 33;
	f.ui.step( f.state, 9500 );
	f.ui.event( { kind: "activate", id: "party-appoint" } );
	game.target = 22;
	f.ui.step( f.state, 9600 );
	f.ui.event( { kind: "activate", id: "social-confirm-yes" } );
	assert.deepEqual( sent, [ { kind: "party-appoint", id: 33 } ] );
});

test("the leader selects a name, confirms once and loses the control on handover", () => {
	/** @type {any[]} */
	const sent = [];
	const f = uiFixture( action => {
		if ( action.kind === "gameplay" ) sent.push( action.command );
	} );
	try {
		const game = /** @type {any} */ (f.state.gameplay);
		game.v1696Social = true;
		game.social = {
			localName: "Player",
			self: 11,
			leader: 11,
			options: 3,
			members: [ SELF, PEER ],
			guild: null,
			invitation: null,
			error: null
		};
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		let now = 1000;
		/** @type {ReturnType<typeof f.ui.step>} */
		let last;
		const step = () => last = f.ui.step( f.state, now += 50 ) ?? last;
		/** @param {string} id */
		const click = id => f.ui.event( { kind: "activate", id } );
		for ( let i = 0; i < 60; i++ ) step();
		click( "open-window:Party" );
		for ( let i = 0; i < 80; i++ ) step();
		/** @param {string} id */
		const control = id => step()?.controls.find( c => c.id === id );
		assert.ok( control( "party-appoint" )?.disabled );
		assert.ok( control( "party-member-select:22" ) );
		click( "party-member-select:22" );
		assert.equal( control( "party-appoint" )?.disabled, false );
		click( "party-appoint" );
		assert.ok( control( "social-confirm-no" ) );
		click( "social-confirm-no" );
		assert.equal( sent.length, 0 );
		click( "party-appoint" );
		assert.ok( control( "social-confirm-yes" ) );
		click( "social-confirm-yes" );
		click( "social-confirm-yes" );
		assert.deepEqual( sent, [ { kind: "party-appoint", id: 22 } ] );
		click( "party-appoint" );
		game.social = { ...game.social, members: [ SELF ] };
		click( "social-confirm-yes" );
		assert.equal( sent.length, 1 );
		game.social = { ...game.social, members: [ SELF, PEER ], leader: 22 };
		assert.ok( !control( "party-appoint" ) );
	} finally {
		f.dispose();
	}
});

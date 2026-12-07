/*
===========================================================================

v1696-target-window.test.mjs - later target frame and player context menu

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const MENU_IDS = [ "whisper", "exchange", "friend", "party", "trace" ].map( name => "target-menu:" + name );

for ( const [width, height] of [ [ 1024, 768 ], [ 1920, 1080 ] ] ) {
	for ( const on of [ false, true ] ) {
		test(`target window and menu at ${width}x${height}, later skin ${on}`, () => {
			/** @type {any[]} */
			const commands = [];
			const f = uiFixture( command => commands.push( command ) );
			try {
				f.state.width = width;
				f.state.height = height;
				f.state.entities.push( { ...f.state.entities[0], gid: 2, name: "Alice" } );
				f.state.gameplay.target = 2;
				f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: on } }) );
				let semantics = null;
				for ( let i = 0; i < 60; i++ ) semantics = f.ui.step( f.state, 1000 + i * 50 ) ?? semantics;
				const targetWidth = on ? 236 : 196;
				const quads = f.scenes.at( -1 )?.quads ?? [];
				assert.ok(
					quads.some( q =>
						q.texture.endsWith( "/ifcommon/window_all.texture" ) &&
						q.rect[0] === Math.trunc( (width - targetWidth) / 2 ) && q.rect[1] === 7 &&
						q.rect[2] === targetWidth && q.rect[3] === 36
					),
					"target frame uses the selected width"
				);
				commands.length = 0;
				f.ui.event( { kind: "player-menu", gid: 2, x: width - 20, y: height - 15 } );
				for ( let i = 0; i < 60; i++ ) semantics = f.ui.step( f.state, 5000 + i * 50 ) ?? semantics;
				assert.ok( semantics );
				for ( const id of MENU_IDS ) assert.equal( semantics.controls.some( c => c.id === id ), on, id );
				assert.equal(
					commands.some( c => c.kind === "gameplay" && c.command.kind === "select" && c.command.gid === 2 ),
					on
				);
				if ( !on ) return;
				const first = semantics.controls.find( c => c.id === "target-menu:whisper" );
				assert.deepEqual( first?.rect, [ width - 102 + 8, height - 142 + 32, 86, 20 ] );
				f.ui.event( { kind: "activate", id: "target-menu:friend" } );
				assert.ok(
					commands.some( c =>
						c.kind === "gameplay" && c.command.kind === "friend-request" && c.command.name === "Alice"
					)
				);
				for ( let i = 0; i < 10; i++ ) semantics = f.ui.step( f.state, 9000 + i * 50 ) ?? semantics;
				assert.ok( !semantics.controls.some( c => MENU_IDS.includes( c.id ) ) );
			} finally {
				f.dispose();
			}
		});
	}
}

test("an open player menu follows another player and closes on release", () => {
	/** @type {any[]} */
	const commands = [];
	const f = uiFixture( command => commands.push( command ) );
	try {
		f.state.entities.push( { ...f.state.entities[0], gid: 2, name: "Alice" }, {
			...f.state.entities[0],
			gid: 3,
			name: "Bob"
		} );
		f.state.gameplay.target = 2;
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		let semantics = null;
		for ( let i = 0; i < 60; i++ ) semantics = f.ui.step( { ...f.state }, 1000 + i * 50 ) ?? semantics;
		f.ui.event( { kind: "player-menu", gid: 2, x: 200, y: 200 } );
		for ( let i = 0; i < 60; i++ ) semantics = f.ui.step( { ...f.state }, 5000 + i * 50 ) ?? semantics;
		assert.ok( semantics?.controls.some( c => c.id === "target-menu:friend" ) );
		f.state.gameplay = { ...f.state.gameplay, target: 3 };
		for ( let i = 0; i < 20; i++ ) semantics = f.ui.step( { ...f.state }, 9000 + i * 50 ) ?? semantics;
		f.ui.event( { kind: "activate", id: "target-menu:friend" } );
		assert.ok(
			commands.some( c =>
				c.kind === "gameplay" && c.command.kind === "friend-request" && c.command.name === "Bob"
			)
		);
		f.ui.event( { kind: "player-menu", gid: 3, x: 200, y: 200 } );
		for ( let i = 0; i < 20; i++ ) semantics = f.ui.step( { ...f.state }, 11000 + i * 50 ) ?? semantics;
		assert.ok( semantics?.controls.some( c => c.id === "target-menu:friend" ) );
		f.state.gameplay = { ...f.state.gameplay, target: 0 };
		for ( let i = 0; i < 20; i++ ) semantics = f.ui.step( { ...f.state }, 13000 + i * 50 ) ?? semantics;
		assert.ok( !semantics?.controls.some( c => MENU_IDS.includes( c.id ) ) );
	} finally {
		f.dispose();
	}
});

test("the menu waits for selection and closes when the skin is disabled", () => {
	/** @type {any[]} */
	const commands = [];
	const f = uiFixture( command => commands.push( command ) );
	try {
		f.state.entities.push( { ...f.state.entities[0], gid: 2, name: "Alice" } );
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		let semantics = null;
		for ( let i = 0; i < 60; i++ ) semantics = f.ui.step( { ...f.state }, 1000 + i * 50 ) ?? semantics;
		f.ui.event( { kind: "player-menu", gid: 2, x: 200, y: 200 } );
		for ( let i = 0; i < 5; i++ ) semantics = f.ui.step( { ...f.state }, 4000 + i * 50 ) ?? semantics;
		assert.ok( commands.some( c => c.kind === "gameplay" && c.command.kind === "select" && c.command.gid === 2 ) );
		assert.ok( !semantics?.controls.some( c => MENU_IDS.includes( c.id ) ) );
		f.state.gameplay = { ...f.state.gameplay, target: 2 };
		for ( let i = 0; i < 30; i++ ) semantics = f.ui.step( { ...f.state }, 4300 + i * 50 ) ?? semantics;
		assert.ok( semantics?.controls.some( c => c.id === "target-menu:exchange" ) );
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: false } }) );
		for ( let i = 0; i < 30; i++ ) semantics = f.ui.step( { ...f.state }, 9000 + i * 50 ) ?? semantics;
		assert.ok( !semantics?.controls.some( c => MENU_IDS.includes( c.id ) ) );
	} finally {
		f.dispose();
	}
});

test("a refused or superseded player selection cannot reopen a pending menu", () => {
	const f = uiFixture();
	try {
		f.state.entities.push( { ...f.state.entities[0], gid: 2, name: "Alice" }, {
			...f.state.entities[0],
			gid: 3,
			name: "Bob"
		} );
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		let semantics = null;
		for ( let i = 0; i < 60; i++ ) semantics = f.ui.step( { ...f.state }, 1000 + i * 50 ) ?? semantics;
		f.ui.event( { kind: "player-menu", gid: 2, x: 200, y: 200 } );
		for ( let i = 0; i < 40; i++ ) semantics = f.ui.step( { ...f.state }, 4000 + i * 50 ) ?? semantics;
		f.state.gameplay = { ...f.state.gameplay, target: 2 };
		for ( let i = 0; i < 20; i++ ) semantics = f.ui.step( { ...f.state }, 6500 + i * 50 ) ?? semantics;
		assert.ok( !semantics?.controls.some( c => MENU_IDS.includes( c.id ) ) );
		f.state.gameplay = { ...f.state.gameplay, target: 0 };
		for ( let i = 0; i < 5; i++ ) semantics = f.ui.step( { ...f.state }, 8000 + i * 50 ) ?? semantics;
		f.ui.event( { kind: "player-menu", gid: 2, x: 200, y: 200 } );
		f.state.gameplay = { ...f.state.gameplay, target: 3 };
		for ( let i = 0; i < 10; i++ ) semantics = f.ui.step( { ...f.state }, 8300 + i * 50 ) ?? semantics;
		f.state.gameplay = { ...f.state.gameplay, target: 2 };
		for ( let i = 0; i < 10; i++ ) semantics = f.ui.step( { ...f.state }, 9000 + i * 50 ) ?? semantics;
		assert.ok( !semantics?.controls.some( c => MENU_IDS.includes( c.id ) ) );
	} finally {
		f.dispose();
	}
});

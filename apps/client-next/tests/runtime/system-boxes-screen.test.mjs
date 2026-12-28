/*
===========================================================================

system-boxes-screen.test.mjs - the notice, disconnect and load failure boxes
on the screens they must fit

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { OFF } from "../helpers/experimental-off.mjs";
const { topmostControlAt } = await import( "../../src/engine/foundation/ui/hit-test.ts" );

/** @type {[number, number][]} */
const SCREENS = [ [ 1280, 800 ], [ 568, 320 ], [ 320, 568 ], [ 195, 420 ] ];
const FAR = 9999;
const SETTLE_STEPS = 8;
const ANSWERS = {
	confirmLabel: "UIIT_PORT_REBUILD_UNLOCK",
	confirmChat: "/rebuild confirm",
	cancelLabel: "UIIT_PORT_REBUILD_LATER"
};
const notice = dialog => state => ({
	...state,
	gameplay: { ...state.gameplay, notices: [ { sequence: 1, key: "", value: 0, bannerOnly: true, dialog } ] }
});
const LOST = {
	phase: "disconnected",
	disconnectMessage: "Logged in from another place. ".repeat( 6 ),
	incidentID: "AB-1"
};

/*
================
BOXES

How each box comes up, and the controls it must keep on the screen.
================
*/
const BOXES = {
	notice: {
		arm: notice( { title: "UIIT_STT_EVENTGUIDE", lines: [ "UIIT_MSG_GUILDWAR_SUGGESTIONS_01" ] } ),
		ids: [ "notice-dialog-drag", "notice-dialog-confirm" ]
	},
	answered: {
		arm: notice( { title: "UIIT_PORT_REBUILD_TITLE", lines: [ "UIIT_PORT_REBUILD_BODY" ], answers: ANSWERS } ),
		ids: [ "notice-dialog-drag", "notice-dialog-confirm", "notice-dialog-cancel" ]
	},
	disconnect: {
		arm: state => ({ ...state, session: { ...state.session, ...LOST } }),
		ids: [ "disconnect-drag", "disconnect-confirm" ]
	},
	failure: {
		arm: state => ({ ...state, worldError: "/assets/world/region.bin failed ".repeat( 40 ) }),
		ids: [ "world-load-retry" ]
	}
};

/*
================
assertOnScreen

Returns the controls' places by id.
================
*/
function assertOnScreen( scene, ids, [width, height] ) {
	const own = scene.controls.filter( control => ids.includes( control.id ) );
	assert.deepEqual( own.map( control => control.id ), ids );
	for ( const { id, rect: [x, y, w, h] } of own ) {
		assert.ok( x >= 0 && y >= 0 && x + w <= width + 0.01 && y + h <= height + 0.01, `${id} on ${width}x${height}` );
	}
	return own.map( control => control.rect );
}

/*
================
opened

The interface on this screen after the arms, a step apart, with the item
mall's opening notice put away unless kept.
================
*/
function opened( t, [width, height], flexible, arms, keepMallNotice = false ) {
	const sent = [], f = uiFixture( message => sent.push( message.command ) );
	t.after( () => f.dispose() );
	f.ui.event( { kind: "experimental-preferences", value: { ...OFF, flexibleGameWindows: flexible } } );
	f.state = /** @type {any} */ ({ ...f.state, width, height });
	let now = 0;
	/** @type {any} */ let scene = null;
	const draw = () => scene = f.ui.step( f.state, now += 100 ) ?? scene;
	const step = ( arm = state => state ) => {
		f.state = arm( f.state );
		for ( let i = 0; i < SETTLE_STEPS; i++ ) draw();
		return scene;
	};
	const send = event => {
		f.ui.event( event );
		return step();
	};
	const onTop = id => {
		const [x, y, w, h] = scene.controls.find( control => control.id === id )?.rect ?? [ 0, 0, 0, 0 ];
		return topmostControlAt( scene.controls, x + w / 2, y + h / 2 )?.id === id;
	};
	if ( !keepMallNotice ) {
		step();
		send( { kind: "activate", id: "mall-notice-close" } );
	}
	for ( const arm of arms ) step( arm );
	return {
		f,
		draw,
		step,
		send,
		onTop,
		chats: () => sent.filter( command => command.kind === "chat" ).map( c => c.text )
	};
}

for ( const flexible of [ false, true ] ) {
	const mode = flexible ? "movable" : "fixed";
	for ( const screen of SCREENS ) {
		const where = `(${mode} windows, ${screen.join( "x" )})`;
		test( "a load failure keeps a question waiting until the world is back " + where, t => {
			const ui = opened( t, screen, flexible, [ BOXES.answered.arm, BOXES.failure.arm ] );
			const shown = () => ui.step().controls.filter( control => control.id.startsWith( "notice-dialog" ) ).length;
			assert.equal( ui.onTop( "world-load-retry" ), true );
			assert.equal( shown(), 0 );
			ui.send( { kind: "drag", id: "notice-dialog-drag", dx: 9, dy: 9 } );
			ui.send( { kind: "activate", id: "notice-dialog-confirm" } );
			assert.deepEqual( ui.chats(), [] );
			ui.step( state => ({ ...state, worldError: undefined }) );
			assert.equal( shown(), 3 );
			ui.send( { kind: "activate", id: "notice-dialog-confirm" } );
			assert.deepEqual( ui.chats(), [ ANSWERS.confirmChat ] );
		} );

		test( "the item mall's opening notice waits for a question " + where, t => {
			const ui = opened( t, screen, flexible, [ BOXES.answered.arm ], true );
			assert.equal( ui.onTop( "notice-dialog-confirm" ), true );
			assert.equal( ui.onTop( "notice-dialog-cancel" ), true );
			const mall = scene => scene.controls.some( control => control.id === "mall-notice-close" );
			assert.equal( mall( ui.step() ), false );
			assert.equal( mall( ui.send( { kind: "activate", id: "notice-dialog-cancel" } ) ), true );
		} );
	}

	test(`the first picture after a load failure already has the question on top (${mode} windows)`, t => {
		const ui = opened( t, SCREENS[2], flexible, [ BOXES.answered.arm, BOXES.failure.arm ], true );
		ui.f.state = { ...ui.f.state, worldError: undefined };
		const { controls } = ui.draw();
		assert.equal( controls.some( control => control.id.startsWith( "mall-notice" ) ), false );
		assert.equal( ui.onTop( "notice-dialog-confirm" ), true );
		assert.equal( ui.onTop( "notice-dialog-cancel" ), true );
	});

	for (
		const [name, id] of /** @type {const} */ ([
			[ "disconnect", "disconnect-confirm" ],
			[ "failure", "world-load-retry" ]
		])
	) {
		test(`the ${name} box is drawn over an open window (${mode} windows)`, t => {
			const ui = opened( t, SCREENS[0], flexible, [] );
			ui.send( { kind: "key", code: "KeyI" } );
			const bag = ui.step().controls.find( control => control.id === "slot:13" );
			assert.ok( bag, "the bag is open" );
			ui.step( BOXES[name].arm );
			assert.equal( ui.onTop( id ), true );
			const quads = ui.f.scenes.at( -1 ).quads,
				last = part => quads.findLastIndex( quad => quad.texture.includes( part ) );
			assert.ok( last( "msgbox2_window_" ) > last( "com_lattice_" ), "the box is painted last" );
		});
	}
}

for ( const [name, { arm, ids }] of Object.entries( BOXES ) ) {
	for ( const flexible of [ false, true ] ) {
		test(`the ${name} box stays on every screen, also dragged (${flexible ? "movable" : "fixed"} windows)`, () => {
			for ( const screen of SCREENS ) {
				const f = uiFixture();
				f.ui.event( { kind: "experimental-preferences", value: { ...OFF, flexibleGameWindows: flexible } } );
				f.state = /** @type {any} */ ({ ...f.state, width: screen[0], height: screen[1] });
				let now = 0;
				/** @type {any} */ let scene = null;
				const steps = count => {
					for ( const last = now + count * 100; now < last; now += 100 ) {
						scene = f.ui.step( f.state, now ) ?? scene;
					}
					return assertOnScreen( scene, ids, screen );
				};
				f.ui.step( f.state, now += 100 );
				f.state = arm( f.state );
				const before = steps( 12 );
				if ( ids[0]?.endsWith( "-drag" ) ) {
					f.ui.event( { kind: "drag", id: ids[0], dx: FAR, dy: FAR } );
					const after = steps( 2 );
					assert.ok( after.every( ( rect, i ) => rect[1] > before[i][1] ), "the drag moved the whole box" );
				}
				f.dispose();
			}
		});
	}
}

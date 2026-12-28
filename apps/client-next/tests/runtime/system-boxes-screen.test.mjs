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

/** @type {[number, number][]} */
const SCREENS = [ [ 1280, 800 ], [ 568, 320 ], [ 320, 568 ], [ 195, 420 ] ];
const FAR = 9999;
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

/*
===========================================================================

party-summon-v1696.test.mjs - optional summon window through the HUD

Checks demand, geometry, and the existing gameplay command for both skins.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const LAYOUT = "/assets/data/res-ui-v1696/nifsummonpartyuserwnd.json";
const BUTTON_OFFSET = [ 378, 269, 96, 28 ];
const { partySummonWindowLayout } = await import( "../../src/engine/foundation/ui/party-summon.ts" );

/*
================
openSummon
================
*/
function openSummon( enabled, sent ) {
	const fixture = uiFixture( command => sent.push( command ) );
	if ( enabled ) {
		fixture.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
	}
	for ( let time = 0; time < 300; time += 100 ) fixture.ui.step( fixture.state, time );
	assert.equal( fixture.requested.includes( LAYOUT ), false );
	const party = {
		...fixture.state.gameplay.social,
		self: 1,
		leader: 1,
		members: [ { id: 1, name: "One", level: 20 }, { id: 2, name: "Two", level: 30 } ]
	};
	fixture.state.gameplay = /** @type {any} */ ({ ...fixture.state.gameplay, social: party });
	fixture.ui.event( { kind: "activate", id: "party-summon-open" } );
	// The server's roster takes a frame at least.
	fixture.ui.step( fixture.state, 300 );
	fixture.state.gameplay = /** @type {any} */ ({
		...fixture.state.gameplay,
		social: {
			...party,
			summonAnswers: 1,
			summon: {
				answer: 1,
				allowed: 8,
				summoned: 0,
				limitSeconds: 600,
				rows: [
					{ gid: 1, eligibility: 2, entered: false, remaining: 8 },
					{ gid: 2, eligibility: 3, entered: true, remaining: 8 }
				]
			}
		}
	});
	return fixture;
}
/*
================
shownSummon
================
*/
function shownSummon( fixture, enabled ) {
	const isBody = control => control.id === "party-summon-window-body" && (!enabled || control.rect[2] === 496);
	let shown = null;
	for ( let time = 400; time < 9000 && !shown?.controls.some( isBody ); time += 100 ) {
		shown = fixture.ui.step( fixture.state, time ) ?? shown;
	}
	return shown;
}

/*
================
assertSummon
================
*/
function assertSummon( fixture, enabled, shown ) {
	const body = shown.controls.find( control => control.id === "party-summon-window-body" );
	const button = shown.controls.find( control => control.id === "party-summon" );
	assert.ok( body && button );
	const relative = [ button.rect[0] - body.rect[0], button.rect[1] - body.rect[1], ...button.rect.slice( 2 ) ];
	const { width, height } = fixture.state, [x, y, w, h] = body.rect;
	assert.deepEqual( [ x, y ], [ Math.floor( (width - w) / 2 ), Math.floor( (height - h) / 2 ) ], "centred" );
	const { summon } = partySummonWindowLayout( [ 0, 0, w, h ], 2 );
	assert.deepEqual( relative, enabled ? BUTTON_OFFSET : summon );
	assert.equal( fixture.requested.includes( LAYOUT ), enabled );
	assert.equal( fixture.ui.blocks( x + 2, y + h / 2 ), true, "a click on the window stays in it" );
	if ( !enabled ) return;
	const close = shown.controls.find( control => control.id === "party-summon-close" );
	assert.deepEqual( close?.rect.slice( 0, 2 ), [ x + w - 19, y + 2 ] );
	assert.ok( fixture.hasText( "One" ), "first member is drawn" );
	assert.ok( fixture.hasText( "Two" ), "second member is drawn" );
}

/*
================
assertStaysOnScreen

Dragged as far as it goes, the window stops at the screen's corner.
================
*/
function assertStaysOnScreen( fixture, shown ) {
	const title = shown.controls.find( control => control.id.startsWith( "window-drag:Party summon" ) );
	assert.ok( title?.draggable );
	fixture.ui.event( { kind: "drag", id: title.id, dx: 9000, dy: 9000 } );
	const { controls } = fixture.ui.step( fixture.state, 9100 );
	const [x, y, w, h] = controls.find( control => control.id === "party-summon-window-body" ).rect;
	assert.deepEqual( [ x + w, y + h ], [ fixture.state.width, fixture.state.height ] );
}

test("summon layout is demanded only for an open window and keeps its command", () => {
	for ( const enabled of [ false, true ] ) {
		const sent = [], fixture = openSummon( enabled, sent );
		try {
			const shown = shownSummon( fixture, enabled );
			assert.ok( shown );
			assertSummon( fixture, enabled, shown );
			assertStaysOnScreen( fixture, shown );
			fixture.ui.event( { kind: "activate", id: "party-summon" } );
			assert.deepEqual( sent.at( -1 ), { kind: "gameplay", command: { kind: "party-summon" } } );
		} finally {
			fixture.dispose();
		}
	}
});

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
	fixture.ui.event( { kind: "activate", id: "party-summon-open" } );
	fixture.state.gameplay = /** @type {any} */ ({
		...fixture.state.gameplay,
		social: {
			...fixture.state.gameplay.social,
			leader: 1,
			members: [ { id: 1, name: "One", level: 20 }, { id: 2, name: "Two", level: 30 } ],
			summon: {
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
	let shown = null;
	for ( let time = 400; time < 9000; time += 100 ) {
		shown = fixture.ui.step( fixture.state, time ) ?? shown;
		if (
			shown?.controls.some( control =>
				control.id === "party-summon-window-body" && (!enabled || control.rect[2] === 496)
			)
		) return shown;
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
	const retail = partySummonWindowLayout( fixture.state.width, fixture.state.height, 2, null );
	const expected = [
		retail.summon[0] - retail.frame[0],
		retail.summon[1] - retail.frame[1],
		...retail.summon.slice( 2 )
	];
	assert.deepEqual( relative, enabled ? BUTTON_OFFSET : expected );
	assert.equal( fixture.requested.includes( LAYOUT ), enabled );
	if ( !enabled ) return;
	assert.ok( shown.controls.some( control => control.id === "party-summon-close" ) );
	assert.ok( shown.controls.some( control => control.id === "party-summon-window-drag" && control.draggable ) );
	assert.ok( fixture.hasText( "One" ), "first member is drawn" );
	assert.ok( fixture.hasText( "Two" ), "second member is drawn" );
}

test("summon layout is demanded only for an open window and keeps its command", () => {
	for ( const enabled of [ false, true ] ) {
		const sent = [], fixture = openSummon( enabled, sent );
		try {
			const shown = shownSummon( fixture, enabled );
			assert.ok( shown );
			assertSummon( fixture, enabled, shown );
			fixture.ui.event( { kind: "activate", id: "party-summon" } );
			assert.deepEqual( sent.at( -1 ), { kind: "gameplay", command: { kind: "party-summon" } } );
		} finally {
			fixture.dispose();
		}
	}
});

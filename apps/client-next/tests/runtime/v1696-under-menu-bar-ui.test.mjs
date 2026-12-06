/*
===========================================================================

v1696-under-menu-bar-ui.test.mjs - later desktop underbar and menu

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

/*
================
settle
================
*/
function settle( f, now ) {
	let semantics = null;
	for ( let i = 0; i < 100; i++ ) semantics = f.ui.step( f.state, now + i * 50 ) ?? semantics;
	return semantics;
}

for ( const [width, height] of [ [ 1024, 768 ], [ 1920, 1080 ] ] ) {
	for ( const on of [ false, true ] ) {
		test(`underbar ${width}x${height}, later skin ${on}`, () => {
			const f = uiFixture();
			try {
				f.state.width = width;
				f.state.height = height;
				f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: on } }) );
				let scene = settle( f, 1000 );
				assert.ok( scene );
				const controls = scene.controls, ids = controls.map( c => c.id );
				assert.ok( ids.includes( on ? "ub-menu" : "hud-menu" ) );
				assert.ok( ids.includes( "hotbar:1" ) );
				if ( !on ) {
					assert.deepEqual( controls.find( c => c.id === "hud-menu" )?.rect, [
						Math.trunc( (width - 800) / 2 ) + 688,
						height - 69,
						60,
						56
					] );
					assert.equal(
						ids.some( id =>
							id.startsWith( "ub-" ) || id.startsWith( "ext2-" ) || id.startsWith( "ext-page-" )
						),
						false
					);
					return;
				}
				const originX = Math.trunc( (width - 800) / 2 );
				assert.equal( f.ui.blocks( originX + 400, height - 4 ), true );
				assert.deepEqual( controls.find( c => c.id === "hotbar:0" )?.rect, [
					originX + 209,
					height - 51,
					32,
					32
				] );
				assert.deepEqual( controls.find( c => c.id === "hotbar:1" )?.rect, [
					originX + 261,
					height - 50,
					32,
					32
				] );
				const slotXs = [ 261, 298, 333, 369, 405, 441, 477, 513, 549, 585 ];
				for ( let i = 0; i < slotXs.length; i++ ) {
					assert.deepEqual( controls.find( c => c.id === "hotbar:" + (i + 1) )?.rect, [
						originX + slotXs[i],
						height - 50,
						32,
						32
					] );
				}
				for ( const id of [ "ub-character", "ub-inventory", "ub-skill", "ub-mall" ] ) {
					assert.ok( ids.includes( id ) );
				}
				f.ui.event( { kind: "activate", id: "hotbar-next" } );
				settle( f, 7000 );
				assert.ok( f.hasText( "F2" ) );
				f.ui.event( { kind: "activate", id: "ub-menu" } );
				scene = settle( f, 13000 );
				const rows = scene?.controls.filter( c => c.id.startsWith( "ub-menu:" ) ) ?? [];
				assert.equal( rows.length, 15 );
				assert.equal( rows.find( c => c.id === "ub-menu:115" )?.disabled, true );
				assert.notEqual(
					rows.find( c => c.id === "ub-menu:127" )?.disabled,
					true,
					"the Title button opens its window"
				);
				f.ui.event( { kind: "key", code: "Escape" } );
				scene = settle( f, 19000 );
				assert.equal( scene?.controls.some( c => c.id.startsWith( "ub-menu:" ) ), false );
				f.ui.event( { kind: "activate", id: "ub-menu" } );
				settle( f, 25000 );
				f.ui.event( { kind: "activate", id: "ub-menu:83" } );
				scene = settle( f, 31000 );
				assert.equal( scene?.controls.some( c => c.id.startsWith( "ub-menu:" ) ), false );
				// Party opens: the main popup, or the later party window once its layout loads (#5259).
				assert.ok(
					scene?.controls.some( c => c.id === "main-popup-drag" || c.id === "window-drag:party-v1696" )
				);
			} finally {
				f.dispose();
			}
		});
	}
}

test("later desktop bar lifts chat and the default main popup", () => {
	const classic = uiFixture(), later = uiFixture();
	try {
		for ( const f of [ classic, later ] ) {
			f.state.width = 1024;
			f.state.height = 768;
		}
		later.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		const before = settle( classic, 1000 ), after = settle( later, 1000 );
		const classicChat = before?.controls.find( c => c.id === "chat-text" );
		const laterChat = after?.controls.find( c => c.id === "chat-text" );
		assert.ok( classicChat && laterChat );
		assert.equal( laterChat.rect[1], classicChat.rect[1] - 16 );
		classic.ui.event( { kind: "activate", id: "toggle-window:Character" } );
		later.ui.event( { kind: "activate", id: "ub-character" } );
		const classicPopup = settle( classic, 7000 )?.controls.find( c => c.id === "main-popup-drag" );
		const laterPopup = settle( later, 7000 )?.controls.find( c => c.id === "main-popup-drag" );
		assert.ok( classicPopup && laterPopup );
		assert.equal( laterPopup.rect[1], classicPopup.rect[1] - 104 );
	} finally {
		classic.dispose();
		later.dispose();
	}
});

/*
===========================================================================

v1696-chat-alarms-option.test.mjs - later interface chat input geometry

The optional command button must leave the original chat layout unchanged.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";

const { chatLayout } = await import( "../../src/engine/foundation/ui/chat-layout.ts" );
const { decodeAuthoredLayout } = await import( "../../src/engine/foundation/ui/authored-layout.ts" );
const layout = decodeAuthoredLayout( readPublishedAssetJsonSync( "/assets/cif/layouts/ifchatviewer.json" ) );

test("the optional chat command button moves the editor at both desktop sizes", () => {
	for ( const [width, height] of [ [ 1024, 768 ], [ 1920, 1080 ] ] ) {
		/** @type {import('../../src/engine/foundation/ui/chat-layout.ts').ChatLayoutInput} */
		const input = {
			layout,
			width,
			height,
			rows: 2,
			tab: 0,
			input: "",
			lines: [],
			welcome: "",
			copy: key => key,
			size: () => [ 16, 16 ],
			text: () => [],
			hover: null,
			pressed: null,
			measure: value => value.length
		};
		const native = chatLayout( input );
		const later = chatLayout( { ...input, modeButton: "/chat_order_button.png" } );
		assert.equal( native.controls.some( control => control.id === "chat-mode" ), false );
		assert.deepEqual( native.controls.find( control => control.id === "chat-text" )?.rect, [
			22,
			height - 69,
			373,
			14
		] );
		assert.deepEqual( later.controls.find( control => control.id === "chat-mode" )?.rect, [
			18,
			height - 72,
			20,
			20
		] );
		assert.deepEqual( later.controls.find( control => control.id === "chat-text" )?.rect, [
			42,
			height - 69,
			352,
			14
		] );
	}
});

// The later fixtures are optional in a public checkout without the v1.696 import.
const LATER_HUD = "/assets/cif/layouts-v1696/ifchatviewer.json";
const LATER_OPTION = "/assets/data/res-ui-v1696/optionwnd.json";
const { uiFixture } = await import( "../helpers/ui-fixture.mjs" );
const { createGuideIconsHud } = await import( "../../src/engine/runtime/ui/hud/guide-icons-hud.ts" );

/*
================
laterAvailable
================
*/
/** @param {string} path */
function laterAvailable( path ) {
	try {
		readPublishedAssetJsonSync( path );
		return true;
	} catch {
		return false;
	}
}

/*
================
settle
================
*/
/** @param {ReturnType<typeof uiFixture>} f */
function settle( f ) {
	for ( let time = 1000; time < 5000; time += 100 ) f.ui.step( f.state, time );
	return f.presented();
}

test("chat command popup exposes only whisper when the later skin is enabled", t => {
	if ( !laterAvailable( LATER_HUD ) ) return t.skip( "later HUD data is unavailable" );
	for ( const [width, height] of [ [ 1024, 768 ], [ 1920, 1080 ] ] ) {
		for ( const enabled of [ false, true ] ) {
			const f = uiFixture();
			try {
				f.state.width = width;
				f.state.height = height;
				f.ui.event(
					/** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: enabled } })
				);
				let shown = settle( f );
				assert.equal( !!shown?.controls.find( c => c.id === "chat-mode" ), enabled );
				if ( !enabled ) continue;
				f.ui.event( { kind: "activate", id: "chat-mode" } );
				shown = settle( f );
				const rows = shown?.controls.filter( c => c.id.startsWith( "chat-mode-row:" ) ) ?? [];
				assert.equal( rows.length, 13 );
				assert.deepEqual( rows.filter( c => !c.disabled ).map( c => c.id ), [ "chat-mode-row:6" ] );
				f.ui.event( { kind: "activate", id: "chat-mode-row:6" } );
				shown = settle( f );
				assert.equal( shown?.controls.some( c => c.id.startsWith( "chat-mode-row:" ) ), false );
			} finally {
				f.dispose();
			}
		}
	}
});

test("guide icons keep native positions or stack in arrival order", () => {
	for ( const [width, height] of [ [ 1024, 768 ], [ 1920, 1080 ] ] ) {
		for ( const enabled of [ false, true ] ) {
			/** @type {number[][]} */
			const pictures = [];
			const owner = createGuideIconsHud(
				/** @type {any} */ ({
					skin: { v1696: () => enabled },
					ROOT: "/",
					sendGameplay: () => {},
					experimental: { state: () => ({ saved: { sroMacro: false } }) },
					serverEventLayout: () => ({}),
					draw: {
						/** @param {any} _f @param {number[]} rect */
						image: ( _f, rect ) => pictures.push( rect ),
						/** @param {any} _f @param {any} _n @param {number} x @param {number} y */
						authoredImage: ( _f, _n, x, y ) => pictures.push( [ x, y, 40, 40 ] ),
						rect: () => {}
					}
				})
			);
			const frame = /** @type {any} */ ({ w: width, h: height, controls: [], blocks: [] });
			const view = /** @type {any} */ ({
				worldVisible: true,
				options: { eventGuide: true },
				guidePending: 2,
				panel: "",
				guildTab: 0,
				game: { letters: { alarm: true } },
				hudData: { root: { GDR_LETTER_ALARM_GUIDE: {} } }
			});
			owner.beginFrame( width );
			owner.drawEventGuide( frame, view );
			owner.drawLetterAlarm( frame, view );
			assert.deepEqual(
				pictures,
				enabled ?
					[ [ width - 48, 180, 40, 40 ], [ width - 90, 180, 40, 40 ] ] :
					[ [ width - 46, 179, 40, 40 ], [ width - 46, height - 40, 40, 40 ] ]
			);
		}
	}
});

test("option window retains its routes and saves a game setting in either skin", t => {
	if ( !laterAvailable( LATER_OPTION ) ) return t.skip( "later option layout is unavailable" );
	for ( const [width, height] of [ [ 1024, 768 ], [ 1920, 1080 ] ] ) {
		for ( const enabled of [ false, true ] ) {
			/** @type {import('../../src/engine/foundation/gameplay/game-options.ts').GameOptions[]} */
			const saved = [];
			const f = uiFixture(
				undefined,
				undefined,
				undefined,
				undefined,
				undefined,
				undefined,
				value => saved.push( value )
			);
			try {
				f.state.width = width;
				f.state.height = height;
				f.ui.event(
					/** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: enabled } })
				);
				settle( f );
				f.ui.event( { kind: "activate", id: "open-window:Option" } );
				let shown = settle( f );
				const tabs = shown?.controls.filter( c => c.id.startsWith( "option-tab:" ) ).map( c => c.id ) ?? [];
				assert.deepEqual(
					tabs,
					enabled ?
						[ "option-tab:0", "option-tab:1", "option-tab:3", "option-tab:4" ] :
						[ "option-tab:0", "option-tab:1", "option-tab:2", "option-tab:3", "option-tab:4" ]
				);
				for ( const id of [ "option-default", "option-ok", "option-cancel", "option-apply" ] ) {
					assert.ok( shown?.controls.some( c => c.id === id ) );
				}
				f.ui.event( { kind: "activate", id: "option-tab:4" } );
				shown = settle( f );
				if ( enabled ) {
					assert.deepEqual(
						shown?.controls.filter( c => c.id.startsWith( "option-game-tab:" ) ).map( c => c.id ),
						[ "option-game-tab:0", "option-game-tab:1", "option-game-tab:2", "option-game-tab:3" ]
					);
					f.ui.event( { kind: "activate", id: "option-game-tab:2" } );
					shown = settle( f );
				}
				const before = shown?.controls.find( c => c.id === "option-toggle:ownName" );
				assert.ok( before );
				f.ui.event( { kind: "activate", id: "option-toggle:ownName" } );
				f.ui.event( { kind: "activate", id: "option-ok" } );
				assert.equal( saved.at( -1 )?.ownName, !before.selected );
				// The platform acknowledges saved preferences; the fixture does not echo them.
				f.ui.event( /** @type {any} */ ({ kind: "preferences", value: saved.at( -1 ) }) );
				f.ui.event( { kind: "activate", id: "open-window:Option" } );
				f.ui.event( { kind: "activate", id: "option-tab:4" } );
				settle( f );
				if ( enabled ) f.ui.event( { kind: "activate", id: "option-game-tab:2" } );
				shown = settle( f );
				assert.equal(
					shown?.controls.find( c => c.id === "option-toggle:ownName" )?.selected,
					!before.selected
				);
			} finally {
				f.dispose();
			}
		}
	}
});

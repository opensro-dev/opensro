/*
===========================================================================

ui-flexible-windows.test.mjs - drag each window and verify its painted position

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { publishedAssetExistsSync } from "../../../../scripts/lib/publishedAsset.mjs";
import { OFF } from "../helpers/experimental-off.mjs";
import { topmostControlAt } from "../../src/engine/foundation/ui/hit-test.ts";
import { uiFixture } from "../helpers/ui-fixture.mjs";
const { defaultMacroSettings } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );
const { uiPanels } = await import( "../../src/engine/foundation/ui/panels.ts" );
import { MODALS, OPENERS, OVERLAYS, SERVICE_WINDOWS } from "../helpers/ui-panel-scenarios.mjs";

/*
================
checkTitle

Exercise the visible title through the same hit rule as the input bridge.
A moved control alone is insufficient: at least one piece of the painted
window must move by the same delta.
================
*/
function checkTitle( f, step ) {
	const list = () => f.presented().controls;
	const body = [ ...list() ].reverse().find( c =>
		c.id.startsWith( "flex-body:" ) && c.id !== "flex-body:mall-notice"
	);
	assert.ok( body, "missing window layer" );
	const group = list().slice( list().indexOf( body ) );
	const drag = group.find( c =>
		c.draggable &&
		(c.id.endsWith( "-drag" ) || c.id.startsWith( "flex-title:" ) || c.id.startsWith( "window-drag:" ))
	);
	assert.ok( drag, body.id );
	const [x, y, w] = drag.rect;
	const hit = topmostControlAt( list(), x + w / 2, y + 8 );
	assert.equal( hit?.id, drag.id, body.id );
	const before = f.products.at( -1 ).quads;
	const dx = x > 100 ? -17 : 17, dy = y > 100 ? -13 : 13;
	f.ui.event( { kind: "press", id: drag.id } );
	f.ui.event( { kind: "drag", id: drag.id, dx, dy } );
	step();
	const after = list().find( c => c.id === drag.id ).rect;
	assert.ok( after[0] !== x || after[1] !== y, drag.id + " did not move" );
	const art = f.products.at( -1 ).quads;
	const [left, top, width, height] = body.rect;
	assert.ok(
		before.some( q =>
			q.rect[0] >= left && q.rect[0] < left + width && q.rect[1] >= top && q.rect[1] < top + height &&
			art.some( a =>
				a.texture === q.texture && a.rect[0] === q.rect[0] + after[0] - x &&
				a.rect[1] === q.rect[1] + after[1] - y
			)
		),
		drag.id + " paint did not move"
	);
}

const EXTRA_WINDOWS = {
	"Item Mall"( f ) {
		f.ui.event( { kind: "activate", id: "item-mall" } );
	},
	"Macro"( f ) {
		f.state.gameplay.sroMacro = { ...defaultMacroSettings(), available: 7 };
		f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
	},
	"Macro options"( f, step ) {
		EXTRA_WINDOWS.Macro( f );
		step();
		f.ui.event( { kind: "activate", id: "sro-macro:options:0" } );
	},
	"Pet Info"( f, step ) {
		OVERLAYS["pet status"]( f, step );
		step();
		f.ui.event( { kind: "activate", id: "cos-status:7" } );
	}
};
for (
	const panel of [
		...uiPanels(),
		...Object.keys( SERVICE_WINDOWS ),
		...Object.keys( MODALS ),
		...Object.keys( EXTRA_WINDOWS ),
		"talk menu"
	]
) {
	test(`flexible title: ${panel}`, t => {
		if (
			panel === "Quests" &&
			[ "questlist", "questminilist" ].some( name =>
				!publishedAssetExistsSync( `/assets/data/res-ui-v1696/${name}.json` )
			)
		) return t.skip( "Quest layouts missing from the published build" );
		const f = uiFixture();
		t.after( () => f.dispose() );
		let now = 0;
		const step = () => {
			f.ui.step( f.state, now += 1600 );
		};
		f.ui.event( { kind: "experimental-preferences", value: { ...OFF, flexibleGameWindows: true } } );
		step();
		const open = OPENERS[panel] ?? SERVICE_WINDOWS[panel] ?? MODALS[panel] ?? OVERLAYS[panel] ??
			EXTRA_WINDOWS[panel] ??
			(() => f.ui.event( { kind: "activate", id: "open-window:" + panel } ));
		open( f, step );
		step();
		checkTitle( f, step );
	});
}
for (
	const popout of [
		"Party settings",
		"Letter read",
		"Letter write",
		"Letter delete",
		"Fellow loadout",
		"Guild invite",
		"Exchange invite",
		"Party invite",
		"Union invite",
		"Resurrection",
		"Instance invite"
	]
) {
	test(`flexible child: ${popout}`, t => {
		const f = uiFixture();
		t.after( () => f.dispose() );
		let now = 0;
		const step = () => {
			f.ui.step( f.state, now += 200 );
			return f.presented()?.controls ?? [];
		};
		const activate = id => f.ui.event( { kind: "activate", id } );
		f.ui.event( { kind: "experimental-preferences", value: { ...OFF, flexibleGameWindows: true } } );
		const social = emptySocial( "Player" );
		const row = { id: 0, sender: "Berk", modelRefId: 1907, received: 0, read: false, body: "Hello" };
		Object.assign( f.state.gameplay, { social, letters: { rows: [ row ], reading: -1, alarm: false } } );
		step();
		const letter = popout.startsWith( "Letter" );
		activate( "open-window:" + (letter ? "Guild" : popout === "Party settings" ? "Party" : "Inventory") );
		step();
		if ( letter ) {
			activate( "guild-tab:5" );
			step();
		}
		const layers = () => step().filter( c => c.id.startsWith( "flex-body:" ) ).map( c => c.id );
		const previous = layers();
		if ( popout === "Party settings" ) activate( "party-settings" );
		else if ( popout === "Letter write" ) activate( "letter-write" );
		else if ( letter ) {
			Object.assign( f.state.gameplay, { letters: { rows: [ row ], reading: 0, alarm: false } } );
			step();
			if ( popout === "Letter delete" ) activate( "letter-read-delete" );
		} else if ( popout === "Fellow loadout" ) {
			Object.assign( f.state.gameplay, {
				fellowLoadoutRule: true,
				cosRecords: [ { gid: 7, refObjId: 100, band: 3, hp: 100, mp: 0, status: 0, dead: false } ],
				fellowLoadout: { gid: 7, ref: 100, role: 3, gear: [], skills: [], storedSp: 0 }
			} );
			step();
			activate( "fellow-loadout:open" );
		} else {
			Object.assign( f.state.entities[0], { guildName: "Silkroad" } );
			const type = popout === "Guild invite" ?
				5 :
				popout === "Union invite" ?
				6 :
				popout === "Party invite" ?
				2 :
				1;
			const ask = popout === "Resurrection" ?
				{ resurrection: { gid: 2 } } :
				popout === "Instance invite" ?
				{ instance: { gid: 2 } } :
				{ invitation: { type, gid: 1 } };
			Object.assign( f.state.gameplay, { social: { ...social, ...ask } } );
		}
		const opened = layers();
		assert.ok( previous.every( id => opened.includes( id ) ), "parent retired: " + opened );
		assert.ok( opened.length > previous.length, "missing independent popout: " + opened );
		if ( popout === "Letter delete" ) assert.ok( step().some( c => c.id === "letter-delete-ok" ) );
		checkTitle( f, step );
		assert.equal( f.ui.blocks( 400, 200 ), false );
		// The write window focuses its recipient. A typing field owns character keys until blur.
		f.ui.event( { kind: "focus", id: null } );
		f.ui.event( { kind: "key", code: "KeyC" } );
		step();
		assert.equal( f.ui.stats().panel, "Character" );
	});
}

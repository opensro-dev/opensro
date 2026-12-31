/*
===========================================================================

item-mall-mannequin.test.mjs - the F10 mannequin turns and zooms; an open
card menu is never under a tooltip

Owner, 2026-12-11: the Item Mall's try-on doll could not be turned or
zoomed, and hovering a card with its Buy / Wear item / Reserve menu open
drew the card's tooltip over the menu. The doll's own rules are pinned
on mall-doll.ts; the production HUD (ui-fixture) is driven through the
renewal mall to pin that the doll it draws takes the drag and the wheel,
and that no card tooltip shows while a card menu is open.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";
const { createMallDoll, MALL_DOLL_ID } = await import( "../../src/engine/runtime/ui/hud/mall-doll.ts" );

// A shipped avatar dress (SN_ITEM_MALL_AVATAR_M_EU_WEDDING), as
// item-mall-wear.test.mjs lists it, on the avatar category's dress tab.
const DRESS_ID = 23295;
const AVATAR_CATEGORY = "item-mall-rail:1", DRESS_TAB = "item-mall-tab:1";
// The tooltip frame's corner art (ui.ts tooltip chrome).
const TOOLTIP_CORNER = "com_tooltip_corner";
// A drag across the doll, in pixels, and one wheel notch either way.
const DRAG_PIXELS = 90;
const WHEEL_UP = -100, WHEEL_DOWN = 100;
// Enough notches to pass the zoom's ceiling.
const MANY_NOTCHES = 40;

/*
================
mallFixture

The production HUD with the mall open on the dress tab.
================
*/
function mallFixture() {
	const f = uiFixture();
	f.state.gameplay.itemMall = {
		silk: 100,
		giftSilk: 0,
		earnedSilk: 0,
		points: 0,
		pending: false,
		revision: 1,
		tabs: [
			{ shop: 1, tab: 1, category: "MALL_AVATAR", label: "UIIT_STT_SILKMALL_HAT" },
			{ shop: 1, tab: 2, category: "MALL_AVATAR", label: "UIIT_STT_SILKMALL_DRESS" }
		],
		offers: [ {
			group: 1,
			shop: 1,
			tab: 2,
			slot: 0,
			packageId: 100,
			name: "SN_ITEM_MALL_AVATAR_M_EU_WEDDING",
			description: "",
			icon: "item/avatar/avatar_m_eu_wedding.ddj",
			silk: 10,
			giftSilk: 0,
			currencyMask: 22,
			allowsPoints: true,
			purchaseLimit: 1,
			itemIds: [ DRESS_ID ]
		} ]
	};
	let now = 1000;
	const step = ( count = 6 ) => {
		for ( let i = 0; i < count; i++ ) f.ui.step( f.state, now += 50 );
	};
	step( 1 );
	f.ui.event( { kind: "key", code: "F10" } );
	step( 20 );
	f.ui.event( { kind: "activate", id: AVATAR_CATEGORY } );
	step();
	f.ui.event( { kind: "activate", id: DRESS_TAB } );
	step();
	const controls = () => f.presented()?.controls ?? [];
	const scene = () => f.scenes.at( -1 )?.quads ?? [];
	return { f, step, controls, scene };
}

test("the doll turns on a drag and zooms on the wheel over it, within its range", () => {
	const doll = createMallDoll();
	/** @type {[number, number, number, number]} */
	const rect = [ 100, 100, 200, 300 ];
	const controls = [ doll.control( rect ) ];
	const view = () => {
		const drawn = doll.quad( rect, 7, rect ).doll;
		assert.ok( drawn );
		return { yaw: drawn.yaw, zoom: drawn.zoom ?? 1 };
	};
	assert.deepEqual( view(), { yaw: 0, zoom: 1 }, "the authored framing" );
	assert.equal( doll.event( { kind: "drag", id: MALL_DOLL_ID, dx: DRAG_PIXELS, dy: 0 }, controls ), true );
	assert.ok( view().yaw > 0, "a drag to the right turns it" );
	assert.equal( doll.event( { kind: "drag", id: "elsewhere", dx: DRAG_PIXELS, dy: 0 }, controls ), false );
	assert.equal( doll.event( { kind: "scroll", x: 150, y: 150, delta: WHEEL_UP }, controls ), true );
	assert.ok( view().zoom > 1, "the wheel up brings it closer" );
	for ( let i = 0; i < MANY_NOTCHES; i++ ) {
		doll.event( { kind: "scroll", x: 150, y: 150, delta: WHEEL_UP }, controls );
	}
	const ceiling = view().zoom;
	assert.ok( ceiling > 1 && Number.isFinite( ceiling ) );
	doll.event( { kind: "scroll", x: 150, y: 150, delta: WHEEL_UP }, controls );
	assert.equal( view().zoom, ceiling, "the zoom stops at its ceiling" );
	for ( let i = 0; i < MANY_NOTCHES; i++ ) {
		doll.event( { kind: "scroll", x: 150, y: 150, delta: WHEEL_DOWN }, controls );
	}
	assert.equal( view().zoom, 1, "and never goes past the whole figure" );
	assert.equal(
		doll.event( { kind: "scroll", x: 10, y: 10, delta: WHEEL_UP }, controls ),
		false,
		"the wheel elsewhere"
	);
});

test("the F10 mall's doll takes the drag and the wheel", () => {
	const { f, step, controls, scene } = mallFixture();
	try {
		const region = controls().find( c => c.id === MALL_DOLL_ID );
		assert.ok( region?.draggable, "the doll publishes its draggable region" );
		const before = scene().find( q => q.doll )?.doll;
		assert.ok( before, "the doll draws" );
		f.ui.event( { kind: "drag", id: MALL_DOLL_ID, dx: DRAG_PIXELS, dy: 0 } );
		const [x, y, w, h] = region.rect;
		f.ui.event( { kind: "scroll", x: x + w / 2, y: y + h / 2, delta: WHEEL_UP } );
		step();
		const after = scene().find( q => q.doll )?.doll;
		assert.ok( after && after.yaw !== before.yaw, "the drag turned the drawn doll" );
		assert.ok( (after.zoom ?? 1) > (before.zoom ?? 1), "the wheel zoomed the drawn doll" );
	} finally {
		f.dispose();
	}
});

test("a hovered card shows its tooltip, but never while a card menu is open", () => {
	const { f, step, scene } = mallFixture();
	const tooltip = () => scene().some( q => q.texture?.includes( TOOLTIP_CORNER ) );
	try {
		f.ui.event( { kind: "hover", id: "item-mall-popup:0" } );
		step();
		assert.ok( tooltip(), "the card's tooltip with no menu open" );
		f.ui.event( { kind: "activate", id: "item-mall-popup:0" } );
		step();
		f.ui.event( { kind: "hover", id: "item-mall-popup:0" } );
		step();
		assert.equal( tooltip(), false, "the open menu stays on top: no card tooltip" );
	} finally {
		f.dispose();
	}
});

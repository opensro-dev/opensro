/*
===========================================================================

v1696-macro-window.test.mjs - the SRO Macro windows under the later skin

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { fontAtlas, uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";
import { scrollLayouts } from "../helpers/macro-scroll-layouts.mjs";

const { ITEM_WIRE_FIELDS } = await import( "../../src/engine/contracts/item-wire-fields.ts" );
const STEPS = 80;

/*
================
open

Set the option and settle the world before opening the window.
================
*/
function open( t, on, setup = /** @type {(f: any) => void} */ (() => {}), extensions = {}, published = {} ) {
	const sent = [],
		f = uiFixture(
			message => sent.push( message ),
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			extensions,
			published
		);
	t.after( () => f.dispose() );
	f.state.width = 1024;
	f.state.height = 768;
	setup( f );
	let now = 1000, last = null;
	const step = ( /** @type {(out: any) => boolean} */ until = () => true ) => {
		for ( let i = 0; i < STEPS; i++ ) {
			last = f.ui.step( f.state, now += 100 ) ?? last;
			if ( last && until( last ) ) break;
		}
		return defined( last );
	};
	f.ui.event(
		/** @type {any} */ ({
			kind: "experimental-preferences",
			value: { v1696Interface: on, attendanceCalendar: true }
		})
	);
	step();
	f.ui.event( { kind: "activate", id: "mall-notice-close" } );
	step();
	return { f, step, sent, now: () => now };
}

/*
================
control
================
*/
function control( out, id ) {
	return defined( out.controls.find( c => c.id === id ), id );
}

const { commitMacroSave, defaultMacroSettings, potionSlot } = await import(
	"../../src/engine/foundation/gameplay/sro-macro.ts"
);
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { topmostControlAt } = await import( "../../src/engine/foundation/ui/hit-test.ts" );

/*
================
macro
================
*/
function macro( f ) {
	f.state.gameplay.sroMacro = { ...defaultMacroSettings(), available: 7 };
}

test("off: the original menu draws without requesting later layouts", t => {
	const { f, step } = open( t, false, macro );
	f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
	const out = step( o => o.controls.some( c => c.id === "sro-macro:options:0" ) );
	control( out, "sro-macro:switch:0" );
	assert.ok( !f.requested.some( p => /res-ui-v1696\/macro_.*\.json/.test( p ) ) );
});

test("Auto Hunt shows both local options and only commits checkbox edits on Save", t => {
	const saved = [];
	const { f, step } = open( t, false, macro, { saveExperimental: value => saved.push( value ) } );
	const stay = "sro-macro:hunt-preference:macroStayInCenter";
	const dots = "sro-macro:hunt-preference:macroDotLimit";
	const click = id => f.ui.event( { kind: "activate", id } );
	const huntPage = () => {
		click( "sro-macro-icon" );
		step( out => out.controls.some( c => c.id === "sro-macro:options:2" ) );
		click( "sro-macro:options:2" );
		return step( out => out.controls.some( c => c.id === "sro-macro:save" ) );
	};
	let out = huntPage();
	assert.equal( control( out, stay ).selected, false );
	assert.equal( control( out, dots ).selected, false );
	click( stay );
	assert.equal( control( step(), stay ).selected, true );
	click( "sro-macro:cancel" );
	assert.equal( saved.length, 0 );
	step();
	out = huntPage();
	assert.equal( control( out, stay ).selected, false );
	click( stay );
	click( dots );
	assert.equal( saved.length, 0 );
	click( "sro-macro:save" );
	assert.equal( saved.length, 1 );
	assert.equal( saved[0]?.macroPreferences.macroStayInCenter, true );
	assert.equal( saved[0]?.macroPreferences.macroDotLimit, true );
	step();
	out = huntPage();
	assert.equal( control( out, stay ).selected, true );
	assert.equal( control( out, dots ).selected, true );
});

for ( const authored of [ false, true ] ) {
	test(`${authored ? "authored" : "fallback"} Auto Hunt persists only on Save without changing native Hunt bytes`, t => {
		/** @type {ReturnType<typeof experimentalOptions>[]} */
		const saved = [];
		const { f, step, sent } = open(
			t,
			authored,
			macro,
			{ saveExperimental: value => saved.push( value ) },
			authored ? scrollLayouts() : {}
		);
		const click = id => f.ui.event( { kind: "activate", id } );
		const huntPage = () => {
			click( "sro-macro-icon" );
			step( out => out.controls.some( c => c.id === "sro-macro:options:2" ) );
			click( "sro-macro:options:2" );
			const drag = authored ? "window-drag:v1696-macro-options" : "window-drag:SroMacroOptions";
			const out = step( out => out.controls.some( c => c.id === drag ) );
			control( out, drag );
			return out;
		};
		const prefix = "sro-macro:hunt-preference:";
		const berserk = prefix + "macroBerserkMode", priority = prefix + "macroMonsterPriority";
		const ammo = prefix + "macroMunitionReturn";
		let out = huntPage();
		assert.ok( !out.controls.some( row => row.id === "sro-macro:hunt-group:2" ) );
		assert.ok( control( out, berserk ) );
		assert.ok( control( out, priority ) );
		const check = control( out, "sro-macro:hunt-check:6" );
		const ammoRow = control( out, ammo );
		assert.equal( ammoRow.rect[0], check.rect[0], "return options must share a column" );
		assert.ok( ammoRow.rect[1] >= check.rect[1] + check.rect[3], "ammo belongs immediately below HP/MP" );
		assert.ok( ammoRow.rect[1] - check.rect[1] <= check.rect[3] * 1.5, "return rows must be adjacent" );
		const otherChecks = out.controls.filter( row => row.id.startsWith( "sro-macro:hunt-check:" ) );
		assert.ok( otherChecks.every( row => row.rect[1] <= check.rect[1] ), "return options must be last" );
		assert.equal( control( out, ammo ).selected, false );
		click( berserk );
		click( priority );
		click( ammo );
		click( "sro-macro:cancel" );
		assert.equal( saved.length, 0 );
		step();
		out = huntPage();
		assert.equal( control( out, ammo ).selected, false );
		click( berserk );
		click( priority );
		click( ammo );
		click( "sro-macro:save" );
		assert.equal( saved.length, 1 );
		assert.equal( saved[0]?.macroPreferences.macroBerserkMode, "none" );
		assert.equal( saved[0]?.macroPreferences.macroMonsterPriority, "weakest" );
		assert.equal( saved[0]?.macroPreferences.macroMunitionReturn, true );
		const nativeSave = sent.find( row => row.command?.kind === "macro-save" && row.command.macro === 2 );
		assert.deepEqual( nativeSave?.command?.settings.hunt, defaultMacroSettings().hunt );
		step();
		assert.equal( control( huntPage(), ammo ).selected, true );
	});
}

for ( const authored of [ false, true ] ) {
	test(`${authored ? "authored" : "fallback"} Auto Skills paints no imbue row (it lives in Experimental)`, t => {
		const { f, step } = open( t, authored, macro, {}, authored ? scrollLayouts() : {} );
		const click = id => f.ui.event( { kind: "activate", id } );
		click( "sro-macro-icon" );
		step( out => out.controls.some( c => c.id === "sro-macro:options:1" ) );
		click( "sro-macro:options:1" );
		const out = step();
		assert.ok(
			!out.controls.some( c => c.id === "sro-macro:hunt-preference:macroAttackOnlyImbue" ),
			"the Macro paints no imbue row"
		);
		assert.ok( !out.controls.some( c => c.label === "Imbue only in combat" ), "no imbue caption either" );
	});
}

test("the authored Auto Hunt renderer fits the local preferences", async () => {
	const { drawV1696HuntPage } = await import( "../../src/engine/runtime/ui/hud/v1696-macro-pages.ts" );
	/** @type {Map<string, { rect?: number[], textKey?: string, children?: string[], id?: number }>} */
	const controls = new Map( [ [ "46", { rect: [ 10, 0, 100, 24 ], textKey: "Auto Hunt" } ] ] );
	for ( let i = 0; i < 5; i++ ) {
		const row = `713/97/${57 + i}`, y = 30 + i * 32;
		controls.set( row + "/20", { children: [ row + "/20/combo" ] } );
		controls.set( row + "/20/combo", { id: 51 + i, rect: [ 10, y, 150, 24 ] } );
		controls.set( row + "/40", { children: [ row + "/40/check" ], rect: [ 180, y, 210, 24 ] } );
		controls.set( row + "/40/check", { id: 44, rect: [ 180, y, 16, 16 ] } );
	}
	const frame = {
		controls: [],
		quads: [],
		paths: [],
		text: { quads: () => [] },
		resources: { size: () => [ 16, 16 ] }
	};
	const view = /** @type {any} */ ({
		frame,
		rect: [ 100, 80, 400, 220 ],
		input: {
			copy: text => text,
			hud: { preferenceDraft: { macroDotLimit: true } },
			preferences: {
				macroStayInCenter: true,
				macroDotLimit: false,
				macroBerserkMode: "unique",
				macroMonsterPriority: "weakest",
				macroMunitionReturn: false
			}
		},
		window: {
			layout: { root: { rect: [ 0, 0, 400, 220 ] } },
			control: key => controls.get( key ),
			setChecked() {},
			setId() {},
			setLabel() {},
			hide() {},
			show() {}
		}
	});
	drawV1696HuntPage( view, defaultMacroSettings(), /** @type {any} */ ({ image() {} }) );
	for ( const key of [ "macroBerserkMode", "macroMonsterPriority", "macroMunitionReturn" ] ) {
		assert.ok( control( frame, "sro-macro:hunt-preference:" + key ) );
	}
	const stay = control( frame, "sro-macro:hunt-preference:macroStayInCenter" );
	const dots = control( frame, "sro-macro:hunt-preference:macroDotLimit" );
	assert.deepEqual( stay.rect, [ 280, 110, 210, 24 ] );
	assert.ok( dots.rect[1] < stay.rect[1] );
	assert.equal( stay.selected, true );
	assert.equal( dots.selected, true );
});

test("dragging worn and bag gear into Auto-Skills keeps the two pages independent", t => {
	const crossbow = {
		slot: 6,
		refObjId: 11233,
		typeFlags: 0x632c,
		name: "Crossbow",
		quantity: 1,
		plus: 0,
		durability: 100,
		variance: "0",
		magic: []
	};
	const harp = { ...crossbow, slot: 22, refObjId: 10991, typeFlags: 0x732c, name: "Harp" };
	const bolts = { ...crossbow, slot: 7, refObjId: 22587, typeFlags: 0x126c, name: "Bolts", quantity: 100 };
	const { f, step, sent } = open( t, false, f => {
		macro( f );
		Object.assign( f.state.gameplay, {
			inventory: [ crossbow, harp, bolts ],
			equipmentSlotCount: 13,
			inventorySlotCount: 45
		} );
	} );
	const activate = id => f.ui.event( { kind: "activate", id } );
	const weapon = "sro-macro:gear:weapon", shield = "sro-macro:gear:shield";
	f.ui.event( { kind: "key", code: "KeyI" } );
	activate( "sro-macro-icon" );
	step();
	activate( "sro-macro:options:1" );
	step();

	const drop = ( item, id, accepted = true ) => {
		const out = step(), source = control( out, "slot:" + item.slot );
		const destination = control( out, id ).rect;
		const [x, y, width, height] = source.rect;
		assert.equal( source.draggable, true );
		assert.equal( topmostControlAt( out.controls, x + width / 2, y + height / 2 )?.id, source.id );
		f.ui.event( { kind: "drag", id: source.id, dx: 16, dy: 16 } );
		f.ui.event( { kind: "drag-end", id: source.id, x: destination[0] + 8, y: destination[1] + 8 } );
		assert.equal( control( step(), id ).label === item.name, accepted );
	};

	activate( "sro-macro:skill-page:buff" );
	drop( harp, weapon );
	activate( "sro-macro:skill-page:attack" );
	assert.notEqual( control( step(), weapon ).label, harp.name );
	drop( crossbow, weapon );
	drop( bolts, shield, false );
	activate( "sro-macro:skill-page:buff" );
	assert.equal( control( step(), weapon ).label, harp.name );
	assert.notEqual( control( step(), shield ).label, bolts.name );
	activate( "sro-macro:save" );
	const saved = sent.find( message => message.command?.kind === "macro-save" && message.command.macro === 1 );
	assert.deepEqual( saved?.command.settings.gearRefs, [ crossbow.refObjId, 0, harp.refObjId, 0 ] );
	assert.ok( !sent.some( message => message.command?.kind === "inventory-move" ) );
});

test("on: menu offsets, option pages and draft actions", t => {
	const { f, step, sent } = open( t, true, macro );
	f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
	let out = step( o => o.controls.some( c => c.id === "window-drag:v1696-macro-menu" ) );
	const drag = control( out, "window-drag:v1696-macro-menu" );
	assert.equal( drag.rect[2], 312 );
	for ( let kind = 0; kind < 3; kind++ ) {
		assert.deepEqual( control( out, "sro-macro:switch:" + kind ).rect, [
			drag.rect[0] + 151,
			drag.rect[1] + 62 + kind * 58,
			32,
			32
		] );
		assert.deepEqual( control( out, "sro-macro:options:" + kind ).rect, [
			drag.rect[0] + 209,
			drag.rect[1] + 66 + kind * 58,
			76,
			24
		] );
	}
	f.ui.event( { kind: "activate", id: "sro-macro:options:0" } );
	out = step( o => o.controls.some( c => c.id === "window-drag:v1696-macro-options" ) );
	assert.equal( control( out, "window-drag:v1696-macro-options" ).rect[2], 700 );
	f.ui.event( { kind: "activate", id: "sro-macro:check:0" } );
	step();
	f.ui.event( { kind: "activate", id: "sro-macro:percent:0:1" } );
	step();
	f.ui.event( { kind: "activate", id: "sro-macro:tab:1" } );
	out = step( o => o.controls.some( c => c.id === "sro-macro:gear:weapon" ) );
	control( out, "sro-macro:skill-page:buff" );
	control( out, "sro-macro:gear:shield" );
	f.ui.event( { kind: "activate", id: "sro-macro:tab:2" } );
	out = step( o => o.controls.some( c => c.id === "sro-macro:hunt-group:0" ) );
	control( out, "sro-macro:hunt-check:3" );
	f.ui.event( { kind: "activate", id: "sro-macro:save" } );
	const save = sent.find( message => message.command?.kind === "macro-save" && message.command.macro === 0 );
	assert.ok( save );
	assert.deepEqual( potionSlot( save.command.settings.potion, 0 ), { item: 0, a: 55, b: 1 } );
});

for ( const edge of [ -1, 1 ] ) {
	test(`Auto-Skills tooltip waits 500 ms, fits the screen edge (${edge}) and leaves with the pointer`, t => {
		const { f, moved, now } = openScrollableSkills( t, edge, true );
		const target = control( moved, "sro-macro:skill-add:90000" );
		const corners = () => f.scenes.at( -1 )?.quads.filter( q => q.texture.includes( "com_tooltip_corner" ) ) ?? [];
		f.ui.event( { kind: "hover", id: target.id } );
		const start = now();
		f.ui.step( f.state, start );
		f.ui.step( f.state, start + 499 );
		assert.equal( corners().length, 0 );
		f.ui.step( f.state, start + 500 );
		assert.equal( corners().length, 4 );
		assert.ok( f.hasText( "Strike" ) );
		for ( const { rect: [x, y, w, h] } of corners() ) {
			assert.ok( x >= 0 && y >= 0 && x + w <= f.state.width && y + h <= f.state.height );
		}
		if ( edge < 0 ) assert.ok( corners().every( q => q.rect[1] + q.rect[3] < target.rect[1] ) );
		f.ui.event( { kind: "hover", id: null } );
		f.ui.step( f.state, start + 501 );
		assert.equal( corners().length, 0 );
	});
}

/*
================
macroDetailsFixture

A real published skill ID with effect rows and two bound inventory items.
================
*/
function macroDetailsFixture( t, authored = false ) {
	const id = 31107, icon = "item/etc/hp_potion_01.ddj";
	const { f, step, now } = open(
		t,
		authored,
		f => {
			const weapon = {
				slot: 6,
				refObjId: 90001,
				name: "Fixture Sword",
				icon,
				typeFlags: 0x1b2c,
				durability: 57,
				quantity: 1,
				plus: 0,
				magic: [],
				variance: "0",
				tooltip: {
					fields: {
						...Object.fromEntries( ITEM_WIRE_FIELDS.map( field => [ field, 0 ] ) ),
						rarity: 2,
						varianceIntMin1c0: 80,
						varianceIntMax1c4: 95,
						varianceIntMin1ec: 14,
						varianceIntMax1f0: 17
					}
				}
			};
			const shield = {
				...weapon,
				slot: 7,
				refObjId: 90002,
				name: "Fixture Shield",
				typeFlags: 0x0a2c,
				tooltip: { fields: { ...weapon.tooltip.fields, rarity: 0 } }
			};
			const skill = {
				id,
				group: id,
				level: 1,
				name: "Speed",
				icon,
				actionMs: 200,
				cooldownMs: 2000,
				cooldownGroup: 41,
				targetRequired: false
			};
			Object.assign( f.state.gameplay, {
				inventory: [ weapon, shield ],
				equipmentSlotCount: 13,
				inventorySlotCount: 45,
				skills: [ id ],
				skillCatalog: [ skill ],
				skillIndex: new Map( [ [ id, skill ] ] ),
				quickSlots: [ { slot: 0, kind: 0x49, payload: id } ],
				sroMacro: {
					...defaultMacroSettings(),
					available: 7,
					buff: [ { slot: 0, skill: id } ],
					gearRefs: [ 90001, 90002, 90001, 90002 ]
				}
			} );
		},
		{},
		authored ? scrollLayouts() : {}
	);
	f.ui.event(
		/** @type {any} */ ({
			kind: "experimental-preferences",
			value: { v1696Interface: authored }
		})
	);
	step();
	const click = id => f.ui.event( { kind: "activate", id } );
	click( "sro-macro-icon" );
	step( out => out.controls.some( c => c.id === "sro-macro:options:0" ) );
	click( "sro-macro:options:1" );
	const drag = authored ? "window-drag:v1696-macro-options" : "window-drag:SroMacroOptions";
	step( out => out.controls.some( c => c.id === drag ) );
	click( "sro-macro:skill-page:buff" );
	const shown = step( out => out.controls.some( c => c.id === "sro-macro:skill-info:31107" ) );
	return { f, step, now, shown };
}

/*
================
macroTooltipGlyphs

Read only the glyphs inside the painted tooltip, not HUD or slot labels.
================
*/
function macroTooltipGlyphs( f ) {
	const quads = f.scenes.at( -1 )?.quads ?? [];
	const corner = quads.findIndex( q => q.texture.includes( "com_tooltip_corner" ) );
	if ( corner < 1 ) return [];
	const [x, y, w, h] = quads[corner - 1].rect;
	return quads.slice( corner ).filter( q =>
		q.texture === fontAtlas.image &&
		q.rect[0] >= x - 1 && q.rect[0] <= x + w && q.rect[1] >= y - 1 && q.rect[1] <= y + h
	).map( q => q.uv.join( "," ) );
}

test("Auto-Skills retains the full tooltip in a short viewport", t => {
	const { f, step, now } = macroDetailsFixture( t );
	f.ui.event( { kind: "hover", id: "hotbar:0" } );
	step();
	const expected = macroTooltipGlyphs( f );
	assert.ok( expected.length > 30 );
	f.state.width = 480;
	f.state.height = 110;
	const target = "sro-macro:skill-remove:buff:0";
	step( out => out.controls.some( c => c.id === target ) );
	f.ui.event( { kind: "hover", id: target } );
	const start = now();
	f.ui.step( f.state, start );
	f.ui.step( f.state, start + 500 );
	const corners = f.scenes.at( -1 )?.quads.filter( q => q.texture.includes( "com_tooltip_corner" ) ) ?? [];
	assert.equal( corners.length, 4 );
	assert.ok( corners.every( q => q.rect[2] < 8 ), "tooltip and glyphs had to scale down" );
	for ( const { rect: [x, y, w, h] } of corners ) {
		assert.ok( x >= -0.01 && y >= -0.01 && x + w <= f.state.width + 0.01 && y + h <= f.state.height + 0.01 );
	}
	const fitted = macroTooltipGlyphs( f );
	assert.deepEqual( fitted.slice( -12 ), expected.slice( -12 ), "the final stat/requirement row is not truncated" );
});

for ( const authored of [ false, true ] ) {
	const skin = authored ? "authored" : "fallback";
	test(`Auto-Skills paints the inventory Seal effect on the bound weapon (${skin})`, t => {
		const { f, step } = macroDetailsFixture( t, authored );
		const overlays = ( slot, out ) => {
			const [x, y, w, h] = control( out, slot ).rect;
			return (f.scenes.at( -1 )?.quads ?? []).filter( q =>
				q.texture.endsWith( "icon_edge_rare.texture" ) &&
				q.rect[0] >= x && q.rect[1] >= y && q.rect[0] + q.rect[2] <= x + w && q.rect[1] + q.rect[3] <= y + h
			);
		};
		f.state.simulationTimeMs = 1000;
		f.ui.event( { kind: "key", code: "KeyI" } );
		const out = step( out => out.controls.some( c => c.id === "slot:6" ) );
		const bag = overlays( "slot:6", out );
		const weapon = overlays( "sro-macro:gear:weapon", out );
		assert.equal( bag.length, 1, "positive inventory control" );
		assert.equal( weapon.length, 1 );
		assert.equal( weapon[0].texture, bag[0].texture );
		assert.deepEqual( weapon[0].uv.slice( 2 ), bag[0].uv.slice( 2 ) );
		assert.equal( overlays( "sro-macro:gear:shield", out ).length, 0 );
		f.state.simulationTimeMs += 250;
		assert.notDeepEqual( overlays( "sro-macro:gear:weapon", step() )[0]?.uv, weapon[0].uv );
	});
	test(`Auto-Skills shows the hotbar cooldown sweep, digits and completion flash (${skin})`, t => {
		const { f, step } = macroDetailsFixture( t, authored );
		// A different rank triggered the receipt; the hotbar matches its group.
		f.state.gameplay.skillCooldowns = [ { skill: 31108, group: 41, startedAtMs: 1000, durationMs: 5000 } ];
		const cooldown = ( slot, out ) => {
			const [x, y, w, h] = control( out, slot ).rect;
			return (f.scenes.at( -1 )?.quads ?? []).filter( ( { texture, rect: [left, top, width, height] } ) =>
				/\/(skill_delay|skill_charge|cool_time_\d+)\.texture$/.test( texture ) &&
				left >= x && top >= y && left + width <= x + w && top + height <= y + h
			).map( q => [ q.texture, q.uv, q.color ] );
		};
		for ( const [at, count] of [ [ 2400, 2 ], [ 6200, 1 ], [ 6700, 0 ] ] ) {
			f.state.simulationTimeMs = at;
			const out = step();
			const hotbar = cooldown( "hotbar:0", out );
			assert.equal( hotbar.length, count, `positive hotbar control at ${at}ms` );
			assert.deepEqual( cooldown( "sro-macro:skill-info:31107", out ), hotbar, "acquired slot" );
			assert.deepEqual( cooldown( "sro-macro:skill-remove:buff:0", out ), hotbar, "bound slot" );
		}
	});
	test(`Auto-Skills grids reuse the inventory cell size, spacing and lattice (${skin})`, t => {
		const { f, step, shown: out } = macroDetailsFixture( t, authored );
		// Let the fixture's lazy asset loads reach the frame before reading paint.
		for ( let i = 0; i < 4; i++ ) step();
		const quads = f.scenes.at( -1 )?.quads ?? [];
		const acquired = control( out, "sro-macro:skill-info:31107" );
		const bound = control( out, "sro-macro:skill-remove:buff:0" );
		const empty = control( out, "sro-macro:skill-empty:buff:1" );
		f.ui.event( { kind: "key", code: "KeyI" } );
		const inventory = step( out => out.controls.some( c => c.id === "slot:13" ) );
		const bag = control( inventory, "slot:13" ).rect;
		const pitch = control( inventory, "slot:14" ).rect[0] - bag[0];
		const bagQuads = f.scenes.at( -1 )?.quads ?? [];
		const texture = defined( bagQuads.find( q => q.texture.endsWith( "com_lattice_left_up.texture" ) ) ).texture;
		const bagTile = bagQuads.find( q =>
			q.texture === texture && q.rect[0] <= bag[0] && q.rect[1] <= bag[1] &&
			q.rect[0] + q.rect[2] >= bag[0] + bag[2] && q.rect[1] + q.rect[3] >= bag[1] + bag[3]
		);
		assert.ok( bagTile, "positive inventory background control" );
		const insetX = bag[0] - bagTile.rect[0], insetY = bag[1] - bagTile.rect[1];
		const background = ( [x, y] ) =>
			quads.find( q =>
				q.texture === texture && q.rect[0] === x - insetX &&
				q.rect[1] === y - insetY
			);
		const dimensions = bagTile.rect.slice( 2 );
		assert.equal( acquired.kind, "region" );
		assert.equal( bound.draggable, true );
		assert.equal( empty.rect[0] - bound.rect[0], pitch );
		for ( const c of [ acquired, bound, empty ] ) {
			assert.deepEqual( c.rect.slice( 2 ), bag.slice( 2 ) );
			assert.deepEqual( defined( background( c.rect ), c.id ).rect.slice( 2 ), dimensions );
		}
		for ( const c of [ acquired, bound ] ) {
			assert.ok(
				quads.some( q =>
					q.texture.endsWith( "hp_potion_01.texture" ) &&
					c.rect.every( ( value, i ) => value === q.rect[i] )
				),
				c.id
			);
		}
	});
	test(`Auto-Skills gear details match inventory (${skin})`, t => {
		const { f, step, now } = macroDetailsFixture( t, authored );
		f.ui.event( { kind: "activate", id: "sro-macro:cancel" } );
		f.ui.event( { kind: "key", code: "KeyI" } );
		step( out => out.controls.some( c => c.id === "slot:7" ) );
		const expected = [ 6, 7 ].map( slot => {
			f.ui.event( { kind: "hover", id: `slot:${slot}` } );
			step();
			return macroTooltipGlyphs( f );
		} );
		assert.ok( expected.every( rows => rows.length > 40 ), "includes equipment stats, not only the item name" );
		f.ui.event( { kind: "key", code: "KeyI" } );
		f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
		step();
		f.ui.event( { kind: "activate", id: "sro-macro:options:1" } );
		step();
		for ( const [index, kind] of [ "weapon", "shield" ].entries() ) {
			f.ui.event( { kind: "hover", id: "sro-macro:gear:" + kind } );
			const start = now();
			f.ui.step( f.state, start );
			f.ui.step( f.state, start + 499 );
			assert.deepEqual( macroTooltipGlyphs( f ), [] );
			f.ui.step( f.state, start + 500 );
			assert.deepEqual( macroTooltipGlyphs( f ), expected[index] );
			f.ui.event( { kind: "hover", id: null } );
			step();
		}
	});
	test(`Auto-Skills skill details match the hotbar (${skin})`, t => {
		const { f, step, now } = macroDetailsFixture( t, authored );
		f.ui.event( { kind: "hover", id: "hotbar:0" } );
		step();
		const expected = macroTooltipGlyphs( f );
		assert.ok( expected.length > 30, "published skill must have more than a name and rank" );
		for ( const id of [ "sro-macro:skill-remove:buff:0", "sro-macro:skill-info:31107" ] ) {
			f.ui.event( { kind: "hover", id } );
			const start = now();
			f.ui.step( f.state, start );
			f.ui.step( f.state, start + 500 );
			assert.deepEqual( macroTooltipGlyphs( f ), expected );
			f.ui.event( { kind: "hover", id: null } );
			step();
		}
	});

	test(`Auto-Skills paints the dragged skill at the pointer until drop or cancel (${skin})`, t => {
		const { f, step } = macroDetailsFixture( t, authored );
		const id = "sro-macro:skill-remove:buff:0";
		const anchor = control( step(), id ).rect;
		const icons = () =>
			(f.scenes.at( -1 )?.quads ?? []).filter( q => q.texture.endsWith( "hp_potion_01.texture" ) );
		const at = ( x, y ) => icons().some( q => q.rect[0] + q.rect[2] / 2 === x && q.rect[1] + q.rect[3] / 2 === y );
		const source = [ anchor[0] + anchor[2] / 2, anchor[1] + anchor[3] / 2 ];
		assert.ok( at( ...source ) );
		const move = ( x, y ) => f.ui.event( { kind: "drag", id, dx: 4, dy: 5, x, y } );
		move( 900, 600 );
		step();
		assert.ok( at( 900, 600 ) && at( ...source ), "both the cursor and source slot show the icon" );
		move( 925, 620 );
		step();
		assert.ok( at( 925, 620 ) && !at( 900, 600 ) );
		f.ui.event( { kind: "drag-end", id, x: 925, y: 620 } );
		step();
		assert.ok( !at( 925, 620 ) && at( ...source ), "dropping outside keeps the skill bound" );
		move( 900, 600 );
		step();
		f.ui.event( { kind: "drag-cancel", id } );
		step();
		assert.ok( !at( 900, 600 ) && at( ...source ) );
	});
}

for ( const authored of [ false, true ] ) {
	for ( const page of [ "attack", "buff" ] ) {
		test(`Auto-Skills sorts ${page} (${authored ? "authored" : "fallback"}) and saves slot order`, t => {
			const { f, step, sent } = open(
				t,
				authored,
				f => {
					f.state.gameplay.sroMacro = {
						...defaultMacroSettings(),
						available: 7,
						[page]: [ 200, 201, 202 ].map( ( skill, slot ) => ({ skill, slot }) )
					};
				},
				{},
				authored ? scrollLayouts() : {}
			);
			const click = id => f.ui.event( { kind: "activate", id: "sro-macro:" + id } );
			f.ui.event(
				/** @type {any} */ ({
					kind: "experimental-preferences",
					value: {
						v1696Interface: authored
					}
				})
			);
			step();
			f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
			step( out => out.controls.some( c => c.id === "sro-macro:options:0" ) );
			click( "options:1" );
			step();
			click( "skill-page:" + page );
			const slot = i => control( step(), `sro-macro:skill-remove:${page}:${i}` );
			const names = () => [ 0, 1, 2 ].map( i => slot( i ).label );
			const drop = ( from, target, fraction ) => {
				const source = slot( from );
				assert.equal( source.draggable, true );
				const [x, y, w, h] = target.rect;
				f.ui.event( { kind: "drag-end", id: source.id, x: x + w * fraction, y: y + h / 2 } );
			};
			drop( 0, slot( 2 ), 0.5 );
			assert.deepEqual( names(), [ "#202", "#201", "#200" ] );
			drop( 2, slot( 0 ), 0.05 );
			assert.deepEqual( names(), [ "#200", "#202", "#201" ] );
			drop( 0, slot( 2 ), 0.95 );
			assert.deepEqual( names(), [ "#202", "#201", "#200" ] );
			const reopen = () => {
				f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
				step( out => out.controls.some( c => c.id === "sro-macro:options:0" ) );
				click( "options:1" );
				step();
				click( "skill-page:" + page );
			};
			click( "cancel" );
			assert.ok( !sent.some( row => row.command?.kind === "macro-save" ) );
			reopen();
			assert.deepEqual( names(), [ "#200", "#201", "#202" ] );
			drop( 0, control( step(), `sro-macro:skill-empty:${page}:3` ), 0.5 );
			assert.deepEqual( names(), [ "#201", "#202", "#200" ] );
			click( "save" );
			const message = defined(
				sent.find( row => row.command?.kind === "macro-save" && row.command.macro === 1 )
			);
			const saved = message.command.settings;
			assert.deepEqual( saved[page], [ 201, 202, 200 ].map( ( skill, slot ) => ({ slot, skill }) ) );
			f.state.gameplay.sroMacro = commitMacroSave( f.state.gameplay.sroMacro, 1, saved );
			reopen();
			assert.deepEqual( names(), [ "#201", "#202", "#200" ] );
		});
	}
}

/*
================
skillMacro

One learned attack and eleven bound skills expose the two swapped cells.
================
*/
function skillMacro( f ) {
	const learned = { id: 42, group: 42, name: "Strike", targetRequired: true, actionMs: 600, cooldownMs: 0 };
	Object.assign( f.state.gameplay, {
		sroMacro: {
			...defaultMacroSettings(),
			available: 7,
			attack: Array.from( { length: 11 }, ( _, slot ) => ({ slot, skill: 200 + slot }) )
		},
		skills: [ learned.id ],
		skillIndex: new Map( [ [ learned.id, learned ] ] )
	} );
}

test("the skill cells precede their wheel zones in hit order and follow authored positions", t => {
	const { f, step } = open( t, true, skillMacro );
	f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
	step( o => o.controls.some( c => c.id === "window-drag:v1696-macro-menu" ) );
	f.ui.event( { kind: "activate", id: "sro-macro:options:0" } );
	step( o => o.controls.some( c => c.id === "window-drag:v1696-macro-options" ) );
	f.ui.event( { kind: "activate", id: "sro-macro:page:pet" } );
	let out = step( o => o.controls.some( c => c.id === "sro-macro:check:5" ) );
	assert.equal( control( out, "sro-macro:check:5" ).label, "Hunger" );
	f.ui.event( { kind: "activate", id: "sro-macro:tab:1" } );
	out = step( o => o.controls.some( c => c.id === "sro-macro:skill-add:42" ) );
	const position = id => out.controls.findIndex( c => c.id === id );
	assert.ok( position( "sro-macro:wheel:acquired" ) >= 0 );
	assert.ok( position( "sro-macro:skill-add:42" ) > position( "sro-macro:wheel:acquired" ) );
	f.ui.event( { kind: "activate", id: "sro-macro:skill-add:42" } );
	out = step( o => o.controls.some( c => c.id === "sro-macro:skill-remove:attack:11" ) );
	assert.ok( position( "sro-macro:wheel:use" ) >= 0 );
	assert.ok( position( "sro-macro:skill-remove:attack:0" ) > position( "sro-macro:wheel:use" ) );
	const shell = control( out, "window-drag:v1696-macro-options" ).rect;
	// Shell control 95 places macro_2 at [shell x + 15, shell y + 194].
	// The y/x ordering puts cell 171 before cell 170 in the second row.
	assert.deepEqual( control( out, "sro-macro:skill-remove:attack:10" ).rect, [
		shell[0] + 432,
		shell[1] + 364,
		32,
		32
	] );
	assert.deepEqual( control( out, "sro-macro:skill-remove:attack:11" ).rect, [
		shell[0] + 468,
		shell[1] + 364,
		32,
		32
	] );
});

/*
================
openScrollableSkills

Place overflow lists at a screen edge and read the first visible skill from
published controls, not the HUD's internal offset.
================
*/
function openScrollableSkills( t, edge, editor = false ) {
	const firstId = editor ? 90000 : 30000;
	const { f, step, now } = open( t, false, f => {
		const skills = Array.from( { length: 72 }, ( _, i ) => ({
			id: firstId + i,
			group: firstId + i,
			name: `Strike ${i}`,
			targetRequired: true,
			actionMs: 600,
			cooldownMs: 0
		}) );
		Object.assign( f.state.gameplay, {
			sroMacro: { ...defaultMacroSettings(), available: 7 },
			skills: skills.map( skill => skill.id ),
			skillIndex: new Map( skills.map( skill => [ skill.id, skill ] ) )
		} );
	} );
	if ( editor ) {
		step();
	}
	f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
	step( out => out.controls.some( c => c.id === "sro-macro:options:0" ) );
	f.ui.event( { kind: "activate", id: "sro-macro:options:0" } );
	const drag = "window-drag:SroMacroOptions";
	step( out => out.controls.some( c => c.id === drag && c.draggable ) );
	f.ui.event( { kind: "activate", id: "sro-macro:tab:1" } );
	const before = step( out =>
		out.controls.some( c => c.id === `sro-macro:skill-add:${firstId}` ) &&
		out.controls.some( c => c.id === drag && c.draggable )
	);
	f.ui.event( { kind: "drag", id: drag, dx: edge * 900, dy: -edge * 900 } );
	const moved = step();
	assert.notDeepEqual( control( moved, drag ).rect, control( before, drag ).rect );
	const first = () => step().controls.find( c => c.id.startsWith( "sro-macro:skill-add:" ) )?.id;
	const scroll = ( rect, delta ) =>
		f.ui.event( {
			kind: "scroll",
			x: rect[0] + rect[2] / 2,
			y: rect[1] + rect[3] / 2,
			delta
		} );
	return { f, step, first, scroll, moved, now };
}

for ( const edge of [ -1, 1 ] ) {
	test(`Auto-Skills wheel over its scrollbar works at the ${edge < 0 ? "bottom left" : "top right"} edge`, t => {
		const { f, step, first, scroll, moved } = openScrollableSkills( t, edge );
		const down = control( moved, "sro-macro:acquired-scroll:1" ).rect;
		assert.equal( f.ui.blocks( down[0] + down[2] / 2, down[1] + down[3] / 2 ), true );
		assert.equal( first(), "sro-macro:skill-add:30000" );
		scroll( down, 1 );
		const movedFirst = first();
		assert.ok( movedFirst && movedFirst !== "sro-macro:skill-add:30000" );
		control( step(), "sro-macro:acquired-scroll:-1" );
		f.ui.event( { kind: "activate", id: "sro-macro:acquired-scroll:-1" } );
		assert.equal( first(), "sro-macro:skill-add:30000", "the arrow steps the same offset" );
	});
}

test("Auto-Skills receives wheel input over its grid while Guild is open elsewhere", t => {
	const { f, step, first, scroll } = openScrollableSkills( t, -1 );
	f.ui.event( { kind: "activate", id: "open-window:Guild" } );
	const grid = control( step(), "sro-macro:wheel:acquired" ).rect;
	assert.equal( f.ui.stats().panel, "Guild" );
	assert.equal( first(), "sro-macro:skill-add:30000" );
	scroll( grid, 1 );
	assert.notEqual( first(), "sro-macro:skill-add:30000" );
});

test("Auto-Skills reverses immediately after excess wheel ticks at the end", t => {
	const { first, scroll, moved } = openScrollableSkills( t, 1 );
	const grid = control( moved, "sro-macro:wheel:acquired" ).rect;
	for ( let i = 0; i < 30; i++ ) scroll( grid, 1 );
	const last = first();
	assert.ok( last && last !== "sro-macro:skill-add:30000" );
	scroll( grid, -1 );
	assert.notEqual( first(), last, "one reverse tick moves off the last row" );
});

/*
================
scrollingMacro

Give both grids exactly one row of overflow, so one tick toggles which
arrow is clickable. The bound skills do not hide any acquired cells.
================
*/
function scrollingMacro( f ) {
	const skills = Array.from( { length: 48 }, ( _, i ) => ({
		id: 30000 + i,
		group: 30000 + i,
		name: `Strike ${i}`,
		targetRequired: true,
		actionMs: 600,
		cooldownMs: 0
	}) );
	Object.assign( f.state.gameplay, {
		sroMacro: {
			...defaultMacroSettings(),
			available: 7,
			attack: Array.from( { length: 32 }, ( _, slot ) => ({ slot, skill: 31000 + slot }) )
		},
		skills: skills.map( skill => skill.id ),
		skillIndex: new Map( skills.map( skill => [ skill.id, skill ] ) )
	} );
}

for ( const edge of [ -1, 1 ] ) {
	for ( const [zone, arrow, cell] of [ [ "acquired", "acquired", "add:" ], [ "use", "skill", "remove:attack:" ] ] ) {
		test(`v1.696 ${zone} wheel covers both arrow caps at the ${edge < 0 ? "bottom left" : "top right"} edge`, t => {
			const { f, step } = open( t, true, scrollingMacro, {}, scrollLayouts() );
			const activate = id => f.ui.event( { kind: "activate", id } );
			const down = `sro-macro:${arrow}-scroll:1`, up = `sro-macro:${arrow}-scroll:-1`;
			const drag = "window-drag:v1696-macro-options";
			const first = out => defined( out.controls.find( c => c.id.startsWith( `sro-macro:skill-${cell}` ) ) ).id;
			const point = ( { rect: [x, y, w, h] } ) => ({ x: x + w / 2, y: y + h / 2 });
			const wheel = ( at, delta ) => {
				f.ui.event( { kind: "scroll", ...at, delta } );
				return step();
			};
			activate( "sro-macro-icon" );
			step( out => out.controls.some( c => c.id === "sro-macro:options:1" ) );
			activate( "sro-macro:options:1" );
			const before = step( out => out.controls.some( c => c.id === drag ) );
			f.ui.event( { kind: "drag", id: drag, dx: edge * 900, dy: -edge * 900 } );
			const moved = step();
			assert.notDeepEqual( control( moved, drag ).rect, control( before, drag ).rect );
			const start = first( moved );
			const downAt = point( control( moved, down ) );
			assert.equal( topmostControlAt( moved.controls, downAt.x, downAt.y )?.id, down );
			const end = wheel( downAt, 1 );
			const last = first( end );
			assert.notEqual( last, start, "wheel over the enabled down cap advances one row" );
			const upAt = point( control( end, up ) );
			assert.equal( topmostControlAt( end.controls, upAt.x, upAt.y )?.id, up );
			assert.ok( !end.controls.some( c => c.id === down ) );
			assert.equal( first( wheel( downAt, 1 ) ), last, "the last row clamps" );
			assert.equal( first( wheel( downAt, -1 ) ), start, "wheel over the disabled down cap reverses" );
			assert.ok( !step().controls.some( c => c.id === up ) );
			assert.equal( first( wheel( upAt, -1 ) ), start, "the first row clamps" );
			assert.equal( first( wheel( upAt, 1 ) ), last, "wheel over the disabled up cap advances" );
			assert.equal( first( wheel( upAt, -1 ) ), start, "wheel over the enabled up cap reverses" );
		});
	}
}

test("a skin switch closes the macro window", t => {
	const { f, step } = open( t, true, macro );
	f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
	step( o => o.controls.some( c => c.id === "window-drag:v1696-macro-menu" ) );
	f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: false } }) );
	const out = step( o => !o.controls.some( c => c.id === "sro-macro:options:0" ) );
	assert.ok( !out.controls.some( c => c.id === "sro-macro:options:0" ) );
});

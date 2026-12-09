/*
===========================================================================

v1696-macro-window.test.mjs - the SRO Macro windows under the later skin

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";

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
	return { f, step, sent };
}

/*
================
control
================
*/
function control( out, id ) {
	return defined( out.controls.find( c => c.id === id ), id );
}

const { defaultMacroSettings, potionSlot } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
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
	assert.equal( saved[0]?.macroStayInCenter, true );
	assert.equal( saved[0]?.macroDotLimit, true );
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
		assert.ok( control( out, "sro-macro:hunt-group:2" ) );
		assert.ok( !out.controls.some( row => row.id === berserk ) );
		click( "sro-macro:cancel" );
		step();
		f.ui.event( {
			kind: "experimental-preferences",
			value: experimentalOptions( {
				macroHuntPolicies: true,
				v1696Interface: authored
			} )
		} );
		out = huntPage();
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
		assert.equal( saved[0]?.macroBerserkMode, "giant" );
		assert.equal( saved[0]?.macroMonsterPriority, "weakest" );
		assert.equal( saved[0]?.macroMunitionReturn, true );
		const nativeSave = sent.find( row => row.command?.kind === "macro-save" && row.command.macro === 2 );
		assert.deepEqual( nativeSave?.command?.settings.hunt, defaultMacroSettings().hunt );
		step();
		assert.equal( control( huntPage(), ammo ).selected, true );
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
			hud: { huntPreferenceDraft: { macroDotLimit: true } },
			huntPreferences: {
				macroStayInCenter: true,
				macroDotLimit: false,
				macroHuntPolicies: true,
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
function openScrollableSkills( t, edge ) {
	const { f, step } = open( t, false, f => {
		const skills = Array.from( { length: 72 }, ( _, i ) => ({
			id: 30000 + i,
			group: 30000 + i,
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
	f.ui.event( { kind: "activate", id: "sro-macro-icon" } );
	step( out => out.controls.some( c => c.id === "sro-macro:options:0" ) );
	f.ui.event( { kind: "activate", id: "sro-macro:options:0" } );
	const drag = "window-drag:SroMacroOptions";
	step( out => out.controls.some( c => c.id === drag && c.draggable ) );
	f.ui.event( { kind: "activate", id: "sro-macro:tab:1" } );
	const before = step( out =>
		out.controls.some( c => c.id === "sro-macro:skill-add:30000" ) &&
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
	return { f, step, first, scroll, moved };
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
scrollLayouts

Serve the authored control IDs with synthetic geometry so the real later
renderer and wheel dispatch run even without the optional v1.696 pack.
================
*/
function scrollLayouts() {
	const encode = value => new TextEncoder().encode( JSON.stringify( value ) );
	const layout = ( name, rect, entries ) => {
		const node = ( key, rect, parent, children ) => ({
			key,
			id: Number( key.split( "/" ).at( -1 ) ),
			rect,
			parent,
			children,
			type: key.endsWith( "/40/44" ) ? 11 : 0, // RES_LAYOUT_TYPE_CHECKBOX; the hit belongs to this child.
			className: "",
			frame: "",
			texture: "",
			text: "",
			color: 0,
			flags: 0,
			rootWord: 0
		});
		const root = "1";
		const parent = key => key.includes( "/" ) ? key.slice( 0, key.lastIndexOf( "/" ) ) : root;
		const children = key =>
			entries.map( ( [child] ) => String( child ) ).filter( child => parent( child ) === key );
		return encode( {
			format: "res-ui-layout",
			version: 1,
			name,
			root,
			controls: [
				node( root, rect, null, children( root ) ),
				...entries.map( ( [key, box] ) =>
					node( String( key ), box, parent( String( key ) ), children( String( key ) ) )
				)
			]
		} );
	};
	const cells = ( start, count, x, y ) =>
		Array.from( { length: count }, ( _, i ) => [
			start + i,
			[ x + (i % 8) * 36, y + Math.floor( i / 8 ) * 36, 32, 32 ]
		] );
	const shell = [ 3, 4, 5, 6, 7, 11 ].map( ( key, i ) => [ key, [ 20 + i * 70, 32, 60, 24 ] ] );
	shell.push( [ 95, [ 20, 100, 660, 240 ] ] );
	const page = [
		[ 243, [ 10, 0, 60, 24 ] ],
		[ 244, [ 80, 0, 60, 24 ] ],
		[ 42, [ 10, 30, 288, 180 ] ],
		[ 21, [ 298, 30, 16, 180 ] ],
		[ 49, [ 340, 40, 288, 108 ] ],
		[ 37, [ 628, 40, 16, 108 ] ],
		[ 17, [ 340, 170, 32, 32 ] ],
		[ 18, [ 380, 170, 32, 32 ] ],
		...cells( 116, 40, 10, 30 ),
		...cells( 160, 24, 340, 40 )
	];
	const hunt = [ [ 46, [ 10, 0, 100, 24 ] ], [ 713, [ 0, 0, 660, 240 ] ], [ "713/97", [ 0, 30, 660, 200 ] ], [
		"713/100",
		[ 640, 30, 16, 200 ]
	] ];
	for ( let i = 0; i < 5; i++ ) {
		const row = `713/97/${57 + i}`, y = 30 + i * 36;
		hunt.push(
			[ row, [ 0, y, 640, 30 ] ],
			[ row + "/20", [ 10, y, 220, 28 ] ],
			[ row + `/20/${51 + i}`, [ 12, y, 200, 24 ] ],
			[ row + "/40", [ 230, y, 400, 28 ] ],
			[ row + "/40/44", [ 230, y, 350, 24 ] ]
		);
	}
	return {
		"/assets/data/res-ui-v1696/index.json": encode( { layouts: [ "macro_1", "macro_2", "macro_3" ] } ),
		"/assets/data/res-ui-v1696/macro_start.json": { absent: true },
		"/assets/data/res-ui-v1696/macro_1.json": layout( "macro_1", [ 0, 0, 700, 360 ], shell ),
		"/assets/data/res-ui-v1696/macro_2.json": layout( "macro_2", [ 0, 0, 660, 240 ], page ),
		"/assets/data/res-ui-v1696/macro_3.json": layout( "macro_3", [ 0, 0, 660, 240 ], hunt )
	};
}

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

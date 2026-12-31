/*
===========================================================================

auto-potion-rows.ts - draws the rows of the Auto Potion window

The character tab's gauge, cure and delay rows, and the companion tab's
(port-only). auto-potion-window.ts places the window and draws all around
them; the rows hand it their drop-down boxes, which draw last.

===========================================================================
*/
import type { UiControl, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { type AutoPotionEntry, autoPotionEntry } from "@/engine/foundation/gameplay/auto-potion";
import { type AuthoredControl, type AuthoredLayout, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";
import { verticalSpinChrome } from "@/engine/foundation/ui/vertical-spin";
import type { AuthoredFormPaint, UiAuthoredFrame, WindowPaint } from "../frame/frame-contract";
import { type createAutoPotionHud, POTION_DELAY_ON, POTION_DELAY_TENTHS } from "./auto-potion-hud";
import type { V1696PotionCombo } from "./v1696-auto-potion-window";

export const PAGE = "GDR_AUTO_POTION_";
const SLOT = "GDR_AUTOPOTION_SLOT_";

// The gauge rows; the larger layout has all four.
const GAUGES = [
	{ key: "hp", caption: "UIIT_PORT_MACRO_POTION_HP" },
	{ key: "mp", caption: "UIIT_PORT_MACRO_POTION_MP" },
	{ key: "vigorHp", caption: "UIIT_PORT_MACRO_POTION_VIGOR_HP" },
	{ key: "vigorMp", caption: "UIIT_PORT_MACRO_POTION_VIGOR_MP" }
] as const;
const NATIVE_GAUGES = 2;

// A slider: its two step buttons, the thumb and the scale under the rail.
const STEP_WIDTH = 20;
const STEP_TOP = 2;
const STEP_HEIGHT = 16;
const PERCENT_MAX = 100;
const THUMB_ART = nativeImage( "Media/interface/ifcommon/com_scroll_button.ddj" );
const RANGE_WIDTH = 292;
const THUMB_TRAVEL = 276;
const EXPANDED_RANGE_WIDTH = 314;
const EXPANDED_THUMB_TRAVEL = 296;
const SCALE = [ [ "MIN_STA", "1" ], [ "CENTER_STA", "50" ], [ "MAX_STA", "100" ] ] as const;
// The larger layout's rail keeps the art's arrow ends unscaled and widens
// only its middle: where a piece goes, its width, and the same in the art.
const RAIL_HEIGHT = 21;
const RAIL_PIECES = [ [ 0, 20, 0, 20 ], [ 20, 314, 20, 294 ], [ 334, 20, 314, 20 ] ] as const;

// The companion tab's rows.
const PETS = [ { key: "transport", caption: "UIIT_PORT_MACRO_POTION_TRANSPORT_HP" }, {
	key: "attack",
	caption: "UIIT_PORT_MACRO_POTION_ATTACK_PET_HP"
} ] as const;
const PET_ROW = { x: 23, y: 205, pitch: 86 } as const;
const PET_LABEL: UiRect = [ 30, 10, 230, 16 ];
const PET_VALUE_BOX_X = 241;
// The value keeps the row value's authored y (11) under the box.
const PET_VALUE: UiRect = [ 331, 11, 25, 12 ];
const PET_UNIT: UiRect = [ 364, 10, 14, 12 ];
const BINDINGS = [
	{ key: "hp", combo: "companionHp", caption: "UIIT_PORT_MACRO_POTION_PET_HP_POTION" },
	{ key: "cure", combo: "companionCure", caption: "UIIT_PORT_MACRO_POTION_PET_CURE" }
] as const;
const BINDING_ROW = { y: 381, pitch: 38 } as const;
const BINDING_LABEL: UiRect = [ 53, 4, 110, 16 ];
const BINDING_CHECK = [ 23, -6 ] as const;
const BINDING_CAPTIONS: readonly (readonly [string, UiRect])[] = [
	[ "QUICKSLOT_BELT_STA", [ 156, 4, 45, 12 ] ],
	[ "QUICKSLOT_STA", [ 270, 4, 50, 12 ] ]
];
const BINDING_BELT: UiRect = [ 208, 0, 57, 20 ];
const BINDING_KEY: UiRect = [ 326, 0, 57, 20 ];

// Quick slots: four belts (F1..F4) of ten keys.
const BELTS = 4;
export const KEYS = 10;

const CENTERED = 1;
const RIGHT = 2;

/*
================
AutoPotionPaint
================
*/
export interface AutoPotionPaint extends AuthoredFormPaint {
	windowBox: WindowPaint["windowBox"];
	image( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; uv?: UiRect; } ): void;
}

export type PotionState = ReturnType<ReturnType<typeof createAutoPotionHud>["state"]>;

/*
================
PotionPage

The window at its corner on the screen, with what its rows share. combos
gathers the drop-down boxes, which draw last with the open list over them.
================
*/
export interface PotionPage {
	readonly state: PotionState;
	readonly page: AuthoredLayout;
	readonly slot: AuthoredLayout;
	readonly px: number;
	readonly py: number;
	readonly height: number;
	readonly expanded: boolean;
	readonly companionTab: boolean;
	readonly combos: V1696PotionCombo[];
}

/*
================
within
================
*/
export function within( x: number, y: number, r: UiRect ): UiRect {
	return [ x + r[0], y + r[1], r[2], r[3] ];
}

/*
================
drawCheck
================
*/
function drawCheck(
	frame: UiAuthoredFrame,
	draw: AutoPotionPaint,
	{ node, x, y, id, label, on }: {
		node: AuthoredControl;
		x: number;
		y: number;
		id: string;
		label: string;
		on: boolean;
	}
) {
	const r = authoredRect( node, x, y );
	draw.image( frame, { r, path: tickBoxArt( "check", on ) } );
	frame.controls.push( { id, label, rect: r, kind: "button", selected: on } );
}

/*
================
drawRail
================
*/
function drawRail(
	frame: UiAuthoredFrame,
	draw: AutoPotionPaint,
	rail: AuthoredControl,
	{ x, y, expanded }: { x: number; y: number; expanded: boolean; }
) {
	if ( !expanded ) return draw.authoredImage( frame, { node: rail, ox: x, oy: y } );
	const size = frame.resources.size( rail.texture ), r = authoredRect( rail, x, y );
	if ( !size ) return;
	for ( const [left, width, source, sourceWidth] of RAIL_PIECES ) {
		draw.image( frame, {
			r: [ r[0] + left, r[1], width, RAIL_HEIGHT ],
			path: rail.texture,
			uv: [ source / size[0], 0, sourceWidth / size[0], RAIL_HEIGHT / size[1] ]
		} );
	}
}

/*
================
sliderControls

The two step buttons and the range between them.
================
*/
function sliderControls(
	copy: UiAuthoredFrame["copy"],
	r: UiRect,
	{ family, key, label, entry, expanded }: {
		family: string;
		key: string;
		label: string;
		entry: AutoPotionEntry;
		expanded: boolean;
	}
): { steps: readonly UiControl[]; range: UiControl; } {
	const step = ( delta: -1 | 1 ): UiControl => ({
		id: family + "-step:" + key + ":" + delta,
		label: tooltipFormat(
			copy( delta < 0 ? "UIIT_PORT_MACRO_POTION_DECREASE" : "UIIT_PORT_MACRO_POTION_INCREASE" ),
			label
		),
		kind: "button",
		rect: [ delta < 0 ? r[0] : r[0] + r[2] - STEP_WIDTH, r[1] + STEP_TOP, STEP_WIDTH, STEP_HEIGHT ],
		disabled: !entry.enabled || (delta < 0 ? entry.percent <= 1 : entry.percent >= PERCENT_MAX)
	});
	const width = expanded ? EXPANDED_RANGE_WIDTH : RANGE_WIDTH;
	return {
		steps: [ step( -1 ), step( 1 ) ],
		range: {
			id: family + "-percent:" + key,
			disabled: !entry.enabled,
			label: tooltipFormat( copy( "UIIT_PORT_MACRO_POTION_THRESHOLD" ), label ),
			kind: "range",
			rect: [ r[0] + STEP_WIDTH, r[1] + STEP_TOP, width, STEP_HEIGHT ],
			min: 1,
			max: PERCENT_MAX,
			value: String( entry.percent )
		}
	};
}

/*
================
drawThumb

The thumb at the percent, which a row that is off does not show, and the
scale under the rail.
================
*/
function drawThumb(
	frame: UiAuthoredFrame,
	draw: AutoPotionPaint,
	{ slot, expanded }: PotionPage,
	{ x, y, entry }: { x: number; y: number; entry: AutoPotionEntry; }
) {
	const r = authoredRect( slot[SLOT + "SLIDERCTRL"]!, x, y );
	const travel = expanded ? EXPANDED_THUMB_TRAVEL : THUMB_TRAVEL;
	const along = (Math.max( 1, entry.percent ) - 1) / (PERCENT_MAX - 1) * travel;
	frame.paths.push( THUMB_ART );
	if ( entry.enabled ) {
		draw.image( frame, {
			r: [ r[0] + STEP_WIDTH + along, r[1] + STEP_TOP, STEP_HEIGHT, STEP_HEIGHT ],
			path: THUMB_ART
		} );
	}
	for ( const [name, value] of SCALE ) {
		draw.authoredText( frame, { node: slot[SLOT + name]!, ox: x, oy: y, value } );
	}
}

/*
================
drawGauge

One of the character's rows: its box, percent, slider and quick slot.
================
*/
function drawGauge(
	frame: UiAuthoredFrame,
	draw: AutoPotionPaint,
	at: PotionPage,
	{ key, caption }: (typeof GAUGES)[number]
) {
	const { slot, state, px, py, expanded, combos } = at;
	const entry = autoPotionEntry( key === "hp" || key === "mp" ? state.draft[key] : state.companion[key] );
	const label = frame.copy( caption );
	const parent = at.page[PAGE + "SLOT_" + key.toUpperCase()]!;
	const x = px + parent.rect[0], y = py + parent.rect[1];
	const write = ( name: string, value: string ) =>
		draw.authoredText( frame, { node: slot[SLOT + name]!, ox: x, oy: y, value } );
	drawCheck( frame, draw, {
		node: slot[SLOT + "CHECKBOX"]!,
		x,
		y,
		id: "potion-enable:" + key,
		label,
		on: entry.enabled
	} );
	write( "NAME", label );
	draw.authoredImage( frame, { node: slot[SLOT + "DATA_BOX"]!, ox: x, oy: y } );
	write( "DATA", String( entry.percent ) );
	write( "DATA_UNIT_STA", "%" );
	for ( const name of [ "QUICKSLOT_STA", "QUICKSLOT_BELT_STA" ] ) {
		write( name, frame.copy( slot[SLOT + name]!.text ) );
	}
	const rail = slot[SLOT + "SLIDERCTRL"]!;
	drawRail( frame, draw, rail, { x, y, expanded } );
	const { steps, range } = sliderControls( frame.copy, authoredRect( rail, x, y ), {
		family: "potion",
		key,
		label,
		entry,
		expanded
	} );
	frame.controls.push( ...steps, range );
	drawThumb( frame, draw, at, { x, y, entry } );
	combos.push(
		{
			key,
			part: "page",
			r: authoredRect( slot[SLOT + "QUICKSLOT_BELT_COMBOBOX"]!, x, y ),
			selected: Math.floor( (entry.slot - 1) / KEYS ),
			count: BELTS
		},
		{
			key,
			part: "key",
			r: authoredRect( slot[SLOT + "QUICKSLOT_COMBOBOX"]!, x, y ),
			selected: (entry.slot - 1) % KEYS + 1,
			count: KEYS
		}
	);
}

/*
================
drawCure

The row of the pill that cures a bad status.
================
*/
function drawCure( frame: UiAuthoredFrame, draw: AutoPotionPaint, { page, state, px, py, combos }: PotionPage ) {
	drawCheck( frame, draw, {
		node: page[PAGE + "ABNORMAL_CHECKBOX"]!,
		x: px,
		y: py,
		id: "potion-enable:cure",
		label: frame.copy( "UIIT_STT_MACROPOTION_ABNORMAL" ),
		on: autoPotionEntry( state.draft.cure ).enabled
	} );
	for ( const name of [ "NAME", "QUICKSLOT_STA", "QUICKSLOT_BELT_STA" ] ) {
		const node = page[PAGE + "ABNORMAL_" + name]!;
		draw.authoredText( frame, { node, ox: px, oy: py, value: frame.copy( node.text ) } );
	}
	combos.push(
		{
			key: "cure",
			part: "page",
			r: authoredRect( page[PAGE + "ABNORMAL_QUICKSLOT_BELT_COMBOBOX"]!, px, py ),
			selected: state.draft.curePage,
			count: BELTS
		},
		{
			key: "cure",
			part: "key",
			r: authoredRect( page[PAGE + "ABNORMAL_QUICKSLOT_COMBOBOX"]!, px, py ),
			selected: state.draft.cureKey + 1,
			count: KEYS
		}
	);
}

/*
================
drawDelay
================
*/
function drawDelay( frame: UiAuthoredFrame, draw: AutoPotionPaint, { page, state, px, py }: PotionPage ) {
	const { timing } = state.draft, caption = frame.copy( "UIIT_STT_MACROPOTION_DELAY" );
	drawCheck( frame, draw, {
		node: page[PAGE + "DELAY_CHECKBOX"]!,
		x: px,
		y: py,
		id: "potion-delay",
		label: caption,
		on: !!(timing & POTION_DELAY_ON)
	} );
	draw.authoredText( frame, { node: page[PAGE + "DELAY_NAME"]!, ox: px, oy: py, value: caption } );
	const light = ( id: string ) => frame.hover !== id ? 0 : frame.pressed === id ? 2 : 1;
	const spin = verticalSpinChrome(
		authoredRect( page[PAGE + "DELAY_VERTSPINCTRL"]!, px, py ),
		frame.resources.size,
		frame.full,
		light( "potion-time-up" ),
		light( "potion-time-down" )
	);
	const seconds = ((timing & POTION_DELAY_TENTHS) / 10).toFixed( 1 );
	frame.paths.push( ...spin.paths );
	frame.quads.push(
		...spin.quads,
		...frame.text.quads( seconds, spin.textRect, frame.full, frame.white, { hAlign: 0, vAlign: CENTERED } )
	);
	frame.controls.push(
		{ id: "potion-time", label: caption, kind: "region", rect: spin.textRect, value: seconds },
		{ id: "potion-time-up", label: frame.copy( "UIIT_PORT_MACRO_POTION_DELAY_UP" ), kind: "button", rect: spin.up },
		{
			id: "potion-time-down",
			label: frame.copy( "UIIT_PORT_MACRO_POTION_DELAY_DOWN" ),
			kind: "button",
			rect: spin.down
		}
	);
}

/*
================
drawPet

One companion's row: its box, percent and slider. Both share the quick
slots below them.
================
*/
function drawPet(
	frame: UiAuthoredFrame,
	draw: AutoPotionPaint,
	at: PotionPage,
	{ pet: { key, caption }, x, y }: { pet: (typeof PETS)[number]; x: number; y: number; }
) {
	const { slot, state, px } = at, { quads, text, full, white } = frame, label = frame.copy( caption );
	const entry = autoPotionEntry( state.companion[key] );
	drawCheck( frame, draw, {
		node: slot[SLOT + "CHECKBOX"]!,
		x,
		y,
		id: "companion-potion-enable:" + key,
		label,
		on: entry.enabled
	} );
	quads.push( ...text.quads( label, within( x, y, PET_LABEL ), full, white ) );
	draw.authoredImage( frame, { node: slot[SLOT + "DATA_BOX"]!, ox: px + PET_VALUE_BOX_X, oy: y } );
	quads.push(
		...text.quads( String( entry.percent ), within( px, y, PET_VALUE ), full, white, { hAlign: RIGHT } ),
		...text.quads( "%", within( px, y, PET_UNIT ), full, white )
	);
	const rail = slot[SLOT + "SLIDERCTRL"]!;
	drawRail( frame, draw, rail, { x, y, expanded: true } );
	const { steps, range } = sliderControls( frame.copy, authoredRect( rail, x, y ), {
		family: "companion-potion",
		key,
		label,
		entry,
		expanded: true
	} );
	frame.controls.push( range, ...steps );
	drawThumb( frame, draw, at, { x, y, entry } );
}

/*
================
drawBinding

The quick slot both companions drink from, or take their pill from.
================
*/
function drawBinding(
	frame: UiAuthoredFrame,
	draw: AutoPotionPaint,
	{ slot, state, px, combos }: PotionPage,
	{ binding: { key, combo, caption }, y }: { binding: (typeof BINDINGS)[number]; y: number; }
) {
	const { bindings } = state.companion, entry = autoPotionEntry( bindings[key] ), cure = key === "cure";
	const label = frame.copy( caption );
	if ( cure ) {
		drawCheck( frame, draw, {
			node: slot[SLOT + "CHECKBOX"]!,
			x: px + BINDING_CHECK[0],
			y: y + BINDING_CHECK[1],
			id: "companion-potion-enable:cure",
			label,
			on: entry.enabled
		} );
	}
	frame.quads.push( ...frame.text.quads( label, within( px, y, BINDING_LABEL ), frame.full, frame.white ) );
	for ( const [name, rect] of BINDING_CAPTIONS ) {
		const node = slot[SLOT + name]!;
		draw.authoredText( frame, { node: { ...node, rect }, ox: px, oy: y, value: frame.copy( node.text ) } );
	}
	combos.push(
		{
			key: combo,
			part: "page",
			r: within( px, y, BINDING_BELT ),
			selected: cure ? bindings.curePage : Math.floor( (entry.slot - 1) / KEYS ),
			count: BELTS
		},
		{
			key: combo,
			part: "key",
			r: within( px, y, BINDING_KEY ),
			selected: cure ? bindings.cureKey + 1 : (entry.slot - 1) % KEYS + 1,
			count: KEYS
		}
	);
}

/*
================
drawCharacterTab
================
*/
export function drawCharacterTab( frame: UiAuthoredFrame, draw: AutoPotionPaint, at: PotionPage ) {
	const rows = at.expanded ? GAUGES : GAUGES.slice( 0, NATIVE_GAUGES );
	for ( const gauge of rows ) drawGauge( frame, draw, at, gauge );
	drawCure( frame, draw, at );
	drawDelay( frame, draw, at );
}

/*
================
drawCompanionTab
================
*/
export function drawCompanionTab( frame: UiAuthoredFrame, draw: AutoPotionPaint, at: PotionPage ) {
	for ( const [i, pet] of PETS.entries() ) {
		drawPet( frame, draw, at, { pet, x: at.px + PET_ROW.x, y: at.py + PET_ROW.y + i * PET_ROW.pitch } );
	}
	for ( const [i, binding] of BINDINGS.entries() ) {
		drawBinding( frame, draw, at, { binding, y: at.py + BINDING_ROW.y + i * BINDING_ROW.pitch } );
	}
}

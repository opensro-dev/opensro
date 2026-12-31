/*
===========================================================================

auto-potion-window.ts - draws the Auto Potion window

Three looks over one draft: the v1.150 window; the same window grown by two
tabs and the vigor rows while the companion recovery option is on
(port-only, foundation/ui/auto-potion-layout.ts); and the later skin's
dialog (v1696-auto-potion-window.ts), which has no companion tab, so that
tab always draws here. auto-potion-rows.ts draws the rows and
auto-potion-hud.ts owns the draft and the clicks.

===========================================================================
*/
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImageFile, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import { expandedPotionPage, expandedPotionSlot } from "@/engine/foundation/ui/auto-potion-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import { guideTokens } from "@/engine/foundation/ui/guide-content";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { tabCaptionFace } from "@/engine/foundation/ui/caption-face";
import { type createAutoPotionHud, POTION_COMBO_ID, POTION_LIST_ROWS } from "./auto-potion-hud";
import {
	type AutoPotionPaint,
	drawCharacterTab,
	drawCompanionTab,
	KEYS,
	PAGE,
	type PotionPage,
	type PotionState,
	within
} from "./auto-potion-rows";
import { drawV1696AutoPotion, type V1696PotionCombo } from "./v1696-auto-potion-window";
import type { V1696Windows } from "./v1696-windows";
import type { createWindowPlacement } from "./window-placement";

const PANEL = "Auto Potion";
const DRAG_ID = "window-drag:" + PANEL;
const OWNER = "primary";

const WIDTH = 394;
const HEIGHT = 520;
const EXPANDED_WIDTH = 414;
const EXPANDED_HEIGHT = 674;
const COMPANION_HEIGHT = 524;
const CLOSE_AT = [ 25, 10 ] as const;
const LATER_CLOSE_AT = [ 19, 2 ] as const;

const TABS = [ { key: "character", caption: "UIIT_PORT_MACRO_V150_CHARACTER" }, {
	key: "companion",
	caption: "UIIT_PORT_MACRO_V150_COMPANION"
} ] as const;
const TAB: UiRect = [ 24, 40, 72, 24 ];
const TAB_PITCH = 74;
const TAB_ART = "Media/interface/ifcommon/com_long_tab.ddj";
const TAB_GREY: UiQuad["color"] = [ 191 / 255, 184 / 255, 162 / 255, 1 ];

const HELP_BOX: UiRect = [ 30, 81, 354, 102 ];
const HELP_SHADE: UiQuad["color"] = [ 8 / 255, 10 / 255, 9 / 255, .35 ];
const HEADING: UiRect = [ 43, 91, 330, 17 ];
const HEADING_COLOR: UiQuad["color"] = [ 239 / 255, 218 / 255, 164 / 255, 1 ];
const BODY: UiRect = [ 43, 110, 330, 74 ];
const CHARACTER_HELP = {
	heading: "UIIT_PORT_MACRO_POTION_HELP_TITLE",
	body: "UIIT_PORT_MACRO_POTION_HELP"
} as const;
const COMPANION_HELP = {
	heading: "UIIT_PORT_MACRO_POTION_PET_HELP_TITLE",
	body: "UIIT_PORT_MACRO_POTION_PET_HELP"
} as const;

const COMBO_HEIGHT = 20;
const LIST_ROW = 18;
const LIST_TEXT_INSET = 4;
const LIST_ARROW = 16;
const LIST_COLOR: UiQuad["color"] = [ 0, 0, 0, 1 ];
const LIST_SELECTED: UiQuad["color"] = [ .2, .25, .3, 1 ];

const BUTTONS = [
	{ name: "OK_BTN", id: "potion-save", x: 125 },
	{ name: "CANCEL_BTN", id: "potion-cancel", x: 213 }
] as const;
const BUTTON_BOTTOM = 60;

const CENTERED = 1;

/*
================
AutoPotionView

expanded is the companion recovery option. later is the later skin while it
is on, null otherwise.
================
*/
export interface AutoPotionView {
	readonly hud: ReturnType<typeof createAutoPotionHud>;
	readonly expanded: boolean;
	readonly later: { readonly windows: V1696Windows; readonly copy: ( key: string ) => string; } | null;
	readonly placement: ReturnType<typeof createWindowPlacement>;
}

/*
================
comboValue
================
*/
function comboValue( { part, selected }: V1696PotionCombo ): string {
	if ( part === "page" ) return selected < 0 ? "" : "F" + (selected + 1);
	return selected === 0 ? "" : String( selected % KEYS );
}

/*
================
drawOpenList
================
*/
function drawOpenList(
	frame: UiAuthoredFrame,
	draw: AutoPotionPaint,
	{ key, part, r, selected, count }: V1696PotionCombo,
	offset: number
) {
	const last = Math.max( 0, count - POTION_LIST_ROWS ), first = Math.min( last, Math.round( offset ) );
	const visible = Math.min( POTION_LIST_ROWS, count );
	const list: UiRect = [ r[0], r[1] + COMBO_HEIGHT, r[2], visible * LIST_ROW ];
	draw.rect( frame, { r: list, color: LIST_COLOR } );
	frame.blocks.push( list );
	for ( let i = first; i < first + visible; i++ ) {
		const value = part === "page" ? i : i + 1;
		const cell: UiRect = [
			r[0],
			list[1] + (i - first) * LIST_ROW,
			r[2] - (last > 0 ? LIST_ARROW : 0),
			LIST_ROW
		];
		if ( value === selected ) draw.rect( frame, { r: cell, color: LIST_SELECTED } );
		const at: UiRect = [ cell[0] + LIST_TEXT_INSET, cell[1], cell[2] - 2 * LIST_TEXT_INSET, cell[3] ];
		const caption = part === "page" ? "F" + (i + 1) : String( value % KEYS );
		frame.quads.push( ...frame.text.quads( caption, at, cell, frame.white ) );
		frame.controls.push( {
			id: "potion-choice:" + key + ":" + part + ":" + value,
			label: key + " " + part + " " + value,
			rect: cell,
			kind: "button",
			selected: value === selected
		} );
	}
	if ( last === 0 ) return;
	const scroll = chatScrollbar(
		POTION_COMBO_ID,
		[ list[0] + list[2] - LIST_ARROW, list[1] + LIST_ARROW, LIST_ARROW, list[3] - 3 * LIST_ARROW ],
		count,
		POTION_LIST_ROWS,
		last - first,
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	const ids = verticalScrollIds( POTION_COMBO_ID );
	const spent = first === 0 ? ids.up : first === last ? ids.down : "";
	frame.paths.push( ...scroll.paths );
	frame.quads.push( ...scroll.quads );
	frame.controls.push(
		...scroll.controls.map( c => ({ ...c, disabled: c.id === spent }) )
	);
}

/*
================
drawCombos

Every drop-down box, then the one open list over them.
================
*/
function drawCombos(
	frame: UiAuthoredFrame,
	draw: AutoPotionPaint,
	combos: readonly V1696PotionCombo[],
	state: PotionState
) {
	const idOf = ( { key, part }: V1696PotionCombo ) => POTION_COMBO_ID + ":" + key + ":" + part;
	for ( const combo of combos ) {
		draw.comboBox( frame, {
			r: combo.r,
			id: idOf( combo ),
			label: combo.key + " " + combo.part,
			value: comboValue( combo )
		} );
	}
	const open = combos.find( combo => idOf( combo ) === state.combo );
	if ( open ) drawOpenList( frame, draw, open, state.comboOffset );
}

/*
================
drawLater

Port-only, not native (v1.696 interface, #5118): the later skin's dialog.
False while its layout is loading and for the companion tab, which it lacks.
================
*/
function drawLater( frame: UiAuthoredFrame, draw: AutoPotionPaint, view: AutoPotionView ): boolean {
	if ( !view.later ) return false;
	const admission = draw.beginWindow( frame ), state = view.hud.state();
	const { drawn, rect, combos } = drawV1696AutoPotion( frame, {
		windows: view.later.windows,
		copy: view.later.copy,
		measure: value => frame.text.run( value, 0 ).width,
		draft: state.draft,
		companionEnabled: view.expanded,
		companionTab: state.tab === "companion"
	} );
	if ( !drawn || !rect ) {
		// Nothing drew: drop the admitted common paths before v1.150 admits its own.
		frame.paths.length = admission[3];
		return false;
	}
	drawCombos( frame, draw, combos, state );
	draw.closeButton(
		frame,
		rect[0] + rect[2] - LATER_CLOSE_AT[0],
		rect[1] + LATER_CLOSE_AT[1],
		panelCloseId( PANEL )
	);
	draw.endWindow( frame, admission, OWNER );
	return true;
}

/*
================
drawTabs
================
*/
function drawTabs( frame: UiAuthoredFrame, draw: AutoPotionPaint, { px, py, state }: PotionPage ) {
	for ( const [i, { key, caption }] of TABS.entries() ) {
		const selected = state.tab === key, r = within( px + i * TAB_PITCH, py, TAB ), label = frame.copy( caption );
		draw.image( frame, { r, path: nativeImageState( TAB_ART, selected ? "_on" : "_off" ) } );
		frame.controls.push( { id: "potion-tab:" + key, label, rect: r, kind: "button", selected } );
		const color = selected ? frame.white : TAB_GREY;
		frame.quads.push(
			...frame.text.quads( label, r, frame.full, color, {
				...tabCaptionFace( frame.text, label, r[2], 0 ),
				hAlign: CENTERED,
				vAlign: CENTERED
			} )
		);
	}
}

/*
================
drawBackground

The stone tile, the outer frame and the frame around the help text.
================
*/
function drawBackground( frame: UiAuthoredFrame, { page, px, py }: PotionPage ) {
	const { paths, quads, resources, full } = frame, tile = page[PAGE + "BG_1"]!;
	paths.push( tile.texture );
	quads.push(
		...normalTile( authoredRect( tile, px, py ), tile.texture, resources.size( tile.texture ), full )
	);
	for ( const name of [ "FRAME_1", "FRAME_2" ] ) {
		const node = page[PAGE + name]!, parts = frameParts().map( p => nativeImageFile( node.texture + p ) );
		paths.push( ...parts );
		quads.push( ...frameRing( authoredRect( node, px, py ), parts, parts.map( resources.size ), full ) );
	}
}

/*
================
drawHelp
================
*/
function drawHelp( frame: UiAuthoredFrame, draw: AutoPotionPaint, at: PotionPage ) {
	const { quads, paths, text, resources, full, white } = frame, { page, px, py } = at;
	if ( !at.expanded ) {
		const node = page[PAGE + "DESC_PML"]!, r = authoredRect( node, px, py );
		const out = text.guide( guideTokens( frame.copy( node.text ) ), r, r, node.color, resources.size );
		quads.push( ...out.quads );
		paths.push( ...out.paths );
		return;
	}
	const { heading, body } = at.companionTab ? COMPANION_HELP : CHARACTER_HELP;
	draw.rect( frame, { r: within( px, py, HELP_BOX ), color: HELP_SHADE } );
	quads.push( ...text.quads( frame.copy( heading ), within( px, py, HEADING ), full, HEADING_COLOR ) );
	const out = text.guide( guideTokens( frame.copy( body ) ), within( px, py, BODY ), full, white, resources.size );
	quads.push( ...out.quads );
	paths.push( ...out.paths );
}

/*
================
drawButtons
================
*/
function drawButtons( frame: UiAuthoredFrame, draw: AutoPotionPaint, at: PotionPage ) {
	for ( const { name, id, x } of BUTTONS ) {
		const node = at.page[PAGE + name]!;
		draw.authoredLabeledButton( frame, {
			node,
			ox: at.expanded ? at.px + x - node.rect[0] : at.px,
			oy: at.expanded ? at.py + at.height - BUTTON_BOTTOM - node.rect[1] : at.py,
			id,
			caption: frame.copy( node.text )
		} );
	}
}

/*
================
drawAutoPotionWindow
================
*/
export function drawAutoPotionWindow( frame: UiAuthoredFrame, draw: AutoPotionPaint, view: AutoPotionView ) {
	const windows = frame.hud?.windows;
	if ( !windows || drawLater( frame, draw, view ) ) return;
	const { expanded, placement } = view, state = view.hud.state();
	const admission = draw.beginWindow( frame );
	const companionTab = expanded && state.tab === "companion";
	// Port-only: an expanded dialog must not inherit a clipped native origin.
	const kept = placement.read( DRAG_ID );
	if ( expanded && kept && (kept[0] < 0 || kept[1] < 0) ) placement.drag( DRAG_ID, 0, 0 );
	const width = expanded ? EXPANDED_WIDTH : WIDTH, full = expanded ? EXPANDED_HEIGHT : HEIGHT;
	const height = companionTab ? COMPANION_HEIGHT : full;
	const [left, top] = draw.windowOrigin( frame, {
		name: PANEL,
		initial: [ Math.max( 0, (frame.w - width) / 2 ), Math.max( 0, (frame.h - full) / 2 ), width, height ]
	} );
	// Bitmap tile joins must land on pixels, including odd-sized viewports.
	const px = Math.round( left ), py = Math.round( top );
	const page = windows.ifautopotion!, slot = windows.ifautopotionslot!;
	const at: PotionPage = {
		state,
		page: expanded ? expandedPotionPage( page, height ) : page,
		slot: expanded ? expandedPotionSlot( slot ) : slot,
		px,
		py,
		height,
		expanded,
		companionTab,
		combos: []
	};
	draw.windowBox( frame, { title: frame.copy( "UIIT_PAG_MACROPOTION_TITLE" ), x: px, y: py, width, height } );
	draw.closeButton( frame, px + width - CLOSE_AT[0], py + CLOSE_AT[1], panelCloseId( PANEL ) );
	if ( expanded ) drawTabs( frame, draw, at );
	drawBackground( frame, at );
	drawHelp( frame, draw, at );
	if ( !companionTab ) drawCharacterTab( frame, draw, at );
	drawButtons( frame, draw, at );
	if ( companionTab ) drawCompanionTab( frame, draw, at );
	drawCombos( frame, draw, at.combos, state );
	draw.endWindow( frame, admission, OWNER );
}

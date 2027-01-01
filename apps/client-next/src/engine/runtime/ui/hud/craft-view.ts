/*
===========================================================================

craft-view.ts - the three craft windows as draw operations (#4575)

Port-only, later-native (v1.696), behind the server's SRO_CRAFTING. The later
client's own layouts: making_recipe_treeview (what is learned),
making_npc_ui4_treeview (what an NPC teaches) and making_item (the craft
window). Pure: the state is craft-hud.ts, the painting craft-windows.ts.

===========================================================================
*/
import type { CraftBatch, CraftRecipe } from "@/engine/contracts/crafting";
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import { remainingText } from "@/engine/foundation/gameplay/server-mission-buff";
import { imageFace } from "@/engine/foundation/assets/native-image-path";
import {
	CRAFT_EMPTY_SLOT,
	CRAFT_FEWER,
	CRAFT_FOLD,
	CRAFT_HIDE_KNOWN,
	CRAFT_LEARN,
	CRAFT_LESSON_PANEL,
	CRAFT_MAKE,
	CRAFT_MAKE_ALL,
	CRAFT_MORE,
	CRAFT_PANEL,
	CRAFT_RECIPES_PANEL,
	CRAFT_ROW,
	CRAFT_SCROLL,
	CRAFT_STOP,
	CRAFT_USE,
	type CraftListRow,
	type CraftPage,
	isCraftPage
} from "@/engine/foundation/ui/craft-list";
import { CRAFT_SLOTS, craftMaterialLines, type CraftPlacement } from "@/engine/foundation/ui/craft-staging";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";
import { type Color, GREY, type LayoutPainter, WHITE } from "./layout-painter";

const RED: Color = [ 1, 0.35, 0.35, 1 ];
const MS_PER_SECOND = 1000;
const ART = "interface/making/making_";
// The Cancel and Close buttons shut their window as its menu entry does.
const TOGGLE = "toggle-window:";

// A list: its area, and the row the layout authors for its tree.
const LIST_AREA = "7/123";
const LIST_TREE = "100";
const ROW_PITCH = 31;
const SCROLLBAR_WIDTH = 16;
// The arrows stand above and below the track.
const SCROLLBAR_ARROW = 16;
// A folder's row (making_recipe_title.2dt) and a recipe's below it
// (making_recipe.2dt), from the row's corner.
const FOLDER_HEIGHT = 28;
const FOLDER_TEXT: UiRect = [ 43, 6, 295, 21 ];
const FOLD_BUTTON: UiRect = [ 0, 0, 355, 29 ];
const RECIPE_BAR: UiRect = [ 34, 2, 320, 24 ];
const RECIPE_TEXT_LEFT = 22;
const RECIPE_NOTE_WIDTH = 74;
// The end pieces of a folder row and of a dividing bar.
const BAR_END = 20;

const LIST_BACKGROUND = [ "6", "7/115", "7/116", "7/122", "7/123" ] as const;
const HIDE_BOX = "7/391";
const HIDE_LABEL = "7/392";
const LEFT_BUTTON = "7/50";
const RIGHT_BUTTON = "7/51";
const TICKED = "interface/ifcommon/com_checkbutton_on.ddj";

const CRAFT_BACKGROUND = [ "1", "100/3", "100/451", "100/9", "100/7", "100/16", "100/5", "100/62", "100/66" ] as const;
const CRAFT_BULLETS = [ "100/18", "100/54", "100/56" ] as const;
const CRAFT_BARS = [ "100/10", "100/14", "100/15" ] as const;
const RESULT_NAME = "100/17";
const RESULT_ICON = "100/8";
const MATERIAL_LINES = [ "100/21", "100/22", "100/23", "100/24", "100/25", "100/26" ] as const;
const SLOT_FRAMES = [ "100/31", "100/32", "100/33", "100/34", "100/35", "100/36" ] as const;
const SLOT_ICONS = [ "100/41", "100/42", "100/43", "100/44", "100/45", "100/46" ] as const;
const LEVEL_VALUE = "100/58";
const TIME_VALUE = "100/59";
const GAUGE = "100/63";
const GAUGE_TEXT = "100/64";
const COUNT_EDIT = "100/71";

type Copy = ( key: string ) => string;

/*
================
CraftListView

Known holds the learned recipes' ids in a lesson window; level is the
character's. waitMs is how long a recipe cannot be crafted yet.
================
*/
export interface CraftListView {
	readonly rows: readonly CraftListRow[];
	readonly picked: number | null;
	readonly firstRow: number;
	readonly lesson: {
		readonly known: readonly number[];
		readonly level: number;
		readonly hideKnown: boolean;
	} | null;
	readonly waitMs: ( recipe: number ) => number;
	readonly copy: Copy;
}

/*
================
bar

Three pieces across a rect, the middle one repeated.
================
*/
function bar( at: LayoutPainter, name: string, [x, y, width, height]: UiRect ) {
	const piece = ( side: string ) => at.art( ART + name + side + ".ddj" );
	at.ops.push(
		{ kind: "image", path: piece( "_left" ), rect: [ x, y, BAR_END, height ] },
		{ kind: "tile", path: piece( "_mid" ), rect: [ x + BAR_END, y, width - 2 * BAR_END, height ] },
		{ kind: "image", path: piece( "_right" ), rect: [ x + width - BAR_END, y, BAR_END, height ] }
	);
}

/*
================
below

A rect authored from a row's corner.
================
*/
function below( [x, y]: UiRect, rect: UiRect ): UiRect {
	return [ x + rect[0], y + rect[1], rect[2], rect[3] ];
}

/*
================
folderRow
================
*/
function folderRow( at: LayoutPainter, row: UiRect, page: CraftPage, view: CraftListView ) {
	const title = view.copy( page.title );
	bar( at, "folderbar", [ row[0], row[1], row[2], FOLDER_HEIGHT ] );
	at.ops.push( {
		kind: "button",
		id: CRAFT_FOLD + page.page,
		label: title,
		rect: below( row, FOLD_BUTTON ),
		texture: at.art( ART + (page.folded ? "plus" : "minus") + "_button.ddj" ),
		color: WHITE,
		selected: false
	} );
	at.caption( title, below( row, FOLDER_TEXT ), WHITE, 0 );
}

/*
================
recipeNote

What a lesson window says beside a recipe: learned already, or the level it
asks for, red while the character is below it. A recipe that waits shows the
time left instead.
================
*/
function recipeNote( recipe: CraftRecipe, view: CraftListView ): readonly [string, Color] {
	const { lesson, copy } = view, waitMs = view.waitMs( recipe.id );
	if ( waitMs ) return [ remainingText( waitMs ), RED ];
	if ( lesson?.known.includes( recipe.id ) ) return [ copy( "UIIT_PORT_CRAFT_KNOWN" ), GREY ];
	const short = lesson !== null && lesson.level < recipe.level;
	return [ copy( "UIIT_STT_LEVEL" ) + " " + recipe.level, short ? RED : WHITE ];
}

/*
================
recipeRow
================
*/
function recipeRow( at: LayoutPainter, row: UiRect, recipe: CraftRecipe, view: CraftListView ) {
	const rect = below( row, RECIPE_BAR ), selected = recipe.id === view.picked;
	const art = at.art( ART + "selectbar_button.ddj" );
	const [note, color] = recipeNote( recipe, view );
	at.ops.push( {
		kind: "button",
		id: CRAFT_ROW + recipe.id,
		label: recipe.name,
		rect,
		texture: selected ? imageFace( art, "_press" ) : art,
		color: WHITE,
		selected,
		flat: selected
	} );
	const width = rect[2] - RECIPE_TEXT_LEFT - RECIPE_NOTE_WIDTH;
	at.caption( recipe.name, [ rect[0] + RECIPE_TEXT_LEFT, rect[1], width, rect[3] ], WHITE, 0 );
	at.caption( note, [ rect[0] + rect[2] - RECIPE_NOTE_WIDTH, rect[1], RECIPE_NOTE_WIDTH, rect[3] ], color, 2 );
}

/*
================
lessonControls
================
*/
function lessonControls( at: LayoutPainter, { lesson, copy }: CraftListView ) {
	if ( !lesson ) return;
	const box = at.node( HIDE_BOX ), text = copy( "UIIT_STT_ARCHEMY_HIDE" );
	at.ops.push( {
		kind: "button",
		id: CRAFT_HIDE_KNOWN,
		label: text,
		rect: at.at( box ),
		texture: at.art( lesson.hideKnown ? TICKED : box.texture ),
		color: WHITE,
		selected: lesson.hideKnown,
		flat: true
	} );
	at.label( HIDE_LABEL, text );
}

/*
================
craftListView

Returns where the list stands and how many rows it shows.
================
*/
export function craftListView( at: LayoutPainter, view: CraftListView ) {
	const { rows, firstRow, lesson, copy } = view;
	for ( const key of LIST_BACKGROUND ) at.picture( key );
	lessonControls( at, view );
	const area = at.at( at.node( LIST_AREA ) ), [left, top, width] = at.at( at.node( LIST_TREE ) );
	const page = Math.floor( (area[1] + area[3] - top) / ROW_PITCH );
	for ( const [index, row] of rows.slice( firstRow, firstRow + page ).entries() ) {
		const place: UiRect = [ left, top + index * ROW_PITCH, width, ROW_PITCH ];
		if ( isCraftPage( row ) ) folderRow( at, place, row, view );
		else recipeRow( at, place, row, view );
	}
	const panel = lesson ? CRAFT_LESSON_PANEL : CRAFT_RECIPES_PANEL;
	if ( lesson ) at.button( LEFT_BUTTON, CRAFT_LEARN, copy( "UIIT_CTL_MK_RC_LEARN" ), true );
	else at.button( LEFT_BUTTON, CRAFT_USE, copy( "UIIT_STT_MK" ), true );
	at.button( RIGHT_BUTTON, TOGGLE + panel, copy( "UIIS_CTL_CANCEL" ), true );
	if ( rows.length <= page ) return { rect: area, page };
	at.ops.push( {
		kind: "scrollbar",
		id: CRAFT_SCROLL,
		rect: [ left + width, area[1] + SCROLLBAR_ARROW, SCROLLBAR_WIDTH, area[3] - 2 * SCROLLBAR_ARROW ],
		total: rows.length,
		page,
		value: rows.length - page - firstRow
	} );
	return { rect: area, page };
}

/*
================
CraftWindowView

nowMs is the simulation clock the batch began on, waitMs how long the recipe
cannot be crafted yet.
================
*/
export interface CraftWindowView {
	readonly recipe: CraftRecipe | undefined;
	readonly placed: readonly CraftPlacement[];
	readonly inventory: readonly InventoryItem[];
	readonly level: number;
	readonly batch: CraftBatch | null;
	readonly nowMs: number;
	readonly waitMs: number;
	readonly iconPath: ( icon?: string ) => string | null;
	readonly copy: Copy;
}

/*
================
recipeTexts
================
*/
function recipeTexts( at: LayoutPainter, recipe: CraftRecipe, view: CraftWindowView ) {
	const { inventory, level, waitMs, iconPath, copy } = view, result = recipe.results[0];
	const icon = at.at( at.node( RESULT_ICON ) ), name = result?.name ?? recipe.name;
	at.label( RESULT_NAME, name, WHITE, 1 );
	const picture = iconPath( result?.icon );
	if ( picture ) at.ops.push( { kind: "image", path: picture, rect: icon } );
	at.ops.push( { kind: "hover", id: "craft-result", label: name, rect: icon } );
	for ( const [index, line] of craftMaterialLines( recipe, inventory, copy ).entries() ) {
		const key = MATERIAL_LINES[index];
		if ( key ) at.label( key, line.text, line.enough ? WHITE : RED );
	}
	at.label( LEVEL_VALUE, copy( "UIIT_STT_LEVEL" ) + " " + recipe.level, level < recipe.level ? RED : WHITE );
	const seconds = recipe.seconds + " " + copy( "PARAM_SECOND" );
	at.label( TIME_VALUE, waitMs ? remainingText( waitMs ) : seconds, waitMs ? RED : WHITE );
}

/*
================
gauge

How far the piece in hand is, and how many are finished.
================
*/
function gauge( at: LayoutPainter, recipe: CraftRecipe | undefined, { batch, nowMs }: CraftWindowView ) {
	if ( !batch || !recipe ) return;
	const [x, y, width, height] = at.at( at.node( GAUGE ) );
	const share = (nowMs - batch.pieceStartedAtMs) / (recipe.seconds * MS_PER_SECOND);
	const filled = Math.round( width * Math.min( 1, Math.max( 0, share ) ) );
	if ( filled ) {
		at.ops.push( { kind: "image", path: at.art( ART + "progress.ddj" ), rect: [ x, y, filled, height ] } );
	}
	at.label( GAUGE_TEXT, tooltipFormat( "( %d / %d )", batch.done, batch.count ), WHITE, 1 );
}

/*
================
emptySlots
================
*/
function emptySlots( at: LayoutPainter, placed: number, copy: Copy ) {
	for ( const [index, key] of SLOT_ICONS.slice( placed ).entries() ) {
		at.ops.push( {
			kind: "hover",
			id: CRAFT_EMPTY_SLOT + (placed + index),
			label: copy( "UIIT_STT_MK_MATERIAL_SLOT" ),
			rect: at.at( at.node( key ) )
		} );
	}
}

/*
================
craftWindowView

Returns the material slots' places and the count field's.
================
*/
export function craftWindowView( at: LayoutPainter, view: CraftWindowView ) {
	const { recipe, placed, batch, copy } = view, idle = !batch;
	for ( const key of [ ...CRAFT_BACKGROUND, ...CRAFT_BULLETS, ...SLOT_FRAMES ] ) at.picture( key );
	for ( const key of CRAFT_BARS ) bar( at, "cutbar", at.at( at.node( key ) ) );
	at.label( "100/19", copy( "UIIT_STT_MK_MATERIAL" ) );
	at.label( "100/55", copy( "UIIT_STT_MK_DEMAND" ) );
	at.label( "100/57", copy( "UIIT_STT_MK_WATING_TIME" ) );
	if ( recipe ) recipeTexts( at, recipe, view );
	gauge( at, recipe, view );
	emptySlots( at, placed.length, copy );
	at.button( "100/68", CRAFT_MAKE_ALL, copy( "UIIT_STT_MK_MAKE_ALL" ), idle );
	at.button( "100/67", CRAFT_MAKE, copy( "UIIT_STT_MK_MAKE" ), idle );
	at.button( "100/69", CRAFT_MORE, "", idle );
	at.button( "100/70", CRAFT_FEWER, "", idle );
	if ( batch ) at.button( "100/72", CRAFT_STOP, copy( "UIIS_CTL_CANCEL" ), true );
	else at.button( "100/72", TOGGLE + CRAFT_PANEL, copy( "UIIT_CTL_LETTER_WINDOWSCLOSE" ), true );
	return {
		slots: SLOT_ICONS.slice( 0, CRAFT_SLOTS ).map( key => at.at( at.node( key ) ) ),
		count: at.at( at.node( COUNT_EDIT ) )
	};
}

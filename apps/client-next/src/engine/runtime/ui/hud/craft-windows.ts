/*
===========================================================================

craft-windows.ts - draws the three craft windows (#4575)

Port-only, later-native (v1.696), behind the server's SRO_CRAFTING. One of
them stands at a time, inside the HUD's own window chrome; craft-view.ts lays
its shapes out and craft-hud.ts keeps its state.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import {
	CRAFT_COUNT,
	CRAFT_COUNT_LENGTH,
	CRAFT_LESSON_PANEL,
	CRAFT_PANEL,
	CRAFT_RECIPES_PANEL,
	CRAFT_SLOT,
	craftWaitMs
} from "@/engine/foundation/ui/craft-list";
import type { AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import { panelCloseId, type UiPanel } from "@/engine/foundation/ui/panels";
import type { ResLayout } from "@/engine/foundation/ui/res-layout";
import type { ScrolledOpsPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { createCraftHud } from "./craft-hud";
import { craftListView, craftWindowView } from "./craft-view";
import type { HudItemSlotContext, ItemCellPaint } from "./hud-view";
import { createLayoutPainter, type LayoutPainter, WHITE } from "./layout-painter";
import { titleWindowPictures } from "./title-window-view";

// The layouts' own size, for the frame that stands while one loads.
const WIDTH = 422;
const HEIGHT = 505;
// The close button's place, from the window's top right corner.
const CLOSE_RIGHT = 26;
const CLOSE_TOP = 10;
const LAYOUTS: Readonly<Record<string, string>> = {
	[CRAFT_RECIPES_PANEL]: "making_recipe_treeview",
	[CRAFT_LESSON_PANEL]: "making_npc_ui4_treeview",
	[CRAFT_PANEL]: "making_item"
};

export type CraftPaint = ScrolledOpsPaint & ItemCellPaint;

/*
================
CraftWindowsInput

layout gives a layout by its name, null while it loads. edit draws a text
field.
================
*/
export interface CraftWindowsInput {
	readonly panel: UiPanel | "";
	readonly hud: ReturnType<typeof createCraftHud>;
	readonly game: GameplayState | null | undefined;
	readonly nowMs: number;
	readonly layout: ( name: string ) => ResLayout | null;
	readonly itemSlots: HudItemSlotContext;
	readonly iconPath: ( icon?: string ) => string | null;
	readonly edit: (
		node: AuthoredControl,
		ox: number,
		oy: number,
		id: string,
		value: string,
		maxLength: number
	) => void;
}

/*
================
paint

Every shape of a window in order; returns the scrollbar thumb's travel.
================
*/
function paint( frame: UiAuthoredFrame, draw: CraftPaint, { ops }: LayoutPainter ): number | undefined {
	let travel: number | undefined;
	frame.paths.push( ...titleWindowPictures( ops ) );
	for ( const op of ops ) {
		if ( op.kind === "scrollbar" ) travel = draw.paintScrollbarOp( frame, op );
		else draw.paintWindowOp( frame, op );
	}
	return travel;
}

/*
================
countField

The count's text field, as the shared editor takes one.
================
*/
function countField( rect: UiRect ): AuthoredControl {
	return {
		name: "Craft count",
		id: 0,
		type: "CIFEdit",
		rect,
		client: rect,
		uv: [ 0, 0, 1, 1 ],
		texture: "",
		size: [ rect[2], rect[3] ],
		text: "",
		color: WHITE,
		fontIndex: 0,
		hAlign: 1,
		vAlign: 1
	};
}

/*
================
drawList
================
*/
function drawList( frame: UiAuthoredFrame, draw: CraftPaint, at: LayoutPainter, input: CraftWindowsInput ) {
	const { hud, game, nowMs } = input, state = hud.state( game ), craft = game?.craft;
	const list = craftListView( at, {
		...state,
		lesson: state.teacher && {
			known: craft?.learned ?? [],
			level: game?.progression?.level ?? 0,
			hideKnown: state.hideKnown
		},
		waitMs: recipe => craft ? craftWaitMs( craft, recipe, nowMs ) : 0,
		copy: frame.copy
	} );
	hud.noteDrawn( { ...list, travel: paint( frame, draw, at ) } );
}

/*
================
drawCraft

The placed stacks draw as bag items, with their count and tooltip.
================
*/
function drawCraft( frame: UiAuthoredFrame, draw: CraftPaint, at: LayoutPainter, input: CraftWindowsInput ) {
	const { hud, game, nowMs, itemSlots, iconPath, edit } = input, state = hud.state( game );
	const inventory = game?.inventory ?? [], batch = game?.craft?.batch ?? null;
	const { slots, count } = craftWindowView( at, {
		...state,
		inventory,
		level: game?.progression?.level ?? 0,
		batch,
		nowMs,
		waitMs: state.recipe && game?.craft ? craftWaitMs( game.craft, state.recipe.id, nowMs ) : 0,
		iconPath,
		copy: frame.copy
	} );
	paint( frame, draw, at );
	for ( const [index, { slot }] of state.placed.entries() ) {
		const item = inventory.find( row => row.slot === slot );
		draw.nativeItem( frame, itemSlots, { id: CRAFT_SLOT + slot, item, r: slots[index]!, disabled: !!batch } );
	}
	hud.noteDrawn( null );
	edit( countField( count ), 0, 0, CRAFT_COUNT, state.count, CRAFT_COUNT_LENGTH );
}

/*
================
windowTitle

An NPC's window carries the NPC's name.
================
*/
function windowTitle( frame: UiAuthoredFrame, { panel, hud, game }: CraftWindowsInput ): string {
	const npc = panel === CRAFT_LESSON_PANEL ? hud.state( game ).teacher?.name : undefined;
	return npc || frame.copy( "UIIT_STT_MK" );
}

/*
================
drawCraftWindows
================
*/
export function drawCraftWindows( frame: UiAuthoredFrame, draw: CraftPaint, input: CraftWindowsInput ) {
	const { panel } = input, name = LAYOUTS[panel];
	if ( !panel || !name || !input.game?.craft ) return;
	const layout = input.layout( name ), mark = draw.beginWindow( frame );
	const initial: UiRect = [
		Math.max( 0, (frame.w - WIDTH) / 4 ),
		Math.max( 0, (frame.h - HEIGHT) / 3 ),
		WIDTH,
		HEIGHT
	];
	const [x, y] = draw.windowOrigin( frame, { name: "CraftWindow", initial } );
	draw.windowBox( frame, { title: windowTitle( frame, input ), x, y, width: WIDTH, height: HEIGHT } );
	draw.closeButton( frame, x + WIDTH - CLOSE_RIGHT, y + CLOSE_TOP, panelCloseId( panel ) );
	if ( layout ) {
		const measure = ( value: string, font: number ) => frame.text.run( value, 0, font ).width;
		const at = createLayoutPainter( layout, [ x, y ], measure );
		if ( panel === CRAFT_PANEL ) drawCraft( frame, draw, at, input );
		else drawList( frame, draw, at, input );
	}
	draw.endWindow( frame, mark, "craft-window" );
}

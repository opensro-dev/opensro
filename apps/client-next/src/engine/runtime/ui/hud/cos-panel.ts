/*
===========================================================================

cos-panel.ts - draws the companions' status icons and command bar

CIFCOSManager: one CIFCOSStatus icon per owned companion (6AA290 bind,
6A9C50 gauges, the selected one outlined) and the CIFCOSCommand panel of the
selected companion, anchored to the under bar (6A34F0). On a touch screen
the icons wrap into rows under the target window and the commands follow
them. cos-hud.ts keeps the selection and the toggle; ui.ts takes the clicks.

===========================================================================
*/
import type { CosRecord, PetTraining } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { EntityState } from "@/engine/contracts/world";
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import {
	COS_STATUS_OUTLINE_MARGIN,
	cosClass,
	cosCommandButtons,
	type CosCommandContext,
	cosCommandEnabled,
	cosCommandIcon,
	cosCommandLabel,
	cosCommandLayout,
	type CosReference,
	cosStatusChrome,
	cosStatusDesktopTop,
	cosStatusRatios,
	cosStatusRect
} from "@/engine/foundation/ui/cos-command";
import { petReference } from "@/engine/foundation/ui/pet-training";
import { shieldGauge, shieldGaugeFill } from "@/engine/foundation/ui/shield-gauge";
import type { UiAuthoredFrame } from "../frame/frame-contract";

const ANIMAL_ART = "Media/interface/animal/";
const HP_ART = nativeImage( ANIMAL_ART + "am_hp.ddj" );
const SATIETY_ART = nativeImage( ANIMAL_ART + "am_hgp.ddj" );
const BOARD_ART = nativeImage( ANIMAL_ART + "am_ctrl_tab.ddj" );
const TOGGLE_ID = "cos-command-toggle";
// The icon and the gauges inside a status frame.
const ICON_X = 6;
const ICON_Y = 7;
const ICON_SIZE = 32;
const GAUGE_X = 4;
const HP_Y = 47;
const SATIETY_Y = 56;
// The touch layout's margin and its icons' columns and rows.
const TOUCH_MARGIN = 15;
const TOUCH_PITCH = 60;
const TOUCH_ROW_HEIGHT = 90;

/*
================
CosPanelPaint
================
*/
export interface CosPanelPaint {
	image( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; color?: UiQuad["color"]; uv?: UiRect; } ): void;
}

/*
================
CosPanelView

One frame of the panel. bar is the under bar's corner, top the lowest edge
of what a touch screen shows above the icons, or null on a desktop, and now
the simulation's time.
================
*/
export interface CosPanelView {
	readonly records: readonly CosRecord[];
	readonly references: ReadonlyMap<number, CosReference>;
	readonly training: PetTraining | null | undefined;
	readonly entities: readonly EntityState[];
	readonly now: number;
	readonly selected: number;
	readonly open: boolean;
	readonly context: CosCommandContext;
	readonly bar: readonly [number, number];
	readonly touchTop: number | null;
	readonly iconPath: ( icon: string | undefined ) => string | null;
}

interface Panel {
	readonly frame: UiAuthoredFrame;
	readonly draw: CosPanelPaint;
	readonly view: CosPanelView;
}

type Layout = ReturnType<typeof cosCommandLayout>;

/*
================
statusRect
================
*/
function statusRect( { frame, view }: Panel, index: number, cls: number ): UiRect {
	const native = cosStatusRect( frame.w, index, cls, cosStatusDesktopTop() );
	if ( view.touchTop === null ) return native;
	const columns = Math.max( 1, Math.floor( (frame.w - TOUCH_MARGIN * 2) / TOUCH_PITCH ) );
	return [
		TOUCH_MARGIN + index % columns * TOUCH_PITCH,
		view.touchTop + TOUCH_MARGIN + Math.floor( index / columns ) * TOUCH_ROW_HEIGHT,
		native[2],
		native[3]
	];
}

/*
================
drawGauge

One bar, cut to its share. Returns the whole bar's place once its picture is
known.
================
*/
function drawGauge( { frame, draw }: Panel, path: string, [x, y]: readonly [number, number], ratio: number ) {
	const size = frame.resources.size( path );
	frame.paths.push( path );
	if ( !size ) return null;
	draw.image( frame, { r: [ x, y, size[0] * ratio, size[1] ], path, uv: [ 0, 0, ratio, 1 ] } );
	return [ x, y, size[0], size[1] ] as const;
}

/*
================
drawGauges

Health with what a shield still takes behind it, and an attack pet's
satiety. Health needs the companion's reference for its maximum.
================
*/
function drawGauges( panel: Panel, record: CosRecord, reference: CosReference | undefined, [x, y]: UiRect ) {
	const { frame, view } = panel, chrome = cosStatusChrome( cosClass( record.band )! );
	const ratios = cosStatusRatios( record, reference );
	if ( chrome.showHp && ratios.hp !== null ) {
		const entity = view.entities.find( row => row.gid === record.gid );
		const { health, start, shield } = shieldGauge( entity, ratios.hp, view.now );
		const bar = drawGauge( panel, HP_ART, [ x + GAUGE_X, y + HP_Y ], health );
		if ( bar && shield > 0 ) {
			const rest: UiRect = [ bar[0] + bar[2] * start, bar[1], bar[2] * shield, bar[3] ];
			frame.quads.push( ...shieldGaugeFill( rest, frame.full ) );
		}
	}
	if ( chrome.showHgp && ratios.hgp !== null ) {
		drawGauge( panel, SATIETY_ART, [ x + GAUGE_X, y + SATIETY_Y ], ratios.hgp );
	}
}

/*
================
companionReference

The server's pool, whatever the display row (#1548): it publishes training
and spirit only while the expansion is on.
================
*/
function companionReference( { references, training, entities, now }: CosPanelView, record: CosRecord ) {
	return petReference(
		references.get( record.refObjId ),
		training?.gid === record.gid ? training : undefined,
		entities.find( row => row.gid === record.gid )?.petResolve,
		now,
		record.level
	);
}

/*
================
drawStatus

One companion's icon. CIFCOSStatus's slot carries message 0x27 to the window
it is released over; only a store reads it (5B6CA0).
================
*/
function drawStatus( panel: Panel, record: CosRecord, r: UiRect ) {
	const { frame, draw, view } = panel, [x, y] = r, chrome = cosStatusChrome( cosClass( record.band )! );
	const reference = companionReference( view, record ), icon = view.iconPath( reference?.icon );
	const label = record.name || frame.copy( "UIIT_STT_COSNEWUI_TITLE" );
	if ( record.gid === view.selected ) {
		const [width, height] = chrome.outlineSize, margin = COS_STATUS_OUTLINE_MARGIN;
		draw.image( frame, { r: [ x - margin, y - margin, width, height ], path: chrome.outline } );
	}
	draw.image( frame, { r, path: chrome.frame } );
	if ( icon ) draw.image( frame, { r: [ x + ICON_X, y + ICON_Y, ICON_SIZE, ICON_SIZE ], path: icon } );
	drawGauges( panel, record, reference, r );
	frame.blocks.push( r );
	frame.controls.push( {
		id: "cos-status:" + record.gid,
		label,
		helpText: label,
		rect: r,
		kind: "button",
		rightActivate: true,
		draggable: true
	} );
}

/*
================
commandLayout

The bar's place for count commands: at the under bar, or on a touch screen
beside the icons, and below them where the row has no room.
================
*/
function commandLayout( { frame, view }: Panel, count: number, icons: readonly UiRect[] ): Layout {
	const [barX, barY] = view.bar, native = cosCommandLayout( barX, barY, count );
	if ( view.touchTop === null ) return native;
	const [firstX, firstY] = native.rows[0]!.at;
	const left = TOUCH_MARGIN + icons.length * TOUCH_PITCH;
	const beside = left + native.toggle[0] - firstX + TOUCH_PITCH <= frame.w;
	const below = Math.max( view.touchTop, ...icons.map( r => r[1] + r[3] ) );
	return cosCommandLayout(
		barX + (beside ? left : TOUCH_MARGIN) - firstX,
		barY + (beside ? view.touchTop : below) + TOUCH_MARGIN - firstY,
		count
	);
}

/*
================
drawCommand

Dragging a command onto the hotbar binds kind 0x25 with this command id
(quickSlotDrag); the press dispatches it through executeCosCommand.
================
*/
function drawCommand( { frame, draw, view }: Panel, command: number, row: Layout["rows"][number] ) {
	const size = frame.resources.size( row.frame ), label = frame.copy( cosCommandLabel( command, view.context ) );
	frame.paths.push( row.frame );
	if ( size ) draw.image( frame, { r: [ row.at[0], row.at[1], size[0], size[1] ], path: row.frame } );
	draw.image( frame, { r: row.slot, path: cosCommandIcon( command, view.context ) } );
	frame.blocks.push( row.slot );
	frame.controls.push( {
		id: "cos-command:" + command,
		label,
		helpText: label,
		rect: row.slot,
		kind: "button",
		rightActivate: true,
		draggable: true,
		disabled: !cosCommandEnabled( command, view.context )
	} );
}

/*
================
drawToggle

The control's rect comes from the base art and every state is requested up
front: switching to a not-yet-loaded focus image must not drop the control
under the cursor (it flickered).
================
*/
function drawToggle( { frame, draw, view }: Panel, [x, y]: Layout["toggle"] ) {
	const { resources, hover, pressed } = frame,
		art = ANIMAL_ART + (view.open ? "am_ctrl_close" : "am_ctrl_open") + ".ddj";
	const rest = nativeImage( art ),
		focus = nativeImageState( art, "_focus" ),
		press = nativeImageState( art, "_press" );
	const held = pressed === TOGGLE_ID ? press : focus, wanted = hover === TOGGLE_ID ? held : rest;
	const size = resources.size( rest );
	frame.paths.push( rest, focus, press );
	if ( !size ) return;
	const r: UiRect = [ x, y, size[0], size[1] ];
	draw.image( frame, { r, path: resources.has( wanted ) ? wanted : rest } );
	frame.blocks.push( r );
	frame.controls.push( { id: TOGGLE_ID, label: "", rect: r, kind: "button" } );
}

/*
================
drawCommands
================
*/
function drawCommands( panel: Panel, commands: readonly number[], layout: Layout ) {
	const { frame, draw, view } = panel, size = frame.resources.size( BOARD_ART );
	if ( view.open ) {
		for ( const [index, command] of commands.entries() ) drawCommand( panel, command, layout.rows[index]! );
	}
	frame.paths.push( BOARD_ART );
	if ( size ) draw.image( frame, { r: [ layout.board[0], layout.board[1], size[0], size[1] ], path: BOARD_ART } );
	drawToggle( panel, layout.toggle );
}

/*
================
drawCosPanel

A record whose band has no class has no icon.
================
*/
export function drawCosPanel( frame: UiAuthoredFrame, draw: CosPanelPaint, view: CosPanelView ) {
	const panel = { frame, draw, view }, icons: UiRect[] = [], { record } = view.context;
	for ( const row of view.records ) {
		const cls = cosClass( row.band );
		if ( cls === null ) continue;
		const r = statusRect( panel, icons.length, cls );
		drawStatus( panel, row, r );
		icons.push( r );
	}
	const commands = record ? cosCommandButtons( cosClass( record.band )! ) : [];
	if ( commands.length ) drawCommands( panel, commands, commandLayout( panel, commands.length, icons ) );
}

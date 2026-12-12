/*
===========================================================================

right-column-gauges.ts - the gauges under the minimap, drawn

The right column's gauge slots (right-column-layout.ts), one under the
other through serverEventLayout:

1. the v1.696 client's Christmas gauge (CNIFServerEvent, 0x34F2;
   server-event-hud.ts owns its state), or its snow icon while it is
   closed (port-only, the serverEventReopen row);
2. the port-only Server Mission gauge (server-mission-hud.ts owns its
   state; owner F44-F47): the same native frame (winter_count_*), the
   globe (the later dungeon map's teleport sign, map_world_icontel) in
   the snow's slot and the cross. It stands directly under a present Christmas gauge, else in
   the first slot. While the player hides it, its restore icon
   (v1.150's quest-info scroll, qstinfoic_3) stands with the guide icons
   instead.

This file lays them out and owns nothing.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { GameplayState } from "@/engine/contracts/gameplay";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import {
	type ServerMissionGauge,
	type ServerMissionPhase,
	serverMissionTooltip
} from "@/engine/foundation/ui/server-mission";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";
import {
	gaugeRatio,
	gaugeText,
	SERVER_EVENT_ART,
	SERVER_EVENT_TEXT_COLOR,
	serverEventLayout
} from "./server-event-hud";
import {
	SERVER_MISSION_CLOSE_ID,
	SERVER_MISSION_GAUGE_ID,
	SERVER_MISSION_GLOBE_ID,
	SERVER_MISSION_RESTORE_ID
} from "./server-mission-hud";

type ServerEventGauge = NonNullable<GameplayState["serverEventGauge"]>;

const CLOSE_FACES = [ "close", "close_focus", "close_press" ] as const;
// The globe (owner 2026-12-12, after the in-game test): the v1.188/v1.696
// dungeon map's teleport sign, 24x24, filling the snow's slot. One face.
const GLOBE_ART = "Media/interface/worldmap/dungeon/map_world_icontel.ddj";
// The restore icon (owner 2026-12-12): v1.150's quest-info scroll, 40x40,
// filling the guide slot (the alarm manager's icon size). One face.
const RESTORE_ART = "Media/icon/etc/qstinfoic_3.ddj";
const SERVER_MISSION_GUIDE_SIZE = 40;
// The guide column's first slot, as every guide icon asks it (ui.ts's
// academy guide): 46 px from the right edge, 249 px down. The column
// moves it to the next free slot.
const GUIDE_RIGHT = 46;
const GUIDE_TOP = 249;
const CENTRED = { hAlign: 1, vAlign: 1 } as const;
// The bar's colours where the native green gage art does not serve
// (owner F45): the gage is 4 rows, two light over a dark one and a mid
// one (winter_count_gage: 32,255,134 / 0,160,105 / 0,169,136), so each
// colour keeps that shading.
const BAR_ROWS: Readonly<Record<Exclude<ServerMissionPhase, "mission">, readonly UiQuad["color"][]>> = {
	preparation: [ [ 1, 0.7, 0.2, 1 ], [ 1, 0.7, 0.2, 1 ], [ 0.78, 0.42, 0, 1 ], [ 0.86, 0.5, 0.06, 1 ] ],
	event: [ [ 0.38, 0.7, 1, 1 ], [ 0.38, 0.7, 1, 1 ], [ 0.1, 0.38, 0.8, 1 ], [ 0.16, 0.46, 0.86, 1 ] ],
	cooldown: [ [ 0.78, 0.78, 0.78, 1 ], [ 0.78, 0.78, 0.78, 1 ], [ 0.46, 0.46, 0.46, 1 ], [ 0.54, 0.54, 0.54, 1 ] ]
};

/*
================
RightColumnGauges

What the column shows this frame: the minimap's rect and the extended
bar's (the layout's anchors), the Christmas gauge or its closed icon,
the Server Mission line (null while hidden or empty) and whether its
restore icon stands, which takes its rect from the guide column
(guide: the column's slot for a named icon, from its first place).
================
*/
export interface RightColumnGauges {
	readonly draw: Pick<ReturnType<typeof createHudDraw>, "image" | "rect">;
	readonly minimap: UiRect | undefined;
	readonly bar: UiRect | null;
	readonly christmas: ServerEventGauge | null;
	readonly christmasIcon: boolean;
	readonly mission: ServerMissionGauge | null;
	readonly restore: boolean;
	guide( name: string, initial: UiRect ): UiRect;
	copy( key: string ): string;
}

/*
================
drawRightColumnGauges
================
*/
export function drawRightColumnGauges( frame: UiAuthoredFrame, column: RightColumnGauges ) {
	const christmasSlot = drawChristmas( frame, column );
	if ( column.mission ) drawMission( frame, column, column.mission, christmasSlot ? 1 : 0 );
	else if ( column.restore ) drawRestore( frame, column );
}

/*
================
button

A three-state button image: pressed and hovered, hovered, or idle.
================
*/
function button( frame: UiAuthoredFrame, column: RightColumnGauges, r: UiRect, id: string, faces: readonly string[] ) {
	const wanted = faces[frame.pressed === id && frame.hover === id ? 2 : frame.hover === id ? 1 : 0]!;
	frame.paths.push( ...faces );
	column.draw.image( frame, r, frame.resources.has( wanted ) ? wanted : faces[0]! );
}

/*
================
drawChristmas

The v1.696 Christmas gauge, or its closed snow icon; true when either
stands in the first slot.
================
*/
function drawChristmas( frame: UiAuthoredFrame, column: RightColumnGauges ): boolean {
	const gauge = column.christmas;
	if ( gauge ) {
		const frameArt = nativeImage( SERVER_EVENT_ART + "wind.ddj" );
		frame.paths.push( frameArt );
		if ( !frame.resources.has( frameArt ) ) return true;
		const at = serverEventLayout( frame.w, column.minimap, column.bar );
		column.draw.image( frame, at.frame, frameArt );
		column.draw.image( frame, at.snow, nativeImage( SERVER_EVENT_ART + "snow.ddj" ) );
		drawGage( frame, column, at.gauge, gaugeRatio( gauge.count, gauge.goal ) );
		frame.quads.push(
			...frame.text.quads(
				gaugeText( gauge.count, gauge.goal ),
				at.text,
				frame.full,
				SERVER_EVENT_TEXT_COLOR,
				CENTRED
			)
		);
		button(
			frame,
			column,
			at.close,
			"server-event-close",
			CLOSE_FACES.map( f => nativeImage( SERVER_EVENT_ART + f + ".ddj" ) )
		);
		frame.blocks.push( at.frame );
		frame.controls.push( { id: "server-event-close", label: "", rect: at.close, kind: "button" } );
		return true;
	}
	if ( !column.christmasIcon ) return false;
	const snowArt = nativeImage( SERVER_EVENT_ART + "snow.ddj" );
	frame.paths.push( snowArt );
	if ( !frame.resources.has( snowArt ) ) return true;
	// The slot's right end, in line with the column's icons (owner 2026-12-12).
	const snow = serverEventLayout( frame.w, column.minimap, column.bar ).closed;
	column.draw.image( frame, snow, snowArt );
	frame.blocks.push( snow );
	frame.controls.push( { id: "server-event-open", label: "Server Mission", kind: "button", rect: snow } );
	return true;
}

/*
================
drawGage

The native green gage filled to ratio (the art's left part, not
stretched).
================
*/
function drawGage( frame: UiAuthoredFrame, column: RightColumnGauges, at: UiRect, ratio: number ) {
	const fill = Math.min( 1, Math.max( 0, ratio ) );
	if ( fill <= 0 ) return;
	const r: UiRect = [ at[0], at[1], at[2] * fill, at[3] ];
	column.draw.image( frame, r, nativeImage( SERVER_EVENT_ART + "gage.ddj" ), frame.white, [ 0, 0, fill, 1 ] );
}

/*
================
drawBar

The Server Mission bar: the native gage while a mission runs, else the
phase's colour in the gage's shading.
================
*/
function drawBar( frame: UiAuthoredFrame, column: RightColumnGauges, at: UiRect, gauge: ServerMissionGauge ) {
	if ( gauge.phase === "mission" ) {
		drawGage( frame, column, at, gauge.ratio );
		return;
	}
	const rows = BAR_ROWS[gauge.phase], width = at[2] * gauge.ratio, step = at[3] / rows.length;
	if ( width <= 0 ) return;
	rows.forEach( ( color, i ) => column.draw.rect( frame, [ at[0], at[1] + i * step, width, step ], color ) );
}

/*
================
drawMission

The Server Mission gauge in slot: the frame, the globe, the bar, the
text and the cross, with the tooltips (owner F47 for the gauge's).
================
*/
function drawMission( frame: UiAuthoredFrame, column: RightColumnGauges, gauge: ServerMissionGauge, slot: number ) {
	const frameArt = nativeImage( SERVER_EVENT_ART + "wind.ddj" );
	frame.paths.push( frameArt );
	if ( !frame.resources.has( frameArt ) ) return;
	const at = serverEventLayout( frame.w, column.minimap, column.bar, slot );
	column.draw.image( frame, at.frame, frameArt );
	column.draw.image( frame, at.snow, nativeImage( GLOBE_ART ) );
	drawBar( frame, column, at.gauge, gauge );
	frame.quads.push( ...frame.text.quads( gauge.text, at.text, frame.full, SERVER_EVENT_TEXT_COLOR, CENTRED ) );
	button(
		frame,
		column,
		at.close,
		SERVER_MISSION_CLOSE_ID,
		CLOSE_FACES.map( f => nativeImage( SERVER_EVENT_ART + f + ".ddj" ) )
	);
	frame.blocks.push( at.frame, at.snow );
	const body: UiRect = [ at.gauge[0], at.frame[1], at.close[0] - at.gauge[0], at.frame[3] ];
	frame.controls.push(
		{
			id: SERVER_MISSION_GLOBE_ID,
			label: "",
			rect: at.snow,
			kind: "button",
			helpText: column.copy( "UIIT_PORT_SERVER_MISSION_GLOBE" )
		},
		{
			id: SERVER_MISSION_CLOSE_ID,
			label: "",
			rect: at.close,
			kind: "button",
			helpText: column.copy( "UIIT_PORT_SERVER_MISSION_CLOSE" )
		},
		{
			id: SERVER_MISSION_GAUGE_ID,
			label: "",
			rect: body,
			kind: "region",
			helpText: serverMissionTooltip( gauge, column.copy )
		}
	);
}

/*
================
drawRestore

The hidden gauge's restore icon, in the guide column's next slot.
================
*/
function drawRestore( frame: UiAuthoredFrame, column: RightColumnGauges ) {
	const initial: UiRect = [
		Math.max( 0, frame.w - GUIDE_RIGHT ),
		GUIDE_TOP,
		SERVER_MISSION_GUIDE_SIZE,
		SERVER_MISSION_GUIDE_SIZE
	];
	const r = column.guide( "server-mission", initial );
	column.draw.image( frame, r, nativeImage( RESTORE_ART ) );
	frame.blocks.push( r );
	frame.controls.push( {
		id: SERVER_MISSION_RESTORE_ID,
		label: "",
		rect: r,
		kind: "button",
		helpText: column.copy( "UIIT_PORT_SERVER_MISSION_RESTORE" )
	} );
}

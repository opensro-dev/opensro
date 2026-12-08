/*
===========================================================================

buff-board-hud.ts - draw the player buff board

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import { buffBoard, buffTimerRoot } from "@/engine/foundation/ui/buff-board";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { petStackQuads } from "@/engine/foundation/ui/pet-skill-icons";
import { admittanceOverlay } from "@/engine/foundation/ui/buff-viewer";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudView } from "./hud-view";
import { ACTIVATION_NONE } from "./hud-view";
import type { HudActivation } from "./hud-view";
import type { createHudDraw } from "./hud-draw";

// Native buff slot dimensions.
const SLOT_SIZE = 20;
// Slot and outline extents, including the one-pixel border.
const READY_BORDER_SIZE = 22;
// Ready-slot border green component.
const READY_GREEN = 0.78;
// Ready-slot border blue component.
const READY_BLUE = 0.2;
// 6E7B40: departure sprite cell width.
const DEPARTURE_WIDTH = 50;
// 6E7B40: departure sprite cell height.
const DEPARTURE_HEIGHT = 52;
// 6E7B40: departure sprite sheet width.
const DEPARTURE_SHEET_WIDTH = 512;
// 6E7B40: departure sprite sheet height.
const DEPARTURE_SHEET_HEIGHT = 64;
// Departure cell horizontal inset.
const DEPARTURE_OFFSET_X = 15;
// Departure cell vertical inset.
const DEPARTURE_OFFSET_Y = 16;
// 6E7FA0: the timer gauge height.
const TIMER_HEIGHT = 4;

/*
================
BuffIcon
================
*/
type BuffIcon = ReturnType<typeof buffBoard>[number];

/*
================
BuffBoardHudDeps
================
*/
export interface BuffBoardHudDeps {
	draw: ReturnType<typeof createHudDraw>;
	resources: UiAuthoredFrame["resources"];
	hudCopy: ( key: string ) => string;
}

/*
================
createBuffBoardHud
================
*/
export function createBuffBoardHud( deps: BuffBoardHudDeps ) {
	const { rect } = deps.draw;
	const { resources, hudCopy } = deps;

	/*
	================
	drawDeparture
	================
	*/
	function drawDeparture( drawFrame: UiAuthoredFrame, icon: BuffIcon, r: UiRect ) {
		const sprite = nativeImage( "Media/icon/buf_effect.ddj" ),
			frame = icon.departure!.frame;
		drawFrame.paths.push( sprite );
		const color = [ 1, 1, 1, icon.departure!.alpha ] as const;
		if ( resources.has( icon.path! ) ) rect( drawFrame, r, color, icon.path! );
		// 6E7B40: 50x52 cell from a 512x64 sheet, centered on the 20px slot.
		if ( resources.has( sprite ) ) {
			rect(
				drawFrame,
				[ r[0] - DEPARTURE_OFFSET_X, r[1] - DEPARTURE_OFFSET_Y, DEPARTURE_WIDTH, DEPARTURE_HEIGHT ],
				color,
				sprite,
				[
					frame * DEPARTURE_WIDTH / DEPARTURE_SHEET_WIDTH,
					0,
					DEPARTURE_WIDTH / DEPARTURE_SHEET_WIDTH,
					DEPARTURE_HEIGHT / DEPARTURE_SHEET_HEIGHT
				]
			);
		}
		drawFrame.blocks.push( r );
	}

	/*
	================
	drawReady
	================
	*/
	function drawReady( drawFrame: UiAuthoredFrame, r: UiRect ) {
		const gold = [ 1, READY_GREEN, READY_BLUE, 1 ] as const;
		for (
			const edge of [
				[ r[0] - 1, r[1] - 1, READY_BORDER_SIZE, 1 ],
				[ r[0] - 1, r[1] + SLOT_SIZE, READY_BORDER_SIZE, 1 ],
				[ r[0] - 1, r[1], 1, SLOT_SIZE ],
				[ r[0] + SLOT_SIZE, r[1], 1, SLOT_SIZE ]
			] as UiRect[]
		) rect( drawFrame, edge, gold );
	}

	/*
	================
	drawTimer
	================
	*/
	function drawTimer( drawFrame: UiAuthoredFrame, icon: BuffIcon, r: UiRect ) {
		if ( icon.fraction === null ) return;
		const { paths, white } = drawFrame;
		const bg = nativeImage( buffTimerRoot + "s_stateodd_time.ddj" ), two = icon.secondary !== undefined;
		const first = nativeImage(
			buffTimerRoot + (two ? "s_stateodd_time02_gauge.ddj" : "s_stateodd_time_gauge.ddj")
		);
		const gauge: UiRect = [ r[0], r[1] + SLOT_SIZE, SLOT_SIZE, TIMER_HEIGHT ];
		paths.push( bg, first );
		if ( resources.has( bg ) ) rect( drawFrame, gauge, white, bg );
		if ( resources.has( first ) && icon.fraction > 0 ) {
			rect( drawFrame, [ gauge[0], gauge[1], SLOT_SIZE * icon.fraction, TIMER_HEIGHT ], white, first, [
				0,
				0,
				icon.fraction,
				1
			] );
		}
		if ( two && icon.secondary !== null && icon.secondary !== undefined ) {
			const second = nativeImage( buffTimerRoot + "s_stateodd_time_gauge.ddj" );
			paths.push( second );
			if ( resources.has( second ) && icon.secondary > 0 ) {
				rect( drawFrame, [ gauge[0], gauge[1], SLOT_SIZE * icon.secondary, TIMER_HEIGHT ], white, second, [
					0,
					0,
					icon.secondary,
					1
				] );
			}
		}
	}

	/*
	================
	drawBadges
	================
	*/
	function drawBadges( drawFrame: UiAuthoredFrame, stack: number, r: UiRect ) {
		const badges = petStackQuads( stack, r, drawFrame.full );
		for ( const quad of badges ) if ( quad.texture ) drawFrame.paths.push( quad.texture );
		drawFrame.quads.push( ...badges );
	}

	/*
	================
	drawSuppression
	================
	*/
	function drawSuppression( drawFrame: UiAuthoredFrame, r: UiRect ) {
		for ( const layer of admittanceOverlay() ) {
			drawFrame.paths.push( layer );
			if ( resources.has( layer ) ) rect( drawFrame, r, drawFrame.white, layer );
		}
	}

	/*
	================
	drawIcon
	================
	*/
	function drawIcon( drawFrame: UiAuthoredFrame, icon: BuffIcon, origin: UiRect ) {
		if ( !icon.path ) return;
		const { paths, blocks, controls, white } = drawFrame;
		const r: UiRect = [ origin[0] + icon.x, origin[1] + icon.y, SLOT_SIZE, SLOT_SIZE ];
		paths.push( icon.path );
		if ( icon.departure ) {
			drawDeparture( drawFrame, icon, r );
			return;
		}
		if ( resources.has( icon.path ) ) rect( drawFrame, r, white, icon.path, icon.uv );
		if ( icon.ready ) drawReady( drawFrame, r );
		if ( icon.stack !== undefined ) drawBadges( drawFrame, icon.stack, r );
		if ( icon.suppressed ) drawSuppression( drawFrame, r );
		controls.push( {
			id: icon.id,
			label: icon.label,
			helpText: icon.helpText,
			helpSource: icon.helpSource,
			// A package slot is clicked open (6E2840, the board's
			// vtable +0x70 left-button handler), as is the saved
			// Academy buff's pass slot; the rest only hover.
			kind: icon.id.startsWith( "count-job:" ) || icon.passBuff ? "button" : "region",
			rightActivate: !!icon.cancel,
			rect: r
		} );
		blocks.push( r );
		// 6E7FA0 @0x6E7FE3 builds every gauge from one rect, {0, slot height, slot
		// width, 4}, so the kind-3 slot's two controls overlay rather than stack:
		// id 2 (+0x388) carries s_stateodd_time02_gauge and the primary window,
		// id 3 (+0x38C) carries s_stateodd_time_gauge and the second window, and
		// only the first control receives the s_stateodd_time backing.
		drawTimer( drawFrame, icon, r );
	}

	/*
	================
	draw
	================
	*/
	function draw( drawFrame: UiAuthoredFrame, view: HudView, showWarlockDotIcons: boolean ) {
		const { hudData, game, boardSuppressed, simulationTimeMs } = view;
		if ( !hudData || !game || !hudData.root.GDR_MAGICSTATEBOARD ) return;
		const origin = authoredRect( hudData.root.GDR_MAGICSTATEBOARD, 0, 0 );
		if ( game.buffSlots?.length ) drawFrame.paths.push( nativeImage( "Media/icon/buf_effect.ddj" ) );
		const ownerPet = game.cosRecords?.some( pet => pet.gid === game.petTraining?.gid && pet.hp > 0 ) ?
			game.petTraining :
			undefined;
		for (
			const icon of buffBoard(
				game,
				simulationTimeMs,
				boardSuppressed,
				ownerPet,
				true,
				hudCopy,
				showWarlockDotIcons
			)
		) {
			drawIcon( drawFrame, icon, origin );
		}
	}
	/*
	================
	activate
	================
	*/
	function activate( _id: string ): HudActivation {
		return ACTIVATION_NONE;
	}
	return { draw, activate };
}

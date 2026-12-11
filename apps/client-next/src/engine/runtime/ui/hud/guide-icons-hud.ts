/*
===========================================================================

guide-icons-hud.ts - the letter alarm and the guide icons

The LetterAlarmGuide's light with its one-shot view report, the event
guide indicator at the frame's right edge, and the port-only macro guide
under the minimap. The ack state is this module's own; every per-frame
value rides the HUD view, and the letter send and the server-event slot
owner come once as deps.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { SessionCommand } from "@/engine/contracts/session";
import { MACRO_GUIDE_ICON_PATH, macroGuideIconRect } from "./sro-macro-hud";
import { guideRect, guideTop, iconRow, rowBottom } from "./right-column-layout";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";
import type { InterfaceSkin } from "./interface-skin";
import type { HudView } from "./hud-view";
import { ACTIVATION_NONE } from "./hud-view";
import type { HudActivation } from "./hud-view";

// Port-only, not native (v1.696 interface, #5118): CAlramGuideMgrWnd 0x681050 / 0x80ac6e.
const STACK_RIGHT = 48, STACK_TOP = 180, STACK_STEP_X = 42, STACK_STEP_Y = 44, STACK_COLUMNS = 4;
// Guild tab displaying the mailbox.
const MAILBOX_GUILD_TAB = 5;
// Guide icon distance from the right edge.
const GUIDE_RIGHT_INSET = 46;
// Letter and event guide icon size.
const GUIDE_ICON_SIZE = 40;
// Event guide vertical position.
const EVENT_GUIDE_Y = 179;
// Rectangle tuple components.
const RECT_Y = 1, RECT_WIDTH = 2, RECT_HEIGHT = 3;

/*
================
GuideIconsHudDeps
================
*/
export interface GuideIconsHudDeps {
	draw: ReturnType<typeof createHudDraw>;
	skin: InterfaceSkin;
	ROOT: string;
	sendGameplay: ( command: Extract<SessionCommand, { kind: "gameplay"; }>["command"] ) => void;
	experimental: { state(): { saved: { sroMacro: boolean; }; }; };
	serverEventLayout: ( width: number, minimap?: UiRect ) => { snow: UiRect; };
}

/*
================
GuideColumn

The HUD's right column this frame (right-column-layout.ts): the bottom
of the gauge slot and icon row, and the extended bar as drawn. ui.ts
names it on the desktop v1.150 layout only.
================
*/
export interface GuideColumn {
	readonly above: number;
	readonly bar: UiRect | null;
}

/*
================
createGuideIconsHud
================
*/
export function createGuideIconsHud( deps: GuideIconsHudDeps ) {
	const { authoredImage, image, rect } = deps.draw;
	const { ROOT, sendGameplay, experimental, serverEventLayout } = deps;
	// The LetterAlarmGuide's view report goes out once per lighting, when
	// the mailbox window comes on screen (69D400 with 0).
	let letterAlarmAcked = false;
	const arrivals: { key: string; seen: number; }[] = [];
	let frameNumber = 0, frameWidth = 0;
	// The guide icons placed in the right column so far this frame.
	let columnGuides = 0;

	/*
	================
	beginFrame

	Port-only, not native (v1.696 interface, #5118): retain last frame's arrivals in insertion order.
	================
	*/
	function beginFrame( width: number ) {
		frameWidth = width;
		frameNumber++;
		columnGuides = 0;
		if ( !deps.skin.v1696() ) {
			arrivals.length = 0;
			return;
		}
	}

	/*
	================
	endFrame

	Remove unseen arrivals after drawing so the next layout closes any gaps.
	================
	*/
	function endFrame(): boolean {
		let removed = false;
		for ( let i = arrivals.length - 1; i >= 0; i-- ) {
			if ( arrivals[i]!.seen >= frameNumber ) continue;
			arrivals.splice( i, 1 );
			removed = true;
		}
		return removed;
	}

	/*
	================
	slot
	================
	*/
	function slot( key: string, nativeRect: UiRect, _view: HudView ): UiRect {
		if ( !deps.skin.v1696() ) return nativeRect;
		let index = -1;
		for ( let i = 0; i < arrivals.length; i++ ) {
			if ( arrivals[i]!.key !== key ) continue;
			index = i;
			break;
		}
		if ( index < 0 ) {
			index = arrivals.length;
			arrivals.push( { key, seen: frameNumber } );
		}
		arrivals[index]!.seen = frameNumber;
		return [
			frameWidth - STACK_RIGHT - (index % STACK_COLUMNS) * STACK_STEP_X,
			STACK_TOP + Math.floor( index / STACK_COLUMNS ) * STACK_STEP_Y,
			GUIDE_ICON_SIZE,
			GUIDE_ICON_SIZE
		];
	}

	/*
	================
	resetLetterAlarm
	================
	*/
	function resetLetterAlarm() {
		letterAlarmAcked = false;
	}

	/*
	================
	drawLetterAlarm
	================
	*/
	function drawLetterAlarm( drawFrame: UiAuthoredFrame, view: HudView ) {
		const { game, panel, guildTab, hudData } = view;
		const { w, h } = drawFrame;
		// The LetterAlarmGuide (ginterface child 55, 69D400): an
		// arrival the player has not seen lights the authored 40x40
		// letteralarm icon at the frame's bottom right, clear of the
		// underbar; the mailbox view itself puts the light out, so
		// an arrival that lands while it is viewed never lights.
		const letterAlarm = game?.letters?.alarm ?? false,
			mailboxViewed = panel === "Guild" && guildTab === MAILBOX_GUILD_TAB;
		if ( letterAlarm && mailboxViewed && !letterAlarmAcked ) {
			letterAlarmAcked = true;
			sendGameplay( { kind: "letter-view" } );
		} else if ( !letterAlarm ) {
			letterAlarmAcked = false;
		}
		if ( letterAlarm && !mailboxViewed && hudData?.root.GDR_LETTER_ALARM_GUIDE ) {
			if ( !deps.skin.v1696() ) {
				authoredImage(
					drawFrame,
					hudData.root.GDR_LETTER_ALARM_GUIDE,
					w - GUIDE_RIGHT_INSET,
					h - GUIDE_ICON_SIZE
				);
				return;
			}
			const placed = slot( "letter", [
				w - GUIDE_RIGHT_INSET,
				h - GUIDE_ICON_SIZE,
				GUIDE_ICON_SIZE,
				GUIDE_ICON_SIZE
			], view );
			authoredImage( drawFrame, hudData.root.GDR_LETTER_ALARM_GUIDE, placed[0], placed[1] );
		}
	}

	/*
	================
	drawEventGuide
	================
	*/
	function drawEventGuide( drawFrame: UiAuthoredFrame, view: HudView ) {
		const { worldVisible, options, guidePending, panel } = view;
		const { w, controls, blocks } = drawFrame;
		// The beginner bubble (ui.ts) anchors on this icon, under either skin.
		view.guideIconRect = null;
		if ( worldVisible && options.eventGuide && guidePending && panel !== "Game Guide" ) {
			const path = nativeImage( ROOT + "icon/etc/eventguide_1.ddj" ),
				r = columnGuide( "event", [
					Math.max( 0, w - GUIDE_RIGHT_INSET ),
					EVENT_GUIDE_Y,
					GUIDE_ICON_SIZE,
					GUIDE_ICON_SIZE
				], view );
			image( drawFrame, r, path );
			controls.push( { id: "guide-indicator", label: "Open Event Guide", kind: "button", rect: r } );
			blocks.push( r );
			view.guideIconRect = r;
		}
	}

	/*
	================
	drawMacroGuide
	================
	*/
	function drawMacroGuide( drawFrame: UiAuthoredFrame, view: HudView ) {
		const { controls, white } = drawFrame;
		// Port-only (#3907): CIFMacroSystemGuide under the minimap
		// (0xab8fe0 loads mecro_0; 0xab9080 opens CNIFMacroMenuWnd).
		const nativeRect = iconRowRects( drawFrame, view, view.hudCorner )[0];
		if ( !nativeRect ) return;
		const macroIconRect = slot( "macro", nativeRect, view );
		rect( drawFrame, macroIconRect, white, MACRO_GUIDE_ICON_PATH );
		controls.push( {
			id: "sro-macro-icon",
			label: "SRO Macro",
			kind: "button",
			rect: macroIconRect
		} );
	}

	/*
	================
	macroIconSize

	The macro icon's size while it shows: in the world, with the
	Experimental row on and the macro's settings in, once its art is
	here.
	================
	*/
	function macroIconSize( drawFrame: UiAuthoredFrame, view: HudView ): readonly [number, number] | undefined {
		const { worldVisible, game } = view;
		if ( !worldVisible || !experimental.state().saved.sroMacro || !game?.sroMacro ) return undefined;
		const { paths, resources } = drawFrame;
		paths.push( MACRO_GUIDE_ICON_PATH );
		return resources.size( MACRO_GUIDE_ICON_PATH ) ?? undefined;
	}

	/*
	================
	iconRowRects

	The right column's icon row (right-column-layout.ts): the macro icon
	first. Without the minimap's rect the macro icon keeps its native spot.
	================
	*/
	function iconRowRects( drawFrame: UiAuthoredFrame, view: HudView, minimap: UiRect | undefined ) {
		const macro = macroIconSize( drawFrame, view );
		if ( !minimap ) return [ macro && macroGuideIconRect( drawFrame.w, macro ) ];
		return iconRow( drawFrame.w, gaugeSlotBottom( drawFrame.w, minimap ), [ macro ] );
	}

	/*
	================
	gaugeSlotBottom

	The Server Mission gauge's slot under the minimap, reserved whether the
	gauge shows or not, so nothing jumps when a mission starts (owner,
	2026-11-28).
	================
	*/
	function gaugeSlotBottom( width: number, minimap: UiRect ): number {
		const snow = serverEventLayout( width, minimap ).snow;
		return snow[RECT_Y] + snow[RECT_HEIGHT];
	}

	/*
	================
	columnAbove

	The bottom of the gauge slot and the icon row under the minimap: the
	extended bar's default spot and the guide icons start under it.
	Undefined while the icon row is empty: with no port-only icon in the
	column the bar keeps its native spot (0x69e330: width - bar - 0x1a,
	y 0xb5) and the guides theirs. Undefined too without a minimap and
	on the v1.696 skin, whose icons stack by slot().
	================
	*/
	function columnAbove( drawFrame: UiAuthoredFrame, view: HudView, minimap: UiRect | undefined ): number | undefined {
		if ( !minimap || deps.skin.v1696() ) return undefined;
		const row = iconRowRects( drawFrame, view, minimap );
		if ( !row.some( rect => rect ) ) return undefined;
		return rowBottom( gaugeSlotBottom( drawFrame.w, minimap ), row );
	}

	/*
	================
	columnGuide

	A guide icon's rect: the next slot of the right column, one under the
	other in draw order, when ui.ts names the column; else the native rect
	(slot() stacks them on the v1.696 skin).
	================
	*/
	function columnGuide( key: string, nativeRect: UiRect, view: HudView ): UiRect {
		const column = view.guideColumn;
		if ( deps.skin.v1696() || !column ) return slot( key, nativeRect, view );
		const size = nativeRect[RECT_WIDTH];
		const top = guideTop( frameWidth, column.above, column.bar, size );
		return guideRect( frameWidth, top, columnGuides++, size );
	}
	/*
	================
	activate
	================
	*/
	function activate( _id: string ): HudActivation {
		return ACTIVATION_NONE;
	}
	return {
		beginFrame,
		endFrame,
		slot,
		columnGuide,
		columnAbove,
		drawLetterAlarm,
		drawEventGuide,
		drawMacroGuide,
		resetLetterAlarm,
		activate
	};
}

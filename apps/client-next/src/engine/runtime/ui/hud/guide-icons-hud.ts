/*
===========================================================================

guide-icons-hud.ts - the letter alarm and the guide icons

The LetterAlarmGuide's light with its one-shot view report, the event
guide indicator at the frame's right edge, and the port-only macro guide
under the minimap. The ack state is this module's own; every per-frame
value rides the HUD view, and the letter send and the server-event slot
owner come once as deps.

It also keeps what the right column drew (placed this frame, shown the
frame before): the quest tracker draws before the guides do, so it steps
below the column as the last frame drew it (occupied), which is the same
column every frame the members stay up.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { SessionCommand } from "@/engine/contracts/session";
import { MACRO_GUIDE_ICON_PATH, macroGuideIconRect } from "./sro-macro-hud";
import {
	COLUMN_GAP,
	type GuideColumn,
	guideRowStart,
	iconRow,
	nextRowRight,
	rowBottom,
	rowSlot,
	stackTop,
	trackerBottom
} from "./right-column-layout";
import { nativeImage, pngImage } from "@/engine/foundation/assets/native-image-path";
import { cornerCountQuads } from "@/engine/foundation/ui/item-count";
import { pvpCountPulseAlpha, pvpLobbyQueued } from "@/engine/foundation/gameplay/pvp-duel";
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
// Port-only, custom (SRO_PVP_QUEUE): the duel queue's icon, the macro
// icon's frame with crossed swords (scripts/build/shared/art/guide/
// pvp_duel.png). The build publishes the port's guide art as PNG beside
// gd_control.png (cifResources.mjs PORT_GUIDE_IMAGES), so it is read as
// PNG like gd_control (guide-catalog.ts); the native container path
// asked for a file no build lays and the icon never drew.
const DUEL_ICON_PATH = pngImage( "Media/interface/guide/pvp_duel.ddj" );
// Its control id; a click toggles the queue window (ui.ts).
export const PVP_DUEL_ICON_ID = "pvp-duel-icon";
// The gap between the macro and duel icons without the column's row.
const DUEL_ICON_GAP = 4;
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
	experimental: { state(): { saved: { sroMacro: boolean; pvpQueue: boolean; }; }; };
	serverEventLayout: ( width: number, minimap?: UiRect, bar?: UiRect | null, slot?: number ) => { snow: UiRect; };
	// Whether the Christmas gauge, or its closed icon, stands this frame.
	christmasGauge: () => boolean;
	// The gauge slots standing under the minimap this frame (port-only,
	// owner F44: server-mission-hud.ts columnSlots); null keeps the
	// Christmas slot reserved, the rule while no Server Mission UI runs.
	gaugeSlots: ( christmas: boolean ) => number | null;
	// The quest tracker's height in the column this frame, 0 while no
	// quest is tracked or the player moved it (hud/quest-list.ts
	// columnHeight): the bar's default spot hangs under it.
	trackerHeight: () => number;
}

/*
================
sameRects
================
*/
function sameRects( a: readonly UiRect[], b: readonly UiRect[] ): boolean {
	if ( a.length !== b.length ) return false;
	return a.every( ( rect, i ) => rect.every( ( value, k ) => value === b[i]![k] ) );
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
	// The right column's guide row this frame: its band's top (NaN until
	// the first guide places the row) and the next guide's right edge.
	let guideRowTop = NaN, guideRowRight = 0;
	// Every icon the column placed this frame, and the last frame's whole
	// list (occupied); a new list each frame, never refilled in place.
	let placed: UiRect[] = [], shown: readonly UiRect[] = [];

	/*
	================
	beginFrame

	Port-only, not native (v1.696 interface, #5118): retain last frame's arrivals in insertion order.
	================
	*/
	function beginFrame( width: number ) {
		frameWidth = width;
		frameNumber++;
		guideRowTop = NaN;
		shown = placed;
		placed = [];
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
		// A column that moved redraws once more, so the tracker placed
		// from the last frame's column (occupied) catches up.
		return removed || !sameRects( placed, shown );
	}

	/*
	================
	slot
	================
	*/
	function slot( key: string, nativeRect: UiRect, view: HudView ): UiRect {
		if ( !deps.skin.v1696() ) return place( nativeRect );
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
		const start = view.guideColumn ? view.guideColumn.above + COLUMN_GAP : STACK_TOP;
		const top = stackTop( start, stackBand( start ), view.guideColumn?.bar ?? null );
		return place( [
			frameWidth - STACK_RIGHT - (index % STACK_COLUMNS) * STACK_STEP_X,
			top + Math.floor( index / STACK_COLUMNS ) * STACK_STEP_Y,
			GUIDE_ICON_SIZE,
			GUIDE_ICON_SIZE
		] );
	}

	/*
	================
	stackBand

	The v1.696 stack's first row at top: STACK_COLUMNS icons leftwards
	from the right edge.
	================
	*/
	function stackBand( top: number ): UiRect {
		const left = frameWidth - STACK_RIGHT - (STACK_COLUMNS - 1) * STACK_STEP_X;
		return [ left, top, frameWidth - STACK_RIGHT + GUIDE_ICON_SIZE - left, GUIDE_ICON_SIZE ];
	}

	/*
	================
	place

	Records an icon the column draws this frame and hands it back.
	================
	*/
	function place( rect: UiRect ): UiRect {
		placed.push( rect );
		return rect;
	}

	/*
	================
	occupied

	What the right column holds for a member placed before the icons draw
	(the quest tracker): the icons the last frame placed, and the extended
	bar as this frame drew it.
	================
	*/
	function occupied( bar: UiRect | null ): readonly UiRect[] {
		return bar ? [ ...shown, bar ] : shown;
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
		const row = iconRowRects( drawFrame, view, view.hudCorner );
		// The v1.696 skin stacks the duel icon with the others (slot()).
		drawDuelIcon( drawFrame, view, row[1] && slot( "duel", row[1], view ) );
		const nativeRect = row[0];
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
	drawDuelIcon

	Port-only, custom (SRO_PVP_QUEUE): the crossed swords left of the
	macro icon on the column's row; a click toggles the queue window.
	While anyone in the division queues, the count of queued players
	breathes in the icon's bottom-right corner, and the hover help names
	each mode's count and the matches running (the lobby word,
	pvp-duel.ts).
	================
	*/
	function drawDuelIcon( drawFrame: UiAuthoredFrame, view: HudView, r: UiRect | undefined ) {
		if ( !r ) return;
		rect( drawFrame, r, drawFrame.white, DUEL_ICON_PATH );
		const lobby = view.game?.pvpDuel?.lobby, queued = pvpLobbyQueued( lobby );
		const helpText = lobby ?
			`PvP Queue
1v1: ${lobby.queued[0]} queuing
2v2: ${lobby.queued[1]} queuing
${lobby.matches} matches running` :
			undefined;
		drawFrame.controls.push( { id: PVP_DUEL_ICON_ID, label: "PvP Queue", helpText, kind: "button", rect: r } );
		if ( queued <= 0 ) return;
		for ( const q of cornerCountQuads( queued, r, drawFrame.full, pvpCountPulseAlpha( view.now ) ) ) {
			image( drawFrame, q.rect, q.texture!, q.color );
		}
	}

	/*
	================
	duelIconSize

	The duel icon's size while it shows: in the world, with the
	Experimental row on, on a shard whose entry names the queue
	(SRO_PVP_QUEUE), once the art is here.
	================
	*/
	function duelIconSize( drawFrame: UiAuthoredFrame, view: HudView ): readonly [number, number] | undefined {
		if ( !view.worldVisible || !experimental.state().saved.pvpQueue || !view.game?.pvpQueue ) return undefined;
		const { paths, resources } = drawFrame;
		paths.push( DUEL_ICON_PATH );
		return resources.size( DUEL_ICON_PATH ) ?? undefined;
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
	first, the duel icon left of it. Without the minimap's rect the macro
	icon keeps its native spot and the duel icon stands left of that.
	================
	*/
	function iconRowRects( drawFrame: UiAuthoredFrame, view: HudView, minimap: UiRect | undefined ) {
		const macro = macroIconSize( drawFrame, view ), duel = duelIconSize( drawFrame, view );
		if ( minimap ) return iconRow( drawFrame.w, gaugeSlotBottom( drawFrame.w, minimap ), [ macro, duel ] );
		const macroRect = macro && macroGuideIconRect( drawFrame.w, macro );
		return [ macroRect, duel && besideRect( drawFrame.w, macroRect, duel ) ];
	}

	/*
	================
	besideRect

	Without a minimap: the duel icon left of the macro icon, or where the
	macro icon would stand when it is off.
	================
	*/
	function besideRect( width: number, macroRect: UiRect | undefined, size: readonly [number, number] ): UiRect {
		const anchor = macroRect ?? macroGuideIconRect( width, size );
		if ( !macroRect ) return anchor;
		return [ anchor[0] - size[0] - DUEL_ICON_GAP, anchor[1], size[0], size[1] ];
	}

	/*
	================
	gaugeSlotBottom

	The bottom of the gauge slots under the minimap. Without the Server
	Mission UI the Christmas gauge's slot is reserved whether the gauge
	shows or not, so nothing jumps when a mission starts (owner,
	2026-11-28). With it, only the gauges present take a slot and none
	is left empty (owner F44, superseding that reservation): the members
	below move when a gauge comes or goes.
	================
	*/
	function gaugeSlotBottom( width: number, minimap: UiRect ): number {
		const slots = deps.gaugeSlots( deps.christmasGauge() ) ?? 1;
		return slots === 0 ? minimap[RECT_Y] + minimap[RECT_HEIGHT] : slotsBottom( width, minimap, slots );
	}

	/*
	================
	slotsBottom

	The bottom of the last of slots gauges stacked under the minimap.
	================
	*/
	function slotsBottom( width: number, minimap: UiRect, slots: number ): number {
		const snow = serverEventLayout( width, minimap, undefined, slots - 1 ).snow;
		return snow[RECT_Y] + snow[RECT_HEIGHT];
	}

	/*
	================
	standingGaugesBottom

	The bottom of the gauges drawn under the minimap this frame, null
	while none stands. The v1.696 skin's bar and icon stack keep their own
	spots until a gauge stands there, so it reserves no empty slot.
	================
	*/
	function standingGaugesBottom( width: number, minimap: UiRect ): number | null {
		const christmas = deps.christmasGauge();
		const slots = deps.gaugeSlots( christmas ) ?? Number( christmas );
		return slots === 0 ? null : slotsBottom( width, minimap, slots );
	}

	/*
	================
	columnAbove

	Where the extended bar's default spot hangs from: the bottom of the
	quest tracker standing under the gauge slot and the icon row, or of
	the row while no quest is tracked. Undefined while the icon row is
	empty: with no port-only icon in the column the bar keeps its native
	spot (0x69e330: width - bar - 0x1a, y 0xb5) and the guides theirs. Undefined too without a minimap and
	on the v1.696 skin, whose icons stack by slot(), while no gauge stands.
	With one, that skin's bar hangs from the gauges' bottom.
	================
	*/
	function columnAbove( drawFrame: UiAuthoredFrame, view: HudView, minimap: UiRect | undefined ): number | undefined {
		if ( !minimap ) return undefined;
		if ( deps.skin.v1696() ) return standingGaugesBottom( drawFrame.w, minimap ) ?? undefined;
		const row = iconRowRects( drawFrame, view, minimap );
		if ( !row.some( rect => rect ) ) return undefined;
		return trackerBottom( rowBottom( gaugeSlotBottom( drawFrame.w, minimap ), row ), deps.trackerHeight() );
	}

	/*
	================
	guideColumn

	The right column the guides join this frame, named on every desktop
	layout with a minimap: the bottom of the gauge slot, the icon row's
	icons and the extended bar as drawn. The v1.696 stack starts a gap
	under above: under the gauges, or on its own line without one. Undefined without a minimap (the
	compact layout), where the guides keep their native spots.
	================
	*/
	function guideColumn(
		drawFrame: UiAuthoredFrame,
		view: HudView,
		minimap: UiRect | undefined,
		bar: UiRect | null
	): GuideColumn | undefined {
		if ( !minimap ) return undefined;
		const above = deps.skin.v1696() ?
			standingGaugesBottom( drawFrame.w, minimap ) ?? STACK_TOP - COLUMN_GAP :
			gaugeSlotBottom( drawFrame.w, minimap );
		return { above, row: iconRowRects( drawFrame, view, minimap ), bar };
	}

	/*
	================
	columnGuide

	A guide icon's rect: the next slot of the right column's row, right
	to left in draw order, when ui.ts names the column - beside the macro
	and duel icons, or a row of their own without them (guideRowStart);
	else the native rect (slot() stacks them on the v1.696 skin).
	================
	*/
	function columnGuide( key: string, nativeRect: UiRect, view: HudView ): UiRect {
		const column = view.guideColumn;
		if ( deps.skin.v1696() || !column ) return slot( key, nativeRect, view );
		const size = [ nativeRect[RECT_WIDTH], nativeRect[RECT_HEIGHT] ] as const;
		if ( Number.isNaN( guideRowTop ) ) [guideRowRight, guideRowTop] = guideRowStart( frameWidth, column, size[0] );
		const rect = rowSlot( guideRowRight, guideRowTop, size );
		guideRowRight = nextRowRight( rect );
		return place( rect );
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
		guideColumn,
		occupied,
		drawLetterAlarm,
		drawEventGuide,
		drawMacroGuide,
		resetLetterAlarm,
		activate
	};
}

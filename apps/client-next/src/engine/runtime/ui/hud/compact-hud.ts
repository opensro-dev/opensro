/*
===========================================================================

compact-hud.ts - the touch HUD for small browser screens

Port-only, not native. The owner approved automatic adaptation when the
desktop's 800-pixel underbar or 600-pixel canvas no longer fits. Secondary
panels start collapsed without changing saved desktop preferences.

The compact layout is the touch layout: it exists to give a finger 40-pixel
targets and one overlay at a time. A fine pointer never gets it - a small
desktop window keeps the native HUD, with the underbar scaled to the window
by the UI runtime - because swapping the familiar bar for bigger controls
there only traded information for space.

===========================================================================
*/
import type { UiRect, UiControl } from "@/engine/contracts/ui";
import { closedPanel } from "@/engine/foundation/ui/panels";
import { DESKTOP_HEIGHT, DESKTOP_WIDTH } from "@/engine/foundation/ui/layout";

// The authored underbar that spans the original's smallest screen mode
// (DESKTOP_WIDTH in foundation/ui/layout.ts, re-exported here for the
// HUD's callers): below that mode the native HUD degrades (it is scaled
// in ui.ts) and the touch layout below takes over for a coarse pointer.
export { DESKTOP_HEIGHT, DESKTOP_WIDTH };
export const UNDERBAR_WIDTH = 800;
export const UNDERBAR_HEIGHT = 52;
const SLOT_COUNT = 11;
const SLOT_PITCH = 44;
const EXP_HEIGHT = 20;
const TOOL_HEIGHT = 40;
const TOOL_COUNT = 11;
const MARGIN = 4;
const CLOSE_TOUCH_SIZE = 40;
const CHAT_HEADER_SPACE = 100;
const CHAT_STRIP_FRAME = 62;
const CHAT_STRIP_ROW = 56;
const CHAT_STRIP_INPUT = 20;
const PARTY_CHAT_GAP = 4;
// The party board's authored top (GDR_QUICKPARTYBOARD in ginterface), and
// the height of one of its rows: the least the chat leaves it.
const PARTY_BOARD_TOP = 137;
const PARTY_ROOM = 56;
// The target window's close button starts this far right of the screen's
// centre, and the tool row ends this far left of the minimap (platform.ts).
const TARGET_CLOSE_LEFT = 78;
const TOOLS_MAP_GAP = 6;

/*
================
partyChatRows

Port-only: how many chat rows a desktop window shorter than the original's
smallest shows beside a party. Below that height the board and the chat
share the left side, and the chat's full size left the board a pixel or
two. The chat gives up rows, down to one, until the board has room. The
player's own chat size is not changed: it returns with the room.
================
*/
function partyChatRows( barTop: number, requested: number ) {
	const spare = barTop - PARTY_CHAT_GAP - CHAT_STRIP_FRAME - PARTY_BOARD_TOP - PARTY_ROOM;
	return Math.min( requested, Math.max( 1, Math.floor( spare / CHAT_STRIP_ROW ) ) );
}

/*
================
chatReservation

The chat frame, log and input sit between the party board and the scaled
underbar. besideParty: a party board shares a short desktop window.
chatRows is what the chat may show of the requested rows.
================
*/
export function chatReservation(
	compact: { top: number; overlay: string; chatCapacity: number; } | null,
	barTop: number,
	requested: number,
	besideParty: boolean
) {
	const chatRows = compact ?
		Math.min( requested, compact.chatCapacity ) :
		besideParty ?
		partyChatRows( barTop, requested ) :
		requested;
	const height = chatRows > 0 ? CHAT_STRIP_FRAME + chatRows * CHAT_STRIP_ROW : CHAT_STRIP_INPUT;
	const chatStrip = compact && compact.overlay !== "chat" ? 0 : height;
	return { chatRows, chatStrip, partyFloor: (compact?.top ?? barTop) - chatStrip - PARTY_CHAT_GAP };
}

/*
================
hudToolsPlace

Where the page's own tool row (Features, FPS, Record, Report) stands: the
touch layout's telemetry strip, or beside the minimap. Port-only: a desktop
window narrower than the original's smallest has no room between the target
window and the minimap, so there the row steps below the target window
instead of covering its close button. In a window so narrow that the button
is right of the row already, the row stays. targetBottom is 0 without a
target.
================
*/
export function hudToolsPlace(
	compact: object | null,
	width: number,
	minimap: UiRect | undefined,
	telemetryTop: number,
	targetBottom: number
): { hudCorner: UiRect | undefined; hudToolsTop: number | undefined; } {
	if ( compact ) return { hudCorner: [ width, telemetryTop, 0, 0 ], hudToolsTop: undefined };
	const below = !!minimap && width < DESKTOP_WIDTH && targetBottom > 0 &&
		width / 2 + TARGET_CLOSE_LEFT < minimap[0] - TOOLS_MAP_GAP;
	return { hudCorner: minimap, hudToolsTop: below ? targetBottom : undefined };
}

/** Both chat and transient notices need the exact same upper edge of the chat tabs. */
function compactChatCapacity( top: number ) {
	return Math.max( 1, Math.floor( (top - CHAT_HEADER_SPACE - CHAT_STRIP_FRAME) / CHAT_STRIP_ROW ) );
}

/*
================
compactHudLayout

The pointer class is an explicit argument, never a default: a caller with
no pointer class has not decided which layout a small viewport gets, and
a silent touch default is how a small desktop window lost its native HUD.
================
*/
export function compactHudLayout( width: number, height: number, touch: boolean ) {
	if ( !touch ) return null;
	if ( width >= DESKTOP_WIDTH && height >= DESKTOP_HEIGHT ) return null;
	const capacity = Math.max( 1, Math.floor( (width - MARGIN * 2) / SLOT_PITCH ) );
	const rows = Math.ceil( SLOT_COUNT / capacity ), columns = Math.ceil( SLOT_COUNT / rows );
	const expHeight = height >= 240 ? EXP_HEIGHT : 0;
	const bottom = rows * SLOT_PITCH + expHeight + TOOL_HEIGHT + MARGIN * 2;
	const left = Math.floor( (width - columns * SLOT_PITCH) / 2 ), top = Math.max( 0, height - bottom );
	const slots: UiRect[] = Array.from( { length: SLOT_COUNT }, ( _, index ) => [
		left + index % columns * SLOT_PITCH,
		top + MARGIN + Math.floor( index / columns ) * SLOT_PITCH,
		SLOT_PITCH,
		SLOT_PITCH
	] );
	const expWidth = width >= 412 ? 406 : width >= 260 ? 256 : 200;
	const exp: UiRect | null = expHeight > 0 ?
		[
			Math.max( 0, Math.floor( (width - expWidth) / 2 ) ),
			top + MARGIN + rows * SLOT_PITCH,
			Math.min( width, expWidth ),
			expHeight
		] :
		null;
	const toolWidth = Math.max( 0, Math.min( 48, Math.floor( (width - MARGIN * 2) / TOOL_COUNT ) ) );
	const tools: UiRect[] = Array.from( { length: TOOL_COUNT }, ( _, index ) => [
		Math.floor( (width - toolWidth * TOOL_COUNT) / 2 ) + index * toolWidth,
		height - TOOL_HEIGHT - MARGIN,
		toolWidth,
		TOOL_HEIGHT
	] );
	return {
		slots,
		exp,
		tools,
		bottom,
		top,
		chatCapacity: compactChatCapacity( top ),
		bounds: [ 0, 0, width, top ] as UiRect
	};
}

/*
================
createCompactHud

One secondary overlay at a time keeps narrow screens usable. Rotation
retains the open overlay; returning from desktop starts collapsed again.
================
*/
export function createCompactHud() {
	let active = false, overlay = "";
	return {
		/*
		================
		layout
		================
		*/
		layout( width: number, height: number, touch: boolean ) {
			const layout = compactHudLayout( width, height, touch );
			if ( !!layout !== active ) overlay = "";
			active = !!layout;
			return layout ? { ...layout, overlay } : null;
		},
		/*
		================
		open
		================
		*/
		open( next: string ) {
			if ( active ) overlay = next;
		},
		/*
		================
		toggle
		================
		*/
		toggle( next: string ) {
			overlay = overlay === next ? "" : next;
		},
		/*
		================
		reset
		================
		*/
		reset() {
			active = false;
			overlay = "";
		}
	};
}

/*
================
compactWindowDrag

Only moving the window is suppressed. Panning its contents (map-pan) stays
enabled, including between town markers. Gameplay carries and shortcut
binding drags use the published hit rectangles and must remain enabled. The
extended bar is no window position: its handle moves a saved quickslot
preference, so it stays draggable on compact.
================
*/
export function compactWindowDrag( control: UiControl ): boolean {
	if ( control.id === "ext-drag" ) return false;
	return control.id.endsWith( "-drag" ) || control.id.startsWith( "window-drag:" );
}

/*
================
compactCloseControl

Fitting large artwork must not make its only exit too small to touch.
The close artwork stays native; its hit area grows into the title bar.
================
*/
export function compactCloseControl( control: UiControl, screen: UiRect ): UiControl {
	if ( closedPanel( control.id ) === undefined && !control.id.endsWith( "-close" ) ) return control;
	const [x, y, width, height] = control.rect;
	const touchWidth = Math.min( screen[2], Math.max( width, CLOSE_TOUCH_SIZE ) );
	const touchHeight = Math.min( screen[3], Math.max( height, CLOSE_TOUCH_SIZE ) );
	return {
		...control,
		rect: [
			Math.max( screen[0], Math.min( x + width / 2 - touchWidth / 2, screen[0] + screen[2] - touchWidth ) ),
			Math.max( screen[1], Math.min( y + height / 2 - touchHeight / 2, screen[1] + screen[3] - touchHeight ) ),
			touchWidth,
			touchHeight
		]
	};
}

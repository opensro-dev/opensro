/*
===========================================================================

quest-tracker-frame.ts - the quest tracker's header: fold it, move it

Port-only, not native (the owner's ask, 2026-12-12: "quest tracker should
be collapsible, and dragabble"). The v1.150 and v1.696 trackers
(CNIFMiniQuestWnd, questminilist.2dt) have no title bar: the slots stand
under the minimap and only each quest folds its own objective lines. This
owner adds one header row over the slots, drawn from the tracker's own
art: the slot plate (qst_list_background), the quest list's fold button
(qst_list_close_button while open, qst_list_open_button while folded) at
the slot button's inset, and the quest list's caption with the count.

  - The button folds the whole tracker to its header and opens it again.
  - A drag on the header moves the tracker. A moved tracker keeps the
    player's spot, held so its header stays on the screen, and leaves the
    right column: the extended bar's default spot no longer hangs under
    it (quest-list.ts columnHeight). The compact layout keeps windows
    where they are (compact-hud.ts compactWindowDrag), so there the
    header only folds.

  - A switch in the quest list window turns the whole tracker on and
    off; it starts off (the owner, 2026-12-12: "I should be able to
    disable the Quest list HUD that is draggable (Same as in (M) show
    uniques) and default is off"). v1.696's window (questlist.2dt,
    CNIFQuestSlot 304) has only each quest's own track box, so the
    switch stands in the band between the window's caption and its
    list, in the map's checkbox faces.

All three last for the session; nothing is saved.

===========================================================================
*/
import type { UiEvent, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { resLayoutImagePath, type ResLayoutImages } from "@/engine/foundation/ui/res-layout";
import type { UiFrame } from "./../frame/frame-contract";

// The header's control ids; ui.ts routes every "quest-tracker-" click to
// quest-list.ts handleControl.
export const QUEST_TRACKER_TOGGLE_ID = "quest-tracker-toggle";
export const QUEST_TRACKER_DRAG_ID = "quest-tracker-drag";
export const QUEST_TRACKER_SHOWN_ID = "quest-tracker-shown";
// The header row: a tracker slot's authored plate (questminilist.2dt
// CNIFMiniQuestSlot, 324x30).
export const QUEST_TRACKER_HEADER_HEIGHT = 30;
const TRACKER_WIDTH = 324;
// The slot's fold button and title, from the slot's corner (the 2dt's
// 115/56 at [750, 275] and 115/57 at [768, 274], slot at [702, 267]).
const TOGGLE: UiRect = [ 48, 8, 12, 12 ];
const CAPTION: UiRect = [ 66, 7, 251, 16 ];
// The button's pointer area grows past its 12x12 art on each side.
const TOGGLE_HIT_PAD = 6;
const PLATE_TEXTURE = "interface/quest/qst_list_background.ddj";
// The fold faces come from the v1.150 archive on every skin: the v1.696
// set publishes no open face.
const FOLD_OPEN_ART = "Media/interface/quest/qst_list_close_button.ddj";
const FOLD_SHUT_ART = "Media/interface/quest/qst_list_open_button.ddj";
const CAPTION_COLOR = [ 1, 1, 1, 1 ] as const;
// The switch rides a foot under the quest list window, as the map's
// unique spawns switch rides the map's foot (map-chrome.ts V1188_CHROME:
// the foot tucks 10 under the window's bottom edge and is 44 tall, its
// checkbox 14 down; owner, 2026-12-12: at the bottom, not over the
// caption). The list fills the window to 9 above its edge
// (questlist.2dt), so the switch cannot stand inside it.
const SWITCH_FOOT_TUCK = 10;
const SWITCH_FOOT_HEIGHT = 44;
const SWITCH_FOOT_ART = nativeImage( "Media/interface/worldmap/wmap_wnd_bottom_frame.ddj" );
// The checkbox and its label, from the foot's corner.
const SWITCH_CHECK: UiRect = [ 16, 14, 16, 16 ];
const SWITCH_LABEL: UiRect = [ 36, 17, 160, 10 ];
const SWITCH_TEXT = "Show quest tracker";
const CHECK_ON_ART = nativeImage( "Media/interface/ifcommon/com_checkbutton_on.ddj" );
const CHECK_OFF_ART = nativeImage( "Media/interface/ifcommon/com_checkbutton_off.ddj" );

type Origin = readonly [number, number];

/*
================
createQuestTrackerFrame
================
*/
export function createQuestTrackerFrame() {
	let folded = false;
	// The quest list window's switch: the tracker starts hidden.
	let shown = false;
	// The player's spot, once they drag the header; null keeps the
	// caller's placement.
	let placed: Origin | null = null;
	// Where the header was drawn last: a drag starts from it.
	let drawn: Origin | null = null;

	/*
	================
	held

	The spot kept so the whole header stays on the screen.
	================
	*/
	function held( spot: Origin, frame: UiFrame ): Origin {
		return [
			Math.max( 0, Math.min( frame.w - TRACKER_WIDTH, spot[0] ) ),
			Math.max( 0, Math.min( frame.h - QUEST_TRACKER_HEADER_HEIGHT, spot[1] ) )
		];
	}

	return {
		folded: () => folded,
		moved: () => placed !== null,
		shown: () => shown,
		/*
		================
		height

		The tracker's height over a body this tall: the header, and the
		body while open.
		================
		*/
		height( body: number ): number {
			return QUEST_TRACKER_HEADER_HEIGHT + (folded ? 0 : body);
		},
		/*
		================
		origin

		The tracker's corner this frame: the player's spot once moved,
		else the caller's placement.
		================
		*/
		origin( fallback: Origin, frame: UiFrame ): Origin {
			if ( placed ) placed = held( placed, frame );
			drawn = placed ?? fallback;
			return drawn;
		},
		/*
		================
		handleControl
		================
		*/
		handleControl( id: string ): boolean {
			if ( id === QUEST_TRACKER_SHOWN_ID ) {
				shown = !shown;
				return true;
			}
			if ( id !== QUEST_TRACKER_TOGGLE_ID ) return false;
			folded = !folded;
			return true;
		},
		/*
		================
		drawSwitch

		The quest list window's tracker switch, on a foot under the
		window's rect.
		================
		*/
		drawSwitch( frame: UiFrame, window: UiRect ) {
			const foot: UiRect = [
				window[0],
				window[1] + window[3] - SWITCH_FOOT_TUCK,
				window[2],
				SWITCH_FOOT_HEIGHT
			];
			const corner: Origin = [ foot[0], foot[1] ];
			image( frame, foot, SWITCH_FOOT_ART );
			// The foot reaches below the window: its surface keeps clicks off
			// the world as the window's own does (the map's foot, too).
			frame.controls.push( { id: "quest-list-foot", label: "Quest list foot", kind: "region", rect: foot } );
			const box: UiRect = [
				corner[0] + SWITCH_CHECK[0],
				corner[1] + SWITCH_CHECK[1],
				SWITCH_CHECK[2],
				SWITCH_CHECK[3]
			];
			const label: UiRect = [
				corner[0] + SWITCH_LABEL[0],
				corner[1] + SWITCH_LABEL[1],
				SWITCH_LABEL[2],
				SWITCH_LABEL[3]
			];
			image( frame, box, shown ? CHECK_ON_ART : CHECK_OFF_ART );
			frame.quads.push(
				...frame.text.quads( SWITCH_TEXT, label, label, CAPTION_COLOR, { hAlign: 0, vAlign: 1 } )
			);
			frame.controls.push( {
				id: QUEST_TRACKER_SHOWN_ID,
				label: SWITCH_TEXT,
				helpText: "Show the tracked quests' list on the screen",
				kind: "button",
				rect: [ box[0], box[1], label[0] + label[2] - box[0], box[3] ],
				selected: shown
			} );
		},
		/*
		================
		event

		A drag on the header moves the tracker.
		================
		*/
		event( event: UiEvent ): boolean {
			if ( event.kind !== "drag" || event.id !== QUEST_TRACKER_DRAG_ID || !drawn ) return false;
			const from = placed ?? drawn;
			placed = [ from[0] + event.dx, from[1] + event.dy ];
			return true;
		},
		/*
		================
		draw

		The header at the tracker's corner: plate, caption and fold
		button, over the drag region.
		================
		*/
		draw( frame: UiFrame, images: ResLayoutImages | null, at: Origin, caption: string ) {
			const header: UiRect = [ at[0], at[1], TRACKER_WIDTH, QUEST_TRACKER_HEADER_HEIGHT ];
			const toggle: UiRect = [ at[0] + TOGGLE[0], at[1] + TOGGLE[1], TOGGLE[2], TOGGLE[3] ];
			const caption_: UiRect = [ at[0] + CAPTION[0], at[1] + CAPTION[1], CAPTION[2], CAPTION[3] ];
			image( frame, header, resLayoutImagePath( PLATE_TEXTURE, images ) );
			image( frame, toggle, nativeImage( folded ? FOLD_SHUT_ART : FOLD_OPEN_ART ) );
			frame.quads.push( ...frame.text.quads( caption, caption_, frame.full, CAPTION_COLOR, { vAlign: 1 } ) );
			frame.controls.push( {
				id: QUEST_TRACKER_DRAG_ID,
				label: caption,
				kind: "button",
				rect: header,
				draggable: true
			} );
			frame.controls.push( {
				id: QUEST_TRACKER_TOGGLE_ID,
				label: folded ? "Show tracked quests" : "Hide tracked quests",
				kind: "button",
				rect: toggle,
				hitRect: [
					toggle[0] - TOGGLE_HIT_PAD,
					toggle[1] - TOGGLE_HIT_PAD,
					toggle[2] + 2 * TOGGLE_HIT_PAD,
					toggle[3] + 2 * TOGGLE_HIT_PAD
				]
			} );
		}
	};
}

/*
================
image

The frame's plain image step: name the path for loading, draw only
while resident.
================
*/
function image( frame: UiFrame, rect: UiRect, path: string ) {
	frame.paths.push( path );
	if ( !frame.resources.has( path ) ) return;
	frame.quads.push( { rect, texture: path, uv: [ 0, 0, 1, 1 ], clip: frame.full, color: frame.white } );
}

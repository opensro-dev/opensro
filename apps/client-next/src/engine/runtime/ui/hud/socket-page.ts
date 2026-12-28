/*
===========================================================================

socket-page.ts - the Alchemy window's Socket page (#3911)

Port-only, not native to v1.150, behind the server's SRO_SOCKET_ALCHEMY. The
page holds the piece of equipment, its three socket places, a progress bar and
the Make and Remove buttons, with the question asked before a stone is used or
destroyed. The rules of what may be staged are foundation/ui/socket-staging.ts.

The columns and the art are the v1.696 client's CNIFSocketWnd
(res_ui/nifenchantwnd_re.2dt: item 54, title bar 55, sockets 76 to 78, gauge
210 and 211, buttons 56 and 57, tile 71, frame 282). Its rows are drawn closer together, because
the port's window has the older one's height, and the state art the older
client has no file for uses the nearest it has.

===========================================================================
*/
import type { InventoryItem, ItemSocket } from "@/engine/contracts/gameplay";
import type { ItemProcessCommand, SocketAlchemyState } from "@/engine/contracts/item-process";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { MAX_ITEM_SOCKETS } from "@/engine/foundation/gameplay/inventory-item";
import {
	answeredSocketRequest,
	askSocketRemoval,
	EMPTY_SOCKET_STAGING,
	heldSocketStaging,
	socketAt,
	socketOutcomeLine,
	type SocketStaging,
	type SocketStagingStep,
	stageSocketItem
} from "@/engine/foundation/ui/socket-staging";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudItemSlotContext, ItemCellPaint } from "./hud-view";
import { drawButton, drawImage, drawPanel, drawQuestion, drawWords, placed } from "./alchemy-parts";

const INTERFACE = "Media/interface/";
const ITEM_FRAME = nativeImage( INTERFACE + "messagebox/msgbox_itemwindow.ddj" );
const CLOSED_FRAME = nativeImage( INTERFACE + "alchemy/alcm_slot_closed.ddj" );
const GAUGE_FRAME = nativeImage( INTERFACE + "party/pt_progress_window.ddj" );
const GAUGE_FILL = nativeImage( INTERFACE + "party/pt_progress.ddj" );

// Every rect is from the page's top left corner.
const PAGE_RECT: UiRect = [ 17, 2, 342, 210 ];
const ITEM_RECT: UiRect = [ 24, 6, 48, 48 ];
const TITLE_RECT: UiRect = [ 84, 24, 266, 16 ];
const HELP_RECT: UiRect = [ 84, 6, 266, 56 ];
const SOCKET_X = [ 70, 163, 253 ] as const;
const SOCKET_Y = 64;
const SOCKET_SIZE = 48;
const ICON_INSET = 8;
const ICON_SIZE = 32;
const LEVEL_RECT: UiRect = [ 0, 50, 48, 14 ];
const PLACE_TEXT_RECT: UiRect = [ 24, 128, 328, 16 ];
const GAUGE_RECT: UiRect = [ 22, 148, 332, 24 ];
const GAUGE_FILL_RECT: UiRect = [ 28, 154, 320, 12 ];
const MAKE_RECT: UiRect = [ 63, 180, 112, 24 ];
const REMOVE_RECT: UiRect = [ 195, 180, 112, 24 ];
const QUESTION_AT = [ 38, 40 ] as const;

const WHITE: UiQuad["color"] = [ 1, 1, 1, 1 ];
const DIM: UiQuad["color"] = [ .62, .62, .62, 1 ];
const STONE_TEXT: UiQuad["color"] = [ .54, .89, .8, 1 ];
const SELECTED: UiQuad["color"] = [ .95, .8, .35, .35 ];
const FULL_UV: UiRect = [ 0, 0, 1, 1 ];
const CENTER = { hAlign: 1, vAlign: 0 } as const;

// The server's wait before a stone is in (action/alchemybatch.go, compoundClock).
const INSERT_MS = 4000;

const ITEM_ID = "alchemy-slot:";
const NO_ITEM_ID = "alchemy-empty:socket";
const PLACE_ID = "alchemy-socket:";
const MAKE_ID = "alchemy-socket-make";
const REMOVE_ID = "alchemy-socket-remove";
const STOP_ID = "alchemy-cancel";
const YES_ID = "alchemy-socket-yes";
const NO_ID = "alchemy-socket-no";
const HELP_TEXT = "UIIT_STT_SOCKET_HELP_SOCKET_DEFAULT";
const NOT_MADE_TEXT = "UIIT_STT_SOCKET_BUTTON_SOCKET_MAKE";

/*
================
SocketPageInput

Paint draws the item slot from the shared slot state; nowMs is the
simulation clock the request was stamped with.
================
*/
export interface SocketPageInput {
	readonly px: number;
	readonly py: number;
	readonly nowMs: number;
	readonly inventory: readonly InventoryItem[];
	readonly state: SocketAlchemyState;
	readonly copy: ( key: string ) => string;
	readonly paint: Pick<ItemCellPaint, "nativeItem">;
	readonly itemSlots: HudItemSlotContext;
	readonly iconPath: ( icon: string | undefined ) => string | null;
}

/*
================
SocketPagePress

What a press did: a command to send, a line to print, or neither.
================
*/
export interface SocketPagePress {
	readonly command?: ItemProcessCommand;
	readonly refusal?: string;
}

/*
================
socketLabel
================
*/
function socketLabel( socket: ItemSocket | undefined, copy: SocketPageInput["copy"] ): string {
	if ( !socket ) return copy( NOT_MADE_TEXT );
	if ( socket.stone === 0 ) return copy( "UIIT_STT_SOCKET_EMPTY_SLOT" );
	return `${socket.name ?? `#${socket.stone}`} Lv.${socket.level}`;
}

/*
================
drawPlace

One of the three places: closed until its socket is made. The chosen place's
words have a line of their own, as a stone's name is wider than its place.
================
*/
function drawPlace(
	frame: UiAuthoredFrame,
	input: SocketPageInput,
	spec: { readonly index: number; readonly item: InventoryItem | undefined; readonly selected: boolean; }
) {
	const { index, item, selected } = spec, socket = socketAt( item, index );
	const x = input.px + SOCKET_X[index]!, y = input.py + SOCKET_Y;
	const rect: UiRect = [ x, y, SOCKET_SIZE, SOCKET_SIZE ];
	drawImage( frame, rect, socket ? ITEM_FRAME : CLOSED_FRAME );
	const icon = socket?.stone ? input.iconPath( socket.icon ) : null;
	if ( icon ) drawImage( frame, [ x + ICON_INSET, y + ICON_INSET, ICON_SIZE, ICON_SIZE ], icon );
	if ( selected ) frame.quads.push( { rect, texture: "", uv: FULL_UV, clip: frame.full, color: SELECTED } );
	const label = item ? socketLabel( socket, input.copy ) : "";
	if ( socket?.stone ) {
		const level = placed( LEVEL_RECT, x, y );
		frame.quads.push( ...frame.text.quads( `Lv.${socket.level}`, level, frame.full, STONE_TEXT, CENTER ) );
	}
	if ( selected ) {
		const line = placed( PLACE_TEXT_RECT, input.px, input.py );
		frame.quads.push( ...frame.text.quads( label, line, frame.full, socket?.stone ? STONE_TEXT : WHITE, CENTER ) );
	}
	frame.controls.push( {
		id: PLACE_ID + index,
		label,
		rect,
		kind: "button",
		disabled: !item || input.state.pending !== null,
		selected
	} );
}

/*
================
drawGauge
================
*/
function drawGauge( frame: UiAuthoredFrame, input: SocketPageInput ) {
	const { pending } = input.state;
	drawImage( frame, placed( GAUGE_RECT, input.px, input.py ), GAUGE_FRAME );
	if ( pending?.action !== "insert" ) return;
	const done = Math.min( 1, Math.max( 0, (input.nowMs - pending.startedAtMs) / INSERT_MS ) );
	const fill = placed( GAUGE_FILL_RECT, input.px, input.py );
	drawImage( frame, [ fill[0], fill[1], fill[2] * done, fill[3] ], GAUGE_FILL, [ 0, 0, done, 1 ] );
}

/*
================
questionText
================
*/
function questionText( staging: SocketStaging, input: SocketPageInput, target: InventoryItem | undefined ): string {
	const { ask } = staging;
	const name = ask?.action === "insert" ?
		ask.stone.name :
		socketAt( target, staging.index )?.name;
	return input.copy( ask?.action === "insert" ? "UIIT_STT_SOCKET_IN" : "UIIT_STT_SOCKET_OUT" )
		.replace( "%s", () => name ?? "" );
}

/*
================
drawButtons

A stone being put in can be stopped; the other two requests answer at once.
================
*/
function drawButtons(
	frame: UiAuthoredFrame,
	input: SocketPageInput,
	target: InventoryItem | undefined,
	asking: boolean
) {
	const stopping = input.state.pending?.action === "insert", idle = !!target && !input.state.pending && !asking;
	drawButton( frame, {
		id: MAKE_ID,
		label: input.copy( "UIIT_CTL_SOCKET_BUTTON_MAKE" ),
		rect: placed( MAKE_RECT, input.px, input.py ),
		disabled: !idle
	} );
	drawButton( frame, {
		id: stopping ? STOP_ID : REMOVE_ID,
		label: input.copy( stopping ? "UIIT_CTL_CANCEL" : "UIIT_CTL_SOCKET_BUTTON_REMOVE" ),
		rect: placed( REMOVE_RECT, input.px, input.py ),
		disabled: !stopping && !idle
	} );
}

/*
================
createSocketPage
================
*/
export function createSocketPage() {
	let staging: SocketStaging = EMPTY_SOCKET_STAGING, chosen = false, outcomeSeen = 0;

	/*
	================
	take
	================
	*/
	function take( step: SocketStagingStep ): SocketPagePress {
		staging = step.staging;
		return step.refusal ? { refusal: step.refusal } : {};
	}

	/*
	================
	answer
	================
	*/
	function answer(): SocketPagePress {
		const request = answeredSocketRequest( staging );
		staging = { ...staging, ask: null };
		return request ? { command: { kind: "alchemy-socket", ...request } } : {};
	}

	/*
	================
	targetIn
	================
	*/
	function targetIn( inventory: readonly InventoryItem[] ): InventoryItem | undefined {
		return inventory.find( item => item.slot === staging.target );
	}

	return {
		/*
		================
		reset
		================
		*/
		reset() {
			staging = EMPTY_SOCKET_STAGING;
			chosen = false;
		},
		/*
		================
		choose

		The window's tab: the Socket page or one of the others.
		================
		*/
		choose( on: boolean ) {
			staging = EMPTY_SOCKET_STAGING;
			chosen = on;
		},
		/*
		================
		shown

		Never on a shard without the page.
		================
		*/
		shown: ( state: SocketAlchemyState | undefined ): state is SocketAlchemyState => chosen && state !== undefined,
		/*
		================
		finishedLine

		The chat line of a result not seen before.
		================
		*/
		finishedLine( state: SocketAlchemyState | undefined, copy: ( key: string ) => string ): string | null {
			const outcome = state?.outcome;
			if ( !outcome || outcome.sequence <= outcomeSeen ) return null;
			outcomeSeen = outcome.sequence;
			return socketOutcomeLine( outcome, copy );
		},
		/*
		================
		give

		A bag item dropped or clicked onto the window.
		================
		*/
		give( item: InventoryItem, inventory: readonly InventoryItem[], state: SocketAlchemyState ): SocketPagePress {
			return state.pending ? {} : take( stageSocketItem( staging, item, targetIn( inventory ) ) );
		},
		/*
		================
		press

		One of the page's own controls; null when id is none of them.
		================
		*/
		press( id: string, inventory: readonly InventoryItem[], state: SocketAlchemyState ): SocketPagePress | null {
			if ( !id.startsWith( "alchemy-socket" ) ) return null;
			if ( state.pending || staging.target === null ) return {};
			if ( id === YES_ID ) {
				staging = heldSocketStaging( staging, inventory );
				return answer();
			}
			if ( id === REMOVE_ID ) return take( askSocketRemoval( staging, targetIn( inventory ) ) );
			if ( id === MAKE_ID ) {
				return {
					command: { kind: "alchemy-socket", action: "make", target: staging.target, index: staging.index }
				};
			}
			staging = id === NO_ID ?
				{ ...staging, ask: null } :
				{ ...staging, index: Number( id.slice( PLACE_ID.length ) ), ask: null };
			return {};
		},
		/*
		================
		draw
		================
		*/
		draw( frame: UiAuthoredFrame, input: SocketPageInput ) {
			staging = heldSocketStaging( staging, input.inventory );
			const target = targetIn( input.inventory ), asking = staging.ask !== null;
			const slot = placed( ITEM_RECT, input.px, input.py );
			drawPanel( frame, placed( PAGE_RECT, input.px, input.py ) );
			drawImage( frame, slot, ITEM_FRAME );
			input.paint.nativeItem( frame, input.itemSlots, {
				id: target ? ITEM_ID + target.slot : NO_ITEM_ID,
				item: target,
				r: [ slot[0] + ICON_INSET, slot[1] + ICON_INSET, ICON_SIZE, ICON_SIZE ],
				disabled: input.state.pending !== null
			} );
			const words = placed( target ? TITLE_RECT : HELP_RECT, input.px, input.py );
			drawWords( frame, target ? target.name ?? "" : input.copy( HELP_TEXT ), words );
			for ( let index = 0; index < MAX_ITEM_SOCKETS; index++ ) {
				drawPlace( frame, input, { index, item: target, selected: !!target && staging.index === index } );
			}
			drawGauge( frame, input );
			drawButtons( frame, input, target, asking );
			if ( !asking ) return;
			drawQuestion( frame, {
				x: input.px + QUESTION_AT[0],
				y: input.py + QUESTION_AT[1],
				text: questionText( staging, input, target ),
				yes: { id: YES_ID, label: input.copy( "UIIT_CTL_CONFIRM" ) },
				no: { id: NO_ID, label: input.copy( "UIIT_CTL_CANCEL" ) }
			} );
		}
	};
}

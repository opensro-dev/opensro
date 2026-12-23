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
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { frameRing, nativeFrameParts } from "@/engine/foundation/ui/frame-ring";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import { textLines } from "@/engine/foundation/ui/text-lines";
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

const INTERFACE = "Media/interface/";
const ITEM_FRAME = nativeImage( INTERFACE + "messagebox/msgbox_itemwindow.ddj" );
const CLOSED_FRAME = nativeImage( INTERFACE + "alchemy/alcm_slot_closed.ddj" );
const GAUGE_FRAME = nativeImage( INTERFACE + "party/pt_progress_window.ddj" );
const GAUGE_FILL = nativeImage( INTERFACE + "party/pt_progress.ddj" );
const BUTTON = INTERFACE + "ifcommon/com_mid_button02.ddj";
const TILE = nativeImage( INTERFACE + "ifcommon/bg_tile/com_bg_tile_b.ddj" );
const FRAME_PARTS = nativeFrameParts( INTERFACE + "frame/frameg_wnd_" );

// Every rect is from the page's top left corner.
const PAGE_RECT: UiRect = [ 17, 2, 342, 210 ];
const ITEM_RECT: UiRect = [ 24, 6, 48, 48 ];
const TITLE_RECT: UiRect = [ 84, 24, 266, 16 ];
const HELP_RECT: UiRect = [ 84, 6, 266, 56 ];
const LINE_HEIGHT = 14;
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
const QUESTION_RECT: UiRect = [ 38, 40, 300, 118 ];
const QUESTION_TEXT_RECT: UiRect = [ 16, 16, 268, 44 ];
const YES_RECT: UiRect = [ 32, 76, 112, 24 ];
const NO_RECT: UiRect = [ 156, 76, 112, 24 ];
const BUTTON_TEXT_INSET = 6;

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

Item draws one item slot by the window's shared rule; nowMs is the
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
	readonly item: (
		spec: { id: string; item: InventoryItem | undefined; r: UiRect; disabled: boolean; }
	) => void;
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
placed
================
*/
function placed( r: UiRect, x: number, y: number ): UiRect {
	return [ x + r[0], y + r[1], r[2], r[3] ];
}

/*
================
drawImage
================
*/
function drawImage( frame: UiAuthoredFrame, rect: UiRect, texture: string, uv: UiRect = FULL_UV ) {
	frame.paths.push( texture );
	if ( frame.resources.has( texture ) ) frame.quads.push( { rect, texture, uv, clip: frame.full, color: WHITE } );
}

/*
================
drawPanel

The later page's tile inside its frame.
================
*/
function drawPanel( frame: UiAuthoredFrame, rect: UiRect ) {
	frame.paths.push( TILE, ...FRAME_PARTS );
	frame.quads.push(
		...normalTile( rect, TILE, frame.resources.size( TILE ), frame.full ),
		...frameRing( rect, FRAME_PARTS, FRAME_PARTS.map( part => frame.resources.size( part ) ), frame.full )
	);
}

/*
================
drawWords

A whole sentence, broken into lines at the rect's width.
================
*/
function drawWords( frame: UiAuthoredFrame, value: string, rect: UiRect ) {
	const lines = textLines( value, rect[2], line => frame.text.run( line ).width );
	lines.forEach( ( line, i ) => {
		const at: UiRect = [ rect[0], rect[1] + i * LINE_HEIGHT, rect[2], LINE_HEIGHT ];
		frame.quads.push( ...frame.text.quads( line, at, frame.full, WHITE ) );
	} );
}

/*
================
drawButton
================
*/
function drawButton(
	frame: UiAuthoredFrame,
	spec: { readonly id: string; readonly label: string; readonly rect: UiRect; readonly disabled: boolean; }
) {
	const { id, label, rect, disabled } = spec;
	const face = disabled ? "_disable" : frame.pressed === id ? "_press" : frame.hover === id ? "_focus" : "";
	drawImage( frame, rect, face ? nativeImageState( BUTTON, face ) : nativeImage( BUTTON ) );
	const text: UiRect = [ rect[0], rect[1] + BUTTON_TEXT_INSET, rect[2], rect[3] - BUTTON_TEXT_INSET ];
	frame.quads.push( ...frame.text.quads( label, text, frame.full, disabled ? DIM : WHITE, CENTER ) );
	frame.controls.push( { id, label, rect, kind: "button", disabled } );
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
		input.inventory.find( row => row.slot === ask.stone )?.name :
		socketAt( target, staging.index )?.name;
	return input.copy( ask?.action === "insert" ? "UIIT_STT_SOCKET_IN" : "UIIT_STT_SOCKET_OUT" )
		.replace( "%s", () => name ?? "" );
}

/*
================
drawQuestion
================
*/
function drawQuestion( frame: UiAuthoredFrame, input: SocketPageInput, value: string ) {
	const back = placed( QUESTION_RECT, input.px, input.py );
	frame.blocks.push( back );
	drawPanel( frame, back );
	drawWords( frame, value, placed( QUESTION_TEXT_RECT, back[0], back[1] ) );
	const answers = [
		{ id: YES_ID, key: "UIIT_CTL_CONFIRM", rect: YES_RECT },
		{ id: NO_ID, key: "UIIT_CTL_CANCEL", rect: NO_RECT }
	];
	for ( const { id, key, rect } of answers ) {
		drawButton( frame, {
			id,
			label: input.copy( key ),
			rect: placed( rect, back[0], back[1] ),
			disabled: false
		} );
	}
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
			if ( id === YES_ID ) return answer();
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
			input.item( {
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
			if ( asking ) drawQuestion( frame, input, questionText( staging, input, target ) );
		}
	};
}

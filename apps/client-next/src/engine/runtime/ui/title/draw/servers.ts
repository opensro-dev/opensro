/*
===========================================================================

servers.ts - the server list window

The list slides in over the login window (0x741BD0 loads float 0.5 at
0xBD5034 for both the server and the main chrome fades: half a second
each way). It shows thirteen servers at a time with their state bands,
a slider with its arrows and thumb, and accept and cancel.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { ServerRecord } from "@/engine/contracts/session";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { fitUiGroup } from "@/engine/foundation/ui/layout";
import { serverStateBand } from "@/engine/foundation/ui/title-status";
import { serverBox, serverButtonShift } from "../later-title";
import { button } from "./button";
import { fade, image, local, picture, text, type TitleFrame } from "./frame";

// The slide's length each way, in milliseconds.
const LIST_FADE_MS = 500;
// The rows the list shows and their height; the retail row's width.
const SERVER_ROWS = 13;
const ROW_HEIGHT = 20;
const RETAIL_ROW_WIDTH = 204;
// A row's name and state band.
const NAME_INDENT = 15;
const NAME_WIDTH = 120;
const BAND_LEFT = 152;
const BAND_WIDTH = 45;
// The empty list's line.
const EMPTY_INDENT = 10;
const EMPTY_WIDTH = 200;
const REQUESTING_TEXT = "Requesting server list…";
const NO_SERVERS_TEXT = "No servers available.";
// The slider: its arrow's height (the thumb is as tall) and the track the
// thumb travels below it.
const SLIDER_ARROW = 20;
const SLIDER_TRACK = 246;
// Accept and cancel, in the window's own coordinates.
const ACCEPT_LEFT = 21;
const CANCEL_LEFT = 130;
const LIST_BUTTON_TOP = 350;
const LIST_BUTTON_WIDTH = 91;
const LIST_BUTTON_HEIGHT = 40;
// A state band's colour, 0xRRGGBB.
const RED_SHIFT = 16;
const GREEN_SHIFT = 8;
const CHANNEL_MASK = 255;
const SERVER_ID_PREFIX = "server:";
// The chosen row's and the hovered row's highlight.
const SELECT_FACE = nativeImage( "Media/interface/outer/server_select.ddj" );
const ROLLOVER_FACE = nativeImage( "Media/interface/outer/server_rollover.ddj" );

/*
================
advanceServerList

The slide advances every title frame, toward open while the list is
asked for.
================
*/
export function advanceServerList( frame: TitleFrame ) {
	const fades = frame.fades;
	fades.list = fade( fades.list + (frame.view.serverList ? 1 : -1) * frame.elapsed / LIST_FADE_MS );
}

/*
================
drawServerList
================
*/
export function drawServerList( frame: TitleFrame, alpha: number ) {
	// Port-only, not native (v1.696 interface, #5118): the later list uses its authored size.
	const box = serverBox( frame.later, frame.nodes!.GDR_STA_SERVERWINDOW!, frame.cx, frame.cy ),
		list = local( frame, "GDR_LIST_SERVER", box ),
		servers = frame.view.servers;
	const firstQuad = frame.quads.length, firstControl = frame.controls.length;
	picture( frame, "GDR_STA_SERVERWINDOW", box, alpha );
	const offset = Math.min( Math.max( 0, servers.length - SERVER_ROWS ), frame.view.input.offset );
	const shown = Math.min( SERVER_ROWS, servers.length - offset );
	for ( let i = 0; i < shown; i++ ) {
		const rect: UiRect = [
			list[0],
			list[1] + i * ROW_HEIGHT,
			frame.later ? list[2] : RETAIL_ROW_WIDTH,
			ROW_HEIGHT
		];
		drawServerRow( frame, servers[offset + i]!, rect, alpha );
	}
	if ( !servers.length ) drawEmptyList( frame, list, alpha );
	drawListButtons( frame, box, alpha, offset );
	fitUiGroup( frame.quads, frame.controls, firstQuad, firstControl, frame.playfield, frame.full );
}

/*
================
drawServerRow

One server: its highlight, its control (rows from the previous reply
stay usable while a refresh is in flight; the login request validates
the server), its name and its state band.
================
*/
function drawServerRow( frame: TitleFrame, server: ServerRecord, rect: UiRect, alpha: number ) {
	const input = frame.view.input, id = SERVER_ID_PREFIX + server.id, chosen = input.draft === server.id;
	if ( chosen || input.hover === id ) image( frame, chosen ? SELECT_FACE : ROLLOVER_FACE, rect, alpha );
	if ( frame.view.serverList ) {
		frame.controls.push( {
			id,
			label: server.name,
			kind: "button",
			rect,
			selected: chosen,
			disabled: !server.operating
		} );
	}
	text( frame, server.name, [ rect[0] + NAME_INDENT, rect[1], NAME_WIDTH, ROW_HEIGHT ], { alpha } );
	// 0x747E16 tests record +0x24 (operating), not the +0x28 name/test marker.
	const band = serverStateBand( server, key => frame.data!.text[key] );
	text( frame, band.label, [ rect[0] + BAND_LEFT, rect[1], BAND_WIDTH, ROW_HEIGHT ], {
		alpha,
		color: bandColor( band.color )
	} );
}

/*
================
bandColor
================
*/
function bandColor( rgb: number ): UiQuad["color"] {
	return [
		(rgb >> RED_SHIFT & CHANNEL_MASK) / CHANNEL_MASK,
		(rgb >> GREEN_SHIFT & CHANNEL_MASK) / CHANNEL_MASK,
		(rgb & CHANNEL_MASK) / CHANNEL_MASK,
		1
	];
}

/*
================
drawEmptyList
================
*/
function drawEmptyList( frame: TitleFrame, list: UiRect, alpha: number ) {
	const line = frame.view.pending ? REQUESTING_TEXT : frame.view.input.message || NO_SERVERS_TEXT;
	text( frame, line, [ list[0] + EMPTY_INDENT, list[1], EMPTY_WIDTH, ROW_HEIGHT ], { alpha } );
}

/*
================
drawListButtons

The slider's arrows and thumb, then accept (only for an operating
server) and cancel.
================
*/
function drawListButtons( frame: TitleFrame, box: UiRect, alpha: number, offset: number ) {
	const slider = local( frame, "GDR_SLI_SERVER", box ),
		servers = frame.view.servers,
		interactive = frame.view.serverList;
	button( frame, {
		name: "GDR_BTN_PREV",
		id: "native:server-prev",
		rect: local( frame, "GDR_BTN_PREV", slider ),
		alpha,
		interactive,
		unavailable: offset === 0
	} );
	button( frame, {
		name: "GDR_BTN_NEXT",
		id: "native:server-next",
		rect: local( frame, "GDR_BTN_NEXT", slider ),
		alpha,
		interactive,
		unavailable: offset + SERVER_ROWS >= servers.length
	} );
	const travel = servers.length > SERVER_ROWS ? SLIDER_TRACK * offset / (servers.length - SERVER_ROWS) : 0;
	picture(
		frame,
		"GDR_BTN_THUMB",
		[ slider[0], slider[1] + SLIDER_ARROW + travel, SLIDER_ARROW, SLIDER_ARROW ],
		alpha
	);
	const shift = serverButtonShift( box ), draft = frame.view.input.draft;
	button( frame, {
		name: "GDR_BTN_SACCEPT",
		id: "native:server-accept",
		rect: [ box[0] + ACCEPT_LEFT + shift, box[1] + LIST_BUTTON_TOP, LIST_BUTTON_WIDTH, LIST_BUTTON_HEIGHT ],
		alpha,
		interactive,
		unavailable: !servers.some( s => s.id === draft && s.operating )
	} );
	button( frame, {
		name: "GDR_BTN_SCANCEL",
		id: "native:server-cancel",
		rect: [ box[0] + CANCEL_LEFT + shift, box[1] + LIST_BUTTON_TOP, LIST_BUTTON_WIDTH, LIST_BUTTON_HEIGHT ],
		alpha,
		interactive
	} );
}

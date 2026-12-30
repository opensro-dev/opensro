/*
===========================================================================

title-screen.ts - the title screen: intro, login and server list

Over the bars the title draws the intro's fade, the big logo and either
the loading line (before the title data arrives, or after a failed load)
or the version, the login window and the server list, sliding between
the two, and last the message line.

===========================================================================
*/
import type { UiQuad } from "@/engine/contracts/ui";
import { drawLogin } from "./login";
import { drawServerList } from "./servers";
import { authoredText, fill, picture, text, TITLE_ART_WIDTH, type TitleFrame } from "./frame";

// The big logo shrinks to fit the window less this margin.
const LOGO_MARGIN = 16;
// The loading line starts this far left of the centre.
const LOADING_LABEL_LEFT = 100;
const LOADING_TEXT = "Loading Silkroad Online…";
const FAILED_TEXT = "Unable to finish loading";
// The version line, bottom left. Port-only: on a narrow screen the
// copyright line spans the bottom row, so the version moves up beside the
// project credit, clear of it.
const VERSION_TEXT = "Ver 1.150";
const VERSION_LEFT = 5;
const VERSION_BOTTOM = 25;
const NARROW_VERSION_BOTTOM = 45;
const VERSION_WIDTH = 80;
const VERSION_HEIGHT = 20;
const VERSION_COLOR: UiQuad["color"] = [ 1, 128 / 255, 128 / 255, 1 ];
// Port-only, not native (#3925): the maintenance notice line under the top bar.
const NOTICE_LEFT = 9;
const NOTICE_TOP = 8;
const NOTICE_HEIGHT = 20;
const NOTICE_COLOR: UiQuad["color"] = [ 1, .85, .55, 1 ];
// The message line above the bottom bar's text row.
const MESSAGE_LEFT = 9;
const MESSAGE_ROW = 24;
const MESSAGE_HEIGHT = 73;
const CENTRED = 1;

/*
================
drawTitleScreen
================
*/
export function drawTitleScreen( frame: TitleFrame ) {
	drawNotice( frame );
	drawIntroFade( frame );
	drawBigLogo( frame );
	const phase = frame.state.phase;
	if ( phase === "loading-title" || phase === "failed" || !frame.data ) {
		drawLoading( frame );
		return;
	}
	drawVersion( frame );
	if ( phase === "intro" ) {
		frame.controls.push( { id: "frontend:reveal", kind: "button", label: "Continue to login", rect: frame.full } );
		return;
	}
	drawTitleWindows( frame );
}

/*
================
drawNotice

Port-only, not native (#3925): the maintenance notice, on the login and
server-list screens while the Experimental row is on. Absent is the
native title.
================
*/
function drawNotice( frame: TitleFrame ) {
	const notice = frame.view.input.notice;
	if ( !frame.data || !notice ) return;
	const width = Math.max( 0, frame.w - 2 * NOTICE_LEFT );
	text( frame, notice, [ NOTICE_LEFT, frame.top + NOTICE_TOP, width, NOTICE_HEIGHT ], {
		hAlign: CENTRED,
		color: NOTICE_COLOR
	} );
}

/*
================
drawIntroFade

The intro keeps the bars' bands black; the reveal fades them out.
================
*/
function drawIntroFade( frame: TitleFrame ) {
	const { state, w, h, top, bottom } = frame;
	if ( state.phase !== "intro" && state.phase !== "login-reveal" ) return;
	const alpha = state.phase === "intro" ? 1 : 1 - state.alpha;
	fill( frame, [ 0, 0, w, top ], alpha );
	fill( frame, [ 0, bottom, w, h - bottom ], alpha );
}

/*
================
drawBigLogo

The big logo, centred on its authored centre and shrunk to fit: to nothing
in a window narrower than the margin (a minimised one can be one pixel).
================
*/
function drawBigLogo( frame: TitleFrame ) {
	const logo = frame.nodes?.GDR_STA_BIGLOGO?.rect, alpha = frame.state.logoAlpha;
	if ( !logo || alpha <= 0 ) return;
	const { w, scale } = frame, s = Math.min( scale, Math.max( 0, w - LOGO_MARGIN ) / logo.width );
	picture( frame, "GDR_STA_BIGLOGO", [
		(logo.x + logo.width / 2) * w / TITLE_ART_WIDTH - logo.width * s / 2,
		(logo.y + logo.height / 2) * scale - logo.height * s / 2,
		logo.width * s,
		logo.height * s
	], alpha );
}

/*
================
drawLoading
================
*/
function drawLoading( frame: TitleFrame ) {
	fill( frame, frame.full );
	frame.labels.push( {
		value: frame.state.phase === "failed" ? FAILED_TEXT : LOADING_TEXT,
		x: frame.cx - LOADING_LABEL_LEFT,
		y: frame.cy,
		alpha: 1
	} );
}

/*
================
drawVersion
================
*/
function drawVersion( frame: TitleFrame ) {
	const bottom = frame.narrow ? NARROW_VERSION_BOTTOM : VERSION_BOTTOM;
	text( frame, VERSION_TEXT, [ VERSION_LEFT, frame.h - bottom, VERSION_WIDTH, VERSION_HEIGHT ], {
		hAlign: CENTRED,
		color: VERSION_COLOR
	} );
}

/*
================
drawTitleWindows

The login window and the server list cross-fade as the list slides in;
the accepted login fades to black.
================
*/
function drawTitleWindows( frame: TitleFrame ) {
	const state = frame.state, list = frame.fades.list;
	const alpha = state.phase === "login-reveal" ? state.alpha : 1, mainAlpha = alpha * (1 - list);
	picture( frame, "GDR_STA_TITLE", undefined, alpha );
	if ( mainAlpha > 0 ) drawLogin( frame, mainAlpha );
	if ( list > 0 ) drawServerList( frame, alpha * list );
	if ( state.phase === "login-accepted" ) fill( frame, frame.full, state.alpha );
	drawMessage( frame );
}

/*
================
drawMessage
================
*/
function drawMessage( frame: TitleFrame ) {
	const message = frame.view.input.message;
	if ( !message ) return;
	const node = frame.nodes!.GDR_TEXT_MESSAGE!;
	authoredText( frame, { ...node, vAlign: 0 }, frame.data!.text[message] ?? message, [
		MESSAGE_LEFT,
		frame.bottom + MESSAGE_ROW,
		frame.w,
		MESSAGE_HEIGHT
	], 1 );
}

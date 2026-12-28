/*
===========================================================================

connection-boxes.ts - draws the lost connection's box and the box of a world
that would not load

Both stand alone: ui.ts takes every other control off the screen first.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { disconnectDialog, disconnectLines } from "@/engine/foundation/ui/disconnect-dialog";
import { loadFailureLayout } from "@/engine/foundation/ui/resource-error";
import type { MessageBoxPaint, UiAuthoredFrame, WindowButtonPaint } from "../frame/frame-contract";

const CENTRED = { hAlign: 1, vAlign: 0 } as const;
const LEFT = { vAlign: 0 } as const;
// The authored button's caption stands this far under its top.
const CAPTION_TOP = 6;
// The placement keeps the dragged box under its title's id.
export const DISCONNECT_TITLE_ID = "disconnect-drag";
// What the box says before the text catalogue has loaded.
const TITLE = [ "UIIT_STT_CONFIRM_BOX", "Confirmation window" ] as const;
const MESSAGE = [ "UIIT_MSG_MSGBOX_NETOFF", "Disconnected from the server." ] as const;
const CONFIRM = [ "UIIT_CTL_CONFIRM", "Confirm" ] as const;

/*
================
ConnectionPaint
================
*/
export type ConnectionPaint =
	& Pick<WindowButtonPaint, "windowOrigin" | "button">
	& Pick<MessageBoxPaint, "messageChrome">;

/*
================
drawDisconnectBox

message is the server's own reason, incident the reference of its report.
word finds a text in any catalogue that has loaded.
================
*/
export function drawDisconnectBox(
	frame: UiAuthoredFrame,
	draw: ConnectionPaint,
	{ message, incident, word }: {
		message: string | undefined;
		incident: string | undefined;
		word: ( key: string ) => string;
	}
) {
	const { w, h, full, quads, text, white } = frame;
	const say = ( [key, fallback]: readonly [string, string] ) => word( key ) || fallback;
	const said = (message || say( MESSAGE )) + (incident ? `\nRef: ${incident}` : "");
	const lines = disconnectLines( said, value => text.run( value ).width ), title = say( TITLE );
	const middle = disconnectDialog( w, h, lines.length );
	const [x, y] = draw.windowOrigin( frame, { id: DISCONNECT_TITLE_ID, name: title, initial: middle.frame } );
	const layout = disconnectDialog( w, h, lines.length, [ x, y ] );
	draw.messageChrome( frame, layout, title );
	for ( const [i, line] of lines.entries() ) {
		quads.push( ...text.quads( line, layout.lines[i]!, full, white, CENTRED ) );
	}
	drawButton( frame, draw, "disconnect-confirm", say( CONFIRM ), layout.confirm );
}

/*
================
drawButton
================
*/
function drawButton( frame: UiAuthoredFrame, draw: ConnectionPaint, id: string, value: string, rect: UiRect ) {
	const [x, y, width] = rect;
	draw.button( frame, { id, value, x, y, width, clientTop: CAPTION_TOP } );
}

/*
================
LoadFailure

cause says what failed: the world itself, the client's own files, or an
interface file it still asks for.
================
*/
export interface LoadFailure {
	readonly cause: "world" | "client" | "interface";
	readonly retrying: boolean;
	readonly detail: string;
}

const FAILURE_LINES = {
	world: "World resources could not be loaded.",
	client: "Unable to load resources. Reload to try again.",
	interface: "Interface resources unavailable. Retrying..."
} as const;

/*
================
drawLoadFailure
================
*/
export function drawLoadFailure( frame: UiAuthoredFrame, draw: ConnectionPaint, failure: LoadFailure ) {
	const { w, h, full, quads, text, white } = frame, { cause, retrying, detail } = failure;
	const heading = retrying ? "Connection lost. Retrying automatically..." : FAILURE_LINES[cause];
	const layout = loadFailureLayout( w, h, { heading, detail }, value => text.run( value ).width );
	draw.messageChrome( frame, layout, retrying ? "Connection interrupted" : "Unable to finish loading" );
	for ( const { line, rect } of layout.heading ) quads.push( ...text.quads( line, rect, full, white, CENTRED ) );
	for ( const { line, rect } of layout.detail ) quads.push( ...text.quads( line, rect, full, white, LEFT ) );
	if ( cause === "world" ) drawButton( frame, draw, "world-load-retry", "Retry", layout.retry );
}

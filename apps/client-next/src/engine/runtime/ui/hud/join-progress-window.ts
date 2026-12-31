/*
===========================================================================

join-progress-window.ts - draws the box that waits for an answer to a join

The original's CIFPartyJoinProgress: the message frame, who asks whom, and
the gauge. Waiting for an outgoing request is not a question, so only the
box's own footprint covers the world and the controls behind it.
join-progress-hud.ts owns the time.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { type AuthoredControl, authoredPaintOrder, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { frameRing, nativeFrameParts } from "@/engine/foundation/ui/frame-ring";
import { guideTokens } from "@/engine/foundation/ui/guide-content";
import { MESSAGE_FRAME } from "@/engine/foundation/ui/party-proposal";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";
import { JOIN_STEP_MS, JOIN_WAIT_MS, type JoinProgress } from "./join-progress-hud";

const WIDTH = 365;
const HEIGHT = 149;
// The caption's band in the ring's top.
const CAPTION_LEFT = 10;
const CAPTION_TOP = 11;
const CAPTION_WIDTH = 344;
const CAPTION_HEIGHT = 12;
const CENTRED = { hAlign: 1 } as const;
const ALIGNS = [ "left", "center", "right" ] as const;

/*
================
JoinProgressView

character is the player who waits.
================
*/
export interface JoinProgressView {
	readonly progress: JoinProgress;
	readonly character: string;
}

/*
================
drawAsk

Who asks whom.
================
*/
function drawAsk(
	frame: UiAuthoredFrame,
	node: AuthoredControl,
	r: UiRect,
	{ progress, character }: JoinProgressView
) {
	const copy = frame.copy( "UIIT_STT_PARTYMATCH_JOIN_PROGRESS" )
		.replace( "%s", character ).replace( "%s", progress.name );
	const body = frame.text.guide( guideTokens( copy ), r, r, frame.white, frame.resources.size, {
		align: ALIGNS[node.hAlign ?? 0] ?? "left",
		vAlign: node.vAlign
	} );
	frame.quads.push( ...body.quads );
	frame.paths.push( ...body.paths );
}

/*
================
drawGauge
================
*/
function drawGauge(
	frame: UiAuthoredFrame,
	draw: AuthoredControlPaint,
	{ node, ox, oy, elapsed }: { node: AuthoredControl; ox: number; oy: number; elapsed: number; }
) {
	const fraction = Math.fround( Math.floor( elapsed / JOIN_STEP_MS ) * JOIN_STEP_MS / JOIN_WAIT_MS );
	draw.authoredImage( frame, { node, ox, oy, fraction } );
}

/*
================
drawJoinProgress

Returns the box's rect, its window's footprint.
================
*/
export function drawJoinProgress( frame: UiAuthoredFrame, draw: AuthoredControlPaint, view: JoinProgressView ): UiRect {
	const { full, white } = frame, parts = nativeFrameParts( MESSAGE_FRAME );
	const ox = Math.floor( (frame.w - WIDTH) / 2 ), oy = Math.floor( (frame.h - HEIGHT) / 2 );
	const box: UiRect = [ ox, oy, WIDTH, HEIGHT ];
	const caption: UiRect = [ ox + CAPTION_LEFT, oy + CAPTION_TOP, CAPTION_WIDTH, CAPTION_HEIGHT ];
	frame.blocks.push( box );
	frame.controls.push( { id: "party-join-progress", label: "", kind: "region", rect: box } );
	frame.paths.push( ...parts );
	frame.quads.push(
		...frameRing( box, parts, parts.map( frame.resources.size ), full ),
		...frame.text.quads( frame.copy( "UIIT_PAG_PARTYMATCH_JOINPROGRESS" ), caption, full, white, CENTRED )
	);
	for ( const node of authoredPaintOrder( frame.hud!.windows.ifpartyjoinprogress! ) ) {
		if ( node.type === "CIFPML" ) drawAsk( frame, node, authoredRect( node, ox, oy ), view );
		else if ( node.type === "CIFGauge" ) drawGauge( frame, draw, { node, ox, oy, elapsed: view.progress.elapsed } );
		else draw.authoredChrome( frame, { node, ox, oy } );
	}
	return box;
}

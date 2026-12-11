/*
===========================================================================

message-chrome.ts - a message box's chrome: client tile, frame ring, caption

Every CIFMessageBox the HUD opens wears the same three layers: the tiled
client (com_bg_tile, MESSAGE_TILE) under the message frame ring, and the
caption centred in the title band (52E720, frame.ts simpleMessageBox). The
boxes that lay their own rows inside it (the reverse return box and its
party and user windows, the weapon switch box, the Fellow evolution
chooser) draw the chrome here, so they share one look and one draw order.

===========================================================================
*/

import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import { MESSAGE_FRAME, MESSAGE_TILE, partyProposalAssets } from "@/engine/foundation/ui/party-proposal";
import type { UiFrame } from "./frame-contract";

const TILE = nativeImage( MESSAGE_TILE );
const RING = frameParts().map( part => nativeImage( MESSAGE_FRAME + part + ".ddj" ) );
const CAPTION_STYLE = { hAlign: 1, vAlign: 0 } as const;

/*
================
MessageChromeBox

The rects a message box layout gives (message-box.ts messageBox).
================
*/
export interface MessageChromeBox {
	readonly frame: UiRect;
	readonly background: UiRect;
	readonly title: UiRect;
}

/*
================
messageChrome

The tile first, then the ring over its edge, then the caption, as the
native box paints them. The caller owns the blocks and controls.
================
*/
export function messageChrome( frame: UiFrame, box: MessageChromeBox, caption: string ) {
	const resources = frame.resources, full = frame.full;
	frame.paths.push( ...partyProposalAssets() );
	frame.quads.push(
		...normalTile( box.background, TILE, resources.size( TILE ), full ),
		...frameRing( box.frame, RING, RING.map( path => resources.size( path ) ), full ),
		...frame.text.quads( caption, box.title, full, frame.white, CAPTION_STYLE )
	);
}

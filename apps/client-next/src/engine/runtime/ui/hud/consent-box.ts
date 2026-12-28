/*
===========================================================================

consent-box.ts - draws a question another player's act opens

foundation/ui/consent.ts says what is asked and where its parts stand;
consent-hud.ts keeps where the player dragged it.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { type Consent, consentLayout, type ConsentPosition } from "@/engine/foundation/ui/consent";
import type { MessageBoxPaint, UiAuthoredFrame, UiFrame } from "../frame/frame-contract";

const BUTTON_WIDTH = 76;

/*
================
ConsentPaint
================
*/
export interface ConsentPaint extends Pick<MessageBoxPaint, "messageChrome"> {
	button( frame: UiFrame, spec: { id: string; value: string; x: number; y: number; width: number; } ): void;
}

/*
================
drawConsent
================
*/
export function drawConsent( frame: UiAuthoredFrame, draw: ConsentPaint, consent: Consent, position: ConsentPosition ) {
	const { id, caption, lines, colors, style } = consent, { controls, quads, text, full, white } = frame;
	const layout = consentLayout( consent, frame.w, frame.h, position );
	controls.push( { id: id + "-body", label: caption, kind: "region", rect: layout.frame } );
	controls.push( { id: id + "-drag", label: caption, kind: "region", draggable: true, rect: layout.drag } );
	draw.messageChrome( frame, layout, caption );
	for ( const [i, line] of lines.entries() ) {
		quads.push( ...text.quads( line, layout.lines[i]!, full, colors[i] ?? white, style ) );
	}
	const answer = ( name: string, key: string, [x, y]: UiRect ) =>
		draw.button( frame, { id: id + name, value: frame.copy( key ), x, y, width: BUTTON_WIDTH } );
	answer( "-accept", "UIIT_CTL_YES", layout.accept );
	answer( "-refuse", "UIIT_CTL_NO", layout.refuse );
}

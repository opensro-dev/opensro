/*
===========================================================================

headed-question.ts - draws the wide question box with a heading plate

CIFMessageBox 52F460 builds two of its kinds on a 400-pixel box with the
question's subject on a plate: Repair All (530D51: a line, then the total in
a sunken field) and the fortress map's construction, upgrade and repair
orders (530B89: a wrapped text). question-box.ts draws the answers.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { guideTokens } from "@/engine/foundation/ui/guide-content";
import { messageBox } from "@/engine/foundation/ui/message-box";
import { guildProposalLayout } from "@/engine/foundation/ui/party-proposal";
import type { UiAuthoredFrame, UiFrame } from "../frame/frame-contract";

// The box keeps the seeded box's corner, moved out by these (52F460).
const OUT_X = 46;
const OUT_Y = 33;
const BOX_WIDTH = 400;
const REPAIR_HEIGHT = 210;
const ORDER_HEIGHT = 200;

// msgbox_skillname is 36 pixels tall; the control squeezes it into 26, as
// its corners keep the whole picture whatever its size (53D8E0).
const PLATE_ART = "/assets/images/Media_extracted/interface/messagebox/msgbox_skillname.texture";
const PLATE: UiRect = [ 94, 46, 212, 26 ];
const PLATE_STYLE = { hAlign: 1, vAlign: 1 } as const;

const ASK: UiRect = [ 0, 100, 400, 12 ];
const PRICE_ART = "/assets/images/Media_extracted/interface/messagebox/msgbox_blackbox_04.texture";
const PRICE: UiRect = [ 149, 124, 124, 24 ];
// The price inside its field: 2 pixels down and 9 in from the right (53D080).
const PRICE_TEXT: UiRect = [ 149, 126, 115, 22 ];
const PRICE_STYLE = { hAlign: 2, vAlign: 1 } as const;
const UNIT: UiRect = [ 278, 131, 30, 12 ];
const LINE_STYLE = { hAlign: 1, vAlign: 0 } as const;

// GDR_MBIN_STATIC_MESSAGE_PML (6, 82), moved 50 pixels right (530D33).
const ORDER: UiRect = [ 56, 82, 300, 60 ];

const YES_X = 123;
const NO_X = 203;
const REPAIR_ANSWER_Y = 168;
const ORDER_ANSWER_Y = 148;
const ANSWER_WIDTH = 76;
const ANSWER_HEIGHT = 24;

/*
================
HeadedQuestion

What the plate names, and below it either a price to agree to or an order's
own text.
================
*/
export type HeadedQuestion =
	& { readonly heading: string; }
	& ({ readonly ask: string; readonly price: number; } | { readonly order: string; });
export interface HeadedQuestionPaint {
	image( frame: UiFrame, spec: { r: UiRect; path: string; } ): void;
}

/*
================
drawHeadedQuestion

chrome draws the message box's frame, tile and caption. Returns the places
of the two answers.
================
*/
export function drawHeadedQuestion(
	frame: UiAuthoredFrame,
	draw: HeadedQuestionPaint,
	view: HeadedQuestion,
	chrome: ( box: ReturnType<typeof messageBox> ) => void
) {
	const { text, full, white } = frame, priced = "price" in view;
	const [seedX, seedY] = guildProposalLayout( frame.w, frame.h ).frame;
	const box = messageBox( frame.w, frame.h, BOX_WIDTH, priced ? REPAIR_HEIGHT : ORDER_HEIGHT, [
		seedX - OUT_X,
		seedY - OUT_Y
	] );
	const at = ( r: UiRect ): UiRect => [ box.frame[0] + r[0], box.frame[1] + r[1], r[2], r[3] ];
	chrome( box );
	draw.image( frame, { r: at( PLATE ), path: PLATE_ART } );
	frame.quads.push( ...text.quads( view.heading, at( PLATE ), full, white, PLATE_STYLE ) );
	if ( priced ) {
		draw.image( frame, { r: at( PRICE ), path: PRICE_ART } );
		frame.quads.push(
			...text.quads( view.ask, at( ASK ), full, white, LINE_STYLE ),
			// "%d": the box groups no thousands.
			...text.quads( String( view.price ), at( PRICE_TEXT ), full, white, PRICE_STYLE ),
			...text.quads( frame.copy( "UIIT_STT_GOLD" ), at( UNIT ), full, white, LINE_STYLE )
		);
	} else {
		const tokens = guideTokens( "<center>" + view.order + "</center>" );
		const order = text.guide( tokens, at( ORDER ), full, white, frame.resources.size );
		frame.paths.push( ...order.paths );
		frame.quads.push( ...order.quads );
	}
	const y = priced ? REPAIR_ANSWER_Y : ORDER_ANSWER_Y;
	return {
		accept: at( [ YES_X, y, ANSWER_WIDTH, ANSWER_HEIGHT ] ),
		refuse: at( [ NO_X, y, ANSWER_WIDTH, ANSWER_HEIGHT ] )
	};
}

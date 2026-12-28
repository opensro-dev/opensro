/*
===========================================================================

mall-phone-pen.ts - what the phone Item Mall draws with

Port-only, not native: the touch reflow of the mall. The view one frame
reads and the pen its pages (mall-phone-window.ts) and its dialogs
(mall-phone-dialog.ts) share: a line of text, a button with a finger-high
target and a number field. It lays nothing out itself.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { MallOffer, MallState, MallTab } from "@/engine/contracts/item-mall";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import {
	COMPACT_MALL_GAP,
	COMPACT_MALL_MARGIN,
	COMPACT_MALL_PAGER_SIZE,
	type MallCategoryList
} from "@/engine/foundation/ui/item-mall-layout";
import type { AuthoredFormPaint, HudData, UiAuthoredFrame, UiWindowMark } from "../frame/frame-contract";
import type { HudItemSlotContext, ItemCellPaint, ItemMarkPaint } from "./hud-view";
import type { createMallDoll } from "./mall-doll";

export const MARGIN = COMPACT_MALL_MARGIN;
export const GAP = COMPACT_MALL_GAP;
// A finger's target: every button's height, and the pager's size.
export const TOUCH = COMPACT_MALL_PAGER_SIZE;
// The dark ground of a field to type in, and how far its text stands in.
export const FIELD_FILL: UiQuad["color"] = [ .02, .025, .03, 1 ];
export const FIELD_INSET = 4;

const TEXT_STYLE = { fontIndex: 0, hAlign: 0, vAlign: 0 } as const;
// The native button art's height, centred in its target.
const BUTTON_ART_HEIGHT = 24;
const NUMBER_Y = 12, NUMBER_HEIGHT = 16;

/*
================
PhoneMallPaint
================
*/
export type PhoneMallPaint = AuthoredFormPaint & ItemMarkPaint & Pick<ItemCellPaint, "itemCount"> & {
	button(
		frame: UiAuthoredFrame,
		spec: { id: string; value: string; x: number; y: number; width: number; disabled: boolean; }
	): void;
	unloadedImages( resources: UiAuthoredFrame["resources"], paths: readonly string[], from: number ): string[];
};

/*
================
PhoneMallState

What the mall's owner (item-mall.ts) says it shows: the page browsed, or the
question open over it.
================
*/
export interface PhoneMallState {
	readonly compactView: "shop" | "bag" | "preview";
	readonly compactBagPage: number;
	readonly categories: MallCategoryList;
	readonly categoriesLater: boolean;
	readonly category: number;
	readonly tabs: readonly MallTab[];
	readonly tab: number;
	readonly search: string;
	readonly offers: readonly MallOffer[];
	readonly count: number;
	readonly page: number;
	readonly pageSize: number;
	readonly worn: readonly unknown[];
	readonly previewGid: number | undefined;
	readonly selected: MallOffer | null;
	readonly quantity: number;
	readonly question: {
		readonly kind: "reserve" | "remove" | "worn" | "basket";
		readonly offers: readonly MallOffer[];
	} | null;
	readonly pointDialog: boolean;
	readonly pointDraft: number;
	readonly pointLimit: number;
	readonly points: number;
	readonly batchPending: boolean;
}

/*
================
PhoneMallOwner

What the window asks of the mall's owner.
================
*/
export interface PhoneMallOwner {
	read( state?: MallState ): PhoneMallState;
	setPageSize( count: number ): void;
	outcome( state: MallState ): string;
	wearEnabled( offer: MallOffer, state: MallState ): boolean;
}

/*
================
PhoneMallView

One frame of the mall. mark is where its window began in the frame's lists;
modal when it holds the screen alone, so its controls are the only ones.
================
*/
export interface PhoneMallView {
	readonly data: HudData;
	readonly game: GameplayState;
	readonly mall: PhoneMallOwner;
	readonly doll: ReturnType<typeof createMallDoll>;
	readonly itemSlots: HudItemSlotContext;
	readonly mark: UiWindowMark;
	readonly modal: boolean;
}

/*
================
PhoneMallPage

The view with what the mall shows now; busy while a purchase or a bag change
is on its way.
================
*/
export interface PhoneMallPage extends Omit<PhoneMallView, "mark" | "modal"> {
	readonly state: PhoneMallState;
	readonly busy: boolean;
}

/*
================
halves

Two buttons side by side across the window at y.
================
*/
export function halves( width: number, y: number ): readonly [UiRect, UiRect] {
	const room = width - MARGIN * 2, half = (room - GAP) / 2;
	return [ [ MARGIN, y, half, TOUCH ], [ MARGIN + (room + GAP) / 2, y, half, TOUCH ] ];
}

/*
================
createPhoneMallPen
================
*/
export function createPhoneMallPen( frame: UiAuthoredFrame, draw: PhoneMallPaint ) {
	const { copy } = frame;
	/*
	================
	text
	================
	*/
	function text( value: string, r: UiRect ) {
		frame.quads.push( ...frame.text.box( value, r, r, frame.white, TEXT_STYLE ) );
	}

	/*
	================
	button

	The whole of r takes the press, not the art alone.
	================
	*/
	function button( id: string, value: string, r: UiRect, disabled = false ) {
		draw.button( frame, { id, value, x: r[0], y: r[1] + (r[3] - BUTTON_ART_HEIGHT) / 2, width: r[2], disabled } );
		const { controls } = frame, last = controls.length - 1;
		controls[last] = { ...controls[last]!, rect: r };
	}

	/*
	================
	number
	================
	*/
	function number(
		{ id, label, value, r, maxLength, disabled }: {
			id: string;
			label: string;
			value: number;
			r: UiRect;
			maxLength: number;
			disabled: boolean;
		}
	) {
		draw.rect( frame, { r, color: FIELD_FILL } );
		text( String( value ), [ r[0] + FIELD_INSET, r[1] + NUMBER_Y, r[2] - FIELD_INSET * 2, NUMBER_HEIGHT ] );
		frame.controls.push( {
			id,
			label,
			kind: "text",
			rect: r,
			value: String( value ),
			maxLength,
			disabled,
			textInsets: [ FIELD_INSET, 0, 0, 0 ]
		} );
	}
	return { frame, draw, copy, text, button, number };
}

export type PhoneMallPen = ReturnType<typeof createPhoneMallPen>;

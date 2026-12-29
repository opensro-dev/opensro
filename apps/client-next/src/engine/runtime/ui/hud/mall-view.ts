/*
===========================================================================

mall-view.ts - what the Item Mall's windows read

The phone window, the later client's window and the dialogs show the same
mall. Here stand the shape of what its owner (item-mall.ts) says it shows,
what the windows ask of that owner, and the message box they share.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { MallOffer, MallState, MallTab } from "@/engine/contracts/item-mall";
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import type { MallCategoryList } from "@/engine/foundation/ui/item-mall-layout";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import { MESSAGE_FRAME, MESSAGE_TILE } from "@/engine/foundation/ui/party-proposal";
import type { HudData, UiAuthoredFrame } from "../frame/frame-contract";
import type { HudItemSlotContext } from "./hud-view";
import type { createMallDoll } from "./mall-doll";

const TILE = nativeImage( MESSAGE_TILE );
// The message box's edge, a picture for each part.
export const MESSAGE_RING = frameParts().map( part => nativeImage( MESSAGE_FRAME + part + ".ddj" ) );

/*
================
MallShown

The page browsed, or the question open over it.
================
*/
export interface MallShown {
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
	readonly worn: readonly MallOffer[];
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
MallOwner

What the windows ask of the mall's owner.
================
*/
export interface MallOwner {
	read( state?: MallState ): MallShown;
	setPageSize( count: number ): void;
	outcome( state: MallState ): string;
	wearEnabled( offer: MallOffer, state: MallState ): boolean;
	canWear( offer: MallOffer, state: MallState ): boolean;
}

/*
================
MallView

One frame of the mall, in any of its windows. modal when it holds the screen
alone, so its controls are the only ones.
================
*/
export interface MallView {
	readonly data: HudData;
	readonly game: GameplayState;
	readonly mall: MallOwner;
	readonly doll: ReturnType<typeof createMallDoll>;
	readonly itemSlots: HudItemSlotContext;
	readonly modal: boolean;
}

/*
================
drawMessageTile
================
*/
export function drawMessageTile( { quads, resources, full }: UiAuthoredFrame, r: UiRect ) {
	quads.push( ...normalTile( r, TILE, resources.size( TILE ), full ) );
}

/*
================
drawMessageRing
================
*/
export function drawMessageRing( { quads, resources, full }: UiAuthoredFrame, r: UiRect ) {
	quads.push( ...frameRing( r, MESSAGE_RING, MESSAGE_RING.map( path => resources.size( path ) ), full ) );
}

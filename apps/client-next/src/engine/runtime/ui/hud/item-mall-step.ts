/*
===========================================================================

item-mall-step.ts - the Item Mall's panel step

The Item Mall panel step: the classic, later renewal and phone windows,
their dialogs and the mall error box. ui.ts keeps the item-mall owner and
passes its control/block callbacks.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import { mallMenuArtwork, MALL_ROWS_PER_PAGE } from "@/engine/foundation/ui/item-mall-layout";
import { RENEWAL_GOODS_PER_PAGE } from "@/engine/foundation/ui/renewal-mall";
import type { HudData, UiAuthoredFrame } from "../frame/frame-contract";
import { drawClassicMall } from "./mall-classic-window";
import { drawMallDialogs } from "./mall-dialogs";
import { drawPhoneMall } from "./mall-phone-window";
import { drawRenewalMall } from "./mall-renewal-window";
import type { MallOwner } from "./mall-view";

type PhoneView = Parameters<typeof drawPhoneMall>[2];
type ClassicView = Parameters<typeof drawClassicMall>[2];
type RenewalView = Parameters<typeof drawRenewalMall>[2];
type DialogView = Parameters<typeof drawMallDialogs>[2];

interface MallOwnerFull extends MallOwner {
	setRenewal( on: boolean ): void;
	setNames( names: HudData["strings"] ): void;
	read( state?: GameplayState["itemMall"] ): any;
	problem(): string;
}

/*
================
ItemMallStepView

One frame of the mall panel: the mall owner, the opened window data and
the state the coordinator keeps around it.
================
*/
export interface ItemMallStepView {
	readonly frame: UiAuthoredFrame;
	readonly paint: Parameters<typeof drawClassicMall>[1];
	readonly game: PhoneView["game"];
	readonly data: PhoneView["data"];
	readonly compact: boolean;
	readonly flexible: boolean;
	readonly mall: MallOwnerFull;
	readonly doll: PhoneView["doll"];
	readonly itemSlots: PhoneView["itemSlots"];
	readonly character: string;
	readonly caretWidth: number;
	readonly goodsTitle: boolean;
	readonly later: DialogView["later"];
	resetControls(): void;
	syncControls(): void;
	resetBlocks(): void;
	addBlock( rect: UiRect ): void;
	showErrorBox(): void;
}

/*
================
drawItemMallStep
================
*/
export function drawItemMallStep( view: ItemMallStepView ) {
	const { frame, paint, game, data, mall } = view;
	const renewal = !view.compact ? data.renewalMall : null;
	mall.setRenewal( renewal !== null );
	mall.setNames( data.strings );
	let state = mall.read( game.itemMall );
	if ( !view.flexible ) view.resetControls();
	const mallAdmission = paint.beginWindow( frame );
	frame.paths.push( ...mallMenuArtwork() );
	if ( view.compact ) {
		if ( !view.flexible ) view.resetBlocks();
		drawPhoneMall( frame, paint as unknown as Parameters<typeof drawPhoneMall>[1], {
			data,
			game,
			mall,
			doll: view.doll,
			itemSlots: view.itemSlots,
			modal: !view.flexible,
			mark: mallAdmission
		} );
		view.syncControls();
	} else {
		mall.setPageSize( renewal ? RENEWAL_GOODS_PER_PAGE : MALL_ROWS_PER_PAGE );
		state = mall.read( game.itemMall );
		if ( renewal ) {
			drawRenewalMall( frame, paint as unknown as Parameters<typeof drawRenewalMall>[1], {
				data,
				game,
				mall,
				doll: view.doll,
				itemSlots: view.itemSlots,
				modal: !view.flexible,
				renewal,
				state,
				character: view.character,
				caretWidth: view.caretWidth,
				goodsTitle: view.goodsTitle
			} );
		} else {
			drawClassicMall( frame, paint, {
				data,
				game,
				mall,
				doll: view.doll,
				itemSlots: view.itemSlots,
				modal: !view.flexible,
				state: state as never,
				character: view.character
			} );
		}
		drawMallDialogs( frame, paint as unknown as Parameters<typeof drawMallDialogs>[1], {
			data,
			game,
			mall,
			doll: view.doll,
			itemSlots: view.itemSlots,
			modal: !view.flexible,
			state,
			later: view.later
		} );
		view.syncControls();
		paint.endWindow( frame, mallAdmission, "item-mall" );
	}
	if ( mall.problem() ) {
		const modal = paint.beginWindow( frame );
		view.resetControls();
		view.addBlock( frame.full );
		view.showErrorBox();
		paint.endWindow( frame, [ modal[0], 0, modal[2], modal[3] ], "modal:mall-error" );
	}
}

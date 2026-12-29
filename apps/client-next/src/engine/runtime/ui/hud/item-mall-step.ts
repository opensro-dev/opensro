/*
===========================================================================

item-mall-step.ts - the Item Mall's panel step

The Item Mall panel step: the classic, later renewal and phone windows,
their dialogs and the mall error box. ui.ts keeps the item-mall owner and
passes its control/block callbacks.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { mallMenuArtwork, MALL_ROWS_PER_PAGE } from "@/engine/foundation/ui/item-mall-layout";
import { RENEWAL_GOODS_PER_PAGE } from "@/engine/foundation/ui/renewal-mall";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { type ClassicMallPaint, type ClassicMallView, drawClassicMall } from "./mall-classic-window";
import { drawMallDialogs, type MallDialogView } from "./mall-dialogs";
import type { PhoneMallPaint } from "./mall-phone-pen";
import { drawPhoneMall } from "./mall-phone-window";
import { drawRenewalMall, type RenewalMallWindowView } from "./mall-renewal-window";
import type { MallOwner, MallView } from "./mall-view";

/*
================
MallStepOwner

What the step asks of the mall owner (item-mall.ts) beyond its windows.
================
*/
interface MallStepOwner extends MallOwner {
	setRenewal( on: boolean ): void;
	setNames( names: MallView["data"]["strings"] ): void;
	read( state?: MallView["game"]["itemMall"] ): ClassicMallView["state"] & RenewalMallWindowView["state"];
	problem(): string;
}

/*
================
ItemMallStepView

One frame of the mall panel: the mall owner, the opened window data and
the state the coordinator keeps around it.
================
*/
export interface ItemMallStepView extends Omit<MallView, "mall" | "modal"> {
	readonly frame: UiAuthoredFrame;
	readonly paint: ClassicMallPaint & PhoneMallPaint;
	readonly compact: boolean;
	readonly flexible: boolean;
	readonly mall: MallStepOwner;
	readonly character: string | undefined;
	readonly caretWidth: number;
	readonly goodsTitle: boolean;
	readonly later: MallDialogView["later"];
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
	// The later client's renewal window is the desktop Item Mall whenever the later import published it
	// (renewal-mall-view.ts): this server's default, not Experimental. Without the import the classic window
	// stays, and the phone keeps its own layout. The later rail is the mall's standing rail (#3916).
	const renewal = !view.compact ? data.renewalMall : null;
	mall.setRenewal( renewal !== null );
	mall.setNames( data.strings );
	let state = mall.read( game.itemMall );
	// Underlying windows retain state while the mall is open; the client's CGWndBase input dispatch
	// (client 9FEC50 -> CGInterface_OnWorldMessage 67CCA0) still forwards world pointer events outside
	// CIFItemMall's bounds.
	if ( !view.flexible ) view.resetControls();
	const mallAdmission = paint.beginWindow( frame );
	frame.paths.push( ...mallMenuArtwork() );
	if ( view.compact ) {
		if ( !view.flexible ) view.resetBlocks();
		drawPhoneMall( frame, paint, {
			data,
			game,
			mall,
			doll: view.doll,
			itemSlots: view.itemSlots,
			modal: !view.flexible,
			mark: mallAdmission
		} );
		// A mall whose pictures still load starts its controls anew.
		view.syncControls();
	} else {
		mall.setPageSize( renewal ? RENEWAL_GOODS_PER_PAGE : MALL_ROWS_PER_PAGE );
		state = mall.read( game.itemMall );
		if ( renewal ) {
			drawRenewalMall( frame, paint, {
				data,
				game,
				mall,
				doll: view.doll,
				itemSlots: view.itemSlots,
				modal: !view.flexible,
				renewal,
				state,
				character: view.character ?? "",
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
				state,
				character: view.character
			} );
		}
		drawMallDialogs( frame, paint, {
			data,
			game,
			mall,
			doll: view.doll,
			itemSlots: view.itemSlots,
			modal: !view.flexible,
			state,
			later: view.later
		} );
		// A question over a mall that holds the screen takes its controls.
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

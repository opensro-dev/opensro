/*
===========================================================================

shop-window.ts - draws the merchant shop window

CIFStore (ginterface GDR_STORE, resinfo ifstore.txt): the shop frame, its
four tab buttons, the thirty offer slots and five buyback slots, the page
arrows and the repair buttons. The item frame's narrow buyback strip gets
the port-only fitted label. The tab and page state stays in ui.ts and comes
back clamped.

===========================================================================
*/
import type { GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import { restoreSlotEntry } from "@/engine/foundation/gameplay/commerce";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import { merchantPage } from "@/engine/foundation/ui/merchant";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { AuthoredControlPaint, CloseControlId, UiAuthoredFrame } from "../frame/frame-contract";
import type { HudItemSlotContext } from "./hud-view";

type SlotItem = { readonly icon?: string; readonly name?: string; readonly quantity?: number; } | undefined;

interface LabelFit {
	node: AuthoredControl;
	room: UiRect;
	fontIndex: number;
	lines: readonly string[];
}

const STORE_WIDTH = 388;
const BAG_WIDTH = 254;
const STORE_OFFSET_X = 16;
const STORE_OFFSET_Y = 478;
// The buyback strip's art (com_redeem_window) starts this far left of its
// first slot; a fitted "Repurchase" ends this far before the art.
// GDR_STORE_CHARGY_STATIC (60) right-aligns "Repurchase" (68 pixels) in a
// 43-pixel box at x = 7, so it ran past the window's left edge. Port-only,
// not native (Experimental "Fit window labels"): it is laid in the room
// between the item frame's left edge and the buyback strip's art, centred
// on the strip; no face fits the word there, so it reads "Buy" over "back".
const BUYBACK_STRIP_INSET = 4;
const BUYBACK_LABEL_GAP = 2;
const BUYBACK_SHORT_LABEL = "Buy back";
const SHOP_TABS = 4;
const OFFER_SLOTS = 30;
const BUYBACK_SLOTS = 5;
// 764FFC..76502A -> 5B4750: only a store whose NPC offers repair
// (talkFlags & 8) shows GDR_STORE_BTN_REPAIR (11) and GDR_STORE_BTN_REPAIRALL (12).
const REPAIR_FLAG = 8;

type TabStyle = { family: string; disabled?: boolean; busy?: boolean; client?: UiRect; };

/*
================
ShopWindowPaint

The frame's authored controls and item slots, the shared item effects and
the two callbacks that stay local to ui.ts.
================
*/
export interface ShopWindowPaint extends
	Pick<
		AuthoredControlPaint,
		| "beginWindow"
		| "endWindow"
		| "windowOrigin"
		| "nativeFrame"
		| "nativePage"
		| "nativeSpin"
		| "authoredLabeledButton"
	> {
	nativeItem(
		frame: UiAuthoredFrame,
		slots: HudItemSlotContext,
		spec: { id: string; item: SlotItem; r: UiRect; disabled?: boolean; selected?: boolean; }
	): void;
	itemEffects(
		frame: UiAuthoredFrame,
		slots: HudItemSlotContext,
		spec: { id: string; owned: InventoryItem; r: UiRect; }
	): void;
	nativeTab(
		frame: UiAuthoredFrame,
		spec: { id: string; caption: string; r: UiRect; selected: boolean; style: TabStyle; }
	): void;
	fitLabel(
		frame: UiAuthoredFrame,
		node: AuthoredControl,
		room: UiRect,
		values: readonly string[]
	): LabelFit | undefined;
	drawFittedLabel( frame: UiAuthoredFrame, fit: LabelFit ): void;
	drawPickPet( frame: UiAuthoredFrame, closeX: number, closeY: number ): void;
}

/*
================
ShopWindowView

One frame of the shop: its layouts, the live shop state, the tab and page
the caller keeps, the target guard, the items slots context and the text
lookups.
================
*/
export interface ShopWindowView {
	readonly root: AuthoredControl;
	readonly page: AuthoredLayout;
	readonly game: GameplayState | null | undefined;
	readonly itemSlots: HudItemSlotContext;
	readonly tab: number;
	readonly pageIndex: number;
	readonly branchTabs: readonly number[] | undefined;
	readonly compact: boolean;
	readonly hasPickPet: boolean;
	readonly copy: ( key: string ) => string;
	readonly localize: ( symbol: string | undefined, fallback: string ) => string;
}

/*
================
ShopWindowResult

The tab and page the merchant projection clamped; the caller writes them
back.
================
*/
export interface ShopWindowResult {
	readonly tab: number;
	readonly page: number;
}

/*
================
drawShopWindow
================
*/
export function drawShopWindow(
	frame: UiAuthoredFrame,
	draw: ShopWindowPaint,
	view: ShopWindowView
): ShopWindowResult {
	const { root, page, game, copy } = view;
	const admission = draw.beginWindow( frame ),
		shop = game?.shop,
		[px, py] = draw.windowOrigin( frame, {
			name: "Shop",
			initial: [
				Math.max( 0, frame.w - STORE_WIDTH - BAG_WIDTH - STORE_OFFSET_X ),
				Math.max( 0, frame.h - STORE_OFFSET_Y ),
				root.rect[2],
				root.rect[3]
			]
		} );
	const valid = !!shop && shop.npc === game?.target && !shop.error,
		busy = !!game?.inventoryPending;
	draw.nativeFrame( frame, {
		node: root,
		px,
		py,
		caption: shop?.name ?? "",
		closeId: panelCloseId( "Shop" )
	} );
	const repurchase = page.GDR_STORE_CHARGY_STATIC!,
		strip = page.GDR_STORE_ICON_SLOT_01!,
		repurchaseLeft = px + page.GDR_STORE_FRAME!.rect[0],
		repurchaseFit = draw.fitLabel(
			frame,
			repurchase,
			[
				repurchaseLeft,
				py + strip.rect[1],
				px + strip.rect[0] - BUYBACK_STRIP_INSET - BUYBACK_LABEL_GAP - repurchaseLeft,
				strip.rect[3]
			],
			[ copy( repurchase.text ), BUYBACK_SHORT_LABEL ]
		);
	draw.nativePage( frame, {
		layout: page,
		px,
		py,
		exclude: repurchaseFit ? [ repurchase.id ] : []
	} );
	if ( repurchaseFit ) draw.drawFittedLabel( frame, repurchaseFit );
	if ( view.compact ) {
		frame.controls.push( {
			id: "shop-scroll-area",
			kind: "region",
			label: "Shop items",
			rect: [ px + 18, py + 60, 227, 219 ]
		} );
	}
	const projection = merchantPage( shop, view.tab, view.pageIndex, view.branchTabs );
	const { tabs, pages } = projection;
	for ( let i = 0; i < Math.min( SHOP_TABS, tabs.length ); i++ ) {
		const def = shop?.tabs?.find( t => t.index === tabs[i] );
		draw.nativeTab( frame, {
			id: "shop-tab:" + tabs[i],
			caption: view.localize( def?.labelSymbol, copy( def?.labelSymbol ?? "" ) ),
			r: [ px + 16 + i * 56, py + 38, 56, 24 ],
			selected: tabs[i] === projection.tab,
			// 5B22B3: shop content insets are 4, 4, 7, 4. A pending buy or
			// sell only locks the tabs until the answer: busy, not greyed.
			style: { family: "com_short_tab", busy, client: [ 4, 4, 7, 4 ] }
		} );
	}
	for ( let i = 0; i < OFFER_SLOTS; i++ ) {
		const e = projection.slots[i], node = page["GDR_STORE_SLOT_" + (100 + i)]!;
		draw.nativeItem( frame, view.itemSlots, {
			id: e ? "shop-offer:" + e.index : "shop-empty:" + i,
			item: e?.item,
			r: authoredRect( node, px, py ),
			disabled: !valid || busy || !e
		} );
		const offered = e?.item.items?.find( item => item.refObjId === e.item.refObjId );
		if ( e && offered ) {
			draw.itemEffects( frame, view.itemSlots, {
				id: "shop-offer:" + e.index,
				owned: offered,
				r: authoredRect( node, px, py )
			} );
		}
	}
	for ( let i = 0; i < BUYBACK_SLOTS; i++ ) {
		const entry = restoreSlotEntry( shop?.buyback ?? [], i ),
			index = shop?.buyback?.indexOf( entry! ) ?? -1,
			node = page["GDR_STORE_ICON_SLOT_0" + (i + 1)]!;
		draw.nativeItem( frame, view.itemSlots, {
			id: entry ? "shop-buyback:" + index : "shop-buyback-empty:" + i,
			item: entry,
			r: authoredRect( node, px, py ),
			disabled: !valid || busy || !entry
		} );
		if ( entry?.item ) {
			draw.itemEffects( frame, view.itemSlots, {
				id: "shop-buyback:" + index,
				owned: entry.item,
				r: authoredRect( node, px, py )
			} );
		}
	}
	draw.nativeSpin( frame, {
		node: page.GDR_STORE_SPIN_PAGE!,
		px,
		py,
		previous: "shop-prev",
		next: "shop-next",
		page: projection.page,
		pages
	} );
	if ( (game?.targetCapabilities ?? 0) & REPAIR_FLAG ) {
		for ( const node of [ page.GDR_STORE_BTN_REPAIR!, page.GDR_STORE_BTN_REPAIRALL! ] ) {
			draw.authoredLabeledButton( frame, {
				node,
				ox: px,
				oy: py,
				// The control name, not its numeric resource id, names the button.
				id: "shop-repair:" + node.name,
				caption: copy( node.text ),
				disabled: !valid || busy
			} );
		}
	}
	if ( view.hasPickPet ) draw.drawPickPet( frame, px + root.rect[2] - 26, py + 10 );
	draw.endWindow( frame, admission, "service:Shop" );
	return { tab: projection.tab, page: projection.page };
}

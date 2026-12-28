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
import type { CloseControlId, UiAuthoredFrame } from "../frame/frame-contract";

type TabStyle = { family: string; disabled?: boolean; busy?: boolean; client?: UiRect; };
type SlotItem = { readonly icon?: string; readonly name?: string; readonly quantity?: number; } | undefined;

const STORE_WIDTH = 388;
const STORE_OFFSET_X = 16;
const STORE_OFFSET_Y = 478;
const BUYBACK_STRIP_INSET = 4;
const BUYBACK_LABEL_GAP = 2;
const BUYBACK_SHORT_LABEL = "Buy back";
const REPAIR_FLAG = 8;

/*
================
ShopWindowPaint

The step's bound drawing helpers, lent by ui.ts.
================
*/
export interface ShopWindowPaint {
	beginWindow(): readonly [number, number, number, number];
	endWindow( admission: readonly [number, number, number, number], owner?: string ): void;
	windowOrigin( name: string, initial: readonly [number, number, number, number] ): UiRect;
	nativeFrame(
		node: AuthoredControl,
		px: number,
		py: number,
		caption: string,
		closeId: CloseControlId
	): void;
	nativePage( layout: AuthoredLayout, px: number, py: number, exclude?: readonly number[] ): void;
	nativeTab( id: string, caption: string, r: UiRect, selected: boolean, style: TabStyle ): void;
	nativeItem( id: string, item: SlotItem, r: UiRect, disabled?: boolean, selected?: boolean ): void;
	nativeSpin(
		node: AuthoredControl,
		px: number,
		py: number,
		previous: string,
		next: string,
		page: number,
		pages: number
	): void;
	authoredLabeledButton(
		node: AuthoredControl,
		px: number,
		py: number,
		id: string,
		caption: string,
		disabled?: boolean
	): void;
	itemEffects( id: string, item: InventoryItem, r: UiRect ): void;
	fitLabel( node: AuthoredControl, room: UiRect, values: readonly string[] ): boolean;
	drawFittedLabel(): void;
	drawPickPet( closeX: number, closeY: number ): void;
}

/*
================
ShopWindowView

One frame of the shop: its layouts, the live shop state, the tab and page
the caller keeps, the target guard and the text lookups.
================
*/
export interface ShopWindowView {
	readonly root: AuthoredControl;
	readonly page: AuthoredLayout;
	readonly game: GameplayState | null | undefined;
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
	const admission = draw.beginWindow(),
		shop = game?.shop,
		[px, py] = draw.windowOrigin( "Shop", [
			Math.max( 0, frame.w - STORE_WIDTH - 254 - STORE_OFFSET_X ),
			Math.max( 0, frame.h - STORE_OFFSET_Y ),
			root.rect[2],
			root.rect[3]
		] );
	const valid = !!shop && shop.npc === game?.target && !shop.error,
		busy = !!game?.inventoryPending;
	draw.nativeFrame( root, px, py, shop?.name ?? "", panelCloseId( "Shop" ) );
	// GDR_STORE_CHARGY_STATIC (60) right-aligns "Repurchase" (68 pixels) in a
	// 43-pixel box at x = 7, so it ran past the window's left edge. Port-only,
	// not native (Experimental "Fit window labels"): it is laid in the room
	// between the item frame's left edge and the buyback strip's art, centred
	// on the strip; no face fits the word there, so it reads "Buy" over "back".
	// The lines go after the page: its opaque background tile would cover them.
	const repurchase = page.GDR_STORE_CHARGY_STATIC!,
		strip = page.GDR_STORE_ICON_SLOT_01!,
		repurchaseLeft = px + page.GDR_STORE_FRAME!.rect[0],
		repurchaseFit = draw.fitLabel( repurchase, [
			repurchaseLeft,
			py + strip.rect[1],
			px + strip.rect[0] - BUYBACK_STRIP_INSET - BUYBACK_LABEL_GAP - repurchaseLeft,
			strip.rect[3]
		], [ copy( repurchase.text ), BUYBACK_SHORT_LABEL ] );
	draw.nativePage( page, px, py, repurchaseFit ? [ repurchase.id ] : [] );
	if ( repurchaseFit ) draw.drawFittedLabel();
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
	for ( let i = 0; i < Math.min( 4, tabs.length ); i++ ) {
		const def = shop?.tabs?.find( t => t.index === tabs[i] );
		draw.nativeTab(
			"shop-tab:" + tabs[i],
			view.localize( def?.labelSymbol, copy( def?.labelSymbol ?? "" ) ),
			[ px + 16 + i * 56, py + 38, 56, 24 ],
			tabs[i] === projection.tab,
			// 5B22B3: shop content insets are 4, 4, 7, 4. A pending buy or
			// sell only locks the tabs until the answer: busy, not greyed.
			{ family: "com_short_tab", busy, client: [ 4, 4, 7, 4 ] }
		);
	}
	for ( let i = 0; i < 30; i++ ) {
		const e = projection.slots[i], node = page["GDR_STORE_SLOT_" + (100 + i)]!;
		draw.nativeItem(
			e ? "shop-offer:" + e.index : "shop-empty:" + i,
			e?.item,
			authoredRect( node, px, py ),
			!valid || busy || !e
		);
		const offered = e?.item.items?.find( item => item.refObjId === e.item.refObjId );
		if ( e && offered ) draw.itemEffects( "shop-offer:" + e.index, offered, authoredRect( node, px, py ) );
	}
	for ( let i = 0; i < 5; i++ ) {
		const entry = restoreSlotEntry( shop?.buyback ?? [], i ),
			index = shop?.buyback?.indexOf( entry! ) ?? -1,
			node = page["GDR_STORE_ICON_SLOT_0" + (i + 1)]!;
		draw.nativeItem(
			entry ? "shop-buyback:" + index : "shop-buyback-empty:" + i,
			entry,
			authoredRect( node, px, py ),
			!valid || busy || !entry
		);
		if ( entry?.item ) draw.itemEffects( "shop-buyback:" + index, entry.item, authoredRect( node, px, py ) );
	}
	draw.nativeSpin( page.GDR_STORE_SPIN_PAGE!, px, py, "shop-prev", "shop-next", view.pageIndex, pages );
	if ( (game?.targetCapabilities ?? 0) & REPAIR_FLAG ) {
		for ( const node of [ page.GDR_STORE_BTN_REPAIR!, page.GDR_STORE_BTN_REPAIRALL! ] ) {
			draw.authoredLabeledButton(
				node,
				px,
				py,
				// The control name, not its numeric resource id, names the button.
				"shop-repair:" + node.name,
				copy( node.text ),
				!valid || busy
			);
		}
	}
	if ( view.hasPickPet ) draw.drawPickPet( px + root.rect[2] - 26, py + 10 );
	draw.endWindow( admission, "service:Shop" );
	return { tab: projection.tab, page: projection.page };
}

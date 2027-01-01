/*
===========================================================================

storage-window.ts - draws the warehouse window

CIFStorageRoom (ginterface GDR_STORAGEROOM, resinfo ifstorageroom.txt): one
page of thirty slots, the page arrows, and the stored gold with its button.
The open page stays with storage-panel.ts and the title bar's sort and
move-all buttons with storage-take-all-hud.ts; ui.ts takes the clicks.

===========================================================================
*/
import { authoredRect, type AuthoredControl, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { moneyPresentation } from "@/engine/foundation/ui/money-presentation";
import { storagePages, storageSlotControlId } from "@/engine/foundation/ui/storage-panel";
import { STORAGE_PAGE_SLOTS } from "@/engine/foundation/gameplay/storage-room";
import type { PanelCloseId } from "@/engine/foundation/ui/panels";
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { HudItemSlotContext, ItemCellPaint } from "./hud-view";
import { drawContainerSort, drawStorageTakeAllButtons } from "./storage-take-all-hud";

const PANEL = "Storage";
const MONEY_TEXT = "GDR_STORAGE_STA_MONEY";
const MONEY_BUTTON = "GDR_STORAGE_BTN_MONEY";
const PAGE_SPIN = "GDR_STORAGE_SPIN_PAGE";
const GOLD_LABEL = "UIIT_STT_GOLD";
// It opens left of the docked bag, over the bottom bar.
const BAG_WIDTH = 388;
const BAG_GAP = 8;
const BOTTOM_OFFSET = 478;
// The close button's place, which the sort button is laid out from.
const CLOSE_RIGHT = 26;
const CLOSE_TOP = 10;

type StoragePaint = AuthoredControlPaint & Pick<ItemCellPaint, "nativeItem">;

/*
================
StorageView

One frame of the window: root is its frame, layout its page, and page the
page of slots shown. itemSlots is the state every item slot shares.
================
*/
interface StorageView {
	readonly root: AuthoredControl;
	readonly layout: AuthoredLayout;
	readonly closeId: PanelCloseId;
	readonly game: GameplayState | null | undefined;
	readonly page: number;
	readonly itemSlots: HudItemSlotContext;
}

/*
================
drawTitleButtons

The port-only sort and move-all buttons, once the room answered.
================
*/
function drawTitleButtons( frame: UiAuthoredFrame, draw: AuthoredControlPaint, view: StorageView, at: UiRect ) {
	const { game } = view, [px, py, rootWidth] = at;
	if ( game?.storage?.phase !== "open" ) return;
	drawContainerSort( frame, draw, game, "storage", px + rootWidth - CLOSE_RIGHT, py + CLOSE_TOP );
	drawStorageTakeAllButtons( frame, { px, py, rootWidth, game, hover: frame.hover, pressed: frame.pressed } );
}

/*
================
drawStorageWindow
================
*/
export function drawStorageWindow( frame: UiAuthoredFrame, draw: StoragePaint, view: StorageView ) {
	const { root, layout, game, page } = view, room = game?.storage, capacity = room?.capacity ?? 0;
	const busy = !!game?.inventoryPending || room?.phase !== "open";
	const [, , width, height] = root.rect, nodes = Object.values( layout );
	const spin = layout[PAGE_SPIN], button = layout[MONEY_BUTTON], money = layout[MONEY_TEXT];
	const slotIds = Array.from( { length: STORAGE_PAGE_SLOTS }, ( _, i ) => storageSlotControlId( i ) );
	const live = [ spin, button, money ].flatMap( node => node ? [ node.id ] : [] );
	const mark = draw.beginWindow( frame );
	const [px, py] = draw.windowOrigin( frame, {
		name: PANEL,
		initial: [
			Math.max( 0, frame.w - BAG_WIDTH - width - BAG_GAP ),
			Math.max( 0, frame.h - BOTTOM_OFFSET ),
			width,
			height
		]
	} );

	draw.nativeFrame( frame, { node: root, px, py, caption: frame.copy( root.text ), closeId: view.closeId } );
	drawTitleButtons( frame, draw, view, [ px, py, width, height ] );
	draw.nativePage( frame, { layout, px, py, exclude: [ ...slotIds, ...live ] } );
	for ( const [i, id] of slotIds.entries() ) {
		const node = nodes.find( n => n.id === id ), slot = page * STORAGE_PAGE_SLOTS + i;
		if ( !node ) continue;
		draw.nativeItem( frame, view.itemSlots, {
			id: "storage-slot:" + slot,
			item: room?.items.find( row => row.slot === slot ),
			r: authoredRect( node, px, py ),
			disabled: busy || slot >= capacity
		} );
	}
	if ( spin ) {
		const pages = storagePages( capacity );
		draw.nativeSpin( frame, {
			node: spin,
			px,
			py,
			previous: "storage-prev",
			next: "storage-next",
			page,
			pages,
			keepsCarry: true
		} );
	}
	if ( button ) {
		const label = frame.copy( GOLD_LABEL );
		draw.authoredButton( frame, { node: button, ox: px, oy: py, id: "storage-gold", label, disabled: busy } );
	}
	if ( money && room ) {
		const { text, color } = moneyPresentation( room.gold );
		draw.authoredText( frame, { node: { ...money, color }, ox: px, oy: py, value: text } );
	}
	draw.endWindow( frame, mark, "service:" + PANEL );
}

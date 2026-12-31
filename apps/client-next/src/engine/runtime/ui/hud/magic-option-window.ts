/*
===========================================================================

magic-option-window.ts - draws the smith's window for avatar magic options

CIFGrantMagicAttributeWnd (6EB3E0; ginterface GDR_GRANT_MAGIC_ATTRIBUTE,
resinfo ifgrantmagicattributewnd.txt): the item slot and its free option
count, five option rows with their scrollbar, Confirm and Cancel. The row
choice and the scroll offset stay with magic-option-hud.ts; ui.ts takes the
clicks, the wheel and the drags.

===========================================================================
*/
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import {
	avatarMagicOptionCount,
	avatarMagicOptionsForItem,
	avatarMagicOptionText,
	avatarPartSymbol,
	grantableAvatarPart,
	type AvatarMagicOption
} from "@/engine/foundation/gameplay/avatar-magic-option";
import { authoredRect, type AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import type { GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredWindowPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { HudItemSlotContext, ItemCellPaint } from "./hud-view";

// The authored controls: the buttons, the item slot, its count line, the
// scroll manager's area and the first of the five option rows.
const CONFIRM_NODE = 5, CANCEL_NODE = 6, SLOT_NODE = 8, COUNT_NODE = 9, LIST_NODE = 32, FIRST_ROW_NODE = 40;
// The controls drawn below with live values, left out of the page's chrome.
const LIVE_CONTROLS = [ CONFIRM_NODE, CANCEL_NODE, SLOT_NODE, COUNT_NODE, 40, 41, 42, 43, 44 ] as const;
// The window opens left of the inventory: its width, the gap between the
// two, and the shared top edge above the screen's bottom.
const INVENTORY_WIDTH = 388, INVENTORY_GAP = 8, INVENTORY_TOP = 478;
// 6EB3E0 backs every row with gil_bar02; the chosen row is selected.
const ROW_SELECTED = nativeImage( "Media/interface/guild/gil_bar02_select.ddj" );
const ROW_PLAIN = nativeImage( "Media/interface/guild/gil_bar02_deselect.ddj" );
// A row's text starts and ends this far inside it.
const ROW_INSET = 8;
// The scrollbar's width at the list's right edge, and its arrows' height
// above and below the track.
const SCROLL_WIDTH = 16, SCROLL_TOP = 16, SCROLL_ENDS = 48;

type MagicOptionPaint = AuthoredWindowPaint & Pick<ItemCellPaint, "nativeItem">;

/*
================
MagicOptionView

One frame of the window. panel names its placement, rows is how many
options the list shows, choice the picked option and the first shown row,
pending that an item use is waiting. itemSlots is the state every item slot
shares.
================
*/
interface MagicOptionView {
	readonly panel: string;
	readonly grant: NonNullable<GameplayState["magicOption"]>;
	readonly item: InventoryItem | undefined;
	readonly choice: { readonly codename: string | null; readonly top: number; };
	readonly rows: number;
	readonly pending: boolean;
	readonly itemSlots: HudItemSlotContext;
}

/*
================
OptionPage

The placed window its parts draw into.
================
*/
interface OptionPage {
	readonly frame: UiAuthoredFrame;
	readonly draw: AuthoredWindowPaint;
	readonly ox: number;
	readonly oy: number;
	readonly at: ( id: number ) => AuthoredControl | undefined;
}

/*
================
drawCount

6EA540: "<part> - <ADD_COUNT>: <free><UNIT>". The English line is wider than
its static, and the number stands at its end. Port-only, not native (label
fitting): it wraps onto two lines inside the static's columns.
================
*/
function drawCount( page: OptionPage, item: InventoryItem | undefined ) {
	const { frame, draw, ox, oy } = page, node = page.at( COUNT_NODE );
	const part = item ? grantableAvatarPart( item.typeFlags ) : null;
	const symbol = part === null ? null : avatarPartSymbol( part );
	if ( !node || !item || !symbol ) return;
	const free = (item.tooltip?.fields.maxMagicOptions51c ?? 0) - avatarMagicOptionCount( item );
	const value = frame.copy( symbol ) + " - " + frame.copy( "UIIT_STT_AVATAR_MAGICOPTION_ADD_COUNT" ) + ": " + free +
		frame.copy( "UIIT_STT_UNIT" );
	draw.authoredText( frame, { node, ox, oy, value, clipToControl: true, label: true } );
}

/*
================
drawRow

One option row's bar, and its text and control when an option fills it.
================
*/
function drawRow(
	page: OptionPage,
	row: { node: AuthoredControl; option: AvatarMagicOption | undefined; chosen: boolean; disabled: boolean; }
) {
	const { frame } = page, option = row.option, r = authoredRect( row.node, page.ox, page.oy );
	if ( frame.resources.has( ROW_SELECTED ) && frame.resources.has( ROW_PLAIN ) ) {
		frame.quads.push( {
			rect: r,
			texture: row.chosen ? ROW_SELECTED : ROW_PLAIN,
			uv: [ 0, 0, 1, 1 ],
			color: frame.white,
			clip: frame.full
		} );
	}
	if ( !option ) return;
	const inner: UiRect = [ r[0] + ROW_INSET, r[1], r[2] - 2 * ROW_INSET, r[3] ];
	const line = avatarMagicOptionText( option.codename, option.value, frame.copy );
	frame.quads.push( ...frame.text.quads( line, inner, frame.full, frame.white, { vAlign: 1 } ) );
	frame.controls.push( {
		id: "magic-option-row:" + option.codename,
		label: option.codename,
		rect: r,
		kind: "button",
		disabled: row.disabled,
		selected: row.chosen
	} );
}

/*
================
drawScrollbar
================
*/
function drawScrollbar( page: OptionPage, view: MagicOptionView, count: number ) {
	const { frame } = page, list = page.at( LIST_NODE );
	if ( !list || count <= view.rows ) return;
	const r = authoredRect( list, page.ox, page.oy );
	const bar = chatScrollbar(
		"magic-option",
		[ r[0] + r[2] - SCROLL_WIDTH, r[1] + SCROLL_TOP, SCROLL_WIDTH, r[3] - SCROLL_ENDS ],
		count,
		view.rows,
		count - view.rows - view.choice.top,
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...bar.paths );
	frame.quads.push( ...bar.quads );
	frame.controls.push( ...bar.controls );
}

/*
================
drawOptions

The option rows. The scroll manager's area takes the wheel; it is pushed
before the rows so a row stays the topmost control under the cursor.
================
*/
function drawOptions( page: OptionPage, view: MagicOptionView, busy: boolean ) {
	const { frame } = page, choice = view.choice, list = page.at( LIST_NODE );
	const options = avatarMagicOptionsForItem( view.grant.parts, view.item );
	frame.paths.push( ROW_SELECTED, ROW_PLAIN );
	if ( list ) {
		const rect = authoredRect( list, page.ox, page.oy );
		frame.controls.push( { id: "magic-option-list", label: "Magic option list", rect, kind: "region" } );
	}
	for ( let i = 0; i < view.rows; i++ ) {
		const node = page.at( FIRST_ROW_NODE + i ), option = options[choice.top + i];
		const chosen = !!option && option.codename === choice.codename;
		if ( node ) drawRow( page, { node, option, chosen, disabled: busy } );
	}
	drawScrollbar( page, view, options.length );
}

/*
================
labeledButton
================
*/
function labeledButton( page: OptionPage, nodeId: number, id: string, disabled: boolean ) {
	const { frame, draw, ox, oy } = page, node = page.at( nodeId );
	if ( !node ) return;
	draw.authoredLabeledButton( frame, { node, ox, oy, id, caption: frame.copy( node.text ), disabled } );
}

/*
================
drawMagicOptionWindow

The frame's close and the authored Cancel are separate native controls
with one action.
================
*/
export function drawMagicOptionWindow( frame: UiAuthoredFrame, draw: MagicOptionPaint, view: MagicOptionView ) {
	const layout = frame.hud?.windows.ifgrantmagicattributewnd, root = frame.hud?.root.GDR_GRANT_MAGIC_ATTRIBUTE;
	if ( !layout || !root ) return;
	const [, , width, height] = root.rect, nodes = Object.values( layout ), item = view.item;
	const initial: UiRect = [
		Math.max( 0, frame.w - INVENTORY_WIDTH - width - INVENTORY_GAP ),
		Math.max( 0, frame.h - INVENTORY_TOP ),
		width,
		height
	];
	const mark = draw.beginWindow( frame );
	const [ox, oy] = draw.windowOrigin( frame, { name: view.panel, initial } );
	const page: OptionPage = { frame, draw, ox, oy, at: id => nodes.find( node => node.id === id ) };
	const busy = view.pending || view.grant.phase !== "idle", slot = page.at( SLOT_NODE );

	const caption = frame.copy( root.text );
	draw.nativeFrame( frame, { node: root, px: ox, py: oy, caption, closeId: "magic-option-close" } );
	draw.nativePage( frame, { layout, px: ox, py: oy, exclude: LIVE_CONTROLS } );
	if ( slot ) {
		const r = authoredRect( slot, ox, oy );
		draw.nativeItem( frame, view.itemSlots, { id: "magic-option-slot", item, r, disabled: busy } );
	}
	drawCount( page, item );
	drawOptions( page, view, busy );
	labeledButton( page, CONFIRM_NODE, "magic-option-confirm", busy || !item || !view.choice.codename );
	labeledButton( page, CANCEL_NODE, "magic-option-cancel", false );
	draw.endWindow( frame, mark, "service:" + view.panel );
}

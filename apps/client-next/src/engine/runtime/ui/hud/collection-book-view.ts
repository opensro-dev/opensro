/*
===========================================================================

collection-book-view.ts - draws the Collection Book windows

#4898, a v1.188 port. Turns the window's state (hud/collection-book-hud.ts)
into a flat list of draw operations and paints them, with both windows'
chrome, through the frame primitives ui.ts lends. Geometry and art are the later client's own
res_ui layouts (scripts/vsro/import_vsro_res_layouts.py publishes
nifcollectionwnd.2dt and nifcollectionitemstory.2dt with the art they
name), read here by control key so the window follows the authored file:

  - nifcollectionwnd (CNIFCollectionWnd, root 210): the theme list
    (CNIFCollectionThemeParent 1087, its seven CNIFCollectionThemeSlot
    bars), the collection grid (CNIFCollectionItemParent 1112, its eight
    CNIFCollectionItemSlot cards 52/57/61/65/69/73/77/81 with the lattice
    outline 1001 and the "?" card 1002), and the description box 1103;
  - nifcollectionitemstory (CNIFCollectionItemStoryWnd, root 212): the
    talisman's card, its name (27) and its story (14).

The empty state is the layout's own: every CNIFCollectionItemSlot's
picture child 1002 (type 5) is authored with
interface/ifcommon/com_collection_deco_window.ddj, a card drawn with a
"?" (the archive's own art), so an unregistered slot keeps that authored
picture and a registered one replaces it with the catalogue's big icon.
The sibling 1003 is com_collection_effect.ddj, a 13-frame reveal strip;
the port draws no reveal animation. The seven authored theme bars hold
the four themes the catalogue names; a theme past the fourth is never
shown, and the remaining authored rows stay empty. The window's own
frame is the HUD's window chrome (the layout's root frame is the same
mframe_wnd piece), so no second ring is drawn here; below it, each
window's authored background stack (the bg tiles and the int_window_
ring under the root) is drawn as authored - without it the interior
stood flat black, which is #5818's report.

===========================================================================
*/

import { imageUrlStem, nativeImageFile } from "@/engine/foundation/assets/native-image-path";
import type { CollectionBookHudState, CollectionBookSlotModel } from "@/engine/contracts/collection-book";
import type { UiRect } from "@/engine/contracts/ui";
import type { UiFrame, WindowOpsPaint } from "../frame/frame-contract";
import type { WindowOp } from "@/engine/foundation/ui/window-ops";
import {
	RES_LAYOUT_TYPE_STRETCH,
	resLayoutFramePrefix,
	resLayoutImagePath,
	type ResLayout,
	type ResLayoutControl
} from "@/engine/foundation/ui/res-layout";
import { restingScrollOps } from "@/engine/foundation/ui/vertical-scroll";
import { NARROW_FONT_INDEX } from "@/engine/foundation/rendering/ui-glyphs";
import { textBoardLines, textBoxParagraphs, textLines } from "@/engine/foundation/ui/text-lines";

type Color = readonly [number, number, number, number];

// The archive root the layouts' frame stems sit under (interface/...).
const ARCHIVE_ROOT = "Media/";
const WHITE: Color = [ 1, 1, 1, 1 ];
// The theme's count in the collection header: gold once it is complete.
const GOLD: Color = [ 1, 222 / 255, 0, 1 ];

// The retail 12-pixel UI font's line box, one row per pitch in a
// CIFTextBox or text board (text-lines.ts breaks the rows; ui-glyphs.ts:
// the board's line box is the font height plus 5).
const LINE_PITCH = 15;
// The least pitch of lines in the narrow face.
const NARROW_PITCH = 12;
// How far a text in the narrow face stays from its board's right edge.
const BOARD_INSET = 4;
// The CNIFBarWnd pieces' own widths (com_bar01_ 4x24, com_bar02_ 12x24;
// battle-arena-view.ts reads the same class's art).
const ROW_PIECE = 4;
const HEADER_PIECE = 12;
// The header captions start past the bar's left piece.
const HEADER_TEXT_INSET = 6;

// The window's control keys (scripts/vsro/res_ui_layout.py paths).
const THEME_PARENT = "1087";
const THEME_BACKDROP = "1087/8";
const THEME_TILE = "1087/11";
const THEME_HEADER = "1087/143";
const THEME_END = "1087/980";
// The theme list's and the grid's CNIFVerticalScroll (.2dt type 13).
const THEME_SCROLL = "1087/145";
const CONTENT_PARENT = "1112";
const CONTENT_BACKDROP = "1112/10";
const CONTENT_TILE = "1112/13";
const CONTENT_HEADER = "1112/144";
const CONTENT_END = "1112/979";
const CONTENT_SCROLL = "1112/983";
const DESCRIPTION_BACKDROP = "1103/9";
const DESCRIPTION_TILE = "1103/12";
const DESCRIPTION_BODY = "1103/53";
// Each window's authored background stack under its root frame, in
// creation order: a bg tile, the int_window_ ring, a second bg tile
// (nifcollectionwnd 2/6/7; the story window's 2/4/5).
const WINDOW_BACKGROUND = [ "2", "6", "7" ];
const STORY_BACKGROUND = [ "2", "4", "5" ];
// The story window's controls.
const STORY_BACKDROP = "3";
const STORY_TILE = "7";
const STORY_OUTLINE = "25";
const STORY_CARD = "26";
const STORY_NAME = "27";
const STORY_BODY = "14";
const STORY_CLOSE = "6";
// The main window's Close button (com_mid_button02).
const WINDOW_CLOSE = "992";
// The window's own Close (992) has its own control id: the HUD chrome's
// title-bar X already carries panelCloseId( "Collection Book" ), and one
// frame may hold an id once (the runtime refuses a duplicate). The UI's
// activate handler closes the panel for either.
export const COLLECTION_BOOK_CLOSE_ID = "collection-book-close";
// A Close button's caption when its key resolves to nothing.
const CLOSE_CAPTION = "Close";
// The title bar's X, from the window's top right corner.
const CHROME_CLOSE_RIGHT = 26, CHROME_CLOSE_TOP = 10;

/*
================
CollectionBookViewInput
================
*/
export interface CollectionBookViewInput {
	readonly origin: readonly [number, number];
	readonly state: CollectionBookHudState;
	readonly copy: ( key: string ) => string;
	// A string's width in the HUD's font 0: the description and story
	// boxes break their rows at their own widths with it.
	readonly measure: ( value: string, fontIndex?: number ) => number;
	readonly window: ResLayout;
	readonly story: ResLayout;
	// The story window's top left while a registered slot is open, or
	// null while none is (drawCollectionBook places it).
	readonly storyOrigin: readonly [number, number] | null;
}

/*
================
collectionBookWindowSize

The main window's authored size (root 210, 683x395); a build without
the layout keeps the same size so the chrome still stands.
================
*/
export function collectionBookWindowSize( window: ResLayout | null ): readonly [number, number] {
	return window ? [ window.root.rect[2], window.root.rect[3] ] : [ 683, 395 ];
}

/*
================
collectionBookStorySize

The story window's authored size (root 212, 454x568).
================
*/
export function collectionBookStorySize( story: ResLayout | null ): readonly [number, number] {
	return story ? [ story.root.rect[2], story.root.rect[3] ] : [ 454, 568 ];
}

/*
================
collectionBookStoryOrigin

The story window's top left beside the main window. Both layouts share
one authored coordinate space, so the story stands at the main window's
origin plus the offset between the two authored roots (story root 212 at
467,118 beside window root 210 at 245,139 in the published layouts). The
renderer centres the main window and remembers drags; the companion
rides that origin instead of the screen centre, where it would cover the
book's own list and description (#5959).
================
*/
export function collectionBookStoryOrigin(
	window: ResLayout,
	story: ResLayout,
	mainOrigin: readonly [number, number]
): readonly [number, number] {
	return [
		mainOrigin[0] + story.root.rect[0] - window.root.rect[0],
		mainOrigin[1] + story.root.rect[1] - window.root.rect[1]
	];
}

/*
================
control

One authored control by its key path; a layout missing it is a broken
import, never a silent gap.
================
*/
function control( layout: ResLayout, key: string ): ResLayoutControl {
	const node = layout.controls[key];
	if ( !node ) throw Error( `Collection Book layout ${layout.name} has no control ${key}` );
	return node;
}

/*
================
childrenOf

The children of a parent with one class name, in authored (id) order:
the theme bars and the item cards.
================
*/
function childrenOf( layout: ResLayout, parent: string, className: string ): ResLayoutControl[] {
	return control( layout, parent ).children
		.map( key => layout.controls[key]! )
		.filter( child => child.className === className )
		.sort( ( a, b ) => a.id - b.id );
}

/*
================
boardText

A text board's lines, cut at the board. Port-only: a text with more rows than
the board shows takes the narrow face and breaks between words, since the
rows it lost named who gives the collection's reward.
================
*/
function boardText( value: string, board: UiRect, measure: CollectionBookViewInput["measure"] ): WindowOp[] {
	const [left, top, width, height] = board;
	let fontIndex = 0, pitch = LINE_PITCH, lines = textBoardLines( value, width, line => measure( line ) );
	if ( lines.length * LINE_PITCH > height ) {
		fontIndex = NARROW_FONT_INDEX;
		const rows = textBoxParagraphs( value ).map( row => row.trim() ).join( "\n" );
		lines = textLines( rows, width - BOARD_INSET, line => measure( line, fontIndex ) );
		pitch = Math.max( NARROW_PITCH, Math.min( LINE_PITCH, Math.floor( height / lines.length ) ) );
	}
	return lines.map( ( line, index ) => ({
		kind: "text",
		value: line,
		rect: [ left, top + index * pitch, width, pitch ],
		color: WHITE,
		hAlign: 0,
		vAlign: 1,
		clip: board,
		fontIndex
	}) );
}

/*
================
collectionBookView
================
*/
export function collectionBookView( input: CollectionBookViewInput ): WindowOp[] {
	const { origin, state, copy, measure, window, story, storyOrigin } = input;
	const [ox, oy] = origin;
	const ops: WindowOp[] = [];
	const model = state.model;
	const themes = model?.themes ?? [];
	const selected = themes.find( theme => theme.id === state.theme ) ?? themes[0];
	const open = state.story === null ? undefined : selected?.slots.find( slot => slot.slot === state.story );
	const rowControls = childrenOf( window, THEME_PARENT, "CNIFCollectionThemeSlot" );
	const cardControls = childrenOf( window, CONTENT_PARENT, "CNIFCollectionItemSlot" );
	// Every caption the rows and cards show, resolved once: the row and
	// card callbacks below only place them.
	const themeLabels: string[] = [];
	for ( const theme of themes ) themeLabels.push( copy( theme.nameKey ) || theme.codeName );
	const cardLabels: string[] = [];
	for ( const slot of selected?.slots ?? [] ) cardLabels.push( copy( slot.nameKey ) || slot.codeName );

	/*
	================
	scrollBar

	An authored CNIFVerticalScroll as verticalScrollPieces reads it: its
	placed x and y, and its height as the thumb's travel (the arrows sit
	outside, which fills the list's rows exactly: 1087/145 spans rows
	220-384, 1112/983 the grid's 218-476).
	================
	*/
	function scrollBar( node: ResLayoutControl ): readonly [number, number, number] {
		const rect = at( node );
		return [ rect[0], rect[1], rect[3] ];
	}

	/*
	================
	at

	A control's rect below the draw origin: the record holds absolute
	layout coordinates, the window stands at `origin`.
	================
	*/
	function at( node: ResLayoutControl ): UiRect {
		return [
			ox + node.rect[0] - window.root.rect[0],
			oy + node.rect[1] - window.root.rect[1],
			node.rect[2],
			node.rect[3]
		];
	}

	/*
	================
	text
	================
	*/
	function text( value: string, rect: UiRect, color: Color = WHITE, hAlign = 0, vAlign = 1 ) {
		if ( value ) ops.push( { kind: "text", value, rect, color, hAlign, vAlign } );
	}

	/*
	================
	image
	================
	*/
	function image( path: string, rect: UiRect ) {
		if ( path ) ops.push( { kind: "image", path, rect } );
	}

	/*
	================
	bar

	One CNIFBarWnd (.2dt type 15): its left and right pieces at their own
	widths, the middle stretched between. A chosen row swaps com_bar01_
	for com_bar01select_ (the class's own rule; 5844C0 swaps the arena's
	rows the same way).
	================
	*/
	function bar( node: ResLayoutControl, rect: UiRect, selectedRow: boolean, piece: number ) {
		const stem = imageUrlStem( resLayoutImagePath( node.texture ) ).replace( /left$/, "" );
		const base = selectedRow ? stem.replace( "com_bar01_", "com_bar01select_" ) : stem;
		image( nativeImageFile( base + "left" ), [ rect[0], rect[1], piece, rect[3] ] );
		image( nativeImageFile( base + "mid" ), [ rect[0] + piece, rect[1], rect[2] - 2 * piece, rect[3] ] );
		image( nativeImageFile( base + "right" ), [ rect[0] + rect[2] - piece, rect[1], piece, rect[3] ] );
	}

	/*
	================
	background

	One window's authored background stack, bottom first: a frame
	naming a .ddj tiles, a frame naming a piece family (the int_window_
	ring) frames - the title window's picture rule. The HUD chrome
	draws the root's mframe_wnd; this stack is the textured interior
	the layout paints inside it.
	================
	*/
	function background(
		layout: ResLayout,
		keys: readonly string[],
		place: ( node: ResLayoutControl ) => UiRect
	) {
		for ( const key of keys ) {
			const node = control( layout, key ), rect = place( node );
			if ( node.frame.endsWith( ".ddj" ) ) {
				const path = resLayoutImagePath( node.frame );
				if ( path ) ops.push( { kind: "tile", path, rect } );
			} else if ( node.frame ) {
				ops.push( { kind: "frame", prefix: ARCHIVE_ROOT + node.frame, rect } );
			}
		}
	}

	/*
	================
	panel

	One authored panel: its black-square backdrop ring and its tile.
	================
	*/
	function panel( backdrop: string, tile: string ) {
		const ring = control( window, backdrop );
		ops.push( borderOp( ring, at( ring ) ) );
		const body = control( window, tile ), path = resLayoutImagePath( body.frame || body.texture );
		if ( path ) ops.push( { kind: "tile", path, rect: at( body ) } );
	}

	/*
	================
	drawCard

	One CNIFCollectionItemSlot: the big icon of a registered slot or the
	native "?" card of an unregistered one, then the lattice outline.
	The card's click opens the story only while it holds one.
	================
	*/
	function drawCard( card: ResLayoutControl, slot: CollectionBookSlotModel | undefined, label: string ) {
		const picture = card.children.map( key => window.controls[key]! ).find( node => node.type === 5 );
		const outline = card.children.map( key => window.controls[key]! ).find( node =>
			node.type === RES_LAYOUT_TYPE_STRETCH
		);
		const cardRect = at( card ), pictureRect = picture ? at( picture ) : cardRect;
		if ( slot?.registered ) image( slot.icon, pictureRect );
		else if ( picture ) image( resLayoutImagePath( picture.texture ), pictureRect );
		if ( outline ) {
			ops.push( borderOp( outline, at( outline ) ) );
		}
		if ( slot?.registered ) {
			ops.push( {
				kind: "button",
				id: "collection-book-slot:" + slot.slot,
				label,
				rect: cardRect,
				texture: "",
				color: WHITE,
				selected: open?.slot === slot.slot
			} );
		}
	}

	// The theme list: the authored rows carry the catalogue's themes in
	// order, a chosen one on its select bar.
	background( window, WINDOW_BACKGROUND, at );
	panel( THEME_BACKDROP, THEME_TILE );
	const themeHeader = control( window, THEME_HEADER );
	const themeHeaderRect = at( themeHeader );
	bar( themeHeader, themeHeaderRect, false, HEADER_PIECE );
	text(
		copy( themeHeader.textKey ),
		[ themeHeaderRect[0] + HEADER_TEXT_INSET, themeHeaderRect[1], themeHeaderRect[2] - 2 * HEADER_PIECE, 24 ]
	);
	image( resLayoutImagePath( control( window, THEME_END ).texture ), at( control( window, THEME_END ) ) );
	rowControls.forEach( ( row, index ) => {
		const theme = themes[index];
		bar( row, at( row ), theme !== undefined && theme === selected, ROW_PIECE );
		const nameNode = row.children.map( key => window.controls[key]! ).find( node => node.type === 5 );
		// A name wider than its static is cut at the static's edge, never
		// drawn over the scroll bar (the CIFStatic text board's own size).
		const label = themeLabels[index] ?? "";
		if ( theme && nameNode && label ) {
			const name = at( nameNode ), bar = at( row );
			const board: UiRect = [ name[0], bar[1], name[2], bar[3] ];
			ops.push( { kind: "text", value: label, rect: name, color: WHITE, hAlign: 0, vAlign: 1, clip: board } );
		}
		// The row's click opens that theme; an authored row past the
		// catalogue's fourth has no theme and no click.
		if ( theme ) {
			ops.push( {
				kind: "button",
				id: "collection-book-theme:" + theme.id,
				label: themeLabels[index] ?? "",
				rect: at( row ),
				texture: "",
				color: WHITE,
				selected: theme === selected
			} );
		}
	} );

	ops.push( ...restingScrollOps( scrollBar( control( window, THEME_SCROLL ) ) ) );

	// The collection grid: the selected theme's eight slots, the
	// registered ones lit with their big icon and a click that opens
	// the story, the rest on the native "?" card.
	panel( CONTENT_BACKDROP, CONTENT_TILE );
	const contentHeader = control( window, CONTENT_HEADER );
	const contentHeaderRect = at( contentHeader );
	bar( contentHeader, contentHeaderRect, false, HEADER_PIECE );
	text(
		copy( contentHeader.textKey ),
		[ contentHeaderRect[0] + HEADER_TEXT_INSET, contentHeaderRect[1], contentHeaderRect[2] - 2 * HEADER_PIECE, 24 ]
	);
	image( resLayoutImagePath( control( window, CONTENT_END ).texture ), at( control( window, CONTENT_END ) ) );
	if ( selected ) {
		text(
			`${selected.count}/${selected.completeNum}`,
			[ contentHeaderRect[0], contentHeaderRect[1], contentHeaderRect[2] - HEADER_PIECE - 2, 24 ],
			selected.accomplished ? GOLD : WHITE,
			2,
			1
		);
	}
	cardControls.forEach( ( card, index ) => drawCard( card, selected?.slots[index], cardLabels[index] ?? "" ) );
	ops.push( ...restingScrollOps( scrollBar( control( window, CONTENT_SCROLL ) ) ) );

	// The description box: the selected theme's own words.
	panel( DESCRIPTION_BACKDROP, DESCRIPTION_TILE );
	if ( selected ) {
		const bodyRect = at( control( window, DESCRIPTION_BODY ) );
		// The body is a CNIFEdit (.2dt type 6, a CNIFTextBoard): native
		// breaks per glyph and draws inside the board, never past the box.
		ops.push( ...boardText( copy( selected.descKey ), bodyRect, measure ) );
	}

	// The window's own Close (992, com_mid_button02), which closes the
	// panel as its title-bar X does.
	const windowClose = control( window, WINDOW_CLOSE );
	captionButton( COLLECTION_BOOK_CLOSE_ID, copy( windowClose.textKey ), windowClose, at( windowClose ) );

	// The story window while a registered slot is open: the talisman's
	// card, its name and its story.
	if ( open && storyOrigin ) {
		const [sx, sy] = storyOrigin;
		const storyAt = ( node: ResLayoutControl ): UiRect => [
			sx + node.rect[0] - story.root.rect[0],
			sy + node.rect[1] - story.root.rect[1],
			node.rect[2],
			node.rect[3]
		];
		background( story, STORY_BACKGROUND, storyAt );
		const backdrop = control( story, STORY_BACKDROP );
		ops.push( borderOp( backdrop, storyAt( backdrop ) ) );
		const tile = control( story, STORY_TILE ), tilePath = resLayoutImagePath( tile.frame || tile.texture );
		if ( tilePath ) ops.push( { kind: "tile", path: tilePath, rect: storyAt( tile ) } );
		const outline = control( story, STORY_OUTLINE );
		ops.push( borderOp( outline, storyAt( outline ) ) );
		image( open.icon, storyAt( control( story, STORY_CARD ) ) );
		// The story's title is the talisman's display name (SN_<codename>,
		// the key the item rows stage), never its server codename.
		text( `[${copy( open.nameKey ) || open.codeName}]`, storyAt( control( story, STORY_NAME ) ) );
		const storyBody = storyAt( control( story, STORY_BODY ) );
		// Story 14 is a CNIFEdit too: the description's text-board rule.
		ops.push( ...boardText( copy( open.storyKey ), storyBody, measure ) );
		// The story window's own close (control 6, com_mid_button02).
		const close = control( story, STORY_CLOSE );
		captionButton( "collection-book-story-close", copy( close.textKey ), close, storyAt( close ) );
	}

	return ops;

	/*
	================
	captionButton

	An authored button with its caption: the op loop draws a button's art
	and hit box but never its label, so the caption is its own text op,
	centred on the face (the arena's button() does the same). Without it
	the Close buttons stood empty.
	================
	*/
	function captionButton( id: string, caption: string, node: ResLayoutControl, rect: UiRect ) {
		const label = caption || CLOSE_CAPTION;
		const texture = resLayoutImagePath( node.texture );
		ops.push( { kind: "button", id, label, rect, texture, color: WHITE, selected: false } );
		ops.push( { kind: "text", value: label, rect, color: WHITE, hAlign: 1, vAlign: 1 } );
	}
}

/*
================
borderOp

A control's border op by its .2dt class, as native's
CNIFLayout_CreateControlByType picks it: a CNIFStretch (the black
square, the lattice outline) is the six-piece stretch border, every
other framed control the eight-piece frame ring. The renderer's op loop
names each piece from a game path (ui.ts framePart), so the prefix is
the archive stem, never resLayoutFramePrefix's public URL: that one was
wrapped a second time and every border of the window drew nothing.
================
*/
function borderOp( node: ResLayoutControl, rect: UiRect ): WindowOp {
	const prefix = ARCHIVE_ROOT + node.frame;
	return node.type === RES_LAYOUT_TYPE_STRETCH ? { kind: "stretch", prefix, rect } : { kind: "frame", prefix, rect };
}

/*
================
CollectionBookWindow

One frame of the book. layouts is null in a build whose import never ran:
the chrome still opens and closes.
================
*/
export interface CollectionBookWindow extends Pick<CollectionBookViewInput, "state" | "copy" | "measure"> {
	readonly layouts: { readonly window: ResLayout; readonly story: ResLayout; } | null;
}

/*
================
drawStoryChrome

Beside the book at the layouts' authored offset (collectionBookStoryOrigin),
not the screen centre; the player may drag it from there.
================
*/
function drawStoryChrome(
	frame: UiFrame,
	draw: WindowOpsPaint,
	book: { window: ResLayout; story: ResLayout; origin: readonly [number, number]; title: string; }
): readonly [number, number] {
	const [width, height] = collectionBookStorySize( book.story );
	const [left, top] = collectionBookStoryOrigin( book.window, book.story, book.origin );
	const [x, y] = draw.windowOrigin( frame, {
		name: "Collection Book: story",
		initial: [ Math.max( 0, left ), Math.max( 0, top ), width, height ]
	} );
	draw.windowBox( frame, { title: book.title, x, y, width, height } );
	return [ x, y ];
}

/*
================
drawCollectionBook

The later client's own nifcollectionwnd window in the HUD's window chrome,
with the story window beside it while a registered slot is open.
================
*/
export function drawCollectionBook( frame: UiFrame, draw: WindowOpsPaint, view: CollectionBookWindow ) {
	const { layouts, state, copy, measure } = view;
	const mark = draw.beginWindow( frame ), [width, height] = collectionBookWindowSize( layouts?.window ?? null );
	const [x, y] = draw.windowOrigin( frame, {
		name: "Collection Book",
		initial: [ (frame.w - width) / 2, (frame.h - height) / 2, width, height ]
	} );
	draw.windowBox( frame, { title: copy( "UIIT_PAG_COLLECTION_WINDOW" ), x, y, width, height } );
	draw.closeButton( frame, x + width - CHROME_CLOSE_RIGHT, y + CHROME_CLOSE_TOP, "close-window:Collection Book" );
	if ( layouts ) {
		const origin = [ x, y ] as const, title = copy( "UIIT_PAG_COLLECTION_SCENARIO_BOOK" );
		const storyOrigin = state.story === null ? null : drawStoryChrome( frame, draw, { ...layouts, origin, title } );
		draw.paintWindowOps( frame, collectionBookView( { origin, state, copy, measure, ...layouts, storyOrigin } ) );
	}
	draw.endWindow( frame, mark );
}

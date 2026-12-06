/*
===========================================================================

title-window-view.ts - the Title window as draw operations

The later client's title window (#3502), shipped on, drawn from its own
res_ui layout: v1.696 title_main.2dt (CNIFTitleWnd, root 750), published
by scripts/vsro/import_v1696_res_layouts.py with the art it names. This
module turns the window's state - the worker's feed
(contracts/title-window.ts), the picked title, the chosen category and
the first visible row - into a flat list of draw operations in the
later windows' op shapes (hud/battle-arena-view.ts); the renderer (ui.ts)
paints them inside the HUD's window chrome and owns nothing else of the
window. The window is the "Title" panel.

What the v1.696 client does, read from its binary:

  - E26FE0 opens on the Title tab: the title page 200 shows, the
    achievement page 400 and its category column 130 hide, and the
    title column 140 shows six category buttons.
  - E31BC0 fills the seven CNIFTitleWnd_TitleSlot rows (300 + 10 * i)
    from the owned titles whose category byte matches the chosen one
    (6 lists them all), from the list's first row; slots past the
    last stay hidden.
  - E2E6E0 draws one slot: the name in 302 and the category's mini
    icon in 303 (title_icon_mini_all/quest/unique/match/event for
    categories 0-4); the lock mark 301 stays hidden.
  - E2DF50 picks a row and writes its description into the text box
    216 (CIFTitle_BuildTitleTooltip).
  - E2EC60 writes the worn title into 203, or UIIT_STT_TITLE_UNTITLE.
  - E30F20 enables Use Title (219) only for a picked title that is not
    the one worn; E30ED0 enables Remove Title (226) only while one is.

The achievement page has no port behind it: its tab is drawn off and
does nothing. The description box carries the title's name and when
it was granted; the later window's feat line has no grant source in
the snapshot and is not drawn.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { TitleWindowFeed, TitleWindowRow } from "@/engine/contracts/title-window";
import { imageFace, nativeImage } from "@/engine/foundation/assets/native-image-path";
import { frameParts } from "@/engine/foundation/ui/frame-ring";
import { titleGrantedText, titleLabel } from "@/engine/foundation/gameplay/title-format";
import { resLayoutImagePath, type ResLayout, type ResLayoutControl } from "@/engine/foundation/ui/res-layout";
import type { BattleArenaOp } from "./battle-arena-view";

type Color = readonly [number, number, number, number];

// The archive root the layout's frame stems sit under (interface/...).
const ARCHIVE_ROOT = "Media/";
const WHITE: Color = [ 1, 1, 1, 1 ];
const GREY: Color = [ 150 / 255, 150 / 255, 150 / 255, 1 ];
// The captions over the list and the description, and the picked name.
const GOLD: Color = [ 1, 222 / 255, 0, 1 ];

// The authored root's size (750: 467x366); a build without the layout
// keeps it so the chrome still stands.
const FALLBACK_SIZE = [ 467, 366 ] as const;
// The visible slots (E31BC0 walks seven) and their control ids.
export const TITLE_WINDOW_PAGE_ROWS = 7;
const FIRST_SLOT = 300;
const SLOT_STRIDE = 10;
// A slot's name (302) and mini icon (303) below its own id.
const SLOT_NAME = 2;
const SLOT_ICON = 3;
// The category every title lists under (E31BC0 tests 0x768 == 6).
export const TITLE_CATEGORY_ALL = 6;
// The face a held button draws: the chosen category and the picked slot
// stay lit (_focus), so the choice reads at a glance.
const HELD_FACE = "_focus";
// A live button's pressed face.
const PRESS_FACE = "_press";
// The title column's category buttons, top to bottom, and the category
// each chooses: 136 (title_button_ok) lists every title, 131-135 the
// five categories (E26890 names them UIIT_STT_TITLE_CATEGORY_0..4).
const CATEGORY_BUTTONS = [
	[ "140/136", TITLE_CATEGORY_ALL ],
	[ "140/131", 0 ],
	[ "140/132", 1 ],
	[ "140/133", 2 ],
	[ "140/134", 3 ],
	[ "140/135", 4 ]
] as const;
// E2E6E0's mini icons by category byte.
const MINI_ICONS = [ "all", "quest", "unique", "match", "event" ] as const;
const MINI_ICON_STEM = "interface/title/title_icon_mini_";
// The tabs: Title on, Achievement off (no port behind it).
const TITLE_TAB = "110";
const ACHIEVEMENT_TAB = "120";
const TAB_ON_STEM = "interface/ifcommon/com_long_tab_on.ddj";
// The title page's controls (title_main.2dt keys).
const CATEGORY_COLUMN = "140";
const LIST_BACKDROP = "218";
const PAGE = "200";
const PAGE_HEAD = "200/212";
const CURRENT_LABEL = "200/210";
const CURRENT_RING = "200/201";
const CURRENT_TILE = "200/202";
const CURRENT_VALUE = "200/203";
const MENU_BAR = "200/204";
const NAME_HEADER = "200/228";
const INFO_HEADER = "200/229";
const INFO_RING = "200/213";
const INFO_TILE = "200/214";
const INFO_BODY = "200/216";
const LIST_SCROLL = "200/217";
const USE_BUTTON = "200/219";
const REMOVE_BUTTON = "200/226";
// The faces a caption may take, widest first: the HUD's face 0, then
// the retail narrow face (ui-glyphs.ts NARROW_FONT_INDEX).
const WIDE_FACE = 0;
const NARROW_FACE = 1;
// The clear margin a caption keeps inside its control on each side: the
// tab and button art draw their own bevel there.
const CAPTION_PAD = 3;
// The description box's line pitch (the 12-pixel UI font's line box)
// and its text inset.
const LINE_PITCH = 15;
const BODY_INSET = 4;

// Captions whose keys the v1.696 text table does not carry.
const FALLBACK_COPY: Readonly<Record<string, string>> = {
	UIIT_STT_TITLE_TITLE: "Title",
	UIIT_STT_ACHIEVE: "Achievement",
	UIIT_STT_TITLE_USE_TITLE: "Current Title",
	UIIT_STT_TITLE_USE: "Use Title",
	UIIT_STT_TITLE_TITLEOFF: "Remove Title",
	UIIT_STT_TITLE_NAME: "Title Name",
	UIIT_STT_TITLE_INFO: "Description",
	UIIT_STT_TITLE_UNTITLE: "None"
};

// The window's control ids (title-window-hud.ts routes them).
export const TITLE_WINDOW_WEAR = "title-window-wear";
export const TITLE_WINDOW_UNTITLE = "title-window-untitle";
export const TITLE_WINDOW_ROW = "title-window-row:";
export const TITLE_WINDOW_CATEGORY = "title-window-category:";

/*
================
TitleWindowOp

One draw operation, in screen pixels: the later windows' shapes
(pictures, rings, text, buttons) and the list's scrollbar, a hit area
as well as pixels.
================
*/
export type TitleWindowOp =
	| BattleArenaOp
	| {
		readonly kind: "scrollbar";
		readonly id: string;
		readonly rect: UiRect;
		readonly total: number;
		readonly page: number;
		readonly value: number;
	};

/*
================
TitleWindowViewInput

What the window draws this frame: where its root stands, the feed (null
while the shard has sent no answer), the picked title's id, the chosen
category, the first visible row, the layout (null while it loads) and
the text table.
================
*/
export interface TitleWindowViewInput {
	readonly origin: readonly [number, number];
	readonly feed: TitleWindowFeed | null;
	readonly selectedId: number;
	readonly category: number;
	readonly firstRow: number;
	readonly layout: ResLayout | null;
	readonly copy: ( key: string ) => string;
	// A string's width in pixels in one face, for fitting captions.
	readonly measure: ( value: string, fontIndex: number ) => number;
}

/*
================
TitleWindowView

The operations, the list's geometry the renderer's wheel and thumb
routing scrolls by, and the ids its visible rows carried (the row
picks read them).
================
*/
export interface TitleWindowView {
	readonly ops: readonly TitleWindowOp[];
	readonly list: { readonly rect: UiRect; readonly total: number; readonly page: number; };
	readonly ids: readonly number[];
}

/*
================
titleWindowSize

The window's authored size (root 750).
================
*/
export function titleWindowSize( layout: ResLayout | null ): readonly [number, number] {
	return layout ? [ layout.root.rect[2], layout.root.rect[3] ] : FALLBACK_SIZE;
}

/*
================
titleRowLabel

One title's name: the format's bracketed label, or the id itself where
the server's table carries no label for it.
================
*/
export function titleRowLabel( row: TitleWindowRow ): string {
	return titleLabel( row.format ) || `Title ${row.id}`;
}

/*
================
titleRowsIn

The owned titles one category lists, in grant order (E31BC0).
================
*/
export function titleRowsIn( rows: readonly TitleWindowRow[], category: number ): TitleWindowRow[] {
	return rows.filter( row => category === TITLE_CATEGORY_ALL || row.category === category );
}

/*
================
titleWindowView

The whole window as operations; none while the layout loads (the
chrome ui.ts draws still stands).
================
*/
export function titleWindowView( input: TitleWindowViewInput ): TitleWindowView {
	const { layout, feed, copy, measure } = input;
	const listed = titleRowsIn( feed?.rows ?? [], input.category );
	const firstRow = Math.min( input.firstRow, Math.max( 0, listed.length - TITLE_WINDOW_PAGE_ROWS ) );
	const visible = listed.slice( firstRow, firstRow + TITLE_WINDOW_PAGE_ROWS );
	if ( !layout ) {
		return { ops: [], list: { rect: [ 0, 0, 0, 0 ], total: 0, page: TITLE_WINDOW_PAGE_ROWS }, ids: [] };
	}
	const ops: TitleWindowOp[] = [];
	const [ox, oy] = input.origin;
	// Every caption the window shows, resolved once from the text table.
	const captions: Record<string, string> = {};
	for ( const key of Object.keys( FALLBACK_COPY ) ) captions[key] = copy( key ) || FALLBACK_COPY[key]!;
	const copied = ( key: string ) => captions[key] ?? "";

	/*
	================
	node

	One authored control by its key path; a layout missing it is a
	broken import, never a silent gap.
	================
	*/
	function node( key: string ): ResLayoutControl {
		const found = layout!.controls[key];
		if ( !found ) throw Error( `Title layout has no control ${key}` );
		return found;
	}

	/*
	================
	at

	A control's rect below the draw origin: the record holds absolute
	layout coordinates, the root stands at `origin`.
	================
	*/
	function at( control: ResLayoutControl ): UiRect {
		return [
			ox + control.rect[0] - layout!.root.rect[0],
			oy + control.rect[1] - layout!.root.rect[1],
			control.rect[2],
			control.rect[3]
		];
	}

	/*
	================
	art
	================
	*/
	function art( stem: string ): string {
		return resLayoutImagePath( stem, layout!.images );
	}

	/*
	================
	picture

	A control's own picture: a bg_tile frame tiles, a ring frame (an
	int_window_ or com_blacksquare_ stem) draws its eight pieces, a
	texture stretches over the rect.
	================
	*/
	function picture( key: string ) {
		const control = node( key ), rect = at( control );
		if ( control.frame.endsWith( ".ddj" ) ) ops.push( { kind: "tile", path: art( control.frame ), rect } );
		else if ( control.frame ) ops.push( { kind: "frame", prefix: ARCHIVE_ROOT + control.frame, rect } );
		if ( control.texture ) ops.push( { kind: "image", path: art( control.texture ), rect } );
	}

	/*
	================
	caption

	One line of text fitted to its box: face 0 when it fits, the narrow
	face when that fits, else the narrow face cut with an ellipsis. The
	authored boxes were sized for the retail client's smaller glyphs, so
	a caption never spills out of, nor is silently cut by, its control.
	================
	*/
	function caption( value: string, rect: UiRect, color: Color, hAlign: number ) {
		if ( !value ) return;
		const base = { kind: "text", value, rect, color, hAlign, vAlign: 1, clip: rect } as const;
		const room = rect[2] - 2 * CAPTION_PAD;
		if ( measure( value, WIDE_FACE ) <= room ) {
			ops.push( base );
			return;
		}
		const narrow = measure( value, NARROW_FACE ) <= room;
		ops.push(
			narrow ? { ...base, fontIndex: NARROW_FACE } : { ...base, fontIndex: NARROW_FACE, overflow: "ellipsis" }
		);
	}

	/*
	================
	label
	================
	*/
	function label( key: string, value: string, color: Color = WHITE, hAlign = 0 ) {
		caption( value, at( node( key ) ), color, hAlign );
	}

	/*
	================
	button

	An authored button: live with its focus and press faces, or its
	_disable face and greyed caption with no hit area. `held` draws it
	pressed (the chosen category, the picked slot).
	================
	*/
	function button( key: string, id: string, text: string, enabled: boolean, held = false ) {
		const control = node( key ), rect = at( control ), texture = art( control.texture );
		if ( !enabled ) {
			ops.push( { kind: "image", path: imageFace( texture, "_disable" ), rect } );
			caption( text, rect, GREY, 1 );
			return;
		}
		ops.push( {
			kind: "button",
			id,
			label: text,
			rect,
			texture: held ? imageFace( texture, HELD_FACE ) : texture,
			color: WHITE,
			selected: held
		} );
		caption( text, rect, WHITE, 1 );
	}

	// The tabs and the category column (E26FE0's Title tab).
	const titleTab = node( TITLE_TAB );
	ops.push( { kind: "image", path: art( TAB_ON_STEM ), rect: at( titleTab ) } );
	label( TITLE_TAB, copied( titleTab.textKey ), WHITE, 1 );
	picture( ACHIEVEMENT_TAB );
	label( ACHIEVEMENT_TAB, copied( node( ACHIEVEMENT_TAB ).textKey ), GREY, 1 );
	picture( CATEGORY_COLUMN );
	for ( const [key, category] of CATEGORY_BUTTONS ) {
		button( key, TITLE_WINDOW_CATEGORY + category, "", true, input.category === category );
	}

	// The page: its backdrop, the worn title's field, the list header.
	picture( LIST_BACKDROP );
	picture( PAGE );
	picture( PAGE_HEAD );
	label( CURRENT_LABEL, copied( "UIIT_STT_TITLE_USE_TITLE" ), GOLD );
	picture( CURRENT_RING );
	picture( CURRENT_TILE );
	const worn = feed?.rows.find( row => row.id === feed.wornId );
	label( CURRENT_VALUE, worn ? titleRowLabel( worn ) : copied( "UIIT_STT_TITLE_UNTITLE" ), WHITE, 1 );
	picture( MENU_BAR );
	label( NAME_HEADER, copied( "UIIT_STT_TITLE_NAME" ), GOLD, 1 );
	label( INFO_HEADER, copied( "UIIT_STT_TITLE_INFO" ), GOLD, 1 );
	picture( INFO_RING );
	picture( INFO_TILE );

	// The seven slots (E31BC0, E2E6E0).
	visible.forEach( ( row, i ) => {
		const id = FIRST_SLOT + i * SLOT_STRIDE;
		const slotKey = `${PAGE}/${id}`;
		const held = row.id === input.selectedId;
		button( slotKey, TITLE_WINDOW_ROW + i, "", true, held );
		const icon = MINI_ICONS[row.category] ?? MINI_ICONS[0];
		ops.push( {
			kind: "image",
			path: art( MINI_ICON_STEM + icon + ".ddj" ),
			rect: at( node( `${slotKey}/${id + SLOT_ICON}` ) )
		} );
		label( `${slotKey}/${id + SLOT_NAME}`, titleRowLabel( row ), held ? GOLD : WHITE );
	} );
	const slotRect = at( node( `${PAGE}/${FIRST_SLOT}` ) );
	const list: UiRect = [ slotRect[0], slotRect[1], slotRect[2], slotRect[3] * TITLE_WINDOW_PAGE_ROWS ];
	if ( listed.length > TITLE_WINDOW_PAGE_ROWS ) {
		ops.push( {
			kind: "scrollbar",
			id: "title-window-scroll",
			rect: at( node( LIST_SCROLL ) ),
			total: listed.length,
			page: TITLE_WINDOW_PAGE_ROWS,
			// The bar counts down from the top row the list shows last:
			// chatScrollbar's value names rows below the thumb.
			value: listed.length - TITLE_WINDOW_PAGE_ROWS - firstRow
		} );
	}

	// The picked title's description (E2DF50 into 216).
	const picked = feed?.rows.find( row => row.id === input.selectedId );
	if ( picked ) {
		const body = at( node( INFO_BODY ) );
		const lines = [ titleRowLabel( picked ), titleGrantedText( picked.grantedAtMs ) ];
		lines.forEach( ( value, i ) => {
			const rect: UiRect = [
				body[0] + BODY_INSET,
				body[1] + BODY_INSET + i * LINE_PITCH,
				body[2] - 2 * BODY_INSET,
				LINE_PITCH
			];
			caption( value, rect, i ? GREY : WHITE, 0 );
		} );
	}

	// Use Title (E30F20) and Remove Title (E30ED0).
	const wornId = feed?.wornId ?? 0;
	button( USE_BUTTON, TITLE_WINDOW_WEAR, copied( "UIIT_STT_TITLE_USE" ), !!picked && picked.id !== wornId );
	button( REMOVE_BUTTON, TITLE_WINDOW_UNTITLE, copied( "UIIT_STT_TITLE_TITLEOFF" ), wornId !== 0 );

	return {
		ops,
		list: { rect: list, total: listed.length, page: TITLE_WINDOW_PAGE_ROWS },
		ids: visible.map( row => row.id )
	};
}

/*
================
titleWindowPictures

Every picture path the ops name, for the frame's asset admission: each
live button's three faces (a held button draws its focus face, so its
plain face is recovered first: no "_focus_focus" is ever asked for)
and each frame ring's parts.
================
*/
export function titleWindowPictures( ops: readonly TitleWindowOp[] ): string[] {
	const out = new Set<string>();
	for ( const op of ops ) {
		if ( op.kind === "tile" || op.kind === "image" ) out.add( op.path );
		else if ( op.kind === "frame" ) {
			for ( const part of frameParts() ) out.add( nativeImage( op.prefix + part + ".ddj" ) );
		} else if ( op.kind === "button" && op.texture ) {
			const plain = op.selected ? plainFace( op.texture ) : op.texture;
			out.add( plain );
			out.add( imageFace( plain, HELD_FACE ) );
			out.add( imageFace( plain, PRESS_FACE ) );
		}
	}
	return [ ...out ];
}

/*
================
plainFace

A held button's face with its held suffix taken off (imageFace's
inverse for HELD_FACE).
================
*/
function plainFace( texture: string ): string {
	const at = texture.lastIndexOf( HELD_FACE );
	return at < 0 ? texture : texture.slice( 0, at ) + texture.slice( at + HELD_FACE.length );
}

/*
================
titleWindowWarmArt

The window's chrome, declared at world entry (#5467) so its first open
decodes nothing: the pictures of the window as it first opens (no feed
answer yet, every category), from the same view that draws it.
================
*/
export function titleWindowWarmArt( layout: ResLayout ): string[] {
	const view = titleWindowView( {
		origin: [ 0, 0 ],
		feed: null,
		selectedId: 0,
		category: TITLE_CATEGORY_ALL,
		firstRow: 0,
		layout,
		copy: () => "",
		measure: () => 0
	} );
	return titleWindowPictures( view.ops );
}

/*
===========================================================================

party-matching-window.ts - draws the Party Matching window

CIFPartyMatch (resinfo ifpartymatch.txt, its rows ifpartymatchslot.txt):
the search form, twelve listings with their scrollbar, the page arrows and
the six buttons. party-matching-hud.ts owns the state and takes the clicks.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import {
	PARTY_PURPOSE_KEYS,
	type PartyListing,
	partyMatchButtons,
	type PartyMatching
} from "@/engine/foundation/gameplay/party-matching";
import {
	type AuthoredControl,
	type AuthoredLayout,
	authoredPaintOrder,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { barChrome, barParts } from "@/engine/foundation/ui/bar";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { frameRing, nativeFrameParts } from "@/engine/foundation/ui/frame-ring";
import { matchingSlots } from "@/engine/foundation/ui/matching-slots";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import { EXP_SHARE } from "@/engine/foundation/ui/party-options";
import { partyMatchColumnCell } from "@/engine/foundation/ui/party-match-columns";
import type { AuthoredFormPaint, UiAuthoredFrame } from "../frame/frame-contract";
import {
	type createPartyMatchingHud,
	PARTY_MATCHING_ROWS,
	PARTY_MATCHING_TRACK,
	PARTY_SEARCH_LEVEL_LENGTH,
	PARTY_SEARCH_NAME_LENGTH
} from "./party-matching-hud";

const PANEL = "Party Matching";
// The panels under this name share one place: the last one stays up until the
// next one's art has loaded (frame/admission.ts).
const OWNER = "primary";
const IFCOMMON = "Media/interface/ifcommon/";
const FRAME_PREFIX = "Media/interface/frame/mframe_wnd_";
const WIDTH = 785;
const HEIGHT = 480;
const TITLE: UiRect = [ 10, 12, 765, 12 ];
const CLOSE_AT = [ 759, 10 ] as const;

// Control ids of ifpartymatch.txt.
const RANGE_SEPARATOR = 43;
const NAME_EDIT = 47;
const LEAST_LEVEL_EDIT = 49;
// GDR_PARTYMATCH_SLOTLIST_DUMY (gil_shape): the header's end above the
// scrollbar; the original draws its art without the "L" placeholder.
const HEADER_CAP = 68;
// The buttons that work whatever is listed: search, refresh and the headers.
const SEARCH = 55;
const REFRESH = 56;
const FIRST_HEADER = 60;
const LAST_HEADER = 67;

// GDR_PARTYMATCH_SCROLL (id 26, x 743) runs beside the twelve slots
// (y 144-421) in the original (org_ss/party_matching.png): a 16-pixel arrow
// at each end and the thumb's track between them.
const SCROLL: UiRect = [ 743, 160, 16, PARTY_MATCHING_TRACK ];
const PAGE_ARROW_TOP = 437;
const PAGE_ARROW_SIZE = 16;
const PREVIOUS_LEFT = 360;
const NEXT_LEFT = 394;
const PAGE_NUMBER: UiRect = [ 376, 441, 18, 12 ];
const PAGE_NUMBER_FONT = 2;
const CENTERED = 1;

// The search form's open purpose list: its box, border and line height.
const PURPOSES: UiRect = [ 253, 95, 100, 74 ];
const PURPOSES_BORDER = 2;
const PURPOSE_LINE = 14;
const PURPOSES_COLOR: UiQuad["color"] = [ 0, 0, 0, 1 ];

// 63D500 tints all eight slot children (ids 10-17, the MARK icon included)
// 0xFF87E9FF for the own listing. Port-only, not native: members get the tint
// on their leader's listing too.
const CURRENT_COLOR: UiQuad["color"] = [ 135 / 255, 233 / 255, 1, 1 ];
// PartyListing.type's EXP share bit, and the party size with and without it.
const SHARED_SIZE = 8;
const PLAIN_SIZE = 4;

/*
================
PartyMatchingView

character is the player's name, names the skin's own captions ("No.", "CHN"
under the later interface). memberCard draws the right-clicked listing's
members beside its row; null while the later client's card is off.
================
*/
export interface PartyMatchingView {
	readonly game: GameplayState | null | undefined;
	readonly character: string;
	readonly hud: ReturnType<typeof createPartyMatchingHud>;
	readonly names: ( key: string ) => string;
	readonly memberCard: (( anchor: UiRect ) => void) | null;
	readonly edit: (
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; value: string; maxLength: number; }
	) => void;
}

/*
================
PartyMatchingPage

The window's corner and layout, with the state its parts share.
================
*/
interface PartyMatchingPage {
	readonly px: number;
	readonly py: number;
	readonly layout: AuthoredLayout;
	readonly match: PartyMatching | undefined;
	readonly state: ReturnType<PartyMatchingView["hud"]["state"]>;
}

/*
================
enabledButtons
================
*/
function enabledButtons( { game, character }: PartyMatchingView ): ( id: number ) => boolean {
	const match = game?.partyMatching, social = game?.social, localName = social?.localName ?? character;
	const open: Readonly<Record<number, boolean>> = partyMatchButtons( {
		own: match?.own ?? null,
		ownName: match?.own ? localName : "",
		localName,
		inParty: !!social?.leader,
		leader: !!social?.leader && social.leader === social.self,
		members: Math.max( 1, social?.members.length ?? 0 ),
		options: social?.options ?? 0,
		level: game?.progression?.level ?? 0,
		rows: match?.rows.length ?? 0
	} );
	return id => id === SEARCH || id === REFRESH || id >= FIRST_HEADER && id <= LAST_HEADER || !!open[id];
}

/*
================
currentParty

The name the player's own party is listed under: its leader's.
================
*/
function currentParty( { game, character }: PartyMatchingView ): string {
	const social = game?.social;
	if ( !social?.leader ) return social?.localName ?? character;
	return social.members.find( member => member.id === social.leader )?.name ?? "";
}

/*
================
drawEdit
================
*/
function drawEdit( node: AuthoredControl, view: PartyMatchingView, { px, py, state }: PartyMatchingPage ) {
	const key = node.id === NAME_EDIT ? "name" : node.id === LEAST_LEVEL_EDIT ? "min" : "max";
	view.edit( {
		node,
		ox: px,
		oy: py,
		id: "party-search-" + key,
		value: state.draft[key],
		maxLength: key === "name" ? PARTY_SEARCH_NAME_LENGTH : PARTY_SEARCH_LEVEL_LENGTH
	} );
}

/*
================
drawStatic

A control without a value of its own. 6374CF installs the level range's "~"
after creating SearchInfo.
================
*/
function drawStatic(
	frame: UiAuthoredFrame,
	draw: AuthoredFormPaint,
	spec: { node: AuthoredControl; ox: number; oy: number; }
) {
	const { id, name } = spec.node;
	if ( id === RANGE_SEPARATOR ) draw.authoredText( frame, { ...spec, value: "~" } );
	else if ( id === HEADER_CAP ) draw.authoredImage( frame, spec );
	else if ( !name.endsWith( "DUMY" ) ) draw.authoredChrome( frame, spec );
}

/*
================
drawControls

The page's authored controls. Port-only, not native (v1.696 interface,
#5118): the buttons take the later client's captions ("No.", "Auto match")
while the option is on.
================
*/
function drawControls(
	frame: UiAuthoredFrame,
	draw: AuthoredFormPaint,
	view: PartyMatchingView,
	page: PartyMatchingPage
) {
	const { px: ox, py: oy, match, state } = page, enabled = enabledButtons( view );
	for ( const node of authoredPaintOrder( page.layout ) ) {
		if ( node.type === "CIFButton" ) {
			const id = "party-match:" + node.id, disabled = !!match?.pending || !enabled( node.id );
			draw.authoredLabeledButton( frame, { node, ox, oy, id, caption: view.names( node.text ), disabled } );
		} else if ( node.type === "CIFComboBox" ) {
			const label = frame.copy( "UIIT_CTL_PARTYMATCH_PSEARCH_OBJECT" ), r = authoredRect( node, ox, oy );
			const value = view.names( PARTY_PURPOSE_KEYS[state.draft.purpose]! );
			draw.comboBox( frame, { r, id: "party-match:purpose", label, value } );
		} else if ( node.type === "CIFEdit" ) drawEdit( node, view, page );
		else drawStatic( frame, draw, { node, ox, oy } );
	}
}

/*
================
listingTexts

What each ifpartymatchslot.txt field of a listing says.
================
*/
function listingTexts( row: PartyListing, names: PartyMatchingView["names"] ): readonly [string, string][] {
	const purpose = PARTY_PURPOSE_KEYS.slice( 0, -1 )[row.purpose];
	return [
		[ "ID", String( row.id ) ],
		[ "NAME", row.name ],
		[ "RACE", names( "UIIT_CTL_PARTYMATCH_AUTOMATCH_RACE_" + (row.race === 0 ? "CH" : "EU") ) ],
		[ "SUBJECT", row.title ],
		[ "OBJECT", names( purpose ?? "" ) ],
		[ "NUMBER", row.members + "/" + (row.type & EXP_SHARE ? SHARED_SIZE : PLAIN_SIZE) ],
		[ "LEVEL", row.min + "~" + row.max ]
	];
}

/*
================
drawListing

One listing on its bar. Port-only (owner 12-04): race and purpose center in
their header column.
================
*/
function drawListing(
	frame: UiAuthoredFrame,
	draw: AuthoredFormPaint,
	view: PartyMatchingView,
	{ page, row, r, color }: { page: PartyMatchingPage; row: PartyListing; r: UiRect; color: UiQuad["color"]; }
) {
	const slot = frame.hud!.windows.ifpartymatchslot!, [ox, oy] = r;
	for ( const [key, value] of listingTexts( row, view.names ) ) {
		const node = slot["GDR_PARTYMATCH_SLOT_" + key]!;
		const cell = partyMatchColumnCell( key, authoredRect( node, ox, oy ), node.hAlign, page.layout, page.px );
		const style = { fontIndex: node.fontIndex, hAlign: cell.hAlign, vAlign: node.vAlign };
		frame.quads.push( ...frame.text.quads( value, cell.rect, r, color, style ) );
	}
	const mark = "Media/interface/party/pt_" + (row.type & EXP_SHARE ? "association" : "eachone") + ".ddj";
	draw.authoredImage( frame, {
		node: slot.GDR_PARTYMATCH_SLOT_MARK!,
		ox,
		oy,
		path: nativeImage( mark ),
		tint: color
	} );
	frame.controls.push( {
		id: "party-match-row:" + row.id,
		label: row.title,
		rect: r,
		kind: "button",
		selected: row.id === page.state.selection,
		...(view.memberCard ? { rightActivate: true } : {})
	} );
}

/*
================
drawList

The page's twelve rows and their scrollbar. Returns the row the member card
belongs to, null when it is not shown.
================
*/
function drawList(
	frame: UiAuthoredFrame,
	draw: AuthoredFormPaint,
	view: PartyMatchingView,
	page: PartyMatchingPage
): UiRect | null {
	const { px, py, match, state, layout } = page, { size } = frame.resources;
	const list = view.hud.page( currentParty( view ) );
	let anchor: UiRect | null = null;
	for ( const { row, rect: r } of matchingSlots( layout, "CIFPartyMatchSlot", list.rows, px, py ) ) {
		const art = IFCOMMON + "com_bar01" + (row && row.id === state.selection ? "select" : "") + "_";
		const bar = barChrome( r, barParts().map( part => nativeImage( art + part + ".ddj" ) ), size, frame.full );
		frame.paths.push( ...bar.paths );
		frame.quads.push( ...bar.quads );
		if ( !row ) continue;
		drawListing( frame, draw, view, { page, row, r, color: row === list.pinned ? CURRENT_COLOR : frame.white } );
		if ( row.id === match?.card?.listing ) anchor = r;
	}
	const bar = chatScrollbar(
		"party-match-scroll",
		[ px + SCROLL[0], py + SCROLL[1], SCROLL[2], SCROLL[3] ],
		Math.max( PARTY_MATCHING_ROWS, list.total ),
		PARTY_MATCHING_ROWS,
		list.below,
		size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...bar.paths );
	frame.quads.push( ...bar.quads );
	frame.controls.push( ...bar.controls );
	return anchor;
}

/*
================
drawPages

The page number between its two arrows.
================
*/
function drawPages( frame: UiAuthoredFrame, draw: AuthoredFormPaint, { px, py, match }: PartyMatchingPage ) {
	const held = !match || !!match.pending;
	const arrows = [
		{ id: "party-match-prev", left: PREVIOUS_LEFT, side: "left", disabled: held || match.page <= 1 },
		{ id: "party-match-next", left: NEXT_LEFT, side: "right", disabled: held || match.page >= match.pages }
	];
	for ( const { id, left, side, disabled } of arrows ) {
		const r: UiRect = [ px + left, py + PAGE_ARROW_TOP, PAGE_ARROW_SIZE, PAGE_ARROW_SIZE ];
		const art = IFCOMMON + "com_" + side + "_arrow.ddj";
		draw.image( frame, { r, path: nativeImageState( art, disabled ? "_disable" : "" ) } );
		frame.controls.push( { id, label: side, kind: "button", rect: r, disabled } );
	}
	const at: UiRect = [ px + PAGE_NUMBER[0], py + PAGE_NUMBER[1], PAGE_NUMBER[2], PAGE_NUMBER[3] ];
	const style = { fontIndex: PAGE_NUMBER_FONT, hAlign: CENTERED };
	frame.quads.push( ...frame.text.quads( String( match?.page ?? 1 ), at, frame.full, frame.white, style ) );
}

/*
================
drawPurposes
================
*/
function drawPurposes(
	frame: UiAuthoredFrame,
	draw: AuthoredFormPaint,
	{ px, py, names }: { px: number; py: number; names: PartyMatchingView["names"]; }
) {
	const r: UiRect = [ px + PURPOSES[0], py + PURPOSES[1], PURPOSES[2], PURPOSES[3] ];
	draw.rect( frame, { r, color: PURPOSES_COLOR } );
	for ( const [i, key] of PARTY_PURPOSE_KEYS.entries() ) {
		const top = r[1] + PURPOSES_BORDER + i * PURPOSE_LINE, label = names( key );
		const cell: UiRect = [ r[0] + PURPOSES_BORDER, top, r[2] - 2 * PURPOSES_BORDER, PURPOSE_LINE ];
		frame.quads.push( ...frame.text.quads( label, cell, cell, frame.white ) );
		frame.controls.push( { id: "party-purpose:" + i, label, rect: cell, kind: "button" } );
	}
}

/*
================
drawPartyMatchingWindow
================
*/
export function drawPartyMatchingWindow( frame: UiAuthoredFrame, draw: AuthoredFormPaint, view: PartyMatchingView ) {
	const initial: UiRect = [
		Math.max( 0, Math.floor( (frame.w - WIDTH) / 2 ) ),
		Math.max( 0, Math.floor( (frame.h - HEIGHT) / 2 ) ),
		WIDTH,
		HEIGHT
	];
	const mark = draw.beginWindow( frame ), [px, py] = draw.windowOrigin( frame, { name: PANEL, initial } );
	const body: UiRect = [ px, py, WIDTH, HEIGHT ], parts = nativeFrameParts( FRAME_PREFIX );
	frame.blocks.push( body );
	frame.quads.push( ...frameRing( body, parts, parts.map( frame.resources.size ), frame.full ) );
	const title: UiRect = [ px + TITLE[0], py + TITLE[1], TITLE[2], TITLE[3] ];
	const caption = frame.copy( "UIIT_PAG_PARTYMATCH_PSEARCH" ), style = { hAlign: CENTERED, vAlign: 0 };
	frame.quads.push( ...frame.text.quads( caption, title, frame.full, frame.white, style ) );
	draw.closeButton( frame, px + CLOSE_AT[0], py + CLOSE_AT[1], panelCloseId( PANEL ) );

	const page: PartyMatchingPage = {
		px,
		py,
		layout: frame.hud!.windows.ifpartymatch!,
		match: view.game?.partyMatching ?? undefined,
		state: view.hud.state()
	};
	drawControls( frame, draw, view, page );
	const anchor = drawList( frame, draw, view, page );
	drawPages( frame, draw, page );
	if ( anchor ) view.memberCard?.( anchor );
	if ( page.state.purposeOpen ) drawPurposes( frame, draw, { px, py, names: view.names } );
	draw.endWindow( frame, mark, OWNER );
}

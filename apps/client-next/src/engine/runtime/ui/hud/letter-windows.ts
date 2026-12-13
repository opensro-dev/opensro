/*
===========================================================================

letter-windows.ts - the Letter tab's child windows

The popups the Letter tab (CIFLetter) opens over its mailbox list: the
MultiLetter recipient picker (CIFMultiLetter), the read window
(CIFLetterRead) and write window (CIFLetterWrite), each centred on the
screen as its own popup, and the delete confirmation box. The letter
owner (letter-hud.ts) owns the tab's state and logic and lends this
module the state record, the text measurer, the copy lookup, the media
root and the list's scroll geometry for the windows' life; the frame
primitives and the text measurer reach here through that lend (see
LetterPaint and LetterText below). Per draw, the coordinator still
lends the edit painter and the layout data.

Every body below moved token-identically from letter-hud.ts (and ui.ts
before it), proved with tools/move-identity.mjs; the one change is the
read/write window reading its gameplay from a lent parameter instead
of the owner's synced view.

===========================================================================
*/

import type { UiQuad, UiRect, UiView } from "@/engine/contracts/ui";
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import {
	GROUP_LETTER_GUILD,
	GROUP_LETTER_UNION,
	LETTER_BODY_LIMIT,
	LETTER_RECEIVER_LIMIT
} from "@/engine/foundation/gameplay/letters";
import { authoredRect, type AuthoredControl, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import type { GlyphStyle } from "@/engine/foundation/rendering/ui-glyphs";
import { textBoxLines } from "@/engine/foundation/ui/text-lines";
import type { HudData, UiAuthoredFrame } from "../frame/frame-contract";
import type { LetterState } from "./letter-hud";

// The read and write windows (ifletter.txt ids 55 and 51): 439 x 271
// popups framed by LETTER_CHILD_FRAME.
const LETTER_CHILD_WIDTH = 439;
const LETTER_CHILD_HEIGHT = 271;
// The frame ring's part files, spelled by the native-image owner.
const PARTS = frameParts();
const framePart = ( prefix: string ) => ( p: string ) => nativeImage( prefix + p + ".ddj" );

/*
================
LetterHudPaint

The one coordinator painter the letter windows lend per draw: the step's
edit field, which carries the frame's focus and selection with it.
================
*/
export type LetterHudPaint = {
	partyEdit: (
		node: AuthoredControl,
		ox: number,
		oy: number,
		id: string,
		value: string,
		maxLength: number,
		native?: boolean
	) => void;
};

/*
================
LetterText

The text measurer ui.ts lends the letter owner (text.ts's createUiText,
narrowed to what the letter windows read: a run's width and a line's
quads). The letter modules never import text.ts themselves.
================
*/
export interface LetterText {
	run( value: string, fontStyle?: number, fontIndex?: number ): { width: number; };
	quads(
		value: string,
		rect: UiRect,
		clip: UiRect,
		color: UiQuad["color"],
		style?: GlyphStyle
	): UiQuad[];
}

/*
================
LetterMessageBox

A simple message box's caption, body lines and buttons, as the frame
owner's simpleMessageBox reads them (frame.ts's MessageBox, mirrored:
the letter modules never import frame.ts themselves).
================
*/
export interface LetterMessageBox {
	readonly title: string;
	readonly lines: readonly string[];
	readonly yes: string;
	readonly no: string;
	readonly yesDisabled?: boolean;
	readonly single?: "confirm" | "cancel";
	readonly colors?: readonly UiQuad["color"][];
	readonly position?: readonly [number, number] | null;
}

/*
================
LetterPaint

The frame primitives ui.ts lends the letter owner for its life, through
the coordinator's own frame.ts import: the authored widgets, the native
page, the leaf rect and image, the window ring and the message box.
The letter modules draw only through this lend; the market window's
MarketPaint is the same pattern.
================
*/
export interface LetterPaint {
	authoredText(
		frame: UiAuthoredFrame,
		spec: {
			node: AuthoredControl;
			ox: number;
			oy: number;
			value: string;
			clipToControl?: boolean | "clip";
			fontStyle?: number;
			label?: boolean;
		}
	): void;
	authoredImage(
		frame: UiAuthoredFrame,
		spec: {
			node: AuthoredControl;
			ox: number;
			oy: number;
			path?: string;
			fraction?: number;
			tint?: UiQuad["color"];
		}
	): void;
	authoredLabeledButton(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; caption: string; disabled?: boolean; }
	): void;
	nativePage(
		frame: UiAuthoredFrame,
		spec: { layout: AuthoredLayout; px: number; py: number; exclude?: readonly number[]; }
	): void;
	rect(
		frame: UiAuthoredFrame,
		spec: { r: UiRect; color: UiQuad["color"]; textureId?: string; uv?: UiRect; clip?: UiRect; }
	): void;
	image(
		frame: UiAuthoredFrame,
		spec: { r: UiRect; path: string; color?: UiQuad["color"]; uv?: UiRect; clip?: UiRect; }
	): void;
	beginWindow( frame: UiAuthoredFrame ): readonly [number, number, number, number];
	endWindow(
		frame: UiAuthoredFrame,
		mark: readonly [number, number, number, number],
		owner?: string,
		source?: UiRect
	): void;
	simpleMessageBox( frame: UiAuthoredFrame, box: LetterMessageBox ): void;
}

/*
================
LetterWindowsDeps

What the letter owner lends for the child windows' life: the shared
state record, the text measurer, the copy lookup, the media root, the
write window's body edit id, the mailbox list's scroll geometry
(the picker scrolls the same list), and the coordinator's frame
primitives (LetterPaint).
================
*/
export type LetterWindowsDeps = {
	state: LetterState;
	text: LetterText;
	hudCopy: ( key: string ) => string;
	root: string;
	bodyEdit: string;
	visibleRows: number;
	rowStep: number;
	scrollTrack: number;
	paint: LetterPaint;
	pickerEntries: () => readonly { name: string; model: number; }[];
};

/*
================
createLetterWindows

The letter child windows. The list geometry and the body edit id keep
their ui.ts names inside (the moved bodies read them bare); the state
record arrives from the owner.
================
*/
export function createLetterWindows( deps: LetterWindowsDeps ) {
	const { state, text, hudCopy } = deps;
	const frameDraw = deps.paint;
	const letterPickerEntries = deps.pickerEntries;
	const ROOT = deps.root;
	const LETTER_BODY_EDIT = deps.bodyEdit;
	const LETTER_VISIBLE_ROWS = deps.visibleRows;
	const FRIEND_ROW_STEP = deps.rowStep;
	const FRIEND_SCROLL_TRACK = deps.scrollTrack;
	// msgbox2_window_ has no centre tile: the letter popups' own tiles and
	// black squares (ifletterread / ifletterwrite ids 1-6) fill them.
	const LETTER_CHILD_FRAME = ROOT + "interface/messagebox/msgbox2_window_";

	/*
		================
		letterPickerList

		The MultiLetter picker (ifmultiletter.txt over ifletter's
		control 60): the Select and name-sort header (21, 22) and
		ifmultiletterslot rows - checkbox (10), race mark (11),
		name (12) - over the list rect the mailbox uses, scrolled
		the same way. The slot file leaves the race mark's texture
		to the code; it is the kindred icon every other row reads.
		================
		*/
	function pickerList(
		drawFrame: UiAuthoredFrame,
		hudData: HudData | null,
		page: AuthoredLayout,
		gx: number,
		gy: number
	) {
		const { hover, pressed, full, white, quads, controls, paths, resources } = drawFrame;
		const authoredText = (
			node: AuthoredControl,
			ox: number,
			oy: number,
			value: string,
			clipToControl = false,
			fontStyle = 0
		) => frameDraw.authoredText( drawFrame, { node, ox, oy, value, clipToControl, fontStyle } );
		const authoredImage = (
			node: AuthoredControl,
			ox: number,
			oy: number,
			path = node.texture,
			fraction = 1,
			tint: UiQuad["color"] = white
		) => frameDraw.authoredImage( drawFrame, { node, ox, oy, path, fraction, tint } );
		const authoredLabeledButton = (
			node: AuthoredControl,
			ox: number,
			oy: number,
			id: string,
			caption: string,
			disabled = false
		) => frameDraw.authoredLabeledButton( drawFrame, { node, ox, oy, id, caption, disabled } );
		const rect = (
			r: UiRect,
			color: readonly [number, number, number, number],
			textureId = "",
			uv: UiRect = [ 0, 0, 1, 1 ],
			clip: UiRect = full
		) => frameDraw.rect( drawFrame, { r, color, textureId, uv, clip } );
		const image = (
			r: UiRect,
			path: string,
			color: UiQuad["color"] = white,
			uv: UiRect = [ 0, 0, 1, 1 ],
			clip: UiRect = full
		) => frameDraw.image( drawFrame, { r, path, color, uv, clip } );
		const multi = hudData?.windows?.ifmultiletter, multiSlot = hudData?.windows?.ifmultiletterslot;
		if ( !multi || !multiSlot || !state.letterPicker ) return;
		const at = ( id: number ) => Object.values( page ).find( n => n.id === id )!,
			multiAt = ( id: number ) => Object.values( multi ).find( n => n.id === id )!,
			slotAt = ( id: number ) => Object.values( multiSlot ).find( n => n.id === id )!;
		const area = at( 60 ), px = gx + area.rect[0], py = gy + area.rect[1];
		const list = multiAt( 30 ), lx = px + list.rect[0], ly = py + list.rect[1];
		const picker = state.letterPicker, entries = letterPickerEntries();
		state.letterPickerOffset = Math.max(
			0,
			Math.min( Math.max( 0, entries.length - LETTER_VISIBLE_ROWS ), state.letterPickerOffset )
		);
		const first = Math.round( state.letterPickerOffset );
		authoredLabeledButton( multiAt( 21 ), px, py, "letter-picker-all", hudCopy( multiAt( 21 ).text ) );
		authoredLabeledButton(
			multiAt( 22 ),
			px,
			py,
			"letter-picker-sort",
			hudCopy( "UIIT_CTL_GUILD_NAME" )
		);
		const select = nativeImage( ROOT + "interface/guild/gil_bar02_select.ddj" ),
			deselect = nativeImage( ROOT + "interface/guild/gil_bar02_deselect.ddj" );
		paths.push( select, deselect );
		controls.push( {
			id: "letter-picker-list",
			label: hudCopy( "UIIT_STT_LETTER" ),
			rect: [ lx, ly, list.rect[2], list.rect[3] ],
			kind: "button"
		} );
		for ( let i = 0; i < LETTER_VISIBLE_ROWS; i++ ) {
			const entry = entries[first + i];
			if ( !entry ) continue;
			const r: UiRect = [ lx, ly + i * FRIEND_ROW_STEP, 312, 24 ],
				checked = picker.checked.has( entry.name );
			if ( resources.has( select ) && resources.has( deselect ) ) {
				rect( r, white, deselect );
			}
			image(
				[ lx + slotAt( 10 ).rect[0], r[1] + slotAt( 10 ).rect[1], 16, 16 ],
				nativeImageState(
					ROOT + "interface/ifcommon/com_checkbutton.ddj",
					checked ? "_on" : "_off"
				)
			);
			const race = { ...slotAt( 11 ), texture: "interface/ifcommon/com_kindred_china16.ddj" };
			authoredImage(
				race,
				lx,
				r[1],
				race.texture.replace(
					"china",
					hudData!.countries[entry.model] === 1 ? "europe" : "china"
				)
			);
			authoredText( slotAt( 12 ), lx, r[1], entry.name );
			controls.push( {
				id: "letter-picker:" + entry.name,
				label: entry.name,
				rect: r,
				kind: "button",
				selected: checked
			} );
		}
		const scroll = chatScrollbar(
			"letter-picker",
			[ lx + list.rect[2] - 16, ly + 16, 16, FRIEND_SCROLL_TRACK ],
			Math.max( LETTER_VISIBLE_ROWS, entries.length ),
			LETTER_VISIBLE_ROWS,
			Math.max( 0, entries.length - LETTER_VISIBLE_ROWS ) - state.letterPickerOffset,
			resources.size,
			full,
			hover,
			pressed
		);
		paths.push( ...scroll.paths );
		quads.push( ...scroll.quads );
		controls.push( ...scroll.controls );
	}

	/*
		================
		letterChildWindow

		The read window (CIFLetterRead, ifletterread.txt) or the write
		window (CIFLetterWrite, ifletterwrite.txt); nothing when neither is
		open. CIFLetter_OpenReadWindow (607830) and OpenWriteWindow (607A10)
		create each as its own popup and centre it on the screen
		(CGInterface_CenterWindowOnScreen); the letter list stays beneath.
		================
		*/
	function childWindow(
		drawFrame: UiAuthoredFrame,
		paint: LetterHudPaint,
		hudData: HudData | null,
		game: UiView["gameplay"] | undefined
	) {
		const { w, h, full, white, quads, controls, blocks, paths, resources } = drawFrame;
		const { partyEdit } = paint;
		const authoredText = (
			node: AuthoredControl,
			ox: number,
			oy: number,
			value: string,
			clipToControl = false,
			fontStyle = 0
		) => frameDraw.authoredText( drawFrame, { node, ox, oy, value, clipToControl, fontStyle } );
		const authoredLabeledButton = (
			node: AuthoredControl,
			ox: number,
			oy: number,
			id: string,
			caption: string,
			disabled = false
		) => frameDraw.authoredLabeledButton( drawFrame, { node, ox, oy, id, caption, disabled } );
		const nativePage = ( layout: AuthoredLayout, px: number, py: number, exclude: readonly number[] = [] ) =>
			frameDraw.nativePage( drawFrame, { layout, px, py, exclude } );
		const letters = game?.letters, windows = hudData?.windows;
		const reading = letters && letters.reading >= 0 ? letters.rows[letters.reading] : undefined;
		const native = reading ? windows?.ifletterread : state.letterDraft ? windows?.ifletterwrite : undefined;
		if ( !native ) return;
		// Port-only fit: a screen narrower than the window narrows its
		// columns, never its text.
		const width = Math.min( w, LETTER_CHILD_WIDTH ), sx = width / LETTER_CHILD_WIDTH;
		const ox = Math.floor( (w - width) / 2 ),
			oy = Math.max( 0, Math.floor( (h - LETTER_CHILD_HEIGHT) / 2 ) );
		const layout: AuthoredLayout = sx === 1 ? native : Object.fromEntries(
			Object.entries( native ).map( ( [key, node] ) => [ key, {
				...node,
				rect: [
					Math.round( node.rect[0] * sx ),
					node.rect[1],
					Math.round( node.rect[2] * sx ),
					node.rect[3]
				] as UiRect
			} ] )
		);
		const at = ( id: number ) => Object.values( layout ).find( n => n.id === id )!;
		drawFrame.gameWindows?.child( drawFrame, "letter" );
		const area: UiRect = [ ox, oy, width, LETTER_CHILD_HEIGHT ];
		paths.push( ...PARTS.map( p => nativeImage( LETTER_CHILD_FRAME + p + ".ddj" ) ) );
		quads.push(
			...frameRing(
				area,
				frameParts().map( framePart( LETTER_CHILD_FRAME ) ),
				PARTS.map( p => resources.size( nativeImage( LETTER_CHILD_FRAME + p + ".ddj" ) ) ),
				full
			)
		);
		blocks.push( area );
		// The popup covers what lies beneath: its controls alone answer the pointer.
		controls.push( { id: "letter-child", label: "", rect: area, kind: "region" } );
		if ( reading ) {
			nativePage( layout, ox, oy, [ 11, 12, 13, 20, 21 ] );
			authoredText( at( 20 ), ox, oy, reading.sender );
			const body = authoredRect( at( 21 ), ox, oy ), LINE_HEIGHT = 16;
			const lines = textBoxLines( reading.body ?? "", body[2], value => text.run( value ).width );
			controls.push( {
				id: "letter-read-body",
				label: reading.body ?? "",
				rect: body,
				kind: "region"
			} );
			lines.slice( 0, Math.max( 1, Math.floor( body[3] / LINE_HEIGHT ) ) ).forEach( ( line, i ) => {
				quads.push(
					...text.quads(
						line,
						[ body[0], body[1] + i * LINE_HEIGHT, body[2], LINE_HEIGHT ],
						body,
						white,
						{
							vAlign: 0,
							overflow: "clip"
						}
					)
				);
			} );
			authoredLabeledButton( at( 11 ), ox, oy, "letter-read-reply", hudCopy( at( 11 ).text ) );
			authoredLabeledButton( at( 12 ), ox, oy, "letter-read-delete", hudCopy( at( 12 ).text ) );
			authoredLabeledButton( at( 13 ), ox, oy, "letter-read-close", hudCopy( at( 13 ).text ) );
			return;
		}
		if ( !state.letterDraft ) return;
		nativePage( layout, ox, oy, [ 11, 12, 20, 21 ] );
		// A group mode has no receiver to type: the receiver row
		// carries the mode's own caption, and the send reads the
		// picker's checked names (607B80).
		if ( state.letterDraft.mode !== 0 ) {
			authoredText(
				at( 20 ),
				ox,
				oy,
				hudCopy(
					state.letterDraft.mode === GROUP_LETTER_GUILD ?
						"UIIT_CTL_LETTERERR_GUILD" :
						"UIIT_CTL_LETTERERR_UNION"
				)
			);
		} else {partyEdit(
				at( 20 ),
				ox,
				oy,
				"letter-receiver",
				state.letterDraft.receiver,
				LETTER_RECEIVER_LIMIT
			);}
		partyEdit( at( 21 ), ox, oy, LETTER_BODY_EDIT, state.letterDraft.body, LETTER_BODY_LIMIT );
		authoredLabeledButton( at( 11 ), ox, oy, "letter-write-send", hudCopy( at( 11 ).text ) );
		authoredLabeledButton( at( 12 ), ox, oy, "letter-write-cancel", hudCopy( at( 12 ).text ) );
	}

	/*
		================
		letterDialogBox

		607920's question (UIIT_MSG_LETTER_LETTERDELETE, Yes/No) before a
		delete from the list or the read window.
		================
		*/
	function dialogBox( drawFrame: UiAuthoredFrame ) {
		const { full, blocks } = drawFrame;
		const beginWindow = () => frameDraw.beginWindow( drawFrame );
		const endWindow = ( mark: readonly [number, number, number, number], owner = "primary", source?: UiRect ) =>
			frameDraw.endWindow( drawFrame, mark, owner, source );
		const simpleMessageBox = ( box: LetterMessageBox ) => frameDraw.simpleMessageBox( drawFrame, box );
		const mark = beginWindow();
		if ( !drawFrame.gameWindows ) {
			drawFrame.controls = [];
			blocks.push( full );
		}
		simpleMessageBox( {
			title: hudCopy( "UIIT_STT_CONFIRM_BOX" ),
			lines: [ hudCopy( "UIIT_MSG_LETTER_LETTERDELETE" ) ],
			yes: "letter-delete-ok",
			no: "letter-delete-cancel"
		} );
		endWindow( drawFrame.gameWindows ? mark : [ mark[0], 0, mark[2], mark[3] ], "modal:letter" );
		if ( !drawFrame.gameWindows ) blocks.push( full );
	}

	return { pickerList, childWindow, dialogBox };
}

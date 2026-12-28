/*
===========================================================================

letter-hud.ts - the Guild panel's Letter tab (CIFLetter) as a window owner

Owns the letter tab's state and painting: the mailbox list and its sort,
the MultiLetter recipient picker, the read and write popup windows, and
the delete confirmation box. The coordinator (ui.ts) keeps the frame,
the activate dispatch and the event gates; it lends this owner the view
(synced per change), the authored-frame primitives and the edit painter
per call, and reads the mailbox selection and scroll back for the later
(v1.696) list, which draws the rows itself.

Moved out of ui.ts as the #2513 pilot for a proven mechanical window
split: every function body below is token-identical to its ui.ts original
(proved with tools/move-identity.mjs), with the census fields spelled
state.<field> - the one normalisation the proof applies - except the
focus writes in letterSendDraft and letterActivate, which go through
the coordinator's focusEdit/resetSelection ports, and the delete box's
controls reset, which the coordinator rebinds after the call. Slice-edge
preludes lend the bodies the same bare names they read in the step
(drawFrame fields, the authored-draw adapters, game, letterChildWindow).

One fact first: the letter state is owner-private on purpose. The census
(tools/census/ui-census.mjs) no longer lists the letter fields for ui.ts;
outside code reaches them only through the accessors below.

===========================================================================
*/

import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect, UiView } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import {
	GROUP_LETTER_GUILD,
	GROUP_LETTER_UNION,
	LETTER_BODY_LIMIT,
	LETTER_MAILBOX_LIMIT,
	LETTER_RECEIVER_LIMIT,
	clampLetterText,
	groupLetterSend,
	letterSend,
	letterTime,
	letterTimeKey,
	type MailboxLetter
} from "@/engine/foundation/gameplay/letters";
import { type AuthoredControl, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { containsPoint } from "@/engine/foundation/ui/hit-test";
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";
import type { HudData, UiAuthoredFrame } from "../frame/frame-contract";
import { V1696_MAIL_VISIBLE_ROWS } from "./v1696-community-window";
import { COMMUNITY_COUNT_IDS, communityCount } from "./community-count";
import type { HudDrawPrimitives } from "./hud-draw";
import { createLetterWindows, type LetterHudPaint, type LetterPaint, type LetterText } from "./letter-windows";

// Only the v1.696 mailbox draws page buttons.
const LATER_NEXT_PAGE = "letter-page:1";
// The letter list shares the Friends list's scroll manager (ifletter.txt
// id 30, 328 x 256): eleven 23-pixel rows. The write window's contents
// edit is the one multiline letter control.
export const LETTER_VISIBLE_ROWS = 11;
export const LETTER_BODY_EDIT = "letter-body";
// The Letter tab's group-letter gates (CIFLetterBox_RefreshGuildSend-
// Permissions, 607D60): the guild letter arms at guild level 3, the
// union letter at 4 - the levels the server answers 0x15 below (#5749).
export const LETTER_GUILD_LEVEL = 3;
export const LETTER_UNION_LEVEL = 4;
// Port-only, not native (v1.696 interface, #5118): the guild panel's
// note tab (tab 5) draws the v1.696 mailbox list over the v1.150 wire.
const V1696_NOTE_TAB = 5;
// The shared community-list row step and scroll track: the letter list
// scrolls exactly as the Friends list scrolls (23-pixel rows, 224 track).
const FRIEND_ROW_STEP = 23;
const FRIEND_SCROLL_TRACK = 224;
// The mailbox's and the picker's scroll bars.
const LIST_SCROLL = verticalScrollIds( "letter" );
const PICKER_SCROLL = verticalScrollIds( "letter-picker" );

/*
================
LetterHudCompact

The compact guild window's own helpers and geometry, lent per draw: the
letter page reflow paints through the same put, memberRow and draw the
other compact pages use, inside the same cell.
================
*/
export type LetterHudCompact = {
	put: ( value: string, r: UiRect, color?: readonly [number, number, number, number] ) => void;
	memberRow: ( id: string, label: string, r: UiRect, selected: boolean ) => void;
	draw: Pick<HudDrawPrimitives, "button" | "image">;
	left: number;
	top: number;
	inner: number;
	bottom: number;
	LINE_HEIGHT: number;
	ROW_HEIGHT: number;
};

/*
================
LetterState

The letter tab's own record (the state block in createLetterHud): the
mailbox selection, scroll and sort, the write window's draft, the
delete question and the MultiLetter picker. letter-windows.ts reads
the draft through this shape; nobody else touches the record.
================
*/
export type LetterState = {
	letterSelected: number;
	letterOffset: number;
	letterSortByTime: boolean;
	letterSortDescending: boolean;
	letterDraft: { receiver: string; body: string; mode: number; } | null;
	letterDeleting: number;
	letterPicker: { kind: number; checked: ReadonlySet<string>; byName: boolean; } | null;
	letterPickerOffset: number;
};

/*
================
LetterHudDeps

What the coordinator lends the owner for its life: the gameplay port,
the text measurer, the copy lookup, the media root, the frame
primitives (LetterPaint, through the coordinator's own frame.ts
import; the owner never imports frame.ts), and the two focus
ports the letter logic writes through (the coordinator owns focus,
selection and the focus request; the owner never touches them).
================
*/
export type LetterHudDeps = {
	sendGameplay: ( command: GameplayCommand ) => void;
	text: LetterText;
	hudCopy: ( key: string ) => string;
	root: string;
	paint: LetterPaint;
	focusEdit: ( id: string | null ) => void;
	resetSelection: () => void;
};

/*
================
createLetterHud

The letter owner. State first (the ui.ts field block, verbatim), then
the tab logic, then the painters the coordinator calls per frame.
================
*/
export function createLetterHud( deps: LetterHudDeps ) {
	const { sendGameplay, text, hudCopy, focusEdit, resetSelection } = deps;
	const frameDraw = deps.paint;
	const ROOT = deps.root;
	let view: UiView | null = null;

	/*
	================
	state

	The letter tab's own record. Moved bodies spell its fields
	state.<field>, exactly the spelling the move proof
	(tools/move-identity.mjs) normalises the ui.ts closure fields to;
	nothing outside this module touches the record - the coordinator
	reads and writes through the ports at the bottom.
	================
	*/
	// The Letter tab (CIFLetter, 605B80): the selected letter's mailbox index,
	// the list scroll and sort, the write window's draft, and the letter the
	// delete box asks about (-1 when none).
	const state: LetterState = {
		letterSelected: -1,
		letterOffset: 0,
		letterSortByTime: false,
		letterSortDescending: false,
		// A draft's mode is the write window's own (607B80): 0 addresses the
		// typed receiver, 1 and 2 send to the picker's checked names.
		letterDraft: null,
		letterDeleting: -1,
		// The MultiLetter picker (CIFMultiLetter, opened by 607AA0/607B10):
		// the kind it lists, its checked recipient names and its name sort.
		letterPicker: null,
		letterPickerOffset: 0
	};

	const windows = createLetterWindows( {
		state,
		text,
		hudCopy,
		root: ROOT,
		paint: deps.paint,
		bodyEdit: LETTER_BODY_EDIT,
		pickerEntries: letterPickerEntries,
		visibleRows: LETTER_VISIBLE_ROWS,
		rowStep: FRIEND_ROW_STEP,
		scrollTrack: FRIEND_SCROLL_TRACK
	} );

	/*
	================
	letterGroupArmed

	Whether one group-letter command is armed (607D60): the guild
	letter at guild level 3, the union letter at 4, the levels the
	server answers 0x15 below. Leaving a guild, or dropping below the
	level, disarms - and the picker it opened goes with it.
	================
	*/
	function letterGroupArmed( kind: number ): boolean {
		const guild = view?.gameplay?.social?.guild;
		if ( !guild ) return false;
		return kind === GROUP_LETTER_GUILD ? guild.level >= LETTER_GUILD_LEVEL : guild.level >= LETTER_UNION_LEVEL;
	}

	/*
	================
	letterPickerEntries

	The picker's rows (60EBF0): guild mode lists the guild's members,
	union mode the union guilds' masters, each with the model its race
	mark reads. The name sort (the header's second button) reorders
	them; the roster's own order stands otherwise.
	================
	*/
	function letterPickerEntries(): readonly { name: string; model: number; }[] {
		const social = view?.gameplay?.social;
		if ( !state.letterPicker || !social ) return [];
		const entries = state.letterPicker.kind === GROUP_LETTER_GUILD ?
			(social.guild?.members ?? []).map( m => ({ name: m.name, model: m.model }) ) :
			(social.alliances ?? []).map( a => ({ name: a.master, model: a.model }) );
		if ( !state.letterPicker.byName ) return entries;
		return [ ...entries ].sort( ( a, b ) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0 );
	}

	/*
	================
	letterSendDraft

	The write window's send button (607B80): mode 0 addresses the typed
	receiver, a group mode sends the picker's checked names - an empty
	check list still sends, as the original composes it. A draft the
	window refuses stays open with its notice (60D270); the picker
	stands either way.
	================
	*/
	function letterSendDraft() {
		if ( !state.letterDraft ) return;
		if ( state.letterDraft.mode === 0 ) {
			sendGameplay( { kind: "letter-send", receiver: state.letterDraft.receiver, body: state.letterDraft.body } );
			if ( !letterSend( state.letterDraft.receiver, state.letterDraft.body ) ) return;
		} else {
			const names = state.letterPicker && state.letterPicker.kind === state.letterDraft.mode ?
				[ ...state.letterPicker.checked ] :
				[];
			sendGameplay( {
				kind: "letter-send-group",
				mode: state.letterDraft.mode,
				names,
				body: state.letterDraft.body
			} );
			if ( !groupLetterSend( state.letterDraft.mode, names, state.letterDraft.body ) ) return;
		}
		state.letterDraft = null;
		focusEdit( null );
	}

	/*
	================
	selectedLetter
	================
	*/
	function selectedLetter(): MailboxLetter | undefined {
		return view?.gameplay?.letters?.rows.find( row => row.id === state.letterSelected );
	}

	/*
	================
	readSelected
	================
	*/
	function readSelected() {
		if ( selectedLetter() ) sendGameplay( { kind: "letter-read", id: state.letterSelected } );
	}

	/*
	================
	letterActivate

	The Letter tab's buttons: the list (605B80), the read window (609BC0:
	reply, delete), the write window (607B80) and the delete box (605C50).
	The guild and union commands (607AA0/607B10) open the MultiLetter
	picker on the list; its rows check the letter's recipients.
	A letter is named by its own id throughout: its place moves when an
	earlier one is erased. The delete box names nobody, so another pick
	withdraws it.
	================
	*/
	function letterActivate( id: string ) {
		const letters = view?.gameplay?.letters, rows = letters?.rows ?? [];
		if ( id.startsWith( "letter-row:" ) || id.startsWith( "letter-open:" ) ) state.letterDeleting = -1;
		if ( id.startsWith( "letter-row:" ) ) state.letterSelected = Number( id.slice( 11 ) );
		else if ( id.startsWith( "letter-open:" ) ) {
			// Port-only, not native (v1.696 interface, #5118): a later mailbox
			// row selects and reads its letter, as it has no read button.
			state.letterSelected = Number( id.slice( 12 ) );
			readSelected();
		} else if ( id === "letter-page:-1" || id === LATER_NEXT_PAGE ) {
			// Port-only, not native (v1.696 interface, #5118): the later mailbox pages.
			const step = id === LATER_NEXT_PAGE ? V1696_MAIL_VISIBLE_ROWS : -V1696_MAIL_VISIBLE_ROWS;
			state.letterOffset = Math.max( 0, state.letterOffset + step );
		} else if ( id === "letter-sort-sender" || id === "letter-sort-time" ) {
			const byTime = id === "letter-sort-time";
			state.letterSortDescending = state.letterSortByTime === byTime ? !state.letterSortDescending : false;
			state.letterSortByTime = byTime;
		} else if ( id === LIST_SCROLL.up ) state.letterOffset = Math.max( 0, state.letterOffset - 1 );
		else if ( id === LIST_SCROLL.down ) state.letterOffset++;
		else if ( id === "letter-guild" || id === "letter-union" ) {
			// 607AA0/607B10: the command opens its picker on the list,
			// freshly populated - re-clicking re-reads the roster.
			const kind = id === "letter-guild" ? GROUP_LETTER_GUILD : GROUP_LETTER_UNION;
			if ( letterGroupArmed( kind ) ) {
				state.letterPicker = { kind, checked: new Set(), byName: false };
				state.letterPickerOffset = 0;
			}
		} else if ( id.startsWith( "letter-picker:" ) ) {
			if ( state.letterPicker ) {
				const name = id.slice( 14 );
				const checked = new Set( state.letterPicker.checked );
				if ( checked.has( name ) ) checked.delete( name );
				else checked.add( name );
				state.letterPicker = { ...state.letterPicker, checked };
			}
		} else if ( id === "letter-picker-all" ) {
			// The header's Select: every listed name, or none when all
			// stand checked.
			const picker = state.letterPicker;
			if ( picker ) {
				const names = letterPickerEntries().map( entry => entry.name );
				const all = names.length > 0 && names.every( name => picker.checked.has( name ) );
				state.letterPicker = { ...picker, checked: all ? new Set<string>() : new Set( names ) };
			}
		} else if ( id === "letter-picker-sort" ) {
			if ( state.letterPicker ) {
				state.letterPicker = { ...state.letterPicker, byName: !state.letterPicker.byName };
				state.letterPickerOffset = 0;
			}
		} else if ( id === PICKER_SCROLL.up ) state.letterPickerOffset = Math.max( 0, state.letterPickerOffset - 1 );
		else if ( id === PICKER_SCROLL.down ) state.letterPickerOffset++;
		else if ( id === "letter-write" || id === "letter-read-reply" ) {
			const reading = letters && letters.reading >= 0 ? rows[letters.reading] : undefined;
			// The window keeps its mode while the picker stands (607A10
			// clears it only with no picker): a draft opened over the
			// picker addresses its checked names, not a typed receiver.
			const mode = state.letterPicker?.kind ?? 0;
			state.letterDraft = { receiver: id === "letter-read-reply" ? reading?.sender ?? "" : "", body: "", mode };
			if ( id === "letter-read-reply" ) sendGameplay( { kind: "letter-close" } );
			focusEdit( mode !== 0 || id === "letter-read-reply" ? LETTER_BODY_EDIT : "letter-receiver" );
			resetSelection();
		} else if ( id === "letter-read" ) {
			readSelected();
		} else if ( id === "letter-delete" ) {
			if ( selectedLetter() ) state.letterDeleting = state.letterSelected;
		} else if ( id === "letter-read-delete" ) {
			state.letterDeleting = rows[letters?.reading ?? -1]?.id ?? -1;
		} else if ( id === "letter-read-close" ) sendGameplay( { kind: "letter-close" } );
		else if ( id === "letter-write-send" ) letterSendDraft();
		else if ( id === "letter-write-cancel" ) {
			state.letterDraft = null;
			focusEdit( null );
		} else if ( id === "letter-delete-ok" && state.letterDeleting >= 0 ) {
			sendGameplay( { kind: "letter-delete", id: state.letterDeleting } );
			state.letterDeleting = -1;
		} else if ( id === "letter-delete-cancel" ) state.letterDeleting = -1;
	}

	/*
		================
		letterOrder

		The mailbox in the list's order, each row with its letter's id:
		the header buttons sort by sender (21) or by time (22), a second
		press of the same header reversing.
		================
		*/
	function letterOrder( rows: readonly MailboxLetter[] ) {
		const entries = rows.map( row => ({ row, id: row.id }) );
		if ( !state.letterSortByTime && !state.letterSortDescending ) {
			return entries.sort( ( a, b ) => a.row.sender.localeCompare( b.row.sender ) || a.id - b.id );
		}
		const sign = state.letterSortDescending ? -1 : 1;
		return entries.sort( ( a, b ) =>
			sign * (state.letterSortByTime ?
					letterTimeKey( a.row.received ) - letterTimeKey( b.row.received ) :
					a.row.sender.localeCompare( b.row.sender )) || a.id - b.id
		);
	}

	/*
		================
		letterTimeText

		60C9B0's "%0.2d-%0.2d-%0.2d %s %0.2d:%0.2d".
		================
		*/
	function letterTimeText( packed: number ): string {
		const time = letterTime( packed ), two = ( n: number ) => String( n ).padStart( 2, "0" );
		return two( time.year ) + "-" + two( time.month ) + "-" + two( time.day ) + " " +
			hudCopy( time.meridiem ) + " " + two( time.hour ) + ":" + two( time.minute );
	}

	/*
	================
	v1696Rows

	The later mailbox's rows (v1.696 interface, #5118): inference - the
	later mailbox has no sort headers; it lists the newest letter first.
	The coordinator lends the guild tab; on the note tab this maps,
	sorts and clamps the selection against the mailbox, verbatim.
	================
	*/
	function v1696Rows( game: UiView["gameplay"], tab: number ) {
		const letterRows = tab === V1696_NOTE_TAB ?
			(game?.letters?.rows ?? []).map( row => ({
				id: row.id,
				sender: row.sender,
				time: letterTimeText( row.received ),
				read: row.read,
				key: letterTimeKey( row.received )
			}) ).sort( ( a, b ) => b.key - a.key || a.id - b.id ) :
			[];
		if ( tab === V1696_NOTE_TAB && !letterRows.some( row => row.id === state.letterSelected ) ) {
			state.letterSelected = -1;
		}
		return letterRows;
	}

	/*
	================
	childWindow

	The read and write popups (letter-windows.ts), lent the frame, the
	edit painter, the layout data and the gameplay they read.
	================
	*/
	function childWindow( drawFrame: UiAuthoredFrame, paint: LetterHudPaint, hudData: HudData | null ) {
		windows.childWindow( drawFrame, paint, hudData, view?.gameplay );
	}

	/*
		================
		letterPage

		CIFLetter (ifletter.txt) and its CIFLetterSlot rows (ifletterslot.txt,
		60C9B0): race mark, sender and receive time, an unread letter's text
		drawn heavier (60C7E0's style bit), the ": n / 20" count and the five
		commands. The Guild and Union commands (44, 45) open the MultiLetter
		picker over the list (607AA0/607B10) and arm by guild level alone
		(607D60): guild at level 3, union at 4 - the levels the server
		answers 0x15 below (#5749).
		================
		*/
	function page(
		drawFrame: UiAuthoredFrame,
		paint: LetterHudPaint,
		hudData: HudData | null,
		page: AuthoredLayout,
		slot: AuthoredLayout,
		gx: number,
		gy: number
	) {
		const { hover, pressed, full, white, quads, controls, paths, resources } = drawFrame;
		const game = view?.gameplay;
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
		const nativePage = ( layout: AuthoredLayout, px: number, py: number, exclude: readonly number[] = [] ) =>
			frameDraw.nativePage( drawFrame, { layout, px, py, exclude } );
		const rect = (
			r: UiRect,
			color: readonly [number, number, number, number],
			textureId = "",
			uv: UiRect = [ 0, 0, 1, 1 ],
			clip: UiRect = full
		) => frameDraw.rect( drawFrame, { r, color, textureId, uv, clip } );
		const letterPickerList = ( p: AuthoredLayout, x: number, y: number ) =>
			windows.pickerList( drawFrame, hudData, p, x, y );
		const letterChildWindow = () => childWindow( drawFrame, paint, hudData );
		const rows = letterOrder( game?.letters?.rows ?? [] ),
			at = ( id: number ) => Object.values( page ).find( n => n.id === id )!,
			slotAt = ( id: number ) => Object.values( slot ).find( n => n.id === id )!;
		// 607D60 refreshes the gates as the tab draws: a picker
		// whose command has disarmed dies with the refresh.
		if ( state.letterPicker && !letterGroupArmed( state.letterPicker.kind ) ) state.letterPicker = null;
		if ( !rows.some( entry => entry.id === state.letterSelected ) ) state.letterSelected = -1;
		state.letterOffset = Math.max(
			0,
			Math.min( Math.max( 0, rows.length - LETTER_VISIBLE_ROWS ), state.letterOffset )
		);
		const first = Math.round( state.letterOffset );
		nativePage(
			page,
			gx,
			gy,
			state.letterPicker ?
				[ ...COMMUNITY_COUNT_IDS, 41, 42, 43, 44, 45, 51, 55, 60 ] :
				[ ...COMMUNITY_COUNT_IDS, 21, 22, 41, 42, 43, 44, 45, 51, 55, 60 ]
		);
		communityCount( drawFrame, page, gx, gy, rows.length, LETTER_MAILBOX_LIMIT );
		if ( state.letterPicker ) {
			// The picker stands where the mailbox list stands;
			// its own header replaces the sort buttons.
			letterPickerList( page, gx, gy );
		} else {
			authoredLabeledButton( at( 21 ), gx, gy, "letter-sort-sender", hudCopy( at( 21 ).text ) );
			authoredLabeledButton( at( 22 ), gx, gy, "letter-sort-time", hudCopy( at( 22 ).text ) );
			const list = at( 30 ), lx = gx + list.rect[0], ly = gy + list.rect[1];
			const select = nativeImage( ROOT + "interface/guild/gil_bar02_select.ddj" ),
				deselect = nativeImage( ROOT + "interface/guild/gil_bar02_deselect.ddj" );
			paths.push( select, deselect );
			controls.push( {
				id: "letter-list",
				label: hudCopy( "UIIT_STT_LETTER" ),
				rect: [ lx, ly, list.rect[2], list.rect[3] ],
				kind: "button"
			} );
			for ( let i = 0; i < LETTER_VISIBLE_ROWS; i++ ) {
				const entry = rows[first + i], r: UiRect = [ lx, ly + i * FRIEND_ROW_STEP, 312, 24 ];
				if ( resources.has( select ) && resources.has( deselect ) ) {
					rect( r, white, entry && entry.id === state.letterSelected ? select : deselect );
				}
				if ( !entry ) continue;
				authoredImage(
					slotAt( 9 ),
					lx,
					r[1],
					slotAt( 9 ).texture.replace(
						"china",
						hudData!.countries[entry.row.modelRefId] === 1 ? "europe" : "china"
					)
				);
				const time = letterTimeText( entry.row.received );
				// 60C7E0: an unread letter's sender and time carry the heavier
				// style; one extra pixel of the same text stands in for it.
				for ( const dx of entry.row.read ? [ 0 ] : [ 0, 1 ] ) {
					authoredText( slotAt( 10 ), lx + dx, r[1], entry.row.sender );
					authoredText( slotAt( 11 ), lx + dx, r[1], time );
				}
				controls.push( {
					id: "letter-row:" + entry.id,
					label: entry.row.sender + " " + time,
					rect: r,
					kind: "button"
				} );
			}
			const scroll = chatScrollbar(
				"letter",
				[ lx + list.rect[2] - 16, ly + 16, 16, FRIEND_SCROLL_TRACK ],
				Math.max( LETTER_VISIBLE_ROWS, rows.length ),
				LETTER_VISIBLE_ROWS,
				Math.max( 0, rows.length - LETTER_VISIBLE_ROWS ) - state.letterOffset,
				resources.size,
				full,
				hover,
				pressed
			);
			paths.push( ...scroll.paths );
			quads.push( ...scroll.quads );
			controls.push( ...scroll.controls );
		}
		authoredLabeledButton( at( 41 ), gx, gy, "letter-write", hudCopy( at( 41 ).text ) );
		authoredLabeledButton(
			at( 42 ),
			gx,
			gy,
			"letter-read",
			hudCopy( at( 42 ).text ),
			state.letterSelected < 0
		);
		authoredLabeledButton(
			at( 43 ),
			gx,
			gy,
			"letter-delete",
			hudCopy( at( 43 ).text ),
			state.letterSelected < 0
		);
		authoredLabeledButton(
			at( 44 ),
			gx,
			gy,
			"letter-guild",
			hudCopy( at( 44 ).text ),
			!letterGroupArmed( GROUP_LETTER_GUILD )
		);
		authoredLabeledButton(
			at( 45 ),
			gx,
			gy,
			"letter-union",
			hudCopy( at( 45 ).text ),
			!letterGroupArmed( GROUP_LETTER_UNION )
		);
		letterChildWindow();
	}

	/*
	================
	compactGuild

	The Letter page in the compact guild window. The body below is the
	ui.ts segment verbatim (its own comment stands at its head); the
	compact helpers and geometry arrive lent in ctx, and the child
	window opens at the screen's centre as it does there.
	================
	*/
	function compactGuild(
		drawFrame: UiAuthoredFrame,
		paint: LetterHudPaint,
		hudData: HudData | null,
		ctx: LetterHudCompact
	) {
		const { controls } = drawFrame;
		const game = view?.gameplay;
		const { put, memberRow, draw, left, top, inner, bottom, LINE_HEIGHT, ROW_HEIGHT } = ctx;
		const letterChildWindow = () => childWindow( drawFrame, paint, hudData );
		// The Letter page reflowed: the same rows, order and actions; the
		// read and write windows open at the screen's centre. The Guild
		// and Union commands open the group-letter picker over the
		// list, gated by guild level as the native page gates them
		// (#5749).
		const rows = letterOrder( game?.letters?.rows ?? [] ),
			listTop = top + LINE_HEIGHT + 4,
			visible = Math.max( 1, Math.floor( (bottom - 60 - listTop) / ROW_HEIGHT ) );
		if ( state.letterPicker && !letterGroupArmed( state.letterPicker.kind ) ) state.letterPicker = null;
		const picker = state.letterPicker;
		if ( !rows.some( entry => entry.id === state.letterSelected ) ) state.letterSelected = -1;
		state.letterOffset = Math.max(
			0,
			Math.min( Math.max( 0, rows.length - visible ), state.letterOffset )
		);
		const first = Math.round( state.letterOffset );
		put( hudCopy( "UIIT_STT_LETTER" ) + ": " + rows.length + " / " + LETTER_MAILBOX_LIMIT, [
			left,
			top,
			inner,
			LINE_HEIGHT
		] );
		const actionY = bottom - 54, fifth = Math.floor( inner / 5 );
		if ( picker ) {
			const entries = letterPickerEntries();
			state.letterPickerOffset = Math.max(
				0,
				Math.min( Math.max( 0, entries.length - visible ), state.letterPickerOffset )
			);
			const pFirst = Math.round( state.letterPickerOffset );
			controls.push( {
				id: "letter-picker-list",
				label: hudCopy( "UIIT_STT_LETTER" ),
				rect: [ left, listTop, inner, visible * ROW_HEIGHT ],
				kind: "button"
			} );
			entries.slice( pFirst, pFirst + visible ).forEach( ( entry, i ) => {
				const r: UiRect = [ left, listTop + i * ROW_HEIGHT, inner, ROW_HEIGHT - 1 ],
					checked = picker.checked.has( entry.name );
				memberRow( "letter-picker:" + entry.name, entry.name, r, false );
				draw.image( drawFrame, { r: [ r[0] + 4, r[1] + 3, 16, 16 ], path: tickBoxArt( "check", checked ) } );
				put( entry.name, [ r[0] + 26, r[1], r[2] - 30, r[3] ] );
			} );
			if ( entries.length > visible ) {
				draw.button( drawFrame, {
					id: "letter-picker-up",
					value: "<",
					x: left,
					y: actionY,
					width: 40,
					disabled: pFirst === 0
				} );
				draw.button( drawFrame, {
					id: "letter-picker-down",
					value: ">",
					x: left + inner - 40,
					y: actionY,
					width: 40,
					disabled: pFirst + visible >= entries.length
				} );
			}
			draw.button( drawFrame, {
				id: "letter-picker-all",
				value: hudCopy( "UIIT_CTL_MLEAVE_SELECT" ),
				x: left + 44,
				y: actionY,
				width: 90
			} );
			draw.button( drawFrame, {
				id: "letter-picker-sort",
				value: hudCopy( "UIIT_CTL_GUILD_NAME" ),
				x: left + 138,
				y: actionY,
				width: 90
			} );
		} else {
			controls.push( {
				id: "letter-list",
				label: hudCopy( "UIIT_STT_LETTER" ),
				rect: [ left, listTop, inner, visible * ROW_HEIGHT ],
				kind: "button"
			} );
			rows.slice( first, first + visible ).forEach( ( entry, i ) => {
				const r: UiRect = [ left, listTop + i * ROW_HEIGHT, inner, ROW_HEIGHT - 1 ];
				memberRow(
					"letter-row:" + entry.id,
					entry.row.sender,
					r,
					entry.id === state.letterSelected
				);
				put( entry.row.sender, [ r[0] + 6, r[1], Math.floor( r[2] / 2 ) - 8, r[3] ] );
				put( letterTimeText( entry.row.received ), [
					r[0] + Math.floor( r[2] / 2 ),
					r[1],
					r[2] / 2 - 4,
					r[3]
				] );
			} );
			if ( rows.length > visible ) {
				draw.button( drawFrame, {
					id: "letter-up",
					value: "<",
					x: left,
					y: actionY,
					width: 40,
					disabled: first === 0
				} );
				draw.button( drawFrame, {
					id: "letter-down",
					value: ">",
					x: left + inner - 40,
					y: actionY,
					width: 40,
					disabled: first + visible >= rows.length
				} );
			}
		}
		draw.button( drawFrame, {
			id: "letter-write",
			value: hudCopy( "UIIT_CTL_LETTER_SEND" ),
			x: left,
			y: actionY + 28,
			width: fifth - 2
		} );
		draw.button( drawFrame, {
			id: "letter-read",
			value: hudCopy( "UIIT_STT_LETTER_READ" ),
			x: left + fifth,
			y: actionY + 28,
			width: fifth - 2,
			disabled: state.letterSelected < 0
		} );
		draw.button( drawFrame, {
			id: "letter-delete",
			value: hudCopy( "UIIT_CTL_LETTER_DELETE" ),
			x: left + fifth * 2,
			y: actionY + 28,
			width: fifth - 2,
			disabled: state.letterSelected < 0
		} );
		draw.button( drawFrame, {
			id: "letter-guild",
			value: hudCopy( "UIIT_CTL_LETTERERR_GUILD" ),
			x: left + fifth * 3,
			y: actionY + 28,
			width: fifth - 2,
			disabled: !letterGroupArmed( GROUP_LETTER_GUILD )
		} );
		draw.button( drawFrame, {
			id: "letter-union",
			value: hudCopy( "UIIT_CTL_LETTERERR_UNION" ),
			x: left + fifth * 4,
			y: actionY + 28,
			width: fifth - 2,
			disabled: !letterGroupArmed( GROUP_LETTER_UNION )
		} );
		letterChildWindow();
		return;
	}

	/*
	================
	editDraft

	The write window's two text fields, written by the coordinator's
	text-input dispatch: the receiver and the body, each clamped to its
	letter limit as the original edit controls clamp them.
	================
	*/
	function editDraft( id: string, value: string ) {
		if ( !state.letterDraft ) return;
		if ( id === "letter-receiver" ) {
			state.letterDraft = { ...state.letterDraft, receiver: clampLetterText( value, LETTER_RECEIVER_LIMIT ) };
		} else if ( id === LETTER_BODY_EDIT ) {
			state.letterDraft = { ...state.letterDraft, body: clampLetterText( value, LETTER_BODY_LIMIT ) };
		}
	}

	/*
	================
	dragList / dragPicker / scrollAt

	The letter lists' drag and scroll writes, moved from the
	coordinator's event gates: a thumb drag scales the track exactly as
	the scroll manager does, a wheel step moves one row, or one page of
	the later mailbox. scrollAt answers whether the point stood over a letter list.
	================
	*/
	function dragList( dy: number ) {
		const extra = Math.max( 0, (view?.gameplay?.letters?.rows.length ?? 0) - LETTER_VISIBLE_ROWS );
		state.letterOffset = Math.max( 0, Math.min( extra, state.letterOffset + dy * extra / FRIEND_SCROLL_TRACK ) );
	}

	function dragPicker( dy: number ) {
		const extra = Math.max( 0, letterPickerEntries().length - LETTER_VISIBLE_ROWS );
		state.letterPickerOffset = Math.max(
			0,
			Math.min( extra, state.letterPickerOffset + dy * extra / FRIEND_SCROLL_TRACK )
		);
	}

	function scrollAt( controls: UiAuthoredFrame["controls"], x: number, y: number, delta: number ): boolean {
		const pickerArea = state.letterPicker ? controls.find( c => c.id === "letter-picker-list" ) : undefined;
		if ( pickerArea && containsPoint( pickerArea.rect, x, y ) ) {
			state.letterPickerOffset = Math.max( 0, state.letterPickerOffset + Math.sign( delta ) );
			return true;
		}
		const area = controls.find( c => c.id === "letter-list" );
		if ( area && containsPoint( area.rect, x, y ) ) {
			// Port-only, not native (v1.696 interface, #5118): the later mailbox turns whole pages.
			const step = controls.some( c => c.id === LATER_NEXT_PAGE ) ? V1696_MAIL_VISIBLE_ROWS : 1;
			state.letterOffset = Math.max( 0, state.letterOffset + step * Math.sign( delta ) );
			return true;
		}
		return false;
	}

	/*
	================
	coordinator ports

	setView syncs the frame's view (the owner reads gameplay through
	it) and drops a delete question whose letter has left the mailbox; the gates read deleting/drafting; the v1.696 list reads the
	selection and scroll and writes the scroll back; closeDrafts is the
	panel-switch leave hook and reset the session reset - each replays
	the coordinator's own writes verbatim.
	================
	*/
	function setView( next: UiView | null ) {
		view = next;
		const rows = next?.gameplay?.letters?.rows;
		if ( !rows?.some( row => row.id === state.letterDeleting ) ) state.letterDeleting = -1;
	}

	function deleting() {
		return state.letterDeleting >= 0;
	}

	function drafting() {
		return state.letterDraft !== null;
	}

	function selected() {
		return state.letterSelected;
	}

	function offset() {
		return state.letterOffset;
	}

	function syncOffset( next: number ) {
		state.letterOffset = next;
	}

	function closeDrafts() {
		state.letterDraft = null;
		state.letterPicker = null;
		state.letterDeleting = -1;
	}

	function reset() {
		state.letterSelected = -1;
		state.letterOffset = 0;
		state.letterDraft = null;
		state.letterPicker = null;
		state.letterPickerOffset = 0;
		state.letterDeleting = -1;
	}

	return {
		setView,
		activate: letterActivate,
		editDraft,
		deleting,
		drafting,
		selected,
		offset,
		syncOffset,
		v1696Rows,
		page,
		childWindow,
		dialogBox: windows.dialogBox,
		compactGuild,
		dragList,
		dragPicker,
		scrollAt,
		closeDrafts,
		reset
	};
}

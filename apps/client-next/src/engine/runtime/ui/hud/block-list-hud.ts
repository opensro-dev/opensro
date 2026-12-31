/*
===========================================================================

block-list-hud.ts - the Block List window's state

Owns the shown list, the selected name, the list's place and the question
the window asks before it adds or removes a name. Two lists share the
window: whispers are blocked on the server, all chatting in this browser's
own list, which is kept here. ui.ts routes the window's events here;
block-list-window.ts and the later client's community page draw from it.

===========================================================================
*/
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";
import type { GameplayCommand, GameplayState } from "@/engine/contracts/gameplay";
import { chatBlockError, chatBlocks } from "@/engine/foundation/gameplay/chat-blocks";
import { checkedNameError, type NameRules } from "@/engine/foundation/ui/character-create";

// The list's scroll bar: its arrows.
const SCROLL = verticalScrollIds( "blocking" );

export const BLOCK_NAME_ID = "blocking-name";
export const BLOCK_NAME_LENGTH = 13;
// The v1.150 window's rows, and how far its scroll thumb travels.
export const BLOCK_LIST_ROWS = 10;
export const BLOCK_LIST_TRACK = 185;

const TAB_PREFIX = "blocking-tab:";
const ROW_PREFIX = "blocking-row:";

// The two lists: whispers only, or all chatting.
export type BlockTab = 0 | 1;
const WHISPERS = 0;
const ALL_CHAT = 1;

/*
================
BlockListDeps

save writes the browser's own list and throws when it cannot. notice shows
one of the client's lines by its key, warn a plain text.
================
*/
interface BlockListDeps {
	readonly chat: () => GameplayState["chat"] | null;
	readonly nameRules: () => NameRules | undefined;
	readonly send: ( command: GameplayCommand ) => void;
	readonly save: ( names: readonly string[] ) => void;
	readonly notice: ( key: string ) => void;
	readonly warn: ( text: string ) => void;
}

/*
================
BlockListPress

What a click did: nothing here (null), or handled, with the text field that
takes the keyboard when the question opened or closed.
================
*/
export type BlockListPress = { readonly focus?: typeof BLOCK_NAME_ID | null; } | null;

const HANDLED: BlockListPress = {};

/*
================
createBlockListHud
================
*/
export function createBlockListHud( { chat, nameRules, send, save, notice, warn }: BlockListDeps ) {
	let tab: BlockTab = WHISPERS, offset = 0, selected = "";
	// The question keeps the name it asked about: the list stays clickable
	// beside it while the game windows are movable.
	let question: "add" | "remove" | null = null, asked = "", input = "";
	let own: readonly string[] = [];
	/*
	================
	names
	================
	*/
	function names(): readonly string[] {
		return tab === WHISPERS ? chat()?.blocked ?? [] : own;
	}
	/*
	================
	pending

	The server has not answered the last whisper block yet.
	================
	*/
	function pending(): boolean {
		return tab === WHISPERS && !!chat()?.blockPending;
	}
	/*
	================
	scroll

	The draw clamps the offset to the list's last page.
	================
	*/
	function scroll( rows: number ) {
		offset = Math.max( 0, offset + rows );
	}
	/*
	================
	ask
	================
	*/
	function ask( next: "add" | "remove" ): BlockListPress {
		if ( pending() || next === "remove" && !selected ) return HANDLED;
		question = next;
		asked = next === "remove" ? selected : "";
		input = "";
		return { focus: next === "add" ? BLOCK_NAME_ID : null };
	}
	/*
	================
	dismiss
	================
	*/
	function dismiss(): BlockListPress {
		question = null;
		return { focus: null };
	}
	/*
	================
	dropStale

	A name that left the list has nothing left to remove.
	================
	*/
	function dropStale() {
		if ( question === "remove" && !names().includes( asked ) ) question = null;
	}
	/*
	================
	changeOwn

	Adds or removes a name in the browser's list. False when it could not be
	saved: the question then stays open.
	================
	*/
	function changeOwn( name: string, add: boolean ): boolean {
		const refusal = add ? chatBlockError( name, own ) : null;
		if ( refusal ) {
			notice( refusal );
			return true;
		}
		try {
			save( add ? [ ...own, name ] : own.filter( other => other !== name ) );
		} catch ( error ) {
			warn( "Could not save block list: " + String( error ) );
			return false;
		}
		return true;
	}
	/*
	================
	changeWhispers

	Asks the server to block or free a name. False while the name rules an
	added name is checked against have not loaded.
	================
	*/
	function changeWhispers( name: string, add: boolean ): boolean {
		const rules = nameRules();
		if ( add && !rules ) return false;
		const refusal = add ? checkedNameError( name, rules! ) : null;
		if ( refusal ) notice( refusal );
		else send( { kind: "whisper-block", name, blocked: add } );
		return true;
	}
	/*
	================
	confirm
	================
	*/
	function confirm(): BlockListPress {
		if ( !question ) return null;
		dropStale();
		const add = question === "add", name = add ? input : question ? asked : "";
		const change = tab === ALL_CHAT ? changeOwn : changeWhispers;
		return !name || change( name, add ) ? dismiss() : HANDLED;
	}
	return {
		state: () => ({ tab, offset, selected, question, asked, input, own }),
		names,
		pending,
		scroll,
		/*
		================
		page

		The first drawn row. Clamps the list's place, and drops a selected
		name that has left the list.
		================
		*/
		page( rows: number ): number {
			const listed = names();
			offset = Math.max( 0, Math.min( Math.max( 0, listed.length - rows ), offset ) );
			if ( selected && !listed.includes( selected ) ) selected = "";
			dropStale();
			return Math.round( offset );
		},
		/*
		================
		sync

		The later client's page clamps for itself and hands its result back.
		================
		*/
		sync( drawn: { blockOffset: number; blockSelected: string; } ) {
			offset = drawn.blockOffset;
			selected = drawn.blockSelected;
			dropStale();
		},
		/*
		================
		drag

		The thumb moved dy pixels along a track beside so many rows.
		================
		*/
		drag( dy: number, { rows, track }: { rows: number; track: number; } ) {
			const extra = Math.max( 0, names().length - rows );
			offset = Math.max( 0, Math.min( extra, offset + dy * extra / track ) );
		},
		/*
		================
		load

		The browser's saved list; throws when it is not one.
		================
		*/
		load( value: unknown ) {
			own = chatBlocks( value );
		},
		/*
		================
		edit
		================
		*/
		edit( value: string ) {
			if ( question === "add" ) input = value.slice( 0, BLOCK_NAME_LENGTH );
		},
		/*
		================
		close

		The window left: the shown list stays, its question does not.
		================
		*/
		close() {
			question = null;
			selected = "";
			offset = 0;
			input = "";
		},
		/*
		================
		activate
		================
		*/
		activate( id: string ): BlockListPress {
			if ( id.startsWith( TAB_PREFIX ) ) {
				tab = id === TAB_PREFIX + ALL_CHAT ? ALL_CHAT : WHISPERS;
				selected = "";
				offset = 0;
				// The question was about the list that just left.
				if ( question ) return dismiss();
			} else if ( id.startsWith( ROW_PREFIX ) ) selected = names()[Number( id.slice( ROW_PREFIX.length ) )] ?? "";
			else if ( id === SCROLL.up ) scroll( -1 );
			else if ( id === SCROLL.down ) scroll( 1 );
			else if ( id === "blocking-add" ) return ask( "add" );
			else if ( id === "blocking-remove" ) return ask( "remove" );
			else if ( id === "blocking-cancel" ) return dismiss();
			else if ( id === "blocking-ok" ) return confirm();
			else return null;
			return HANDLED;
		}
	};
}

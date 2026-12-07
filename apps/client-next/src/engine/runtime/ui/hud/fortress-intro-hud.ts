/*
===========================================================================

fortress-intro-hud.ts - the fortress manager's introduction window state

Port-only, not native (#5341): the stock client's manager window has
no introduction row (the text lives on a later client), so this window
is the port's own, wearing the arena family's msgbox2 dress
(hud/fortress-intro-view.ts). The manager's introduction row sends the
0x71E1 query (0x19); the 0xB1E1 answer fills the window, and the
master's edit rides the set action (0x1A) behind an insert-message
prompt. The server counts the text by bytes (120 at most); the draft
clamps by encoded bytes so a wide letter never splits.

The window exists only while the player's Fortress introduction row
is on (ui/experimental-tabs.ts); the server sides it with
SRO_FORT_INTRODUCTION.

===========================================================================
*/
import type { FortressState } from "@/engine/foundation/gameplay/fortress";
import { FORTRESS_INTRO_QUERY, FORTRESS_INTRO_SET } from "@/engine/foundation/gameplay/fortress";
import { FORTRESS_INTRO_MAX_BYTES } from "@/engine/foundation/gameplay/fortress-services";

/*
================
fortressIntroDraft

The edit draft clamped to the server's byte cap: whole characters are
dropped from the end until the UTF-8 encoding fits, so the set request
the composer builds can never be refused for length.
================
*/
function fortressIntroDraft( value: string ): string {
	const encoder = new TextEncoder();
	if ( encoder.encode( value ).length <= FORTRESS_INTRO_MAX_BYTES ) return value;
	let draft = value;
	while ( draft && encoder.encode( draft ).length > FORTRESS_INTRO_MAX_BYTES ) {
		draft = draft.slice( 0, -1 );
	}
	return draft;
}

/*
================
createFortressIntroHud

A window belongs to the manager it was opened at; changing target or
ending the conversation closes it, like the cave window beside it
(fortress-dungeon-hud.ts). The edit prompt is a draft over the
window's text: the window's Yes sends it, No or Escape drops it.
================
*/
export function createFortressIntroHud() {
	let npc: number | null = null, fortress = 0, seen = 0, open = false;
	let text: string | null = null, draft: string | null = null, sent: string | null = null;
	return {
		/*
		================
		request

		The query is in flight; the window shows waiting until it
		answers.
		================
		*/
		request( gid: number, id: number, sequence: number ) {
			npc = gid;
			fortress = id;
			seen = sequence;
			open = true;
			text = null;
			draft = null;
			sent = null;
		},
		/*
		================
		observe

		Folds each new 0xB1E1 answer for the introduction doors. A
		refusal changes nothing here; the worker reports it as the
		fortress notice. The query's answer is the window's text; a
		set's answer stands the text that was sent in it.
		================
		*/
		observe( state: FortressState | undefined, target: number | undefined, talking: boolean ) {
			if ( !open ) return;
			if ( target !== npc || !talking ) {
				this.close();
				return;
			}
			const service = state?.service;
			if ( !service || state?.serviceSequence === seen ) return;
			seen = state?.serviceSequence ?? 0;
			if ( service.result !== 1 ) return;
			if ( service.action === FORTRESS_INTRO_QUERY ) {
				text = service.introduction ?? "";
			} else if ( service.action === FORTRESS_INTRO_SET && sent !== null ) {
				text = sent;
				sent = null;
			}
		},
		/*
		================
		beginEdit / draft / edit / endEdit

		The insert-message prompt over the window: the draft starts
		as the window's text and clamps to the byte cap as it
		changes. takeEdit hands the draft to the sender and remembers
		it for the set's answer; cancelEdit drops the prompt.
		================
		*/
		beginEdit() {
			if ( text !== null ) draft = text;
		},
		draft() {
			return draft;
		},
		edit( value: string ) {
			if ( draft !== null ) draft = fortressIntroDraft( value );
		},
		takeEdit(): string | null {
			const value = draft;
			draft = null;
			if ( value !== null ) sent = value;
			return value;
		},
		cancelEdit() {
			draft = null;
		},
		/*
		================
		npc
		================
		*/
		npc(): number | null {
			return open ? npc : null;
		},
		/*
		================
		fortress
		================
		*/
		fortress() {
			return fortress;
		},
		/*
		================
		text
		================
		*/
		text() {
			return text;
		},
		/*
		================
		close
		================
		*/
		close() {
			npc = null;
			open = false;
			text = null;
			draft = null;
			sent = null;
		}
	};
}

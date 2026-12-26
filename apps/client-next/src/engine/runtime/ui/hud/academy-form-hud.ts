/*
===========================================================================

academy-form-hud.ts - the form that lists an Academy for matching

Owns whether the form is open (a new listing or a change to the own one) and
what is chosen in it. It belongs to the Academy Matching window, and a player
who asks to join the party comes before it: until then the form is not on
the screen, keeps what was typed and takes no input.
academy-form-window.ts draws, ui.ts routes the input here.

===========================================================================
*/
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import type { UiControl, UiEvent } from "@/engine/contracts/ui";
import {
	ACADEMY_DETAIL_MAX_LENGTH,
	ACADEMY_KIND_STUDENT,
	type AcademyState
} from "@/engine/foundation/gameplay/academy";
import { modalDrawn, modalKeeps } from "@/engine/foundation/ui/modal-input";

const PREFIX = "academy-form-";
const KIND_PREFIX = "academy-form-kind:";
const DETAIL = "academy-form-detail";

/*
================
AcademyFormDeps

open says whether the form may be on the screen, own is the listing the
player already has. blur leaves the edited field.
================
*/
interface AcademyFormDeps {
	readonly open: () => boolean;
	readonly own: () => AcademyState["own"] | undefined;
	readonly send: ( command: GameplayCommand ) => void;
	readonly blur: () => void;
}

/*
================
createAcademyFormHud
================
*/
export function createAcademyFormHud( { open, own, send, blur }: AcademyFormDeps ) {
	let box: "register" | "modify" | null = null;
	let form = { recruit: ACADEMY_KIND_STUDENT, detail: "" };
	/*
	================
	show

	A change starts from the own listing.
	================
	*/
	function show( kind: "register" | "modify" ) {
		const listing = kind === "modify" ? own() : null;
		box = kind;
		form = listing ?
			{ recruit: listing.kind, detail: listing.detail } :
			{ recruit: ACADEMY_KIND_STUDENT, detail: "" };
	}
	/*
	================
	confirm

	A form without a title stays open.
	================
	*/
	function confirm() {
		if ( !box || !form.detail.length ) return;
		send( {
			kind: box === "modify" ? "academy-modify" : "academy-register",
			recruit: form.recruit,
			detail: form.detail
		} );
		box = null;
		blur();
	}
	/*
	================
	cancel
	================
	*/
	function cancel() {
		box = null;
		blur();
	}
	/*
	================
	shown
	================
	*/
	function shown(): boolean {
		return box !== null && open();
	}
	return {
		shown,
		form: () => form,
		/*
		================
		close

		The Academy Matching window opens without its form.
		================
		*/
		close() {
			box = null;
		},
		/*
		================
		activate

		A click on one of the form's controls, or on a button that opens it;
		false when it is neither. A late click on a covered form does nothing.
		================
		*/
		activate( id: string ): boolean {
			if ( id === "academy-register" ) show( "register" );
			else if ( id === "academy-modify" ) show( "modify" );
			else if ( id.startsWith( PREFIX ) && !shown() ) return true;
			else if ( id === "academy-form-cancel" ) cancel();
			else if ( id === "academy-form-confirm" ) confirm();
			else if ( id.startsWith( KIND_PREFIX ) ) form.recruit = Number( id.slice( KIND_PREFIX.length ) );
			else return false;
			return true;
		},
		/*
		================
		edit

		A typed value; false when the field is not this form's.
		================
		*/
		edit( id: string, value: string ): boolean {
			if ( id !== DETAIL ) return false;
			if ( shown() ) form.detail = value.slice( 0, ACADEMY_DETAIL_MAX_LENGTH );
			return true;
		},
		/*
		================
		modalInput

		Input while the form is on the screen. True keeps it from everything
		behind. Enter that ends a composition is the editor's.
		================
		*/
		modalInput( event: UiEvent, composing: boolean, controls: readonly UiControl[] ): boolean {
			if ( !shown() || !modalDrawn( controls, PREFIX ) ) return false;
			if ( event.kind !== "key" ) return modalKeeps( event, PREFIX );
			if ( event.code === "Escape" ) cancel();
			else if ( event.code === "Enter" && !composing ) confirm();
			return true;
		}
	};
}

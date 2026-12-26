/*
===========================================================================

party-form-hud.ts - the state of the boxes over the Party Matching window

Owns which box is open (record a listing, change it, delete it, or join
automatically) and what is chosen in it, and answers a player who asks to
join the own listing. dialog() names the one box on the screen: drawing, keys
and clicks all go by it. ui.ts routes the clicks and typed values here,
party-form-window.ts draws. The listings are the worker's.

===========================================================================
*/
import type { GameplayCommand, GameplayState } from "@/engine/contracts/gameplay";
import type { UiEvent } from "@/engine/contracts/ui";
import { NATIVE_LEVEL_CAP } from "@/engine/foundation/gameplay/level-cap";
import {
	PARTY_TITLE_MAX_LENGTH,
	partyActiveJob,
	partyAutoCandidates,
	partyDefaultPurpose,
	partyFormTitle,
	type PartyListing,
	partyPurposeAllowed
} from "@/engine/foundation/gameplay/party-matching";
import { EXP_SHARE, ITEM_SHARE, JOIN_ANYONE } from "@/engine/foundation/ui/party-options";

// The digits a level field takes.
export const PARTY_FORM_LEVEL_LENGTH = 3;
// The automatic join's race radio: Chinese, European, any.
const ANY_RACE = 2;

const AUTO_PREFIX = "party-form-auto:";
const PURPOSE_PREFIX = "party-form-purpose:";
const EDIT_PREFIX = "party-form-";
const ANSWER_PREFIX = "party-answer:";
// Escape leaves the request unanswered, as its ten seconds running out does.
const NO_REPLY = 2;
const ACCEPT = 1;
// What a box keeps from the windows behind it, whatever it points at.
const MODAL_BLOCKS: readonly UiEvent["kind"][] = [ "scroll", "drag", "drag-end", "double-activate" ];

export type PartyFormBox = "register" | "modify" | "delete" | "auto";
type PartyAnswer = Extract<GameplayCommand, { kind: "party-match-answer"; }>["answer"];

/*
================
PartyFormDeps

options are the party's sharing rules or the ones chosen for the next one,
listed the listings as the window shows them. message prints a refusal of
the form, blur leaves the edited field.
================
*/
interface PartyFormDeps {
	readonly game: () => GameplayState | null | undefined;
	readonly strings: () => Readonly<Record<string, string>>;
	readonly options: () => number;
	readonly listed: () => readonly PartyListing[];
	readonly send: ( command: GameplayCommand ) => void;
	readonly message: ( text: string ) => void;
	readonly blur: () => void;
}

/*
================
createPartyFormHud
================
*/
export function createPartyFormHud( { game, strings, options, listed, send, message, blur }: PartyFormDeps ) {
	let box: PartyFormBox | null = null;
	let form = { purpose: 0, min: "1", max: String( NATIVE_LEVEL_CAP ), title: "" };
	const auto = { purpose: 0, race: ANY_RACE, exp: 0, item: 0 };
	/*
	================
	levelCap
	================
	*/
	function levelCap(): number {
		return game()?.levelCap ?? NATIVE_LEVEL_CAP;
	}
	/*
	================
	allowed
	================
	*/
	function allowed( purpose: number ): boolean {
		return partyPurposeAllowed( partyActiveJob( game()?.inventory ?? [] ), purpose );
	}
	/*
	================
	choosePurpose

	63BE00 runs when the box opens on its job-based purpose (63C20B, 63C2D8)
	and as the radio's handler (data BB6DE8): a default title follows the
	purpose, a typed one stays.
	================
	*/
	function choosePurpose( purpose: number ) {
		form.purpose = purpose;
		form.title = partyFormTitle( form.title, purpose, strings() );
	}
	/*
	================
	openRecord

	The form starts from the own listing, or from the player's job and level
	range.
	================
	*/
	function openRecord( kind: "register" | "modify" ) {
		const own = game()?.partyMatching?.own;
		box = kind;
		form = own ?
			{ purpose: own.purpose, min: String( own.min ), max: String( own.max ), title: own.title } :
			{ purpose: 0, min: "1", max: String( levelCap() ), title: "" };
		choosePurpose( own ? own.purpose : partyDefaultPurpose( partyActiveJob( game()?.inventory ?? [] ) ) );
	}
	/*
	================
	chooseAuto
	================
	*/
	function chooseAuto( choice: string ) {
		const [key, index] = choice.split( ":" );
		if ( key === "purpose" || key === "race" || key === "exp" || key === "item" ) auto[key] = Number( index );
	}
	/*
	================
	joinAutomatically
	================
	*/
	function joinAutomatically() {
		const type = (auto.exp === 0 ? EXP_SHARE : 0) | (auto.item === 0 ? ITEM_SHARE : 0) | (options() & JOIN_ANYONE);
		const level = game()?.progression?.level ?? 1;
		send( {
			kind: "party-match-auto",
			ids: partyAutoCandidates( listed(), auto.purpose, auto.race, type, level )
		} );
		box = null;
	}
	/*
	================
	record

	Registers or changes the own listing. A form that lacks a title or a
	usable level range says so and stays open.
	================
	*/
	function record( kind: "register" | "modify" ) {
		const { purpose, title } = form, min = Number( form.min ), max = Number( form.max );
		if ( !allowed( purpose ) ) return;
		if ( !title.length || min < 1 || max > levelCap() || min > max ) {
			message( strings()[`UIIT_MSG_PARTYMATCH_RECORD_ERROR_${title.length ? "LEVEL" : "TITLE"}`] ?? "" );
			return;
		}
		send( {
			kind: `party-match-${kind}`,
			registration: { party: 0, type: options(), purpose, min, max, title }
		} );
		box = null;
		blur();
	}
	/*
	================
	confirm
	================
	*/
	function confirm() {
		if ( box === "auto" ) joinAutomatically();
		else if ( box === "register" || box === "modify" ) record( box );
		else if ( box === "delete" ) {
			send( { kind: "party-match-delete" } );
			box = null;
		}
	}
	/*
	================
	answer

	Answers the player who asks to join.
	================
	*/
	function answer( value: PartyAnswer ) {
		const request = game()?.partyMatching?.request;
		if ( request ) send( { kind: "party-match-answer", a: request.a, b: request.b, answer: value } );
	}
	/*
	================
	press

	One of the fixed buttons; false when the id is none of them.
	================
	*/
	function press( id: string ): boolean {
		switch ( id ) {
			case "party-match:17":
				box = "auto";
				return true;
			case "party-match:18":
				openRecord( "register" );
				return true;
			case "party-match:19":
				openRecord( "modify" );
				return true;
			case "party-match:20":
				box = "delete";
				return true;
			case "party-form-cancel":
				box = null;
				blur();
				return true;
			case "party-form-confirm":
				confirm();
				return true;
			default:
				return false;
		}
	}
	/*
	================
	dialog

	The box on the screen. A player who asks to join comes before the open
	box, which returns once the request is answered or gone.
	================
	*/
	function dialog(): "request" | PartyFormBox | null {
		return game()?.partyMatching?.request ? "request" : box;
	}
	/*
	================
	pressKey

	Enter and Escape press the visible box's buttons. Enter that ends a
	composition is the editor's.
	================
	*/
	function pressKey( code: string, composing: boolean ) {
		const asked = dialog() === "request";
		if ( code === "Escape" ) {
			if ( asked ) answer( NO_REPLY );
			else press( "party-form-cancel" );
		} else if ( code === "Enter" && !composing ) {
			if ( asked ) answer( ACCEPT );
			else press( "party-form-confirm" );
		}
	}
	return {
		dialog,
		/*
		================
		modalInput

		Input while a box is on the screen. True keeps it from everything behind:
		keys, and what is aimed at another control, a hidden box's included.
		================
		*/
		modalInput( event: UiEvent, composing: boolean ): boolean {
			const shown = dialog();
			if ( !shown ) return false;
			if ( event.kind === "key" ) {
				pressKey( event.code, composing );
				return true;
			}
			if ( MODAL_BLOCKS.includes( event.kind ) ) return true;
			const own = shown === "request" ? ANSWER_PREFIX : EDIT_PREFIX;
			return "id" in event && typeof event.id === "string" && !event.id.startsWith( own );
		},
		state: () => ({ form, auto }),
		allowed,
		/*
		================
		close

		The character left the world.
		================
		*/
		close() {
			box = null;
		},
		/*
		================
		activate

		A click on one of the boxes' controls, or on a button that opens one;
		false when it is neither.
		================
		*/
		activate( id: string ): boolean {
			if ( id.startsWith( AUTO_PREFIX ) ) chooseAuto( id.slice( AUTO_PREFIX.length ) );
			else if ( id.startsWith( ANSWER_PREFIX ) ) {
				answer( Number( id.slice( ANSWER_PREFIX.length ) ) as PartyAnswer );
			} else if ( id.startsWith( PURPOSE_PREFIX ) ) {
				const purpose = Number( id.slice( PURPOSE_PREFIX.length ) );
				if ( allowed( purpose ) ) choosePurpose( purpose );
			} else return press( id );
			return true;
		},
		/*
		================
		edit

		A typed value; false when the field is not this form's.
		================
		*/
		edit( id: string, value: string ): boolean {
			if ( !id.startsWith( EDIT_PREFIX ) ) return false;
			const key = id.slice( EDIT_PREFIX.length );
			if ( key === "title" ) form.title = value.slice( 0, PARTY_TITLE_MAX_LENGTH );
			else if ( key === "min" || key === "max" ) {
				form[key] = value.replace( /[^0-9]/g, "" ).slice( 0, PARTY_FORM_LEVEL_LENGTH );
			}
			return true;
		}
	};
}

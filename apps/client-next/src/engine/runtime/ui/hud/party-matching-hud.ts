/*
===========================================================================

party-matching-hud.ts - the Party Matching window's state

Owns the selected listing, the list's place and order, the search form and
whether its purpose list is open. ui.ts routes the window's events here and
party-matching-window.ts draws from state() and page(). The listings
themselves are the worker's (foundation/gameplay/party-matching.ts).

===========================================================================
*/
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import {
	type PartyListing,
	partyMatchRows,
	type PartyMatching,
	partySearchState
} from "@/engine/foundation/gameplay/party-matching";

// The list's scroll bar: its arrows.
const SCROLL = verticalScrollIds( "party-match-scroll" );

// The listings one page shows, and how far the scroll thumb travels.
export const PARTY_MATCHING_ROWS = 12;
export const PARTY_MATCHING_TRACK = 230;
// The longest values the search form takes.
export const PARTY_SEARCH_NAME_LENGTH = 13;
export const PARTY_SEARCH_LEVEL_LENGTH = 3;

const ROW_PREFIX = "party-match-row:";
const PURPOSE_PREFIX = "party-purpose:";
const EDIT_PREFIX = "party-search-";
// The header buttons (ifpartymatch.txt) and the value each sorts by. The
// title's, 64, sorts nothing.
const SORT_KEYS: Readonly<Record<string, keyof PartyListing>> = {
	"party-match:60": "id",
	"party-match:61": "type",
	"party-match:62": "race",
	"party-match:63": "name",
	"party-match:65": "purpose",
	"party-match:66": "members",
	"party-match:67": "min"
};
// The buttons that ask for a page, and how far each moves from the shown one.
const PAGE_STEPS: Readonly<Record<string, number>> = {
	"party-match:56": 0,
	"party-match-prev": -1,
	"party-match-next": 1
};

/*
================
PartyMatchingDeps

listings is the worker's last answer, whisper starts one to a leader.
================
*/
interface PartyMatchingDeps {
	readonly listings: () => PartyMatching | null | undefined;
	readonly send: ( command: GameplayCommand ) => void;
	readonly whisper: ( name: string ) => void;
}

/*
================
createPartyMatchingHud
================
*/
export function createPartyMatchingHud( { listings, send, whisper }: PartyMatchingDeps ) {
	let selection = 0, offset = 0, purposeOpen = false;
	let sort: keyof PartyListing = "id", descending = false;
	let search = partySearchState();
	/*
	================
	selected

	The chosen listing while the current page still holds it: the page it came
	from may have been replaced since.
	================
	*/
	function selected(): PartyListing | undefined {
		return listings()?.rows.find( row => row.id === selection );
	}
	/*
	================
	turnPage

	Another page starts with nothing selected; asking for the same one again
	keeps the choice.
	================
	*/
	function turnPage( step: number ) {
		const state = listings();
		if ( !state || state.pending ) return;
		offset = 0;
		if ( step ) selection = 0;
		send( { kind: "party-match-page", page: state.page + step } );
	}
	/*
	================
	sortBy
	================
	*/
	function sortBy( key: keyof PartyListing ) {
		descending = sort === key && !descending;
		sort = key;
		selection = 0;
	}
	/*
	================
	submitSearch
	================
	*/
	function submitSearch() {
		const filter = search.commit();
		if ( !filter ) return;
		offset = selection = 0;
		send( { kind: "party-match-search", filter } );
	}
	/*
	================
	whisperLeader
	================
	*/
	function whisperLeader() {
		const row = selected();
		if ( row ) whisper( row.name );
	}
	/*
	================
	joinSelected
	================
	*/
	function joinSelected() {
		const row = selected();
		if ( row ) send( { kind: "party-match-join", id: row.id } );
	}
	/*
	================
	scroll

	page() clamps the offset to the list's last page.
	================
	*/
	function scroll( rows: number ) {
		offset = Math.max( 0, offset + rows );
	}
	/*
	================
	listed

	The listings that match the search, in the chosen order. The current
	party's own listing, when it is named, comes first.
	================
	*/
	function listed( currentPartyName = "" ): PartyListing[] {
		return partyMatchRows( listings()?.rows ?? [], search.filter(), sort, descending, currentPartyName );
	}
	/*
	================
	press

	One of the window's fixed buttons; false when the id is none of them.
	================
	*/
	function press( id: string ): boolean {
		switch ( id ) {
			case SCROLL.up:
				scroll( -1 );
				return true;
			case SCROLL.down:
				scroll( 1 );
				return true;
			case "party-match:15":
				joinSelected();
				return true;
			case "party-match:16":
				whisperLeader();
				return true;
			case "party-match:55":
				submitSearch();
				return true;
			case "party-match:purpose":
				purposeOpen = !purposeOpen;
				return true;
			default:
				return false;
		}
	}
	return {
		state: () => ({ selection: selected()?.id ?? 0, purposeOpen, draft: search.draft }),
		listed,
		/*
		================
		page

		The rows of the drawn page and how many match in all. A current party's
		listing stays on the first row while the rest scroll under it.
		================
		*/
		page( currentPartyName: string ) {
			const rows = listed( currentPartyName ), last = Math.max( 0, rows.length - PARTY_MATCHING_ROWS );
			offset = Math.min( offset, last );
			const pinned = rows[0]?.name === currentPartyName ? rows[0] : undefined;
			const shown = pinned ? [ pinned, ...rows.slice( offset + 1 ) ] : rows.slice( offset );
			return { rows: shown.slice( 0, PARTY_MATCHING_ROWS ), pinned, total: rows.length, below: last - offset };
		},
		/*
		================
		open
		================
		*/
		open() {
			selection = 0;
			const state = listings();
			if ( state && !state.pending ) send( { kind: "party-match-page", page: 1 } );
		},
		/*
		================
		useCap

		A new level cap restarts the search on its range; true when it did.
		================
		*/
		useCap( cap: number ): boolean {
			if ( search.cap === cap ) return false;
			search = partySearchState( cap );
			offset = selection = 0;
			return true;
		},
		/*
		================
		reset

		The character left the world. The chosen order stays.
		================
		*/
		reset() {
			offset = selection = 0;
			purposeOpen = false;
			search = partySearchState();
		},
		/*
		================
		activate

		A click on one of the window's controls; false when it is none of them.
		================
		*/
		activate( id: string ): boolean {
			const key = SORT_KEYS[id], step = PAGE_STEPS[id];
			if ( key ) sortBy( key );
			else if ( step !== undefined ) turnPage( step );
			else if ( id.startsWith( ROW_PREFIX ) ) selection = Number( id.slice( ROW_PREFIX.length ) );
			else if ( id.startsWith( PURPOSE_PREFIX ) ) {
				search.draft.purpose = Number( id.slice( PURPOSE_PREFIX.length ) );
				purposeOpen = false;
			} else return press( id );
			return true;
		},
		/*
		================
		edit

		A typed search value; false when the field is not this window's.
		================
		*/
		edit( id: string, value: string ): boolean {
			if ( !id.startsWith( EDIT_PREFIX ) ) return false;
			const key = id.slice( EDIT_PREFIX.length );
			if ( key === "name" ) search.draft.name = value.slice( 0, PARTY_SEARCH_NAME_LENGTH );
			else if ( key === "min" || key === "max" ) {
				search.draft[key] = value.replace( /[^0-9]/g, "" ).slice( 0, PARTY_SEARCH_LEVEL_LENGTH );
			}
			return true;
		},
		scroll,
		/*
		================
		drag

		The thumb moved dy pixels along its track.
		================
		*/
		drag( dy: number ) {
			const extra = Math.max( 0, (listings()?.rows.length ?? 0) - PARTY_MATCHING_ROWS );
			offset = Math.max( 0, Math.min( extra, offset + dy * extra / PARTY_MATCHING_TRACK ) );
		},
		/*
		================
		showCard

		Port-only (SRO_V1696_SOCIAL): a right-click asks for the listing's
		members. False when the control is no listing.
		================
		*/
		showCard( id: string ): boolean {
			if ( !id.startsWith( ROW_PREFIX ) ) return false;
			selection = Number( id.slice( ROW_PREFIX.length ) );
			send( { kind: "party-match-card", id: selection } );
			return true;
		}
	};
}

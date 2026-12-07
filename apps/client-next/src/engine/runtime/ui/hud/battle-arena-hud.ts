/*
===========================================================================

battle-arena-hud.ts - the Battle Arena windows' state

Port-only, not native to v1.150 (#3910, the shard's SRO_BATTLE_ARENA).
One panel carries the later client's modal arena windows, a page at a
time (VSRO sro_client.exe):

  - "roster": the guild master's formation (CNIFBattleArenaGuildWnd,
    opened by the manager's guild row, 703A4C);
  - "rule": the rule select (CNIFBattleArenaRuleWnd 584C60: one entry
    per rule the mask opens) and its confirm box (UIIT_STT_CONFIRM_BOX,
    "Do you want to enter [%s-%s]?", 5840A8);
  - "result": the result window (CNIFBattleArenaResultWnd, 0x34D2 code 9).

The score and rank windows are HUD, drawn straight from the feed while a
match stands (hud/battle-arena-view.ts battleArenaHudOps). The worker's
feed (gameplay/battle-arena) carries the match and the latched result;
this owner adds only what the player chooses.

===========================================================================
*/

import type { BattleArenaFeed, BattleArenaHudState, BattleArenaPage } from "@/engine/contracts/battle-arena";
import {
	ARENA_GUILD_ROSTER_MAX,
	ARENA_MODE_GUILD,
	type ArenaApply,
	arenaManagerRow,
	arenaMaskRules
} from "@/engine/foundation/gameplay/battle-arena";

/*
================
ArenaTalkPage

The conversation (the manager's gid) on a mode's explanation page, and
the mode and rule mask its register row opens.
================
*/
export interface ArenaTalkPage {
	readonly gid: number;
	readonly mode: number;
	readonly mask: number;
}

/*
================
createBattleArenaHud
================
*/
export function createBattleArenaHud() {
	let page: BattleArenaPage | null = null;
	let mode = -1;
	let rules: number[] = [];
	let rule = 0;
	let roster = new Set<number>();
	// Each list's picked member (left, right; VSRO +0x834 / +0x838).
	let picks: [number | null, number | null] = [ null, null ];
	// Each formation list's first shown row: both lists scroll (the
	// .2dt's type-13 controls 6 and 7).
	let rosterTop: [number, number] = [ 0, 0 ];
	let confirming = false;
	let feed: BattleArenaFeed | null = null;
	let shownResult = 0;
	let dismissedResult = 0;
	// The manager talk's second page (VSRO 7037DC): which conversation
	// shows which mode's explanation and register row.
	let talk: ArenaTalkPage | null = null;

	/*
 ================
 state
 ================
 */
	function state(): BattleArenaHudState {
		return { page, mode, rules, rule, roster, picks, rosterTop, confirming, feed };
	}

	/*
 ================
 openRegistration

 The manager's join row: the guild master forms a roster first; every
 other mode goes straight to the rule select (703A2B tests mode 2).
 ================
 */
	function openRegistration( nextMode: number, mask: number ) {
		mode = nextMode;
		rules = arenaMaskRules( mask );
		// No rule starts chosen: the window's constructor clears its
		// chosen entry (VSRO 583F14) and a row click sets it (584AB0).
		rule = 0;
		roster = new Set();
		picks = [ null, null ];
		rosterTop = [ 0, 0 ];
		confirming = false;
		page = nextMode === ARENA_MODE_GUILD ? "roster" : "rule";
	}

	/*
 ================
 openTalkPage

 The manager's mode row turns the talk window to that mode's page; no
 request goes out until its register row is chosen.
 ================
 */
	function openTalkPage( gid: number, nextMode: number, mask: number ) {
		talk = { gid, mode: nextMode, mask };
	}

	/*
 ================
 talkPage

 The page that conversation shows, while the manager's word still opens
 the same mode with the same rules; anything else is the menu again.
 ================
 */
	function talkPage( gid: number, word: number ): ArenaTalkPage | null {
		if ( !talk || talk.gid !== gid ) return null;
		const row = arenaManagerRow( word );
		if ( row?.kind !== "join" || row.mode !== talk.mode || row.mask !== talk.mask ) return null;
		return talk;
	}

	/*
 ================
 closeTalkPage
 ================
 */
	function closeTalkPage() {
		talk = null;
	}

	/*
 ================
 selectRule
 ================
 */
	function selectRule( next: number ) {
		if ( rules.includes( next ) ) rule = next;
		confirming = false;
	}

	/*
 ================
 toggleMember

 One guild member in or out of the formation, up to the arena's
 side (ARENA_GUILD_ROSTER_MAX).
 ================
 */
	function toggleMember( id: number ) {
		const next = new Set( roster );
		if ( next.has( id ) ) next.delete( id );
		else if ( next.size < ARENA_GUILD_ROSTER_MAX ) next.add( id );
		roster = next;
	}

	/*
 ================
 pickMember

 A row click selects that row in its own list and leaves the other
 list's selection (VSRO 5822B0 and 582310 each clear only their group).
 ================
 */
	function pickMember( id: number ) {
		const next: [number | null, number | null] = [ picks[0], picks[1] ];
		next[roster.has( id ) ? 1 : 0] = id;
		picks = next;
	}

	/*
 ================
 movePick

 The right arrow takes the left list's pick into the formation (VSRO
 582600, up to ARENA_GUILD_ROSTER_MAX), the left arrow puts the right
 list's pick back (582790); the moved row's selection goes.
 ================
 */
	function movePick( into: boolean ) {
		const side = into ? 0 : 1;
		const id = picks[side];
		if ( id === null || id === undefined || roster.has( id ) === into ) return;
		toggleMember( id );
		const next: [number | null, number | null] = [ picks[0], picks[1] ];
		next[side] = null;
		picks = next;
	}

	/*
 ================
 scrollRoster

 One formation list's scroll arrow: its first shown row moves by delta,
 kept within the rows past the last full page (lastTop).
 ================
 */
	function scrollRoster( side: number, delta: number, lastTop: number ) {
		if ( side !== 0 && side !== 1 ) return;
		const next: [number, number] = [ rosterTop[0], rosterTop[1] ];
		next[side] = Math.max( 0, Math.min( Math.max( 0, lastTop ), next[side] + delta ) );
		rosterTop = next;
	}

	/*
 ================
 proceedFromRoster

 The formation's Confirm opens the rule window whatever the count (VSRO
 580C80 checks none): the shard manager refuses a short guild (0x0F).
 ================
 */
	function proceedFromRoster(): boolean {
		if ( page !== "roster" ) return false;
		page = "rule";
		return true;
	}

	/*
 ================
 askConfirm

 The rule select's apply: the confirm comes first (5840A8).
 ================
 */
	function askConfirm() {
		if ( page === "rule" && rules.includes( rule ) ) confirming = true;
	}

	/*
 ================
 confirm

 The confirm's Yes: the application to send, and the panel closes.
 ================
 */
	function confirm(): ArenaApply | null {
		if ( page !== "rule" || !confirming || !rules.includes( rule ) ) return null;
		const apply: ArenaApply = mode === ARENA_MODE_GUILD ?
			{ mode, rule, members: [ ...roster ] } :
			{ mode, rule };
		confirming = false;
		page = null;
		return apply;
	}

	/*
 ================
 declineConfirm
 ================
 */
	function declineConfirm() {
		confirming = false;
	}

	/*
 ================
 reconcile

 One frame of the worker's feed: a new result opens the result window
 once (89FF9E).
 ================
 */
	function reconcile( next: BattleArenaFeed | null | undefined ) {
		feed = next ?? null;
		const result = feed?.result ?? null;
		if ( result && result.sequence !== shownResult && result.sequence !== dismissedResult ) {
			shownResult = result.sequence;
			page = "result";
		}
		// The worker dropped the result: the player left the arena session.
		if ( !result && page === "result" ) page = null;
		if ( !feed && page !== null ) page = null;
	}

	/*
 ================
 dismissResult
 ================
 */
	function dismissResult() {
		if ( feed?.result ) dismissedResult = feed.result.sequence;
		if ( page === "result" ) page = null;
	}

	/*
 ================
 close
 ================
 */
	function close() {
		if ( page === "result" ) dismissResult();
		page = null;
		confirming = false;
	}

	/*
 ================
 reset

 Leaving the session forgets everything.
 ================
 */
	function reset() {
		page = null;
		mode = -1;
		rules = [];
		rule = 0;
		roster = new Set();
		picks = [ null, null ];
		confirming = false;
		feed = null;
		shownResult = 0;
		dismissedResult = 0;
		talk = null;
	}

	return {
		state,
		openRegistration,
		openTalkPage,
		talkPage,
		closeTalkPage,
		selectRule,
		toggleMember,
		pickMember,
		movePick,
		scrollRoster,
		proceedFromRoster,
		askConfirm,
		confirm,
		declineConfirm,
		reconcile,
		dismissResult,
		close,
		reset
	};
}

/*
===========================================================================

macro-party-revive.ts - optional party consent while Auto-Hunt waits

Consider only a fresh offer. A saved prompt never becomes eligible after
a party change, a preference change or the end of the safety window.
===========================================================================
*/
import type { SocialState } from "./social-roster";
import { HUNT_BYTE_RESURRECT, HUNT_RESURRECT_WAIT } from "./sro-macro-hunt";
import type { MacroSettings } from "./sro-macro";

const WINDOW_MS = 120_000;
const LIMIT = 2;
export const REVIVE_PAUSED = "Party revive paused after two quick revives. Confirm this one manually.";

/*
================
partyReviveGuard

The native answer carries no caster or proposal ID. Consume at most one
fresh offer per death. Only an authoritative return to life rearms it.
================
*/
export function partyReviveGuard() {
	let answered = false;
	const times: number[] = [];
	return {
		alive() {
			answered = false;
		},
		offer( social: SocialState, settings: MacroSettings | undefined, now: number ) {
			const offer = social.resurrection;
			if ( !settings?.huntOn || settings.hunt[HUNT_BYTE_RESURRECT] !== HUNT_RESURRECT_WAIT ) return;
			if ( answered || !offer?.gid || offer.mutation || !social.self || offer.gid === social.self ) return;
			if ( !social.members.some( member => member.id === offer.gid ) ) return;
			answered = true;
			while ( times.length && now - times[0]! >= WINDOW_MS ) times.shift();
			if ( times.length >= LIMIT ) return "pause";
			times.push( now );
			return "accept";
		}
	};
}

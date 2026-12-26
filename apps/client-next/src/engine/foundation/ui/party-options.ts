/*
===========================================================================

party-options.ts - one source of sharing rules for party UI and requests

An empty social record is present even before a party exists. Its zero bits
are not the player's chosen formation settings. A live party's rules take
precedence until that party ends; then the local formation choices apply.

===========================================================================
*/

import type { SocialState } from "../gameplay/social";

// The sharing bits of 0x70D5; 6FD830 packs them from the party data's +0, +4
// and +8.
export const EXP_SHARE = 1;
export const ITEM_SHARE = 2;
export const JOIN_ANYONE = 4;

/*
================
effectivePartyOptions

Native 63B7F0 reads the same party-data sharing fields as invitations and
registration. The port stores formation choices separately from live state,
so resolve the owner before either rendering or serializing those bits.
================
*/
export function effectivePartyOptions( social: SocialState | undefined, formation: number ): number {
	return social?.members.length ? social.options : formation;
}

/*
================
partyInviteAllowed

5B78E0: without a party anyone invites; in one, the leader, or every member
of a party with the third bit. The Invite button is grey for the others
(5B849C), and their invitation sends nothing.
================
*/
export function partyInviteAllowed( social: SocialState | undefined ): boolean {
	return !social?.leader || social.self === social.leader || !!(social.options & JOIN_ANYONE);
}

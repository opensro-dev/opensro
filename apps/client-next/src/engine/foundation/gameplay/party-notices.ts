/*
===========================================================================

party-notices.ts - the party error notices

The party failures the native client answers with a category-2 notice:
social.ts hands the server's refusal code here and prints what comes
back. Category 2 is the router's party table (native 75B070 -> 689420).

===========================================================================
*/
import { constantNativeNotice } from "./native-notice";

// The native notice category of the party refusals (75B070 -> 689420).
const PARTY_NOTICE_CATEGORY = 2;
/*
================
partyNotice

The notice for one party refusal code, or null when the native table
stays silent for it.
================
*/
export function partyNotice( code: number ) {
	return constantNativeNotice( PARTY_NOTICE_CATEGORY, code );
}

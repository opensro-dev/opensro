/*
===========================================================================

fortress-revive.ts - the rebirth box and countdown of a fortress war death

A death inside a fortress world while its war runs changes two things in
the v1.150 client (f6580bf6; names from the 375e8682 seed):

  - the rebirth box (CIFMessageBox_ConfigureByType kind 3, client
    52FB1F-52FDEF) grows by 0x20 to 0xF2 and swaps its question line for
    the fortress revive lines, chosen by the local guild's side;
  - entering the death state (CICPlayer_OnActionStateEntered, client
    864AD0) calls ShowFortressReviveCountdownNotice(15) (client 681610),
    which shows UIIT_MSG_FORT_REVIVE_COUNT with 15 in the notice window
    (ShowNoticeText, client 67D030) and arms timer 0x16 every 1000 ms.
    The tick (client 687EC3) lowers the count at +0x3A4 but tests the
    logout countdown's +0x3A0 before showing it again (client 687EE7, a
    copy of the logout tick at 687E0B), so with no logout running the
    notice shows 15 once and the count never reaches the screen.

Both test the same flag, the current fortress's war flag (client 7E1AE0,
fortressActive). The server refuses a revive for the same first 15 s.

===========================================================================
*/
import { fortressActive, type FortressState, localFortress } from "@/engine/foundation/gameplay/fortress";
import type { SystemNotice } from "@/engine/foundation/gameplay/system-notices";

// The seconds ShowFortressReviveCountdownNotice is called with (client 864B05).
export const FORTRESS_REVIVE_SECONDS = 15;
export const FORTRESS_REVIVE_COUNT_KEY = "UIIT_MSG_FORT_REVIVE_COUNT";

/*
================
fortressReviveLines

The text keys of the rebirth box's lines during a fortress war, or
undefined outside one (the box keeps UIIT_MSG_MSGBOX_ASK_SELF_REBIRTH_2).
A guild registered in the war (client 828100) is a defender: the holder
reads TEXT_03 (the revival gate), an ally TEXT_04 (the fortress gate), then
both penalty lines (client 52FC02-52FD0C). Anyone else reads the attacker
lines TEXT_01 and TEXT_02 and the penalty lines (client 52FD11-52FDC0).
================
*/
export function fortressReviveLines(
	state: FortressState | undefined,
	guild: { readonly id: number; readonly name: string; } | null | undefined
): readonly string[] | undefined {
	if ( !state || !fortressActive( state ) ) return undefined;
	const penalty = [ "UIIT_MSG_FORT_REVIVE_PENALTY_TEXT_01", "UIIT_MSG_FORT_REVIVE_PENALTY_TEXT_02" ];
	if ( !guild?.id || !state.registered.includes( guild.id ) ) {
		return [ "UIIT_MSG_FORT_REVIVE_TEXT_01", "UIIT_MSG_FORT_REVIVE_TEXT_02", ...penalty ];
	}
	const fortress = localFortress( state )?.id, holder = state.wars.find( r => r.id === fortress )?.name;
	return [ holder === guild.name ? "UIIT_MSG_FORT_REVIVE_TEXT_03" : "UIIT_MSG_FORT_REVIVE_TEXT_04", ...penalty ];
}

/*
================
fortressReviveNotice

The notice-window line a death state entered during the war shows, or
undefined outside the war. shortcut: the tick's re-show while a logout
countdown also runs (client 687EE7) is not ported; port it if the
logout count ever moves to the UI side.
================
*/
export function fortressReviveNotice( state: FortressState | undefined ): SystemNotice | undefined {
	if ( !state || !fortressActive( state ) ) return undefined;
	return {
		key: FORTRESS_REVIVE_COUNT_KEY,
		value: FORTRESS_REVIVE_SECONDS,
		notificationBanner: true,
		bannerOnly: true
	};
}

/*
===========================================================================

cast-knockback.ts - which result impacts move their target

Shared by the result consumer (damage-feedback.ts), which holds a struck
character until its hit lands, and the hit presenter (presentation-events.ts),
which starts the recoil there. The session times how long the server refuses
a knocked-down player's walks from here (knockdownHoldMs).

===========================================================================
*/
import type { CastImpact } from "@/engine/contracts/gameplay";

// 8D56E8 switches the struck character's travel on the impact type.
export const KNOCKDOWN_IMPACT = 4;
export const KNOCKBACK_IMPACT = 5;
// characterdata KO_RecoverTime: 3000 on all 52 playable models.
const PLAYER_RECOVERY_MS = 3000;
// The server adds half a second to the recovery and the skill's action time.
const RECOVERY_SLACK_MS = 500;

/*
================
isKnockback

A result impact that moves its target: a knockdown or a knockback that
carries a destination.
================
*/
export function isKnockback( hit: CastImpact ): boolean {
	return hit.displacement !== undefined && (hit.type === KNOCKDOWN_IMPACT || hit.type === KNOCKBACK_IMPACT);
}

/*
================
knockdownHoldMs

How long the server drops a knocked-down player's walks (action
knockdownConsequence). The striking skill's action time is 0 when its row is
not known here.
================
*/
export function knockdownHoldMs( actionMs = 0 ): number {
	return PLAYER_RECOVERY_MS + actionMs + RECOVERY_SLACK_MS;
}

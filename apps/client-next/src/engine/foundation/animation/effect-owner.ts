/*
===========================================================================

effect-owner.ts - whose skill effect an actor is, and whether it draws

Port-only, not native (#3921): a crowd frame-rate choice for other
players' skill effects. The native client draws every effect it is
given; here a cast still lives its full life (flights land, impacts
publish, sounds play) and only the actors handed to the renderer are
withheld, by the class of the effect's owner. The player's own effects
and every monster's always draw; party members and strangers follow
the saved step.

===========================================================================
*/

/*
================
OtherPlayerEffects

The saved step: "all" is the native frame (every effect draws),
"simplified" keeps an other player's hit and buff marks but drops the
heavy particles and trails, "none" draws none of theirs.
================
*/
export type OtherPlayerEffects = "all" | "simplified" | "none";

// The native step: a profile that never chose draws everything.
export const OTHER_PLAYER_EFFECTS_DEFAULT: OtherPlayerEffects = "all";

// The window's choice order, left to right (experimental-hud.ts).
export const OTHER_PLAYER_EFFECTS_STEPS = [ "all", "simplified", "none" ] as const;

// The window's button words, one per step (ui.ts draws them).
export const OTHER_PLAYER_EFFECT_LABELS = {
	all: "All",
	simplified: "Marks",
	none: "None"
} as const;

/*
================
EffectOwnerClass

Who an effect belongs to, for the crowd choice: the local player, a
party member, another player, or anything else ("monster": monsters,
NPCs, pets and an owner the frame no longer knows - never cut).
================
*/
export type EffectOwnerClass = "self" | "party" | "other" | "monster";

/*
================
EffectMark

What one effect actor is, for the simplified step: a hit mark lands on
the struck target, a buff mark rides a character, a trail flies, and a
particle is everything else (the heavy placed effects).
================
*/
export type EffectMark = "hit" | "buff" | "trail" | "particle";

// Stage actions placed at the struck point, so their visual is the hit
// mark (the stage construction in effects.ts: AT_TARGET and
// AT_TARGET_F anchor on the target, AT_DMG_POS on the damage position).
const HIT_STAGE_ACTIONS = [ "AT_TARGET", "AT_TARGET_F", "AT_DMG_POS" ] as const;

/*
================
classifyEffectOwner

The class of one effect owner: the local gid is self; a player whose
name stands in the party roster is party; any other player is other.
Party rosters name their members (social.ts), so names are matched,
never roster slot ids. A non-player, or an owner the frame no longer
holds, is "monster" and is never cut.
================
*/
export function classifyEffectOwner(
	gid: number,
	localGid: number,
	entity: { readonly kind: string; readonly name: string; } | undefined,
	partyNames: ReadonlySet<string>
): EffectOwnerClass {
	if ( gid === localGid ) return "self";
	if ( !entity || entity.kind !== "player" ) return "monster";
	return partyNames.has( entity.name ) ? "party" : "other";
}

/*
================
effectStageIsHit

Whether one authored stage lands on the struck point: a damage stage,
or one of HIT_STAGE_ACTIONS. The effects owner records this at spawn,
while the stage is at hand; a live visual no longer names its stage.
================
*/
export function effectStageIsHit(
	stage?: { readonly action?: string; readonly damageEvent?: boolean; }
): boolean {
	return !!stage?.damageEvent || HIT_STAGE_ACTIONS.some( action => action === stage?.action );
}

/*
================
effectVisualMark

The mark of one live visual: a visual attached to a character is its
buff mark (auras, follows, attached commands), a flying visual is the
trail, and a placed stage struck on a target is the hit mark.
Everything else is a particle.
================
*/
export function effectVisualMark(
	visual: { readonly attachment: { readonly kind: string; }; readonly flight?: unknown; },
	stage?: { readonly action?: string; readonly damageEvent?: boolean; }
): EffectMark {
	if ( visual.attachment.kind === "entity" ) return "buff";
	if ( visual.flight ) return "trail";
	if ( effectStageIsHit( stage ) ) return "hit";
	return "particle";
}

/*
================
otherPlayerEffectDraws

Whether one actor draws at a step: every step draws the player's own
and monsters' effects; "all" draws everything; "none" draws nothing of
party members' or strangers'; "simplified" keeps their hit and buff
marks and drops their trails and particles.
================
*/
export function otherPlayerEffectDraws(
	tier: OtherPlayerEffects,
	owner: EffectOwnerClass,
	mark: EffectMark
): boolean {
	if ( tier === "all" || owner === "self" || owner === "monster" ) return true;
	if ( tier === "none" ) return false;
	return mark === "hit" || mark === "buff";
}

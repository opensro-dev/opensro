/*
===========================================================================

effective-hp.ts - the ordered effective-HP events of combat presentation

Ingress for the presentation layer's HP model (runtime/presentation/
effective-hp.ts): a seed, each hit's result, refreshes and revives,
applied in arrival order. Ordered, and so separate from the coalesced
authoritative gameplay snapshots, which may skip intermediate values a
health bar must still show. CombatPresentationEvent widens the stream
with the two presentation-only combat events.

===========================================================================
*/
/** One ordered effective-HP event for a creature (gid). */
export type EffectiveHpEvent =
	| { readonly kind: "hp-seed"; readonly gid: number; readonly hp: number; }
	| { readonly kind: "hp-result"; readonly gid: number; readonly key: string; readonly fatal: boolean; }
	| {
		readonly kind: "hp-refresh";
		readonly gid: number;
		readonly hp: number;
		readonly sourceFlags: number;
		readonly atMs: number;
	}
	| { readonly kind: "hp-revive"; readonly gid: number; };

/** The combat events the presentation layer consumes: HP, buffs and casts. */
export type CombatPresentationEvent =
	| EffectiveHpEvent
	| { readonly kind: "buff-ended"; readonly gid: number; readonly at: number; }
	| { readonly kind: "cast-finalize"; readonly cast: import("./gameplay").CastState; };

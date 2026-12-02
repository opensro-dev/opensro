/*
===========================================================================

damage-text.ts - one floating hit number the runtime hands the renderer

The runtime publishes each admitted hit (contracts/runtime.ts
setDamageText) and the foundation draws it rising and fading
(foundation/ui/damage-text.ts). anchor is the impact pose without its
angle; rise, when present, is the number's climb from one height to
another. kind is the hit class the foundation maps to the native
critical, blocking and resist art (damageText there derives it from
the impact's type and flags).

===========================================================================
*/
import type { Pose } from "./gameplay";

/** One floating hit number, stamped when its hit landed. */
export interface DamageText {
	readonly anchor: Omit<Pose, "angle">;
	readonly started: number;
	readonly targetGid: number;
	readonly rise?: { readonly at: number; readonly from: number; readonly to: number; };
	readonly kind: 0 | 1 | 2 | 3;
	readonly damage: number;
	readonly color: readonly [number, number, number];
}

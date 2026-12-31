/*
===========================================================================
pet-bonuses.ts - shared pet buff values for animation and help text
===========================================================================
*/
import { PET_DESIGN } from "./pet-design-data";

export function howlCastPercent( attackPercent: number ): number {
	const { howlAttackCap, howlCastCap } = PET_DESIGN.rules;
	return Math.min( 1, attackPercent / howlAttackCap ) * howlCastCap;
}

// An equipped book with no stacks uses zero on the wire for older tabs.
export function tailwindPercent( stacks: number, speedPercent: number ): number {
	return stacks === 0 ? PET_DESIGN.rules.tailwindBasePercent : speedPercent;
}

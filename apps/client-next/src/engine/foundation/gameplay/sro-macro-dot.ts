/*
===========================================================================

sro-macro-dot.ts - port-only Auto Hunt damage-over-time admission

Count server-published effects, not wall-clock estimates or skill presses.

===========================================================================
*/
import type { AttachedEffect } from "./attached-effects";
import type { SkillMetadata } from "./skill-catalog";

// 0x33A6 abnormal.Status.Bit(): Burn (not ElectricShock), Poison,
// Bleeding, and Petrify (the stone curse's HP pulses). Time Bomb detonates
// once; the Slow, Disease and Decay bits are modifiers, not HP ticks.
const PERIODIC_HP_ABNORMALS = 0x1818;
const MACRO_DOT_LIMIT = 2;
// The v1.150 skilldata B families all carry efr [1, 2, 70, 3, 0, 24].
const WARLOCK_DOT_AREA_RADIUS = 70;

/*
================
isWarlockMacroDot

The eight link/pulse families compiled by server enterworld/skillperiodic.go.
The DISEASE rows pulse damage too; their optional abnormal rider is Slow.
================
*/
export function isWarlockMacroDot( skill: Pick<SkillMetadata, "name"> ): boolean {
	return /^SKILL_EU_WARLOCK_DOTA_(?:BURN|POISON|BLOODING|DISEASE)_[AB]_\d+$/.test( skill.name );
}

/*
================
macroDotAreaRadius

Target-centred B family geometry, before adding the caster's body radius.
================
*/
export function macroDotAreaRadius( skill: Pick<SkillMetadata, "name"> ): number {
	return isWarlockMacroDot( skill ) && skill.name.includes( "_B_" ) ? WARLOCK_DOT_AREA_RADIUS : 0;
}

/*
================
macroDotAtLimit

The abnormal mask and linked recipient instances are separate damage sources.
The server installs each linked recipient by token and retires it by token;
a UI timer is not an authoritative end. Private source halves name the caster
as their gid, not the monster, and so are never counted here.
================
*/
export function macroDotAtLimit(
	gid: number,
	abnormal: number,
	effects: readonly Pick<AttachedEffect, "gid" | "skill" | "token">[],
	catalog: readonly Pick<SkillMetadata, "id" | "name">[]
): boolean {
	let count = 0;
	for ( let bits = abnormal & PERIODIC_HP_ABNORMALS; bits; bits &= bits - 1 ) {
		if ( ++count >= MACRO_DOT_LIMIT ) return true;
	}
	for ( const effect of effects ) {
		if ( effect.gid !== gid || !effect.token ) continue;
		const skill = catalog.find( row => row.id === effect.skill );
		if ( skill && isWarlockMacroDot( skill ) && ++count >= MACRO_DOT_LIMIT ) return true;
	}
	return false;
}

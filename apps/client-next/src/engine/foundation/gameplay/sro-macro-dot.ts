/*
===========================================================================

sro-macro-dot.ts - port-only Auto Hunt damage-over-time admission

Count server-published DoT families, not wall-clock estimates or skill
presses. Two different families may live on one victim; a mask bit and its
own linked token are the same family and count once.

===========================================================================
*/
import type { AttachedEffect } from "./attached-effects";
import type { SkillMetadata } from "./skill-catalog";

/*
================
MacroDotFamily

The HP-ticking Warlock damage families. The mask-only Petrify (the stone
curse's HP pulses) belongs here too even though no Warlock area row
authors it.
================
*/
export type MacroDotFamily = "burn" | "poison" | "bleeding" | "disease" | "petrify";

// apps/server/internal/game/abnormal/status.go: Status.Bit() is identity
// except Burn (8, not 1<<2) and ElectricShock (4, not 1<<3). Disease's
// 0x8000 bit is a modifier; the DISEASE rows' damage rides their linked
// tokens instead, so only these four bits name a family here.
const MASK_BURN = 0x8;
const MASK_POISON = 0x10;
const MASK_BLEEDING = 0x800;
const MASK_PETRIFY = 0x1000;
export const MACRO_DOT_FAMILY_LIMIT = 2;
// The v1.150 skilldata B families all carry efr [1, 2, 70, 3, 0, 24].
const WARLOCK_DOT_AREA_RADIUS = 70;

/*
================
macroDotFamily

The family one authored Warlock codename names, or undefined. Only the
eight link/pulse families compiled by server enterworld/skillperiodic.go
count; the DISEASE rows pulse damage too, their optional abnormal rider is
Slow. BLOODING is the bleeding family.
================
*/
export function macroDotFamily( name: string ): MacroDotFamily | undefined {
	const code = /^SKILL_EU_WARLOCK_DOTA_(BURN|POISON|BLOODING|DISEASE)_[AB]_\d+$/.exec( name )?.[1];
	switch ( code ) {
		case "BURN":
			return "burn";
		case "POISON":
			return "poison";
		case "BLOODING":
			return "bleeding";
		case "DISEASE":
			return "disease";
		default:
			return undefined;
	}
}

/*
================
isWarlockMacroDot
================
*/
export function isWarlockMacroDot( skill: Pick<SkillMetadata, "name"> ): boolean {
	return macroDotFamily( skill.name ) !== undefined;
}

/*
================
macroDotAreaRadius

Target-centred B family geometry, before adding a body radius.
================
*/
export function macroDotAreaRadius( skill: Pick<SkillMetadata, "name"> ): number {
	return isWarlockMacroDot( skill ) && skill.name.includes( "_B_" ) ? WARLOCK_DOT_AREA_RADIUS : 0;
}

/*
================
macroDotFamilies

Distinct families one victim carries: the abnormal mask bits the server
publishes plus the linked recipient instances it installs by token. A bit
and its own token for the same family collapse to one entry. Private source
halves name the caster as their gid, not the monster, and are never counted.
================
*/
export function macroDotFamilies(
	gid: number,
	abnormal: number,
	effects: readonly Pick<AttachedEffect, "gid" | "skill" | "token">[],
	catalog: readonly Pick<SkillMetadata, "id" | "name">[]
): Set<MacroDotFamily> {
	const families = new Set<MacroDotFamily>();
	if ( abnormal & MASK_BURN ) families.add( "burn" );
	if ( abnormal & MASK_POISON ) families.add( "poison" );
	if ( abnormal & MASK_BLEEDING ) families.add( "bleeding" );
	if ( abnormal & MASK_PETRIFY ) families.add( "petrify" );
	for ( const effect of effects ) {
		if ( effect.gid !== gid || !effect.token ) continue;
		const skill = catalog.find( row => row.id === effect.skill );
		const family = skill && macroDotFamily( skill.name );
		if ( family ) families.add( family );
	}
	return families;
}

/*
================
macroDotFamilyCount
================
*/
export function macroDotFamilyCount(
	gid: number,
	abnormal: number,
	effects: readonly Pick<AttachedEffect, "gid" | "skill" | "token">[],
	catalog: readonly Pick<SkillMetadata, "id" | "name">[]
): number {
	return macroDotFamilies( gid, abnormal, effects, catalog ).size;
}

/*
================
macroDotAtLimit

Two distinct families fill a victim; a second instance of a family already
present does not.
================
*/
export function macroDotAtLimit(
	gid: number,
	abnormal: number,
	effects: readonly Pick<AttachedEffect, "gid" | "skill" | "token">[],
	catalog: readonly Pick<SkillMetadata, "id" | "name">[]
): boolean {
	return macroDotFamilyCount( gid, abnormal, effects, catalog ) >= MACRO_DOT_FAMILY_LIMIT;
}

/*
===========================================================================

fortress-blessing.ts - the fortress blessing at the manager (#4980)

Later-native, not in v1.150: the later client's manager window has a
blessing row that lists the buffs its fortress sells and sends 0x71E1
action 0x1C with the one chosen. The answer is a bare success or a refusal
byte. The table repeats the server's (game/world/fortress/blessing.go) for
the prices the rows quote; the server charges its own.

The six skills reach the client only in a build with SRO_FORTRESS_BLESS
on, so a fortress whose skills are missing offers nothing and the row
stays away.

===========================================================================
*/
import type { SystemNotice } from "@/engine/foundation/gameplay/system-notices";
import type { FortressServiceReply } from "@/engine/foundation/gameplay/fortress-services";
import { FORTRESS_BLESSING } from "@/engine/foundation/gameplay/fortress-services";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";

/*
================
FortressBlessing
================
*/
export interface FortressBlessing {
	readonly id: number;
	readonly fortress: number;
	readonly skill: string;
	readonly gold: number;
	readonly points: number;
}

export type OfferedBlessing = FortressBlessing & { readonly nameSymbol: string; };

// Fortress 1 is Jangan, 3 Hotan and 6 Bijeokdan.
const BLESSINGS = [
	{ id: 1, fortress: 1, skill: "SKILL_FORT_BUFF_PHYSICAL_DMG_UP_01", gold: 700000, points: 1800 },
	{ id: 2, fortress: 1, skill: "SKILL_FORT_BUFF_MAGIC_DMG_UP_01", gold: 700000, points: 1800 },
	{ id: 3, fortress: 1, skill: "SKILL_FORT_BUFF_HIT_01", gold: 120000, points: 800 },
	{ id: 4, fortress: 6, skill: "SKILL_FORT_BUFF_DMG_ABS_01", gold: 700000, points: 1800 },
	{ id: 5, fortress: 6, skill: "SKILL_FORT_BUFF_SPEEDUP_01", gold: 120000, points: 800 },
	{ id: 6, fortress: 3, skill: "SKILL_FORT_BUFF_PHYSICAL_DMG_UP_01", gold: 700000, points: 1800 },
	{ id: 7, fortress: 3, skill: "SKILL_FORT_BUFF_MAGIC_DMG_UP_01", gold: 700000, points: 1800 },
	{ id: 8, fortress: 3, skill: "SKILL_FORT_BUFF_EVATION_01", gold: 120000, points: 800 }
] as const;

/*
================
fortressBlessings

The blessings a fortress sells whose skills this build carries, with the
skill's name symbol. The server names a catalog row by its codename.
================
*/
export function fortressBlessings(
	fortress: number | undefined,
	catalog: readonly SkillMetadata[] | undefined
): readonly OfferedBlessing[] {
	if ( fortress === undefined || !catalog ) return [];
	return BLESSINGS.flatMap( row => {
		if ( row.fortress !== fortress ) return [];
		const nameSymbol = catalog.find( skill => skill.name === row.skill )?.nameSymbol;
		return nameSymbol ? [ { ...row, nameSymbol } ] : [];
	} );
}

// The refusals v1.150's fortress notices are silent about: not the holder
// nor its union, no such blessing, a failed charge or buff, and the reuse
// time. The later client's own rows name the second and third; the other two
// borrow the nearest v1.150 line.
const REFUSAL_KEYS = {
	0x3d: "UIIT_MSG_FORT_POSITION_GRANT_FAIL_05",
	0x40: "UIIT_MSG_FORTRESS_ERR_NOT_FOUND_BLESS_BUFF",
	0x41: "UIIT_MSG_FORTRESS_ERR_CANT_ENGAGE_BLESS_BUFF",
	0x4a: "UIIT_MSG_STRGERR_WAIT_FOR_REUSE_DELAY"
} as const;

/*
================
fortressBlessingNotice

The line a blessing's answer shows, or null when the ordinary fortress
notices already cover it.
================
*/
export function fortressBlessingNotice( service: FortressServiceReply | undefined ): SystemNotice | null {
	if ( service?.action !== FORTRESS_BLESSING ) return null;
	const key = service.result === 1 ?
		"UIIT_MSG_FORTRESS_BUFF" :
		(REFUSAL_KEYS as Readonly<Record<number, string>>)[service.error ?? 0];
	return key ? { key, value: 0, nativeType: 0 } : null;
}

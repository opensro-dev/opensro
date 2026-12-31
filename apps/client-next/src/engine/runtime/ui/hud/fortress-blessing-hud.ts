/*
===========================================================================

fortress-blessing-hud.ts - the blessing list in the manager's talk menu

Later-native, not in v1.150 (#4980). The manager's blessing row turns the
menu into the fortress's blessings, as the staff row turns it into the
hires. Choosing one sends it and returns to the manager's own rows, so a
second click cannot buy again before the answer.

===========================================================================
*/
import { fortressBlessings, type OfferedBlessing } from "@/engine/foundation/gameplay/fortress-blessing";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";

/*
================
FortressBlessingTarget
================
*/
interface FortressBlessingTarget {
	readonly gid: number;
	readonly fortress: number;
}

/*
================
createFortressBlessingHud
================
*/
export function createFortressBlessingHud() {
	let target: FortressBlessingTarget | null = null;
	let offered: {
		readonly fortress: number | undefined;
		readonly catalog: readonly SkillMetadata[] | undefined;
		readonly rows: readonly OfferedBlessing[];
	} | null = null;
	return {
		/*
		================
		open
		================
		*/
		open( gid: number, fortress: number ) {
			target = { gid, fortress };
		},
		/*
		================
		observe

		The list goes with the conversation it was opened in.
		================
		*/
		observe( gid: number | undefined ) {
			if ( gid !== target?.gid ) target = null;
		},
		/*
		================
		target
		================
		*/
		target() {
			return target;
		},
		/*
		================
		offers

		What a fortress sells. The talk menu asks on every draw and the
		catalog is replaced whole, so one answer is kept until either changes.
		================
		*/
		offers( fortress: number | undefined, catalog: readonly SkillMetadata[] | undefined ) {
			if ( !offered || offered.fortress !== fortress || offered.catalog !== catalog ) {
				offered = { fortress, catalog, rows: fortressBlessings( fortress, catalog ) };
			}
			return offered.rows;
		},
		/*
		================
		choose

		The request for one listed blessing; null when no list is open.
		================
		*/
		choose( blessing: number ) {
			const chosen = target;
			target = null;
			return chosen ? { kind: "fortress-blessing" as const, ...chosen, blessing } : null;
		}
	};
}

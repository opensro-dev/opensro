/*
===========================================================================

training-face.ts - what the training box says about a skill or a mastery

5DE040 fills the box from the picked record. These read the same record from
the character's catalogue and the published page data; training-window.ts
draws the result.

===========================================================================
*/

import type { GameplayState } from "@/engine/contracts/gameplay";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";
import { masteryPractice } from "@/engine/foundation/ui/practice-box";
import type { HudData } from "../frame/frame-contract";
import type { TrainingFace } from "./training-window";

/*
================
skillFace
================
*/
export function skillFace(
	row: SkillMetadata | undefined,
	data: HudData,
	localized: ( symbol: string | undefined, fallback: string ) => string,
	iconPath: ( icon: string | undefined ) => string | null
): TrainingFace {
	if ( !row ) return { kind: "skill", description: () => "", icon: null, words: null };
	return {
		kind: "skill",
		description: () => localized( data.skillUi.skills.find( s => s.id === row.id )?.study, "" ),
		icon: iconPath( row.icon ),
		words: {
			name: localized( row.nameSymbol, row.name ),
			next: row.level === 1 ? "UIIT_STT_SKILL_LEARN" : "UIIT_STT_SKILL_REINFORCEMENT_MSG",
			nextLevel: row.level,
			cost: row.spCost
		}
	};
}

/*
================
masteryFace

Without the character's level or the level's price there is nothing to say.
================
*/
export function masteryFace(
	id: number,
	game: GameplayState | null | undefined,
	data: HudData,
	copy: ( key: string ) => string
): TrainingFace {
	const record = data.tooltipMasteries.get( id );
	if ( !record ) return { kind: "mastery", description: () => "", words: null };
	const level = game?.progression?.masteries.find( m => m.id === record.id )?.level;
	const next = level === undefined ? null : masteryPractice( level, data.masteryCosts );
	return {
		kind: "mastery",
		description: () => copy( record.description ),
		words: next && {
			name: copy( record.name ),
			next: "UIIT_STT_SKILL_LEARN",
			nextLevel: next.nextLevel,
			cost: next.cost
		}
	};
}

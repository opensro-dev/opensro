/*
===========================================================================

practice-box.ts - what the native training confirmation shows

CIFSkillPracticeBox confirms every skill and mastery level-up before the
request is sent. CIFSkillPracticeBox_SetMode (5DDF00) switches the box
between its skill face (mode 0: icon, name, "Lv n") and its mastery face
(mode 1: mastery name and decoration, titled
UIIT_STT_CIRCULATION_PRACTICE_MASTERY_WND), and
CIFSkillPracticeBox_ConfigureRecord (5DE040) fills it. The commit (5DE690)
re-checks the stashed SP cost before it sends; short of it, a Confirm box
says so (box type 9, 52F460: UIIT_STT_SKILL_POINT_INSUFFICIENCY_RECOVER_FAIL).

===========================================================================
*/

import {
	INSUFFICIENT_SKILL_POINTS,
	masteryTrainingReason,
	skillMetadataById,
	skillTrainingReason,
	type SkillMetadata
} from "@/engine/foundation/gameplay/skill-catalog";
import type { Progression } from "@/engine/foundation/gameplay/progression";
import type { SystemNotice } from "@/engine/foundation/gameplay/system-notices";

// CIFSkillPracticeBox_SetMode's two faces.
export const PRACTICE_SKILL = 0;
export const PRACTICE_MASTERY = 1;
// The confirm's verdicts for a request it cannot judge yet.
const NOT_READY = "Training is not ready";
// 5DE75C: CIFConfirmBox_ShowByType type 9, which 52F460 titles and words.
const SHORT_BOX_TITLE = "UIIT_STT_CONFIRM_BOX";
const SHORT_BOX_LINE = "UIIT_STT_SKILL_POINT_INSUFFICIENCY_RECOVER_FAIL";

/*
================
PracticeRequest

The level-up the open box will commit: a skill or a mastery id.
================
*/
export interface PracticeRequest {
	readonly mode: typeof PRACTICE_SKILL | typeof PRACTICE_MASTERY;
	readonly id: number;
}

/*
================
masteryPractice

5DE040's mastery face: the message names the next level (current + 1), and
the SP cost is the level-data cost for the current mastery level, or 0 when
the mastery is still at level 0 (5DE040 skips the lookup then). Null when
the cost row is missing, so the box never invents a price.
================
*/
export function masteryPractice(
	level: number,
	costs: Readonly<Record<number, number>>
): { readonly nextLevel: number; readonly cost: number; } | null {
	if ( level === 0 ) return { nextLevel: 1, cost: 0 };
	const cost = costs[level];
	return cost === undefined ? null : { nextLevel: level + 1, cost };
}

/*
================
practiceRefusalNotice

What the commit (5DE690) shows for a refused level-up: the skill-point
box when the points fall short of the cost, in either face; nothing for
any other refusal (the box never opens for those).
================
*/
export function practiceRefusalNotice( reason: string | null ): SystemNotice | null {
	if ( reason !== INSUFFICIENT_SKILL_POINTS ) return null;
	return { key: "", value: 0, bannerOnly: true, dialog: { title: SHORT_BOX_TITLE, lines: [ SHORT_BOX_LINE ] } };
}

/*
================
PracticeGame

What the commit reads from the gameplay view.
================
*/
export interface PracticeGame {
	readonly progression?: Progression;
	readonly trainingPending?: boolean;
	readonly skills?: readonly number[];
	readonly skillCatalog?: readonly SkillMetadata[];
	readonly skillIndex?: ReadonlyMap<number, SkillMetadata>;
}

/*
================
practiceReason

Why the commit (5DE690) sends nothing for the open box, or null when it
sends the level-up. A request still waiting on its answer, or on data the
view lacks, is not ready.
================
*/
export function practiceReason(
	request: PracticeRequest,
	game: PracticeGame | null | undefined,
	costs: Readonly<Record<number, number>> | undefined
): string | null {
	if ( !game?.progression || game.trainingPending ) return NOT_READY;
	if ( request.mode === PRACTICE_MASTERY ) {
		return costs ? masteryTrainingReason( request.id, game.progression, costs ) : NOT_READY;
	}
	const row = skillMetadataById( game, request.id );
	if ( !row ) return NOT_READY;
	return skillTrainingReason( row, game.skills ?? [], game.skillCatalog ?? [], game.progression );
}

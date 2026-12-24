/*
===========================================================================

lent-skill-slot.ts - one slot holding a skill an item lends its wearer

Port-only, not native to v1.150. The worn Spirit's strip (#4384) and the
column of a socketed item's skills (#3911) draw the same slot: the plate, the
skill's icon, its cooldown sweep, and a control that casts on a right-click
and drags to the hotbar, as the skill window's own slots do. A skill that
works by itself shows without the last two.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";
import { quickslotCooldownQuads, quickslotTimerPaths } from "@/engine/foundation/ui/quickslot-cooldown";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { drawImage } from "./alchemy-parts";

// GDR_AVATAR_SKILL_SLOT_BG_01..04 of resinfo/ifequipskillslotwnd.txt: a 40x40
// plate two pixels out from its 32x32 slot at the left and top.
const PLATE = nativeImage( "Media/interface/pet/pt_block02.ddj" );
export const LENT_SKILL_PLATE_SIZE = 40;
export const LENT_SKILL_SLOT_SIZE = 32;
const PLATE_OUTSET = 2;

/*
================
LentSkillView

What a slot reads: a skill's row, whether it is one the player uses (its
basicActivity is not 0), and the cooldowns on the simulation clock.
================
*/
export interface LentSkillView {
	readonly cooldowns: GameplayState["skillCooldowns"];
	readonly nowMs: number;
	readonly inspect: boolean;
	readonly skill: ( id: number ) => SkillMetadata | undefined;
	readonly used: ( id: number ) => boolean;
	readonly name: ( skill: SkillMetadata ) => string;
	readonly iconPath: ( icon: string | undefined ) => string | null;
}

/*
================
drawLentSkillPlate
================
*/
export function drawLentSkillPlate( frame: UiAuthoredFrame, x: number, y: number ) {
	drawImage( frame, [ x - PLATE_OUTSET, y - PLATE_OUTSET, LENT_SKILL_PLATE_SIZE, LENT_SKILL_PLATE_SIZE ], PLATE );
}

/*
================
drawLentSkill
================
*/
export function drawLentSkill( frame: UiAuthoredFrame, view: LentSkillView, id: number, x: number, y: number ) {
	const rect: UiRect = [ x, y, LENT_SKILL_SLOT_SIZE, LENT_SKILL_SLOT_SIZE ];
	const skill = view.skill( id ), icon = view.iconPath( skill?.icon ), used = view.used( id );
	if ( icon ) drawImage( frame, rect, icon );
	if ( skill ) {
		const sweep = quickslotCooldownQuads( view.cooldowns ?? [], skill, view.nowMs, rect, frame.full );
		frame.paths.push( ...quickslotTimerPaths() );
		frame.quads.push( ...sweep.filter( quad => frame.resources.has( quad.texture ) ) );
	}
	frame.controls.push( {
		id: "skill:" + id,
		label: skill ? view.name( skill ) : "Skill",
		rect,
		kind: "button",
		rightActivate: used,
		draggable: used,
		inspect: view.inspect
	} );
}

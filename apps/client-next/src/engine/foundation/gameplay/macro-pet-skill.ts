/*
===========================================================================

macro-pet-skill.ts - the attack pet's active skills inside Auto-Skills

Port-only, custom: the v1.696 macro knows no pet skills. While the option
is on and Auto-Skills may attack, the pet's ready skills go out through
the same command a hotbar press sends, so the server keeps every rule
(learned, cooldown, range, place). The choice never touches the owner's
own skill loop.

A refused press answers with a whispered line and leaves the skill's row
ready, so it holds the next press back, longer each time. A new state alone
proves nothing: the pet's own hits send one too.

===========================================================================
*/
import type { CosRecord, GameplayCommand, PetTraining, PetTrainingSkill } from "@/engine/contracts/gameplay";

// The server's operation byte for using an active skill.
const OPERATION_USE = 2;
const ATTACK_PET_BAND = 3;
// Skill ids run in blocks of fifteen a pet: five rows of three tiers, and
// the first two rows are the active ones with a shared cooldown each.
const SKILLS_PER_PET = 15;
const TIERS_PER_ROW = 3;
const ACTIVE_ROWS = 2;
// Rejuvenating Plume heals: it waits until the owner misses this much.
const PLUME_FIRST = 46;
const PLUME_LAST = 48;
const PLUME_HP_RATIO = 0.7;
// Stormbrood spends a stored charge that takes many minutes to return, so
// it stays the player's own decision.
const BROOD_FIRST = 49;
const BROOD_LAST = 51;
// Two presses never leave closer together than this.
const PRESS_GAP_MS = 500;
// A press whose row is still ready after this long was refused.
const ANSWER_MS = 2000;
const REFUSED_WAIT_MS = 15_000;
const REFUSED_WAIT_MAX_MS = 120_000;

type PetSkillCommand = Extract<GameplayCommand, { kind: "cos-training"; }>;

/*
================
MacroPetFight

What the picker needs to know about the moment. target is 0 between fights.
================
*/
export interface MacroPetFight {
	readonly training: PetTraining | undefined;
	readonly record: CosRecord | undefined;
	readonly target: number;
	readonly hp: number;
	readonly maxHp: number;
	readonly now: number;
}

/*
================
skillRow
================
*/
function skillRow( skill: PetTrainingSkill ): number {
	return Math.floor( (skill.id - 1) % SKILLS_PER_PET / TIERS_PER_ROW );
}

/*
================
rowReady

A row waits on its timer or on its counter; the timer has run on since the
state arrived.
================
*/
function rowReady( training: PetTraining, row: number, now: number ): boolean {
	const cooldown = training.rows[row];
	return !!cooldown && cooldown.left === 0 && training.receivedAtMs + cooldown.timerMs <= now;
}

/*
================
usable
================
*/
function usable( skill: PetTrainingSkill, fight: MacroPetFight ): boolean {
	if ( !skill.action || !skill.live || skill.effectiveLevel <= 0 ) return false;
	if ( skill.id >= BROOD_FIRST && skill.id <= BROOD_LAST ) return false;
	const heals = skill.id >= PLUME_FIRST && skill.id <= PLUME_LAST;
	return !heals || fight.hp < fight.maxHp * PLUME_HP_RATIO;
}

/*
================
pickPetSkill

The strongest learned tier of the first ready row, or undefined. A skill
the pet already holds for its next strike keeps its turn.
================
*/
export function pickPetSkill( fight: MacroPetFight ): PetTrainingSkill | undefined {
	const { training, now } = fight;
	if ( !training || training.skills.some( skill => skill.queued ) ) return undefined;
	for ( let row = 0; row < ACTIVE_ROWS; row++ ) {
		if ( !rowReady( training, row, now ) ) continue;
		const tiers = training.skills.filter( skill => skillRow( skill ) === row && usable( skill, fight ) );
		if ( tiers.length ) return tiers.reduce( ( best, skill ) => skill.id > best.id ? skill : best );
	}
	return undefined;
}

/*
================
taken

Whether the state shows that the server took a press of skill: it waits
for the pet's next strike, or its row is cooling down.
================
*/
function taken( training: PetTraining, skill: PetTrainingSkill, now: number ): boolean {
	return training.skills.some( row => row.id === skill.id && row.queued ) ||
		!rowReady( training, skillRow( skill ), now );
}

/*
================
macroPetSkills

Paces the presses. next returns the command to send now, if any.
================
*/
export function macroPetSkills() {
	let sent: { readonly at: number; readonly pet: number; readonly skill: PetTrainingSkill; } | undefined;
	let readyAt = 0;
	let refusals = 0;
	/*
================
settle

Judges the last press: true once a new press may be considered.
================
	*/
	function settle( training: PetTraining, now: number ): boolean {
		if ( !sent ) return now >= readyAt;
		if ( sent.pet !== training.gid ) {
			sent = undefined;
			return now >= readyAt;
		}
		if ( training.receivedAtMs > sent.at && taken( training, sent.skill, now ) ) {
			sent = undefined;
			refusals = 0;
			return now >= readyAt;
		}
		if ( now - sent.at < ANSWER_MS ) return false;
		readyAt = now + Math.min( REFUSED_WAIT_MS * 2 ** refusals, REFUSED_WAIT_MAX_MS );
		refusals++;
		sent = undefined;
		return false;
	}
	return {
		reset() {
			sent = undefined;
			readyAt = 0;
			refusals = 0;
		},
		next( fight: MacroPetFight ): PetSkillCommand | undefined {
			const { training, record, target, now } = fight;
			// Judged between fights too, before a short cooldown has run out.
			if ( !training || !settle( training, now ) ) return undefined;
			if ( !record || !target || record.gid !== training.gid ) return undefined;
			if ( record.band !== ATTACK_PET_BAND || record.dead || record.hp <= 0 ) return undefined;
			const skill = pickPetSkill( fight );
			if ( !skill ) return undefined;
			sent = { at: now, pet: training.gid, skill };
			readyAt = now + PRESS_GAP_MS;
			return { kind: "cos-training", gid: training.gid, operation: OPERATION_USE, arg: skill.id, target };
		}
	};
}

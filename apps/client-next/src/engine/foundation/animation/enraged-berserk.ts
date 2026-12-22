/*
===========================================================================

enraged-berserk.ts - the Berserk body aura an Enraged unique wears

Port-only, custom (Experimental "Enraged Berserk aura", on by default).
An Enraged unique wears the player's native Berserk record: its looping
stages (ACT_L) and its SCT_MAT body tint, or the one named for it here.
Nothing else of the record is kept: no activation or return burst, no
sound, no model enlargement.
Players and native monsters never read this file.

The native loop of either record is seven effects: the body aura on
Bip01 Spine, and one smaller effect on each upper arm, hand and calf. Its
sizes are CHAR_BASE, so they already follow the wearer's height factor
and model scale.

===========================================================================
*/
import type { EffectCatalog, EffectStage } from "@/engine/contracts/effects";
import type { MaterialScript } from "./effect-material";
import { effectScript } from "./effect-script";

/*
================
EnragedBerserkTuning

The three independent knobs of the in-game trials; 1 is the native look.
================
*/
export interface EnragedBerserkTuning {
	/** Strength of the body tint: 0 none, 1 native, above 1 past it. */
	readonly bodyTint: number;
	/** Size of the six arm, hand and calf effects. */
	readonly limbParticles: number;
	/** Size of the body aura on the spine. */
	readonly mainAura: number;
}
// Edit these to tune the look.
export const ENRAGED_BERSERK_TUNING = {
	bodyTint: 1,
	limbParticles: 1,
	mainAura: 1
} as const;

// The named effect record of each build: INT wears the Blue Berserk, STR
// the orange one two Blue Berserks take side by side (picked over
// the red SYSTEM_CH_HWANMODE). Both are published by an expansion build
// only (blueBerserkVisualsEnabled); without them the unique wears nothing.
const STR_SUFFIX = "_ENRAGED_STR";
const INT_SUFFIX = "_ENRAGED_INT";
const STR_RECORD = "SYSTEM_CH_HWAN2LINKMODE";
const INT_RECORD = "SYSTEM_CH_HWAN2MODE";
// Each Enraged unique's skeleton, from its model: the biped its bones are
// named after (the records say Bip01) and the finger bone its hand
// effects sit on. A model with two bipeds wears them on the unique's own
// body: Kerberos' dog, Ivy herself. A unique missing here, and every
// raised summon (_ENRAGED_SUMMON), wears nothing.
const RECORD_BIPED = "Bip01";
const SKELETON_BY_UNIQUE: Readonly<Record<string, { readonly biped: string; readonly finger: string; }>> = {
	MOB_CH_TIGERWOMAN: { biped: "Bip03", finger: "Finger2" },
	MOB_OA_URUCHI: { biped: "Bip02", finger: "Finger2" },
	MOB_KK_ISYUTARU: { biped: "Bip02", finger: "Finger2" },
	MOB_TK_BONELORD: { biped: "Bip01", finger: "Finger2" },
	MOB_RM_TAHOMET: { biped: "Bip01", finger: "Finger2" },
	MOB_EU_KERBEROS: { biped: "Bip01", finger: "Finger0" },
	MOB_AM_IVY: { biped: "Bip01", finger: "Finger2" },
	MOB_TQ_NORTHGUARDIAN: { biped: "Bip01", finger: "Finger2" },
	MOB_TQ_SOUTHGUARDIAN: { biped: "Bip01", finger: "Finger0" },
	MOB_TQ_WESTGUARDIAN: { biped: "Bip01", finger: "Finger0" },
	MOB_TQ_EASTGUARDIAN: { biped: "Bip02", finger: "Finger0" }
} as const;
// A body tint worn in place of the record's own. The linked record's
// (232,99,111 to white) leaves a monster near its plain colours, so it
// takes the enraged Roc's orange: MSKILL_RM_ROC_ATTACK10, skilleffect.txt.
const TINT_BY_RECORD: Readonly<Record<string, readonly string[]>> = {
	SYSTEM_CH_HWAN2LINKMODE: [ "SCT_MAT", "170", "30", "0", "235", "155", "0", "1000" ]
} as const;
// The bone the record binds the body aura to.
const MAIN_AURA_BONE = "Bip01 Spine";
// The records' hand bones. No monster has the player's L HandMid, and a
// missing bone would leave its effect at the wearer's feet (8D6880 keeps
// the root), so both hands take the skeleton's finger.
const LEFT_HAND_BONE = "Bip01 L HandMid";
const RIGHT_HAND_BONE = "Bip01 R Finger2";
// Lord Yarkan's material diffuse and ambient factor (bonelord.bmt, 150 of
// 255, as a float; Isyutaru's diffuse is 149), which SCT_MAT replaces: the colour a weaker tint
// fades back to.
const UNTINTED_FACTOR = 0.5882353186607361;

/*
================
EnragedBerserk

A record as an Enraged unique wears it: its looping stages, and the body
tint the owner steps apart from the native material register.
================
*/
export interface EnragedBerserk {
	readonly record: EffectCatalog[string];
	readonly tint: MaterialScript | null;
}

/*
================
skeletonOf

The skeleton of an Enraged reference's unique, by its codename.
================
*/
function skeletonOf( codename: string ) {
	return codename.endsWith( STR_SUFFIX ) || codename.endsWith( INT_SUFFIX ) ?
		SKELETON_BY_UNIQUE[codename.slice( 0, -STR_SUFFIX.length )] :
		undefined;
}

/*
================
enragedBerserkRecordName

The named record an entity's reference wears, by its codename.
================
*/
export function enragedBerserkRecordName( codename: string | undefined ): string | undefined {
	if ( codename === undefined || !skeletonOf( codename ) ) return undefined;
	return codename.endsWith( STR_SUFFIX ) ? STR_RECORD : INT_RECORD;
}

/*
================
monsterBone

A record's bone on the wearer's own skeleton.
================
*/
function monsterBone( bone: string, codename: string ): string {
	const skeleton = skeletonOf( codename );
	if ( !skeleton ) return bone;
	if ( bone === LEFT_HAND_BONE ) return `${skeleton.biped} L ${skeleton.finger}`;
	if ( bone === RIGHT_HAND_BONE ) return `${skeleton.biped} R ${skeleton.finger}`;
	return bone.startsWith( RECORD_BIPED ) ? skeleton.biped + bone.slice( RECORD_BIPED.length ) : bone;
}

/*
================
tintAt

One end of the native tint, bodyTint of the way from the untinted
material to it.
================
*/
function tintAt( native: readonly [number, number, number], bodyTint: number ): [number, number, number] {
	const channel = ( value: number ) =>
		bodyTint === 1 ?
			value :
			Math.min( 1, Math.max( 0, Math.fround( UNTINTED_FACTOR + (value - UNTINTED_FACTOR) * bodyTint ) ) );
	return [ channel( native[0] ), channel( native[1] ), channel( native[2] ) ];
}

/*
================
enragedStage

One looping stage on a monster: its bone where the skeleton has it, its
trial size, and no material script (the tint is the aura owner's).
================
*/
function enragedStage( stage: EffectStage, codename: string, tuning: EnragedBerserkTuning ): EffectStage {
	return {
		...stage,
		bone: stage.bone === null ? null : monsterBone( stage.bone, codename ),
		sizeFactor: stage.bone === MAIN_AURA_BONE ? tuning.mainAura : tuning.limbParticles,
		...(stage.script?.kind === "material" ? { script: { kind: "none" } as const, scripts: [] } : {})
	};
}

/*
================
enragedBerserk

The record of a wearer's codename, as that unique wears it.
================
*/
export function enragedBerserk(
	codename: string,
	native: EffectCatalog[string],
	tuning: EnragedBerserkTuning = ENRAGED_BERSERK_TUNING
): EnragedBerserk {
	const loop = native.stages.filter( stage => stage.phase === "ACT_L" );
	const own = TINT_BY_RECORD[enragedBerserkRecordName( codename ) ?? ""];
	const script = own ?
		effectScript( own ) :
		loop.map( stage => stage.script ).find( value => value?.kind === "material" );
	return {
		record: { ...native, stages: loop.map( stage => enragedStage( stage, codename, tuning ) ) },
		tint: script?.kind === "material" && tuning.bodyTint > 0 ?
			{ ...script, from: tintAt( script.from, tuning.bodyTint ), to: tintAt( script.to, tuning.bodyTint ) } :
			null
	};
}

// The look of the debuff area (port-only, custom; the owner's pick,
// 2026-12-23): Vampire Kiss's burst on its caster (SKILL_EU_WARLOCK_BLOODA_LIFEDRAIN_B,
// second stage). reach is its radius at size 1, measured in the renderer.
const BLAST_RED = "skill/europe/warlock_blood_touch_b.efp";
// The same burst turned azure by the asset build (enragedBlastArt.mjs), for INT.
const BLAST_BLUE = "skill/europe/port_blood_touch_azure.efp";
const BLAST_REACH = 99;
// Drawn about 1.1 s of its 1.6 s program at full rate: slowed to about 2 s.
const BLAST_RATE = 0.55;
// The flat burst's height over the ground, a share of its radius: a wider
// one meets more relief.
const BLAST_LIFT = 0.08;
export const ENRAGED_BLAST_SECONDS = 2.9; // 1.6 s at BLAST_RATE

/*
================
enragedBlast

The debuff area of an Enraged reference, drawn at the server's radius
(world units): red for STR, azure for INT.
================
*/
export function enragedBlast( codename: string, radius: number ): EffectCatalog[string] {
	return {
		clips: [],
		stages: [ {
			phase: "ACT_S",
			resource: codename.endsWith( INT_SUFFIX ) ? BLAST_BLUE : BLAST_RED,
			damageEvent: false,
			startEvent: 0,
			action: "AT_ONE_FOLLOW",
			move: "MOV_NONE",
			bone: null,
			offset: [ 0, 0, 0 ],
			life: ENRAGED_BLAST_SECONDS,
			playbackRate: BLAST_RATE,
			groundLift: radius * BLAST_LIFT,
			sound: null,
			count: 1,
			scripts: [],
			sizeFactor: radius / BLAST_REACH
		} ]
	};
}

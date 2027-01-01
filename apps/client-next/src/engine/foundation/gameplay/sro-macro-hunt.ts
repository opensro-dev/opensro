/*
===========================================================================

sro-macro-hunt.ts - the SRO Macro's auto-hunt decisions (port-only)

Port-only, not native (#3907): the v1.696 Auto-Hunt, read from the v1.696
client (research note sro-macro.md, "Auto-hunt engine"). The engine walks
ordered step tables on object 017b4690; this module is the pure decision
surface the worker asks each tick: resurrect, return, repair, Energy of
Life, berserk, pickup, and which monster to take inside the configured
range.

The worker owns the world facts (vitals, bag counts, nearest monsters /
drops) and performs the resulting commands through the same paths a
player click would (item use, rebirth, berserk, select, pickup).

===========================================================================
*/

import type { InventoryItem, Pose } from "@/engine/contracts/gameplay";
import { BLUE_BERSERK_REQUIREMENT, ITEM_REQUIREMENT_SLOTS } from "@/engine/contracts/item-wire-fields";
import type { EntityState } from "@/engine/contracts/world";
import {
	displaceRegionXZ,
	planarDistanceSquared,
	type RegionXZ,
	sameCoordinateSpace
} from "@/engine/foundation/world/world-space";
import { type CountJobRow, countJobRemainingMs } from "./count-job";
import { type ItemCooldown, itemCooldown } from "./item-cooldowns";
import { isSurvivalParamJob, type ParamJobReference, type ParamJobRow, paramJobRemainingMs } from "./param-job";
import { equipmentBroken, equippedWeaponKind } from "./press-admission";
import { repairOptionsAllow } from "./repair";
import { nearestMonster } from "./select-nearest";
import { BAG_FIRST_SLOT } from "./sro-macro-potion";

// Hunt block byte indices (live 017b3806.., writer 00da8bb0).
export const HUNT_BYTE_RANGE = 0;
export const HUNT_BYTE_FLAG = 1;
export const HUNT_BYTE_BERSERK = 2;
export const HUNT_BYTE_ENERGY = 3;
export const HUNT_BYTE_RESURRECT = 4;
export const HUNT_BYTE_RETURN = 5;
export const HUNT_BYTE_POTION_EMPTY = 6;
export const HUNT_BYTE_REPAIR = 7;
export const HUNT_BYTE_PICKUP = 8;
// Byte 9 (017b380f): the usage-time return's checkbox — caption slot 3
// (UIIT_STT_SRO_MACRO_TIME_FIN_TOWN) -> UI entry 8 in MacroSettingsLoad
// (00da8e20, +0x474). No v1.696 engine step reads this byte (loader only);
// the port's usage-time return further down reads the byte its caption
// writes, as a port-only feature on the native byte.
export const HUNT_BYTE_TIME_TOWN = 9;
// 00686720 / 0068d280 read 017b3810 (hunt[10]) and skip via 68c3d0's
// MOB_GOD_PILLAR_* codename prefixes (UIIT_STT_MACRO_NOT_ATTACK_HOLL).
export const HUNT_BYTE_PILLAR = 10;
// Byte 11 (017b3811): "Use Devil's Spirit, Angel's Spirit" — caption slot 5
// (UIIT_MSG_MACRO_USE_NAS_AMAL_RUNE) -> UI entry 10 in MacroSettingsLoad
// (+0x4c8). Its engine step 006872d0 (with skill-on) casts the worn Spirit's
// granted SKILL_*_NASRUN_/AMALRUN_ skills while the Spirit is awake; it
// never wakes or equips a Spirit from the bag.
export const HUNT_BYTE_SPIRIT = 11;

// 0068e700 jump table: 0 = In place (0.f), 1..4 store metres*10 as the
// float at +0x184: 300 / 500 / 700 / 1000. Same world units as pose x/z
// (REGION_SIZE 1920 ≈ 192 m → 10 units per metre).
export const HUNT_RANGE_IN_PLACE = 0;
// The life byte of a dead monster (appearanceState[0]).
const LIFE_DEAD = 2;
export const HUNT_RANGE_30M = 300;
export const HUNT_RANGE_50M = 500;
export const HUNT_RANGE_70M = 700;
export const HUNT_RANGE_100M = 1000;
// Legacy short-range lookup for the zero-radius choice; the worker's
// port-only stationary mode now admits only attributed attackers.
export const HUNT_IN_PLACE_REACH = 7;

// Port-only, custom: sample two rings, not the boundary. The inner ring
// leaves alternatives in tight spaces and both leave room for wire rounding.
const HUNT_SEARCH_RINGS = [ 0.65, 0.3 ] as const;
const HUNT_SEARCH_BEARINGS = 8;

// 006862d0 while dead.
export const HUNT_RESURRECT_SCROLL = 0;
export const HUNT_RESURRECT_TOWN = 1;
export const HUNT_RESURRECT_WAIT = 2;

// 00686b50 after 68ca40 says something is broken.
export const HUNT_REPAIR_HAMMER = 0;
export const HUNT_REPAIR_TOWN = 1;

// 00686a30: 0 ("All") always fires; any other stored value is "Not use".
export const HUNT_BERSERK_ALL = 0;

// Port-only, custom. Base grade is the decoded low nibble; the separate
// party flag is the high nibble (character-spawn.ts, target-status.ts).
const PARTY_GRADE_ICON = 1;
const GRADE_UNIQUE = 3, GRADE_GIANT = 4, GRADE_TITAN = 5, GRADE_ELITE = 6, GRADE_STRONG = 7, GRADE_EVENT_UNIQUE = 8;
const HUNT_RANKS = [
	"general",
	"champion",
	"giant",
	"party-general",
	"party-champion",
	"party-giant",
	"titan",
	"elite-strong",
	"unique"
] as const;
export const HUNT_BERSERK_MODES = [
	"none",
	"giant",
	"party-general",
	"party-champion",
	"party-giant",
	"titan",
	"elite-strong",
	"unique",
	"all"
] as const;
export type HuntBerserkMode = (typeof HUNT_BERSERK_MODES)[number];
export const HUNT_MONSTER_PRIORITIES = [ "none", "weakest", "strongest" ] as const;
export type HuntMonsterPriority = (typeof HUNT_MONSTER_PRIORITIES)[number];

// 00687130: hours * 0x36ee80 ms from hunt start.
export const HUNT_HOUR_MS = 0x36ee80;

// 68b4c0 (from 00686450): return when a registered HP/MP row has at least
// one bag stack and the summed quantity is <= this (cmp 0xa; jg skips).
// A registered row with no stacks left does not fire (found-flag stays 0).
export const HUNT_POTION_EMPTY_COUNT = 10;

// Item type words (bits 0xFFFC), same packing as count-job.ts.
const TYPE_MASK = 0xfffc;
const RETURN_SCROLL_TYPE = 0x09ec; // 3/3/3/1
const RESURRECTION_TYPE = 0x36ec; // 3/3/13/6
const REPAIR_HAMMER_TYPE = 0x3eec; // 3/3/13/7 ITEM_MALL_REPAIR_HAMMER
// The four Energy of Life scrolls 6e2f80 compares a bag item's codename with (addresses of this step are the
// executable file's own, sha256 52118aaf..., image base 0x400000).
const ENERGY_SCROLL_CODENAMES = [
	"ITEM_ETC_SECOND_HWAN_SCROLL_01",
	"ITEM_ETC_SECOND_HWAN_SCROLL_02",
	"ITEM_ETC_SECOND_HWAN_SCROLL_03",
	"ITEM_ETC_SECOND_HWAN_SCROLL_04"
] as const;
// The itemdata requirement type of the character's level.
const CHARACTER_LEVEL_REQUIREMENT = 1;
const MUNITION_RETURN_BELOW = 10;
const BOW_KIND = 6, CROSSBOW_KIND = 12;
const MUNITION_SOCKET = 7;
const ARROW_TYPE = 0x0a6c, BOLT_TYPE = 0x126c; // 3/3/4/1 and 3/3/4/2 (action/ammunition.go)

/*
================
huntGrade

Ranks recognized by the custom policies. Party modifies only the first
three grades; the unique aliases stay unique even with a party icon.
================
*/
function huntGrade( monster: Pick<EntityState, "rarity" | "rarityAuxIcon"> ): (typeof HUNT_RANKS)[number] | undefined {
	const party = monster.rarityAuxIcon === PARTY_GRADE_ICON;
	switch ( monster.rarity ?? 0 ) {
		case 0:
			return party ? "party-general" : "general";
		case 1:
			return party ? "party-champion" : "champion";
		case GRADE_GIANT:
			return party ? "party-giant" : "giant";
		case GRADE_TITAN:
			return "titan";
		case GRADE_ELITE:
		case GRADE_STRONG:
			return "elite-strong";
		case GRADE_UNIQUE:
		case GRADE_EVENT_UNIQUE:
			return "unique";
		default:
			return undefined;
	}
}

/*
================
huntBerserkMatches
================
*/
export function huntBerserkMatches( mode: HuntBerserkMode, monster: EntityState ): boolean {
	return monster.kind === "monster" && (mode === "all" || (mode !== "none" && mode === huntGrade( monster )));
}

/*
================
huntPreferredMonster

Confirmed local attackers always precede neutral monsters; grade and
distance compare within that threat tier. Unclassified grades are a
fallback; ties keep nearest policy. admit refuses a monster the hunt may
not take. It walks the navigation mesh, so it is asked last and only about
a monster that would win; without it every monster is admissible.
================
*/
export function huntPreferredMonster(
	monsters: readonly EntityState[],
	pose: Pose,
	priority: HuntMonsterPriority,
	attackers?: Pick<ReadonlySet<number>, "has">,
	admit?: ( monster: EntityState ) => boolean
): EntityState | undefined {
	const threats: EntityState[] = [], neutrals: EntityState[] = [];
	for ( const monster of monsters ) (attackers?.has( monster.gid ) ? threats : neutrals).push( monster );
	return huntRankedMonster( threats, pose, priority, admit ) ??
		huntRankedMonster( neutrals, pose, priority, admit );
}

/*
================
huntRankedMonster

The best admissible monster of one threat tier: by grade under a rank
priority, by distance alone under "none". A grade with no admissible
monster gives way to the next.
================
*/
function huntRankedMonster(
	monsters: readonly EntityState[],
	pose: Pose,
	priority: HuntMonsterPriority,
	admit?: ( monster: EntityState ) => boolean
): EntityState | undefined {
	if ( priority === "none" ) return nearestMonster( monsters, pose, Infinity, admit );
	const direction = priority === "weakest" ? 1 : -1;
	const tiers = new Map<number, EntityState[]>();
	for ( const monster of monsters ) {
		const grade = huntGrade( monster );
		const score = grade === undefined ? Infinity : HUNT_RANKS.indexOf( grade ) * direction;
		const tier = tiers.get( score );
		if ( tier ) tier.push( monster );
		else tiers.set( score, [ monster ] );
	}
	for ( const score of [ ...tiers.keys() ].sort( ( a, b ) => a < b ? -1 : 1 ) ) {
		const best = nearestMonster( tiers.get( score )!, pose, Infinity, admit );
		if ( best ) return best;
	}
	return undefined;
}

/*
================
huntMunitionCount

Only the kind usable by the current primary counts: the ammunition
socket and bag, not other equipped sockets or another container.
================
*/
export function huntMunitionCount( entries: readonly InventoryItem[] ): number | undefined {
	const weapon = equippedWeaponKind( entries );
	const wanted = weapon === BOW_KIND ? ARROW_TYPE : weapon === CROSSBOW_KIND ? BOLT_TYPE : undefined;
	if ( wanted === undefined ) return undefined;
	let count = 0;
	for ( const entry of entries ) {
		if ( entry.slot !== MUNITION_SOCKET && entry.slot < BAG_FIRST_SLOT ) continue;
		if ( (entry.typeFlags & TYPE_MASK) === wanted ) count += entry.quantity;
	}
	return count;
}

/*
================
huntItemKind

Which hunt-used consumable a bag row is, by typeFlags.
================
*/
export type HuntItemKind = "return" | "resurrect" | "repair-hammer";

export function huntItemKind( typeFlags: number ): HuntItemKind | undefined {
	const word = typeFlags & TYPE_MASK;
	if ( word === RETURN_SCROLL_TYPE ) return "return";
	if ( word === RESURRECTION_TYPE ) return "resurrect";
	if ( word === REPAIR_HAMMER_TYPE ) return "repair-hammer";
	return undefined;
}

// The Bandit Den scroll shares the ordinary return scroll's type word; the
// server refuses it to anyone but a thief in the job suit (denreturn.go).
const DEN_RETURN_CODENAME = "ITEM_ETC_SCROLL_RETURN_THIEFDEN_";

/*
================
huntReturnSlot

The bag slot of the scroll that takes the hunter to town: the lowest slot
with an ordinary return scroll, else a suited thief's Bandit Den scroll.
A Reverse Return Scroll never counts: it asks where to go.
================
*/
export function huntReturnSlot(
	bag: readonly Pick<InventoryItem, "slot" | "typeFlags" | "codename">[],
	suitedThief: boolean
): number | undefined {
	let town: number | undefined, den: number | undefined;
	for ( const { slot, typeFlags, codename } of bag ) {
		if ( slot < BAG_FIRST_SLOT || huntItemKind( typeFlags ) !== "return" ) continue;
		if ( codename?.startsWith( DEN_RETURN_CODENAME ) ) den = Math.min( slot, den ?? slot );
		else town = Math.min( slot, town ?? slot );
	}
	return town ?? (suitedThief ? den : undefined);
}

/*
================
isEnergyOfLifeScroll

The four scrolls "Use Energy of Life" spends, by codename as the v1.696
macro matches them (6e2f80). Their type word is every package's.
================
*/
function isEnergyOfLifeScroll( codename: string | undefined ): boolean {
	return ENERGY_SCROLL_CODENAMES.some( name => name === codename );
}

/*
================
meetsLevelRequirement

One requirement type of an item row against the character. An item that
does not name the type passes; one satisfied slot is enough, as the
server reads them (hwanItemRequirement).
================
*/
function meetsLevelRequirement( fields: Readonly<Record<string, number>>, type: number, level: number ): boolean {
	const needs = ITEM_REQUIREMENT_SLOTS.filter( ( [kind] ) => fields[kind] === type );
	return needs.length === 0 || needs.some( ( [, need] ) => level >= (fields[need] ?? 0) );
}

/*
================
energyOfLifeSlot

The bag slot of the first Energy of Life scroll the character may use now:
its character level, its Blue Berserk level and its shared cooldown all
pass. A scroll the server would refuse is never offered.
================
*/
export function energyOfLifeSlot(
	bag: readonly Pick<InventoryItem, "slot" | "typeFlags" | "refObjId" | "codename" | "tooltip">[],
	facts: {
		readonly level: number;
		readonly blueBerserkLevel: number;
		readonly cooldowns: readonly ItemCooldown[];
		readonly nowMs: number;
	}
): number | undefined {
	const usable = bag.filter( item => {
		const fields = item.tooltip?.fields ?? {};
		return item.slot >= BAG_FIRST_SLOT && isEnergyOfLifeScroll( item.codename ) &&
			meetsLevelRequirement( fields, CHARACTER_LEVEL_REQUIREMENT, facts.level ) &&
			meetsLevelRequirement( fields, BLUE_BERSERK_REQUIREMENT, facts.blueBerserkLevel ) &&
			!itemCooldown( facts.cooldowns, item, facts.nowMs );
	} );
	return usable.length ? Math.min( ...usable.map( item => item.slot ) ) : undefined;
}

/*
================
MacroHuntAction

One action the hunt tick wants this frame. "none" means keep whatever
target/state the player already has.
================
*/
export type MacroHuntReturnReason = "timer" | "potion-hp" | "potion-mp" | "repair" | "vip-time" | "munition";

export type MacroHuntAction =
	| { readonly kind: "none"; }
	| { readonly kind: "resurrect-scroll"; }
	| { readonly kind: "resurrect-town"; readonly noScroll?: boolean; }
	| { readonly kind: "wait-resurrect"; }
	| {
		readonly kind: "return-scroll";
		readonly reason: MacroHuntReturnReason;
		// Set when repair fell through because the hammer was missing
		// (UIIT_STT_SRO_MACRO_SYSTEM_RETURN_TOWN_NOT_HAMMER).
		readonly noHammer?: boolean;
		// After a return the native queues hunt OFF (006865e0 / +0x18c).
		readonly endHunt?: boolean;
	}
	| { readonly kind: "repair-hammer"; }
	| { readonly kind: "energy-of-life"; }
	| { readonly kind: "spirit-skill"; readonly skill: number; }
	| { readonly kind: "berserk"; }
	| { readonly kind: "pickup"; readonly gid: number; }
	| { readonly kind: "select"; readonly gid: number; }
	| { readonly kind: "basic-attack"; readonly gid: number; };

/*
================
MacroHuntFacts

World facts the worker gathers for one tick. Counts are stack totals of
the matching bag items; missing items are 0 / false.
================
*/
export interface MacroHuntFacts {
	readonly alive: boolean;
	readonly startedAtMs: number;
	readonly nowMs: number;
	readonly berserkGauge: number;
	// Undefined preserves byte 2's native rule; false is a custom veto.
	readonly berserkOnAttack?: boolean;
	// Undefined when the custom option is off or no usable ranged weapon is worn.
	readonly munitionCount?: number;
	readonly potionOn: boolean;
	// An empty Attack grid lets Auto Hunt swing with Auto-Skills off; set
	// only while the custom macroEmptyAttackSwing row is on. Off is native:
	// the hunt fights only through the skill lane's contract.
	readonly emptyAttackList?: boolean;
	readonly skillOn: boolean;
	readonly hpPotionCount: number;
	readonly mpPotionCount: number;
	readonly hasReturnScroll: boolean;
	readonly hasResurrectScroll: boolean;
	readonly hasRepairHammer: boolean;
	// A scroll the character may use now, or the charge of the buff one put
	// on the bar (6dbbd0 takes the charge first).
	readonly hasEnergyOfLife: boolean;
	readonly equipmentBroken: boolean;
	// Port usage-time return (byte 9): a timed board clock already exhausted.
	readonly usageTimeEnded: boolean;
	// 006872d0: the worn Spirit's first granted skill that may be cast now
	// (Spirit awake, its buff not already on, off cooldown), or undefined.
	readonly spiritSkill: number | undefined;
	// An attack-list entry the skill lane can cast exists (learned,
	// catalogued, not ground-target or a basic-attack entry). Cooldown
	// and weapon gates still apply per cast inside the lane.
	readonly hasAttackSkill: boolean;
	readonly targetGid: number | undefined;
	readonly targetLivingMonster: boolean;
	readonly nearestMonsterGid: number | undefined;
	readonly nearestPickupGid: number | undefined;
}

// What the repair step reads of an item row.
type HuntGear =
	& Pick<InventoryItem, "slot" | "typeFlags">
	& Partial<Pick<InventoryItem, "refObjId" | "durability">>
	& { readonly tooltip?: { readonly fields?: { readonly maxDurability?: number; }; }; };

/*
================
gearBroken

An item counts only when it has a durability range: the v1.150 warning scan
(6F32D0) reads durability only after nMaxDurability != 0, and the inventory
overlay keeps the same rule. Bolts and arrows carry no durability, so a
crossbow or bow user's hunt does not read them as broken gear (#4519).
================
*/
function gearBroken( entry: HuntGear ): boolean {
	return (entry.tooltip?.fields?.maxDurability ?? 0) > 0 && equipmentBroken( entry.typeFlags, entry.durability ?? 0 );
}

/*
================
brokenHuntGear

Port-only: the broken items the hunt needs mended. Worn ones, and a weapon
or shield Auto-Skills is bound to (gearRefs) while it lies in the bag with
no whole copy beside it. A buff swap can carry the attack weapon off in the
moment it breaks; the server refuses to equip it again, so a hunt that
looked at worn items alone stood still with its hammers unused.
================
*/
export function brokenHuntGear<T extends HuntGear>( bag: readonly T[], gearRefs: readonly number[] ): T[] {
	const whole = new Set( bag.filter( entry => !gearBroken( entry ) ).map( entry => entry.refObjId ) );
	return bag.filter( entry =>
		gearBroken( entry ) &&
		(entry.slot < BAG_FIRST_SLOT ||
			!!entry.refObjId && gearRefs.includes( entry.refObjId ) && !whole.has( entry.refObjId ))
	);
}

/*
================
hammerMends

The hammer passes over an item whose data or options forbid repair, and the
server refuses it when nothing is left to mend. The hunt then takes its
return scroll instead of pressing the hammer for ever.
================
*/
export function hammerMends( item: InventoryItem ): boolean {
	return item.tooltip?.fields.canRepair !== 0 && repairOptionsAllow( item );
}

/*
================
macroUsageTimeEnded

Port-only (the byte-9 feature above; 006872d0 is the Spirit step, not this):
a premium timed board row whose remaining clock is already at or below
zero, by the board's own drain. Param jobs skip the port-only survival
arena rows and the Berserk looks; count jobs are Gold Time packages. The
worker also requires skill-on.
================
*/
export function macroUsageTimeEnded(
	paramJobs: readonly (ParamJobRow & { readonly reference?: ParamJobReference; })[],
	countJobs: readonly CountJobRow[],
	nowMs: number
): boolean {
	for ( const row of paramJobs ) {
		if ( isSurvivalParamJob( row.itemRefObjId ) || row.reference?.cosmetic ) continue;
		if ( paramJobRemainingMs( row, nowMs ) <= 0 ) return true;
	}
	for ( const row of countJobs ) {
		if ( countJobRemainingMs( row, nowMs ) <= 0 ) return true;
	}
	return false;
}

/*
================
huntRangeReach

The planar reach in world units for nearest-monster selection, or 0 when
the range byte is unknown (refuse to roam).
================
*/
export function huntRangeReach( rangeByte: number ): number {
	if ( rangeByte === HUNT_RANGE_IN_PLACE ) return HUNT_IN_PLACE_REACH;
	if ( rangeByte === 1 ) return HUNT_RANGE_30M;
	if ( rangeByte === 2 ) return HUNT_RANGE_50M;
	if ( rangeByte === 3 ) return HUNT_RANGE_70M;
	if ( rangeByte === 4 ) return HUNT_RANGE_100M;
	return 0;
}

/*
================
huntContains

The hunt area is anchored in world coordinates, not in the current sector.
================
*/
export function huntContains( center: RegionXZ, position: RegionXZ, radius: number ): boolean {
	return radius >= 0 && sameCoordinateSpace( center.regionId, position.regionId ) &&
		planarDistanceSquared( center, position ) <= radius * radius;
}

/*
================
huntKeepsClicked

Whether In place leaves the current target to the player. It fights only
what attacks, so a living monster it is not fighting was clicked by the
player, and dropping it made every click on a calm monster vanish at once.
================
*/
export function huntKeepsClicked( target: EntityState | undefined, engagedGid: number | undefined ): boolean {
	return target?.kind === "monster" && target.appearanceState?.[0] !== LIFE_DEAD && target.gid !== engagedGid;
}

/*
================
huntSearchPoints

Candidate destinations in rotating priority order. The worker admits
these against its current collision state before sending a command.
================
*/
export function huntSearchPoints( center: Pose, radius: number, start: number ) {
	const candidates = HUNT_SEARCH_RINGS.length * HUNT_SEARCH_BEARINGS;
	const step = Math.PI * 2 / HUNT_SEARCH_BEARINGS;
	const points: { readonly goal: Pose; readonly next: number; }[] = [];
	for ( let i = 0; i < candidates; i++ ) {
		const candidate = (start + i) % candidates;
		const angle = candidate % HUNT_SEARCH_BEARINGS * step;
		const length = radius * HUNT_SEARCH_RINGS[Math.floor( candidate / HUNT_SEARCH_BEARINGS )]!;
		const point = displaceRegionXZ( center, length * Math.cos( angle ), length * Math.sin( angle ) );
		const goal = { ...center, ...point };
		if ( huntContains( center, goal, radius ) ) points.push( { goal, next: (candidate + 1) % candidates } );
	}
	return points;
}

/*
================
huntReturnDeadlineMs

When the auto-return timer fires, or 0 when the option is off / unset.
================
*/
export function huntReturnDeadlineMs( returnByte: number, startedAtMs: number ): number {
	if ( !returnByte || startedAtMs <= 0 ) return 0;
	return startedAtMs + returnByte * HUNT_HOUR_MS;
}

// 68c3d0: codename prefix match (character record +8). Native lists the
// FLAME_, TOGUI_ and WRECK_ families it shipped; the live world also spawns
// the later MOB_GOD_PILLAR_ENVY_* pillars, so the hunt matches the family's
// common prefix and every Dimension pillar is skipped.
const PILLAR_CODENAME_PREFIX = "MOB_GOD_PILLAR_";
// 68c310: always skipped when selecting a hunt target (no checkbox).
const SUMMON_FLOWER_CODENAME_PREFIX = "STRUCTURE_SUMMON_FLOWER_";
// Port-only, not native (68c310 names only the summon flowers): a player's
// Pandora's Box is opened by hand, so the hunt leaves it standing (#6115).
// The monsters it releases are MOB_EVE_STRONG_* and stay huntable.
const PANDORA_BOX_CODENAME = "MOB_EVENT_PANDORA";

/*
================
isDimensionPillarTarget

Hunt byte 10 (00686720 → 68c3d0): true when the target is a Dimension
pillar. Native 68c3d0 matches the character's CodeName against the
MOB_GOD_PILLAR_* prefixes. The English display-name check remains only
when no CodeName is fed (a catalog gap), not as the primary path.
================
*/
export function isDimensionPillarTarget( name: string, codename = "" ): boolean {
	if ( codename ) return codename.startsWith( PILLAR_CODENAME_PREFIX );
	const lower = name.toLowerCase();
	return lower.includes( "dimension pillar" ) || lower.includes( "dimensional pillar" );
}

/*
================
isDimensionPillarName

Display-name form of isDimensionPillarTarget (tests and call sites that
only have a name).
================
*/
export function isDimensionPillarName( name: string ): boolean {
	return isDimensionPillarTarget( name );
}

/*
================
isMacroHuntNeverTarget

68c310: STRUCTURE_SUMMON_FLOWER_* is refused as a hunt target with no
checkbox — always filter it out of the nearest-monster list. Pandora's Box
is refused the same way (port-only, #6115).
================
*/
export function isMacroHuntNeverTarget( name: string, codename = "" ): boolean {
	const code = codename || name;
	return code.startsWith( SUMMON_FLOWER_CODENAME_PREFIX ) || code === PANDORA_BOX_CODENAME;
}

/*
================
pickMacroHuntAction

One tick of the survival / support steps, then target acquisition. Order
follows the native support table's priorities where they are read
(resurrect → return timer → potion empty → repair → Energy of Life →
berserk → pickup → select). A step that needs an item the bag lacks is
skipped so a later step can still run; the native often returns to town
instead — the port keeps hunting until a return scroll is present. A
living target the skill lane cannot hit is basic-attacked last.
================
*/
export function pickMacroHuntAction(
	hunt: readonly number[],
	facts: MacroHuntFacts
): MacroHuntAction {
	if ( !facts.alive ) {
		const mode = hunt[HUNT_BYTE_RESURRECT] ?? HUNT_RESURRECT_SCROLL;
		if ( mode === HUNT_RESURRECT_WAIT ) return { kind: "wait-resurrect" };
		if ( mode === HUNT_RESURRECT_TOWN ) return { kind: "resurrect-town" };
		if ( facts.hasResurrectScroll ) return { kind: "resurrect-scroll" };
		// No scroll: fall through to town, as UIIT_STT_SRO_MACRO_SYSTEM_RETURN_TOWN_NOT_REVIVAL_SCROLL.
		return { kind: "resurrect-town", noScroll: true };
	}

	const deadline = huntReturnDeadlineMs( hunt[HUNT_BYTE_RETURN] ?? 0, facts.startedAtMs );
	if ( deadline > 0 && facts.nowMs >= deadline && facts.hasReturnScroll ) {
		return { kind: "return-scroll", reason: "timer", endHunt: true };
	}

	// Port-only byte 9 (no v1.696 engine reader): skill-on is gated in the worker.
	if ( (hunt[HUNT_BYTE_TIME_TOWN] ?? 0) !== 0 && facts.usageTimeEnded && facts.hasReturnScroll ) {
		return { kind: "return-scroll", reason: "vip-time", endHunt: true };
	}

	if ( (hunt[HUNT_BYTE_POTION_EMPTY] ?? 0) !== 0 && facts.potionOn ) {
		if (
			facts.hpPotionCount > 0 && facts.hpPotionCount <= HUNT_POTION_EMPTY_COUNT &&
			facts.hasReturnScroll
		) {
			return { kind: "return-scroll", reason: "potion-hp", endHunt: true };
		}
		if (
			facts.mpPotionCount > 0 && facts.mpPotionCount <= HUNT_POTION_EMPTY_COUNT &&
			facts.hasReturnScroll
		) {
			return { kind: "return-scroll", reason: "potion-mp", endHunt: true };
		}
	}

	if (
		facts.munitionCount !== undefined && facts.munitionCount >= 0 && facts.munitionCount < MUNITION_RETURN_BELOW &&
		facts.hasReturnScroll
	) {
		return { kind: "return-scroll", reason: "munition", endHunt: true };
	}
	if ( facts.equipmentBroken ) {
		const repair = hunt[HUNT_BYTE_REPAIR] ?? HUNT_REPAIR_HAMMER;
		if ( repair === HUNT_REPAIR_HAMMER && facts.hasRepairHammer ) return { kind: "repair-hammer" };
		if ( facts.hasReturnScroll ) {
			return {
				kind: "return-scroll",
				reason: "repair",
				noHammer: repair === HUNT_REPAIR_HAMMER && !facts.hasRepairHammer,
				endHunt: true
			};
		}
	}

	if ( (hunt[HUNT_BYTE_ENERGY] ?? 0) !== 0 && facts.hasEnergyOfLife && facts.berserkGauge < 5 ) {
		return { kind: "energy-of-life" };
	}

	// 006872d0: byte 11 casts the worn Spirit's granted skill (the worker
	// applies the step's gates: skill-on, Spirit awake, buff not already
	// on, cooldown ready) — never a bag wake.
	if ( (hunt[HUNT_BYTE_SPIRIT] ?? 0) !== 0 && facts.spiritSkill !== undefined ) {
		return { kind: "spirit-skill", skill: facts.spiritSkill };
	}

	const wantBerserk = facts.berserkOnAttack ?? (hunt[HUNT_BYTE_BERSERK] ?? 0) === HUNT_BERSERK_ALL;
	if ( wantBerserk && facts.berserkGauge === 5 ) {
		return { kind: "berserk" };
	}

	if ( (hunt[HUNT_BYTE_PICKUP] ?? 0) !== 0 && facts.nearestPickupGid !== undefined && !facts.targetLivingMonster ) {
		return { kind: "pickup", gid: facts.nearestPickupGid };
	}

	if ( !facts.targetLivingMonster && facts.nearestMonsterGid !== undefined ) {
		return { kind: "select", gid: facts.nearestMonsterGid };
	}

	// 006de280 in SRO_V1696_ROOT's sro_client.exe (sha256
	// 52118aaf075877851483d400b6b2905943e47b97b971d85b6cf59c3032c32d34):
	// the hunt combat step falls back to the weapon's basic attack when
	// no attack entry passes its weapon admission (006e2bd0) — 006e26f0
	// names the equipped weapon class's basic skill for the range check
	// and 0087a5d0 case 1002 starts the attack on the current target
	// (0087d170), re-armed 0xbb8 ms. An empty attack list is the plain
	// case (#5170).
	if (
		facts.targetLivingMonster && (facts.skillOn || facts.emptyAttackList) && !facts.hasAttackSkill &&
		facts.targetGid !== undefined
	) {
		return { kind: "basic-attack", gid: facts.targetGid };
	}

	return { kind: "none" };
}

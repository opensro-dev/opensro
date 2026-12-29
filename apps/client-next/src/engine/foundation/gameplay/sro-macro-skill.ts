/*
===========================================================================

sro-macro-skill.ts - the SRO Macro's auto-skill loop (port-only)

Port-only, not native (#3907): the v1.696 macro's Auto-Skills, read from
the v1.696 client (research note sro-macro.md, "Auto-skill engine"). The
macro engine runs an ordered step table (0x1549448); two of its steps own
the skill lists:

  buff step (00686bc0)    walks the buff list (tag 5), one entry a tick
  attack step (00687520)  walks the attack list (tag 2) at the target

Each step is gated by the cast re-arm (rule 2 in table 0x17b3688) and
ends the tick whenever it looks at an entry, cast or skipped. A step that
has walked its whole list rewinds and lets the tick go on, so the attack
step looks at one entry after each full buff pass. A cast arms rule 2
for the skill's action time (+0x60 +0x64 +0x68), at least 500 ms.

Before an attack cast the native may equip the Weapon / Shield tab's bag
item (flag bytes tags 3 and 4 via 0068ede0) and arm rule 0x12 for 2000 ms
(0x7d0) instead of casting that tick. This module owns that swap pick;
the worker issues the inventory-move.

This module is pure: the cursors, the rewind, the re-arm and the gear
swap choice. The worker judges each entry (learned, admitted, off
cooldown, buff absent) and sends the cast through the hotbar's skill
command.

===========================================================================
*/
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import { equipmentSocket } from "./item-activation";
import { reqiRefusal, WRONG_WEAPON, type EquippedItem, type PressAdmit } from "./press-admission";
import { SKILL_TARGET_DEAD_BODY, SKILL_TARGET_MONSTER, type SkillMetadata } from "./skill-catalog";
import {
	MACRO_GEAR_SLOT_MAX,
	MACRO_GEAR_SLOT_MIN,
	MACRO_SKILL_FLAG_SHIELD,
	MACRO_SKILL_FLAG_WEAPON,
	macroGearBagSlot,
	macroGearRef,
	type MacroGearKind,
	type MacroSettings,
	type MacroSkill,
	type MacroSkillPage,
	withMacroGearRef,
	withMacroGearSlot
} from "./sro-macro";

// 00686bc0 / 00687520 arm rule 2 for at least 0x1f4 ms after a cast.
export const MACRO_SKILL_REARM_MS = 500;
// 00687520 arms rule 0x12 for 0x7d0 ms after a Weapon / Shield swap.
export const MACRO_SKILL_SWAP_MS = 2000;
// Port-only: the longest an attack press queued behind a running cast holds
// the attack step. The server keeps one queued press and a newer one
// replaces it, so the step waits for the queued skill to start; the longest
// authored chain (Heaven Chain, about 4.6 s plus the tail) fits well inside.
export const MACRO_SKILL_QUEUE_HOLD_MS = 8000;

const WEAPON_SOCKET = 6;
const SHIELD_SOCKET = 7;
const GEAR_KINDS = [ "weapon", "shield" ] as const;
// statuseffect.CastingConflictSnapshot.Conflicts skips these state bytes.
const IGNORED_OVERLAP_STATE_A = 0x1d;
const IGNORED_OVERLAP_STATE_B = 0x23;

type GearItem = {
	readonly slot: number;
	readonly typeFlags: number;
	readonly refObjId: number;
	readonly plus?: number;
	readonly durability?: number;
};
type GearMove = Extract<GameplayCommand, { kind: "inventory-move"; }>;
const PRIMARY_WEAPON_REQUIREMENT = 6;

/*
================
macroSkillFitsPage

Port-only: targetRequired describes the packet, not the skill's allegiance.
Self-admitting heals and cycles use Buff; only authored monster targets use
Attack. Old catalogues without a mask retain the old hostile fallback.
================
*/
export function macroSkillFitsPage( skill: SkillMetadata, page: MacroSkillPage ): boolean {
	if ( ((skill.targets ?? 0) & SKILL_TARGET_DEAD_BODY) !== 0 && skill.targetRequired ) return false;
	if ( page === "buff" ) return !skill.targetRequired || skill.targetSelf === true;
	if ( !skill.targetRequired ) return false;
	if ( skill.targets === undefined ) return !skill.targetSelf;
	return (skill.targets & SKILL_TARGET_MONSTER) !== 0;
}

/*
================
macroTwoHanded

Weapon families that cannot coexist with an equipment shield.
================
*/
function macroTwoHanded( item: GearItem ): boolean {
	// The v1.150 itemdata twoHanded column is constant within each of these TID4 families.
	return [ 4, 5, 6, 8, 9, 11, 12, 13, 14, 16 ].includes( item.typeFlags >>> 11 & 0x1f );
}

/*
================
MacroSkillLoop

The two steps' cursors ([obj+0x1a4] buff, [obj+0x1a8] attack) and the
time rule 2 lets the next tick run.
================
*/
export interface MacroSkillLoop {
	readonly buff: number;
	readonly attack: number;
	readonly readyAt: number;
}

/*
================
MacroSkillPick

The entry this tick looks at, and the loop with that entry's cursor
already advanced: the native moves past an entry whether it casts it or
skips it.
================
*/
export interface MacroSkillPick {
	readonly loop: MacroSkillLoop;
	readonly list: "buff" | "attack";
	readonly entry: MacroSkill;
}

/*
================
emptyMacroSkillLoop
================
*/
export function emptyMacroSkillLoop(): MacroSkillLoop {
	return { buff: 0, attack: 0, readyAt: 0 };
}

/*
================
pickMacroSkill

One tick of the two steps. Returns the entry to judge, or the loop alone
when the tick ends with nothing to judge: rule 2 still re-arming, both
lists walked to their ends (each rewinds), or the attack step reached
with no living monster targeted (it passes and keeps its cursor).
================
*/
export function pickMacroSkill(
	loop: MacroSkillLoop,
	lists: { readonly buff: readonly MacroSkill[]; readonly attack: readonly MacroSkill[]; },
	now: number,
	monsterTargeted: boolean
): MacroSkillPick | { readonly loop: MacroSkillLoop; } {
	if ( now < loop.readyAt ) return { loop };
	let next = loop;
	const buff = lists.buff[next.buff];
	if ( buff ) return { loop: { ...next, buff: next.buff + 1 }, list: "buff", entry: buff };
	if ( next.buff !== 0 ) next = { ...next, buff: 0 };
	if ( !monsterTargeted ) return { loop: next };
	const attack = lists.attack[next.attack];
	if ( attack ) return { loop: { ...next, attack: next.attack + 1 }, list: "attack", entry: attack };
	return { loop: next.attack === 0 ? next : { ...next, attack: 0 } };
}

/*
================
macroSkillCast

A cast went out: rule 2 holds the loop for the skill's action time, at
least MACRO_SKILL_REARM_MS.
================
*/
export function macroSkillCast( loop: MacroSkillLoop, now: number, actionMs: number ): MacroSkillLoop {
	return { ...loop, readyAt: now + Math.max( MACRO_SKILL_REARM_MS, actionMs ) };
}

/*
================
macroGearAdmits

Weapon tab: equipment that equips to socket 6 (TID3 6, 68c9d0). Shield
tab: equipment that equips to socket 7 (TID3 4 sub 1/2, 68c670). The
CIFEquipment table (equipmentSocket / 594980) is the same gate the bag
drop uses.
================
*/
export function macroGearAdmits( kind: MacroGearKind, typeFlags: number ): boolean {
	const socket = equipmentSocket( typeFlags );
	if ( kind === "weapon" ) return socket === WEAPON_SOCKET;
	// Ammo also routes to socket 7, but it belongs to the weapon's server-side pair.
	return socket === SHIELD_SOCKET && (typeFlags & 0x7fe) === 0x22c;
}

/*
================
macroGearItem

Resolve a binding wherever the item is now. Prefer an already satisfied
socket. Attack bindings still require a unique bag item. Buff bindings
store a reference, so show and swap the same usable copy, highest plus
first with remaining durability and bag position breaking ties.
================
*/
export function macroGearItem<T extends GearItem>(
	settings: MacroSettings,
	page: MacroSkillPage,
	kind: MacroGearKind,
	inventory: readonly T[]
): T | undefined {
	const ref = macroGearRef( settings, page, kind );
	if ( !ref ) return undefined;
	const socket = kind === "weapon" ? WEAPON_SOCKET : SHIELD_SOCKET;
	const matches = inventory.filter( item =>
		item.refObjId === ref && macroGearAdmits( kind, item.typeFlags ) &&
		(item.slot === socket || (item.slot >= MACRO_GEAR_SLOT_MIN && item.slot < MACRO_GEAR_SLOT_MAX))
	);
	const worn = matches.find( item => item.slot === socket );
	if ( worn || matches.length < 2 ) return worn ?? matches[0];
	if ( page !== "buff" ) return undefined;
	return matches.filter( item => item.durability !== 0 ).sort( ( a, b ) =>
		(b.plus ?? 0) - (a.plus ?? 0) || (b.durability ?? 0) - (a.durability ?? 0) || a.slot - b.slot
	)[0];
}

/*
================
migrateMacroGear

The old shared slots were the attack fields. On the next save, keep the
items currently bound there as attack refs and leave the buff loadout free.
================
*/
export function migrateMacroGear( settings: MacroSettings, inventory: readonly GearItem[] ): MacroSettings {
	let next = settings;
	for ( const kind of GEAR_KINDS ) {
		const slot = macroGearBagSlot( settings.skillFlags, kind );
		if ( !slot ) continue;
		const item = inventory.find( row => row.slot === slot && macroGearAdmits( kind, row.typeFlags ) );
		if ( item && !macroGearRef( settings, "attack", kind ) ) {
			next = withMacroGearRef( next, "attack", kind, item.refObjId );
		}
		next = { ...next, skillFlags: withMacroGearSlot( next.skillFlags, kind, 0 ) };
	}
	return next;
}

/*
================
macroSkillLoadout

Plan both sockets together, in weapon-first order. Null means a configured
item is missing; an empty plan means the current page is already equipped.
The worker sends one move and plans again from the server's actual result,
which can include companion moves (stowing a shield, loading ammunition).
================
*/
export function macroSkillLoadout(
	settings: MacroSettings,
	page: MacroSkillPage,
	inventory: readonly GearItem[]
): GearMove[] | null {
	const moves: GearMove[] = [];
	const weapon = macroGearRef( settings, page, "weapon" ) ?
		macroGearItem( settings, page, "weapon", inventory ) :
		inventory.find( item => item.slot === WEAPON_SOCKET );
	for ( const kind of GEAR_KINDS ) {
		if ( !macroGearRef( settings, page, kind ) ) continue;
		// A two-handed main weapon wins over an incompatible shield. The server
		// would otherwise stow it just after restoration and repeat the cycle.
		if ( kind === "shield" && weapon && macroTwoHanded( weapon ) ) continue;
		const item = macroGearItem( settings, page, kind, inventory );
		if ( !item ) {
			// A missing optional offhand must not strand the primary weapon.
			if ( kind === "shield" && weapon ) continue;
			return null;
		}
		const destination = kind === "weapon" ? WEAPON_SOCKET : SHIELD_SOCKET;
		if ( item.slot === destination ) continue;
		moves.push( { kind: "inventory-move", source: item.slot, destination, quantity: 0, activation: true } );
	}
	return moves;
}

/*
================
macroBuffSwapCandidates

Try the smallest changes first. Unlike a full attack loadout, a shield-only
buff can deliberately let the server stow a two-handed weapon.
================
*/
export function macroBuffSwapCandidates( settings: MacroSettings, inventory: readonly GearItem[] ): GearMove[][] {
	const candidate = ( kind: MacroGearKind, socket: number ): GearMove | undefined => {
		const item = macroGearItem( settings, "buff", kind, inventory ) ??
			(!macroGearRef( settings, "buff", kind ) ?
				macroGearItem( settings, "attack", kind, inventory ) :
				undefined);
		return item && item.slot !== socket ?
			{ kind: "inventory-move", source: item.slot, destination: socket, quantity: 0, activation: true } :
			undefined;
	};
	const weapon = candidate( "weapon", WEAPON_SOCKET );
	const shield = candidate( "shield", SHIELD_SOCKET );
	return [
		...(shield ? [ [ shield ] ] : []),
		...(weapon ? [ [ weapon ] ] : []),
		...(weapon && shield ? [ [ weapon, shield ] ] : [])
	];
}

/*
================
macroInventoryAfterEquipmentMove

Include offhand/weapon eviction when checking whether a proposed skill
loadout would pass. The server still chooses the bag slot and loads ammo.
================
*/
export function macroInventoryAfterEquipmentMove<T extends GearItem>( inventory: readonly T[], move: GearMove ): T[] {
	const next = macroInventoryAfterSwap( inventory, move.source, move.destination );
	const weapon = next.find( item => item.slot === WEAPON_SOCKET );
	const shield = next.find( item => item.slot === SHIELD_SOCKET && macroGearAdmits( "shield", item.typeFlags ) );
	if ( !weapon || !shield || !macroTwoHanded( weapon ) ) return next;
	const stowed = move.destination === SHIELD_SOCKET ? WEAPON_SOCKET : SHIELD_SOCKET;
	return next.filter( item => item.slot !== stowed );
}

/*
================
macroBuffLostOnRestore

The server retires self effects with unmet reqi on a gear change
(equipmentreqi.go). Avoid the swap/cast/strip loop for weapon-bound
buffs such as Body and Soul Deity. Cast-only weapon kinds and shield
skills such as Fire Shield are outside this check.
================
*/
export function macroBuffLostOnRestore(
	settings: MacroSettings,
	inventory: readonly (GearItem & EquippedItem)[],
	reqi: PressAdmit["reqi"]
) {
	if (
		!reqi?.pairs.length || !reqi.pairs.every( ( [kind] ) => kind === PRIMARY_WEAPON_REQUIREMENT ) ||
		!macroGearRef( settings, "attack", "weapon" )
	) return false;
	const moves = macroSkillLoadout( settings, "attack", inventory );
	if ( !moves ) return false;
	let restored = inventory;
	for ( const move of moves ) restored = macroInventoryAfterEquipmentMove( restored, move );
	return reqiRefusal( reqi, restored ) !== 0;
}

/*
================
macroSkillSwapHelps

True when a press refusal is an equipment gate the Weapon / Shield bag
binds can clear (wrong weapon 0x300d). Other refusals are not swap-worthy.
================
*/
export function macroSkillSwapHelps( code: number ): boolean {
	return code === WRONG_WEAPON;
}

/*
================
macroInventoryAfterSwap

The inventory after one bag→socket equip (items exchange slots). Used to
ask whether the swap would actually clear a wrong-weapon refusal before
spending the 2000 ms re-arm.
================
*/
export function macroInventoryAfterSwap<T extends { readonly slot: number; }>(
	inventory: readonly T[],
	source: number,
	destination: number
): T[] {
	const next: T[] = [];
	let moved: T | undefined;
	let worn: T | undefined;
	for ( const row of inventory ) {
		if ( row.slot === source ) moved = row;
		else if ( row.slot === destination ) worn = row;
		else next.push( row );
	}
	if ( moved ) next.push( { ...moved, slot: destination } );
	if ( worn ) next.push( { ...worn, slot: source } );
	return next;
}

/*
================
MacroSwapKind

Which Auto-Skills gear-bind slots to look at. 68ede0 equips whatever
weapon or shield sits in that bag slot (bind kind does not filter the
item class) — after a shield buff the primary often rests in the Shield
bind slot and must be wearable again from there.
================
*/
export type MacroSwapKind = MacroGearKind;

/*
================
macroSkillSwapCandidates

Weapon / Shield equip candidates (0068ede0): each named bind bag slot
whose item is a weapon (68c9d0) or shield/arrow (68c670), not already on
its socket. Native does not require the item class to match the bind
label — a 2H that landed in the Shield bind after a shield cast is
re-equipped from that same slot on the next attack. The worker still
runs an after-press check so a useless shield equip cannot clear a
weaponKinds refuse and oscillate.
================
*/
export function macroSkillSwapCandidates(
	skillFlags: readonly number[],
	inventory: readonly { readonly slot: number; readonly typeFlags: number; readonly refObjId?: number; }[],
	kinds: readonly MacroSwapKind[] = [ "weapon", "shield" ]
): Extract<GameplayCommand, { kind: "inventory-move"; }>[] {
	const out: Extract<GameplayCommand, { kind: "inventory-move"; }>[] = [];
	const seen = new Set<number>();
	for ( const kind of kinds ) {
		const index = kind === "weapon" ? MACRO_SKILL_FLAG_WEAPON : MACRO_SKILL_FLAG_SHIELD;
		const abs = skillFlags[index] ?? 0;
		if ( abs < MACRO_GEAR_SLOT_MIN || abs >= MACRO_GEAR_SLOT_MAX ) continue;
		if ( seen.has( abs ) ) continue;
		seen.add( abs );
		const item = inventory.find( row => row.slot === abs );
		// 68ede0: 68c670 (shield socket) or 68c9d0 (weapon socket).
		if ( !item || (!macroGearAdmits( "weapon", item.typeFlags ) && !macroGearAdmits( "shield", item.typeFlags )) ) {
			continue;
		}
		const destination = equipmentSocket( item.typeFlags );
		if ( destination !== WEAPON_SOCKET && destination !== SHIELD_SOCKET ) continue;
		const equipped = inventory.find( row => row.slot === destination );
		// Already wearing this exact stack — nothing to do.
		if ( equipped && item.refObjId !== undefined && equipped.refObjId === item.refObjId ) continue;
		out.push( { kind: "inventory-move", source: abs, destination, quantity: 0, activation: true } );
	}
	return out;
}

/*
================
macroSkillWantSwap

The first candidate from macroSkillSwapCandidates (Weapon then Shield).
The worker walks the full list with an after-press check so a shield
equip that would not clear the refuse is skipped.
================
*/
export function macroSkillWantSwap(
	skillFlags: readonly number[],
	inventory: readonly { readonly slot: number; readonly typeFlags: number; readonly refObjId?: number; }[],
	kinds?: readonly MacroSwapKind[]
): Extract<GameplayCommand, { kind: "inventory-move"; }> | null {
	return macroSkillSwapCandidates( skillFlags, inventory, kinds )[0] ?? null;
}

/*
================
MacroBuffSkill

The cast skill's identity for the buff-present gate: its id, its skilldata
group, and the published replace descriptor when the row has one.
================
*/
export interface MacroBuffSkill {
	readonly id: number;
	readonly group: number;
	readonly replace?: {
		readonly category: number;
		readonly group: number;
		readonly states?: number;
		readonly ovl2?: number;
		readonly cbuf?: boolean;
	};
}

/*
================
MacroBuffEffect

An attached effect the already-on gate can see. remainingMs / receivedAtMs
are the authored UI timer (effectRemainingMs); an exhausted timer is
treated as absent so Grass Walk rebuffs when its bar hits 0, even before
0xb6a0 retires the row (attached-effects keeps the instance until the
server teardown — that is authority for presentation, not for this gate).
================
*/
export interface MacroBuffEffect {
	readonly skill: number;
	readonly remainingMs?: number;
	readonly receivedAtMs?: number;
}

/*
================
macroBuffEffectLive

True while the effect still counts for the buff step's already-on gate.
Mirrors effectRemainingMs: no authored timer stays live; a timer at 0
does not.
================
*/
function macroBuffEffectLive( effect: MacroBuffEffect, nowMs: number ): boolean {
	if ( effect.remainingMs === undefined ) return true;
	const elapsed = Math.max( 0, nowMs - (effect.receivedAtMs ?? nowMs) );
	return effect.remainingMs - elapsed > 0;
}

/*
================
appendOverlapStates

Collect non-ignored overlap state bytes from one 24-bit packed state word
(statuseffect.CastingConflictSnapshot.Conflicts skips 0, 0x1d and 0x23).
================
*/
function appendOverlapStates( out: number[], word: number ) {
	for ( let shift = 0; shift < 24; shift += 8 ) {
		const state = (word >>> shift) & 0xff;
		if ( state !== 0 && state !== IGNORED_OVERLAP_STATE_A && state !== IGNORED_OVERLAP_STATE_B ) {
			out.push( state );
		}
	}
}

/*
================
macroOverlapStates

All non-ignored overlap state bytes on a SkillUiReplace descriptor.
================
*/
function macroOverlapStates( replace: NonNullable<MacroBuffSkill["replace"]> ): number[] {
	const states: number[] = [];
	appendOverlapStates( states, replace.states ?? 0 );
	appendOverlapStates( states, replace.ovl2 ?? 0 );
	return states;
}

/*
================
macroBuffAlreadyOn

The buff step's "already applied" gate (00686bc0 → 00abd630): skip when
the caster already holds this buff. Exact skill id matches the native
list walk; the port also treats the same skilldata group, the same
SkillUiReplace group, or a conflicting overlap state (such as Healing Cycle
and Healing Orbit on state 36) as present, so mutually exclusive buffs are
not pressed back-to-back. An authored duration that has reached 0 no longer
counts — players see that as finished (Grass Walk), and waiting only on
0xb6a0 left the macro idle for the whole gap between the UI timer and the
teardown.
================
*/
export function macroBuffAlreadyOn(
	skill: MacroBuffSkill,
	effects: readonly MacroBuffEffect[],
	catalog: readonly MacroBuffSkill[],
	nowMs = 0
): boolean {
	const live = effects.filter( effect => macroBuffEffectLive( effect, nowMs ) );
	if ( live.some( effect => effect.skill === skill.id ) ) return true;
	if (
		skill.group && live.some( effect => {
			const row = catalog.find( entry => entry.id === effect.skill );
			return !!row && row.group === skill.group;
		} )
	) {
		return true;
	}
	const replace = skill.replace;
	if ( !replace || replace.cbuf ) return false;
	const incomingStates = macroOverlapStates( replace );
	return live.some( effect => {
		const old = catalog.find( entry => entry.id === effect.skill )?.replace;
		if ( !old || old.cbuf ) return false;
		if ( old.category === replace.category && old.group === replace.group ) return true;
		if ( !incomingStates.length ) return false;
		const activeStates = macroOverlapStates( old );
		return incomingStates.some( state => activeStates.includes( state ) );
	} );
}

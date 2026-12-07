/*
===========================================================================

item-tooltip-hole.ts - the Dimension Hole block rows

VSRO 1.188 client builder 0x6860A0 dispatches the Hole block 0x66F400
through the predicate 0x666F80 (TID 3/3/12/7, typeFlags 0x6c | 12 << 7 |
7 << 11), after the recovery block 0x66E220 and before the amount block
0x66FEB0, with no blank line after it. The block prints four white rows
(#5028): the level band from Param3/Param4 (ref +0x2BC/+0x2C0, the port's
itemParam3_2a4/itemParam4_2a8) into UIIT_STT_GOD_LV_EXTENT; the grade,
Param1 (ref +0x2B4) picking the UIIT_STT_GOD_CLASS_1..4 star text inside
UIIT_STT_GOD_CLASS; the party size, Param5 (ref +0x2C4) filling
UIIT_STT_PARTY_SUMMON's one %d; and the reuse clock, the live remaining
time on the item's cooldown row when one runs, else the ref's reuse
duration (ref +0x540/+0x53C, the port's useCooldownDuration528/
useCooldownGroup524), as UIIT_STT_ITEM_FORMAT_COOLTIME with the seconds
and PARAM_SECOND. The item's description is not the block's: it rides the
generic descriptionSymbol row (item-tooltip.ts).

The UIIT_STT_GOD_LV_EXTENT_1..7 texts are unused by the native exe: the
1.188 and 1.696 clients hold only the base key, and the band texts read
41~50 for the 35..50 Hole, which the tooltip never prints.

The one port-only deviation: while the shard's SRO_SHIPWRECK_FROM_90
rule is on (published at world entry), a 91-100 Shipwreck Hole prints
its band from 90, the level the server admits it from (the server's
temple.HoleMinimum). The item data stays native (Param3 91), and
every other band prints as authored (holeBandMinimum).

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import { itemCooldown, type ItemCooldown } from "../gameplay/item-cooldowns";
import { tooltipFormat, type TooltipRow } from "./tooltip-rows";

const ETC_FAMILY_MASK = 0x7e;
const ETC_FAMILY = 0x6c;
// The type word's TID3 and TID4 fields.
const TID3_SHIFT = 7;
const TID3_MASK = 15;
const TID4_SHIFT = 11;
const TID4_MASK = 31;
const HOLE_TYPE = 12;
const HOLE_KIND = 7;
const HOLE_ROW_COLOR = 0xffffffff;
// The native block prints its millisecond clock divided by 1000.
const MS_PER_SECOND = 1000;
// The grade switch's authored star rows (Param1); 0x66F52B.
const MIN_GRADE = 1;
const MAX_GRADE = 4;
// The reuse clock's memo key while no cooldown row runs for the item:
// the block then prints the ref's authored duration, which cannot tick.
export const HOLE_CLOCK_STILL = -1;
// Port-only SRO_SHIPWRECK_FROM_90: the 91-100 Shipwreck Holes'
// codename family, their authored minimum (Param3), and the minimum
// printed while the rule is on (the level the server admits).
const SHIPWRECK_BAND_FAMILY = "HOLE_WRECK_91_100";
const SHIPWRECK_AUTHORED_MIN = 91;
const SHIPWRECK_RULE_MIN = 90;

/*
================
HoleCooldowns

The session's live item-cooldown rows with the simulation clock they
run on (runtime/ui/ui.ts quickslotTime): the block's reuse line reads
the remaining time off the item's row, so the rows and their clock
travel together.
================
*/
export interface HoleCooldowns {
	readonly rows: readonly ItemCooldown[];
	readonly nowMs: number;
}

/*
================
isHoleItem

The native predicate 0x666F80 (see the header): TID 3/3/12/7 on an
item with loaded tooltip fields.
================
*/
function isHoleItem( item: InventoryItem ): boolean {
	if ( !item.tooltip?.fields || (item.typeFlags & ETC_FAMILY_MASK) !== ETC_FAMILY ) return false;
	const t = (item.typeFlags >>> TID3_SHIFT) & TID3_MASK,
		k = (item.typeFlags >>> TID4_SHIFT) & TID4_MASK;
	return t === HOLE_TYPE && k === HOLE_KIND;
}

/*
================
holeBandMinimum

The band's printed minimum: Param3 as authored, except that while the
shard's port-only SRO_SHIPWRECK_FROM_90 rule is on, a 91-100 Shipwreck
Hole (ITEM_ETC_TELEPORT_HOLE_WRECK_91_100_LEVEL_1..4) prints
SHIPWRECK_RULE_MIN, the level the server admits it from. Every other
band, and the family at any other authored minimum, prints as authored.
================
*/
function holeBandMinimum( item: InventoryItem, authored: number, shipwreckFrom90: boolean ): number {
	if ( !shipwreckFrom90 || authored !== SHIPWRECK_AUTHORED_MIN ) return authored;
	return (item.codename ?? "").includes( SHIPWRECK_BAND_FAMILY ) ? SHIPWRECK_RULE_MIN : authored;
}

/*
================
itemTooltipHole

The Hole block's rows in native order. A missing parameter prints 0, as
native always prints; a grade outside the authored 1..4 has no star row
(the native switch falls through with the level band still in its print
buffer, a defect the port does not copy), so the grade row is omitted.
shipwreckFrom90 is the shard's published SRO_SHIPWRECK_FROM_90 rule; it
moves only the 91-100 Shipwreck band's printed minimum (holeBandMinimum).
================
*/
export function itemTooltipHole(
	item: InventoryItem,
	text: ( symbol: string ) => string,
	cooldowns?: HoleCooldowns,
	shipwreckFrom90 = false
): readonly TooltipRow[] {
	const fields = item.tooltip?.fields;
	if ( !fields || !isHoleItem( item ) ) return [];
	const rows: TooltipRow[] = [], add = ( value: string ) => rows.push( { value, color: HOLE_ROW_COLOR } );
	// 0x66F46F reads Param3 and Param4 as the band's ends.
	const min = holeBandMinimum( item, fields["itemParam3_2a4"] ?? 0, shipwreckFrom90 ),
		max = fields["itemParam4_2a8"] ?? 0;
	add( tooltipFormat( text( "UIIT_STT_GOD_LV_EXTENT" ), `${min} - ${max}` ) );
	const grade = fields["itemParam1_29c"] ?? 0;
	if ( grade >= MIN_GRADE && grade <= MAX_GRADE ) {
		add( tooltipFormat( text( "UIIT_STT_GOD_CLASS" ), text( `UIIT_STT_GOD_CLASS_${grade}` ) ) );
	}
	add( tooltipFormat( text( "UIIT_STT_PARTY_SUMMON" ), fields["itemParam5_2ac"] ?? 0 ) );
	const clockMs = holeClockMs( item, cooldowns );
	if ( clockMs > 0 ) {
		add(
			`${text( "UIIT_STT_ITEM_FORMAT_COOLTIME" )} ${Math.floor( clockMs / MS_PER_SECOND )}${
				text( "PARAM_SECOND" )
			}`
		);
	}
	return rows;
}

/*
================
holeClockMs

The block's reuse clock in milliseconds: the live remaining time on
the item's cooldown row when one runs, else the ref's own reuse
duration; 0 when neither exists, and the block prints no clock row.
================
*/
function holeClockMs( item: InventoryItem, cooldowns: HoleCooldowns | undefined ): number {
	return holeRunningMs( item, cooldowns ) ?? item.tooltip?.fields?.useCooldownDuration528 ?? 0;
}

/*
================
holeRunningMs

The milliseconds left on the item's own cooldown row while one runs:
the native block asks its cooldown manager by group, or by instance
with no group - the match itemCooldown makes. Undefined when no row
runs or the item cannot be matched.
================
*/
function holeRunningMs( item: InventoryItem, cooldowns: HoleCooldowns | undefined ): number | undefined {
	if ( !cooldowns || item.refObjId === undefined ) return undefined;
	const row = itemCooldown(
		cooldowns.rows,
		{ typeFlags: item.typeFlags, refObjId: item.refObjId, tooltip: item.tooltip },
		cooldowns.nowMs
	);
	return row ? Math.max( 0, row.startedAtMs + row.durationMs - cooldowns.nowMs ) : undefined;
}

/*
================
holeClockSecond

The reuse clock's live whole second while the item's cooldown row
runs, else HOLE_CLOCK_STILL. runtime/ui keys its hovered-tooltip memo
on it: the memo otherwise keeps the rows from the hover's first frame,
so a running clock froze mid-hover while the session's row list kept
its identity. Only a Hole item's printed clock can tick, so every
other item reads still.
================
*/
export function holeClockSecond(
	item: InventoryItem,
	cooldowns: HoleCooldowns | undefined
): number {
	if ( !isHoleItem( item ) ) return HOLE_CLOCK_STILL;
	const runningMs = holeRunningMs( item, cooldowns );
	return runningMs === undefined ? HOLE_CLOCK_STILL : Math.floor( runningMs / MS_PER_SECOND );
}

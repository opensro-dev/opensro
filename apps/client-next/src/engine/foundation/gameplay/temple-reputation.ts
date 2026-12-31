/*
===========================================================================

temple-reputation.ts - the Temple area Point window's words and numbers

Port-only, not native to v1.150 (#5994). The pure half of the v1.696
Temple area Point window: the gate-state labels, the zone names, the
schedule stamp format (`UIIT_STT_SCHEDULE`, "%02d-%02d %02d:%02d"),
the two-sided gauge ratio the native CNIFBothSidesGauge computes
(client RVA 0x542120) and the point captions. Nothing here knows the
wire or the canvas.

===========================================================================
*/
import type { TempleReputationArea, TempleReputationStamp } from "@/engine/contracts/temple-reputation";

// The native state jump table (client RVA 0x9a279c): state 0 prints
// UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION_EMPTY, 1 UIIT_PAG_COMPANY_HENTER,
// 2 UIIT_PAG_COMPANY_THIEF and 3 UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION_ALL.
const STATE_KEYS = [
	"UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION_EMPTY",
	"UIIT_PAG_COMPANY_HENTER",
	"UIIT_PAG_COMPANY_THIEF",
	"UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION_ALL"
] as const;
const EMPTY_KEY = "UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION_EMPTY";

// The two zone pairs the native slot init binds (client RVA 0xa5561c):
// the v1.696 textdata_object table's SN_ZONE_* names, kept as the English
// fallback because the interface text table does not carry them.
const ZONE_KEYS = [
	[ "SN_ZONE_21836_2", "SN_ZONE_21837_2" ],
	[ "SN_ZONE_21836_5", "SN_ZONE_21836_4" ]
] as const;

// English fallbacks for the v1.696 textuisystem keys this window uses, so
// a build whose filtered interface text table omits one still reads right.
export const TEMPLE_TEXT_FALLBACKS = {
	UIIT_PAG_EGYPT_SHRINE_REPUTATION: "Temple area Point",
	UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION: "Available union matching for entering",
	UIIT_STT_EGYPT_SHRINE_ENTRANCE_TIME: "Next Entering time confirm",
	UIIT_STT_EGYPT_SHRINE_REPUTATION_PERIOD: "AP",
	UIIT_PAG_COMPANY_HENTER: "Hunter Guild",
	UIIT_PAG_COMPANY_THIEF: "Thief Guild",
	UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION_ALL: "Show all",
	UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION_EMPTY: "Not Possible",
	SN_ZONE_21836_2: "sanctum of Atonement",
	SN_ZONE_21837_2: "sanctum of punishment",
	SN_ZONE_21836_5: "sanctum of Dark",
	SN_ZONE_21836_4: "sanctum of Immortality"
} as const;

// The native schedule format (UIIT_STT_SCHEDULE): month-day hour:minute.
const STAMP_DIGITS = 2;
// CNIFBothSidesGauge's equal-totals ratio (client 0x542120, constant
// 0.5 at 0x15dc964) is the bar's centre.
const EQUAL_RATIO = 0.5;
// The share each side keeps at least: the slot init passes 10 and 10 percent
// (client 0xe5653b to 0x542170), and the draw clamps to them (0x541c8a).
const LEAST_SHARE = 0.1;

/*
================
templeCopy

The localized word for a temple text key, or the built-in English
fallback when the later text table does not carry it.
================
*/
export function templeCopy( copy: ( key: string ) => string, key: string ): string {
	const value = copy( key );
	if ( value && value !== key ) return value;
	return (TEMPLE_TEXT_FALLBACKS as Readonly<Record<string, string>>)[key] ?? value;
}

/*
================
templeStateKey

The text key for a gate-state byte (0..3), matching the native switch.
================
*/
export function templeStateKey( state: number ): string {
	return STATE_KEYS[state] ?? EMPTY_KEY;
}

/*
================
templeZoneText

The two zone names of one slot, joined with the native " / " separator
(the slot's init binds two SN_ZONE names to its zone static).
================
*/
export function templeZoneText( area: 0 | 1, copy: ( key: string ) => string ): string {
	const [first, second] = ZONE_KEYS[area];
	return templeCopy( copy, first ) + " / " + templeCopy( copy, second );
}

/*
================
pad2

Two decimal digits, as the native printf format pads the stamp fields.
================
*/
function pad2( value: number ): string {
	return String( Math.max( 0, Math.min( 99, Math.trunc( value ) ) ) ).padStart( STAMP_DIGITS, "0" );
}

/*
================
templeStampText

One schedule stamp as the later client formats it: "MM-DD HH:MM".
================
*/
export function templeStampText( stamp: TempleReputationStamp ): string {
	return `${pad2( stamp.month )}-${pad2( stamp.day )} ${pad2( stamp.hour )}:${pad2( stamp.minute )}`;
}

/*
================
templeEnteringText

The next entering time under "Next Entering time confirm" (the row's
first stamp, client RVA 0xa56910).
================
*/
export function templeEnteringText( area: TempleReputationArea ): string {
	return templeStampText( area.start );
}

/*
================
templePeriodText

The AP period line: the second stamp then the first, joined by " ~ "
(the native slot update builds end + " ~ " + start, client RVA 0xa56a87).
================
*/
export function templePeriodText( area: TempleReputationArea ): string {
	return templeStampText( area.end ) + " ~ " + templeStampText( area.start );
}

/*
================
templeTotalText

One side's total as the later client prints it: the number with "pt".
================
*/
export function templeTotalText( points: number ): string {
	return String( points ) + "pt";
}

/*
================
templeGaugeRatio

CNIFBothSidesGauge's split ratio (client 0x542120): the
Trader/Hunter share of both totals, or the 0.5 centre when they are
equal (including both zero). A side without points keeps its least share.
================
*/
export function templeGaugeRatio( area: TempleReputationArea ): number {
	if ( area.hunter === area.robber ) return EQUAL_RATIO;
	const total = area.hunter + area.robber;
	if ( total <= 0 ) return EQUAL_RATIO;
	return Math.max( LEAST_SHARE, Math.min( 1 - LEAST_SHARE, area.hunter / total ) );
}

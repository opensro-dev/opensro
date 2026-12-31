/*
===========================================================================

native-notice.ts - the native notice router

Resolves a native (category, code) notice address to a notice, a silent
result, or a context route the caller must resolve. The v1.150 route tables
own the ordinary rows; the port's later-client category-01 and -13 rows and the
context-dependent rows live here, so the generated tables stay native.

===========================================================================
*/
import { nativeNoticeRoute } from "./native-notice-data";
import type { SystemNotice } from "./system-notices";
export interface NativeNoticeContext {
	readonly country?: number;
	readonly itemMallOpen?: boolean;
	readonly war?: boolean;
	readonly pkProhibited?: boolean;
	// Port-only (#3910, the shard's SRO_BATTLE_ARENA): the arena coin store
	// is open to this client, so its coin refusal prints.
	readonly arenaStore?: boolean;
}
// Port-only (#3910): the inventory refusal the arena coin store sends when
// the coins fall short (category 1 code 0x4D; v1.150 routes it nowhere, the
// VSRO client prints UIIT_MGS_ARENA_NOT_ENOUGH_COIN for its 0x184D, 7B9613).
const ARENA_NOT_ENOUGH_COIN_CATEGORY = 1;
const ARENA_NOT_ENOUGH_COIN_CODE = 0x4d;
// The guide type the inventory printer gives its gold shortfall (1:15).
const ARENA_NOT_ENOUGH_COIN_GUIDE = 5;
export type NoticeResolution = { readonly kind: "notice"; readonly notice: SystemNotice; } | {
	readonly kind: "silent";
} | { readonly kind: "context"; readonly category: number; readonly code: number; };
/*
================
LATER_CLIENT_CATEGORY1

Port-only rows from later clients' category-01 jumps: the v1.696 client's
(base 0x180F, table 0xCDFB38) plus one VSRO 1.188 row, all printed as guide 5
without a banner. The v1.150 table leaves every one of these codes silent, so
resolveNativeNotice reads this table before its silent return (a row after it
never fires).
================
*/
const LATER_CLIENT_CATEGORY1: Readonly<Record<number, string>> = {
	// Magic Cube (#3906): indexes 123 / 127, full and sell while non-empty.
	0x8A: "UIIT_STT_MAGIC_CUBE_INVENTORY_FULL",
	0x8E: "UIIT_STT_MAGIC_CUBE_STORE_SELL_ERROR",
	// Storage addition at its limit (#3904): index 0xEF.
	0xFE: "UIIT_STT_STORAGE_EXPANSION_USE_ERORR",
	// A Berserk potion, charge or look scroll used while Berserk: index 0xBF.
	0xCE: "UIIT_MSG_QUEST_ERR_USE_WHANITEM",
	// The Dimension Hole's level refusal (#4949): the VSRO 1.188 client's
	// 0x1851 (7B9668, guide 5, no banner; the v1.696 client prints it too).
	0x51: "UIIT_MGS_ERR_GOD_LEVEL"
} as const;
/*
================
LATER_CLIENT_CATEGORY13

Port-only rows of the VSRO 1.188 client's gate refusals (category 13, base
0x1C00), printed in the chat without a banner. The v1.150 table leaves both
silent. The words are port-copy.ts's.
================
*/
const LATER_CLIENT_CATEGORY13: Readonly<Record<number, string>> = {
	// The temple's guild share (#5994).
	0x2D: "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_CONDITION_ERROR_04",
	// A gate that does not admit this character: a sanctum another guild
	// won (#5994), or someone else's Dimension Hole.
	0x2F: "UIIT_MSG_EGYPT_SHRINE_ENTRANCE_CONDITION_ERROR_02"
} as const;
/*
================
resolveNativeNotice

The v1.150 route first, then the port-only arena coin row and the
later-client category-01 and category-13 rows, then the context-dependent
rows the tables cannot answer on their own.
================
*/
export function resolveNativeNotice(
	category: number,
	code: number,
	context: NativeNoticeContext = {}
): NoticeResolution {
	const route = nativeNoticeRoute( category, code );
	const notice = ( key: string, guide: 0 | 1 | 4 | 5 | null, banner: boolean ): NoticeResolution =>
		key ?
			{
				kind: "notice",
				notice: {
					key,
					value: 0,
					nativeType: guide ?? 0,
					...(banner ? { banner: true as const } : {}),
					...(guide === null ? { bannerOnly: true as const } : {})
				}
			} :
			{ kind: "silent" };
	if ( route.kind === "notice" ) {
		return notice(
			route.key,
			route.guideType,
			route.banner || (category === 1 && code === 7 && context.itemMallOpen === true)
		);
	}
	if (
		category === ARENA_NOT_ENOUGH_COIN_CATEGORY && code === ARENA_NOT_ENOUGH_COIN_CODE &&
		context.arenaStore === true
	) return notice( "UIIT_MGS_ARENA_NOT_ENOUGH_COIN", ARENA_NOT_ENOUGH_COIN_GUIDE, true );
	const later = category === 1 ? LATER_CLIENT_CATEGORY1[code] : undefined;
	if ( later ) return notice( later, 5, false );
	const laterGate = category === 13 ? LATER_CLIENT_CATEGORY13[code] : undefined;
	if ( laterGate ) return notice( laterGate, 0, false );
	if ( route.kind === "silent" ) return route;
	if ( category === 1 && code === 50 ) {
		if ( context.country === undefined ) return route;
		return notice(
			context.country === 0 ?
				"UIIT_MSG_STRGERR_CANT_MIX_EXCLUSIVE_ARMOR_TYPE" :
				context.country === 1 ?
				"UIIT_MSG_STRGERR_EU_CANT_MIX_EXCLUSIVE_ARMOR_TYPE" :
				"",
			5,
			true
		);
	}
	if ( category === 4 && code === 14 ) {
		if ( context.country === undefined ) return route;
		return notice(
			context.country === 0 ?
				"UIIT_SKILL_USE_FAIL_RUNOUT_AMMO" :
				context.country === 1 ?
				"UIIT_SKILL_USE_FAIL_RUNOUT_AMMO_VOLT" :
				"",
			null,
			true
		);
	}
	if ( category === 4 && (code === 22 || code === 23) ) {
		if ( context.pkProhibited === undefined ) return route;
		return notice(
			context.pkProhibited ?
				"UIIT_MSG_SKILL_USE_FAIL_PK_PROHIBITED_IN_THIS_SERVER" :
				code === 22 ?
				"UIIT_MSG_SKILL_USE_FAIL_YOUR_LEVEL_TOO_LOW_TO_PK" :
				"UIIT_MSG_SKILL_USE_FAIL_TARGET_LEVEL_TOO_LOW_TO_PK",
			0,
			false
		);
	}
	if ( category === 4 && code === 32 ) {
		if ( context.war === undefined ) return route;
		return notice(
			context.war ?
				"UIIT_MSG_SKILL_USE_FAIL_CANT_ATTACK_FORTRESS" :
				"UIIT_MSG_SKILL_USE_FAIL_CANT_ATTACK_TEMPORARILY",
			0,
			true
		);
	}
	// 68A489 formats 100; 68A4B6 looks up the formatted banner key,
	// while 68A4CB writes the formatted text directly to the guide.
	if ( category === 12 && code === 8 ) {
		return {
			kind: "notice",
			notice: {
				key: "UIIT_MSG_COSERR_TOO_FAR_FROM_TRADECART",
				value: 100,
				arguments: [ "100" ],
				nativeType: 0,
				banner: true,
				bannerUsesFormattedKey: true
			}
		};
	}
	// 68AA9C formats the literal 500,000,000 with grouping width 3, then
	// substitutes it into the localized guild-war compensation template.
	if ( category === 16 && code === 94 ) {
		return {
			kind: "notice",
			notice: {
				key: "UIIT_MSG_GUILDWARERR_LIMIT_COMPENSATION",
				value: 0,
				arguments: [ "500,000,000" ],
				nativeType: 0,
				banner: true
			}
		};
	}
	// 68A988..68AA1F: simple modal, not a guide/banner. Localization stays
	// in presentation; both strings are joined by the native raw LF.
	if ( category === 16 && code === 67 ) {
		return {
			kind: "notice",
			notice: {
				key: "",
				value: 0,
				bannerOnly: true,
				dialog: {
					title: "UIIT_STT_EVENTGUIDE",
					lines: [ "UIIT_MSG_GUILDWAR_SUGGESTIONS_01", "UIIT_MSG_GUILDWAR_SUGGESTIONS_02" ]
				}
			}
		};
	}
	return route;
}
/*
================
constantNativeNotice

Constant-only caller. Contextual branches must be handled by their owner;
never silently pretend an unknown dynamic route is a native no-op.
================
*/
export function constantNativeNotice( category: number, code: number ): SystemNotice | null {
	const result = resolveNativeNotice( category, code );
	if ( result.kind === "context" ) throw Error( `Native notice requires context: ${category}:${code}` );
	return result.kind === "notice" ? result.notice : null;
}

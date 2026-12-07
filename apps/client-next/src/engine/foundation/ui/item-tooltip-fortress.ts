/*
===========================================================================

item-tooltip-fortress.ts - the fortress items' use restriction rows

The v1.150 client's CIFItemTooltip_AppendUseRestrictionLines (client
568500) ends its requirement rows with a fortress block for the fortress
item families (client 569945): a blank row, then who may use the item
(UIIT_STT_ITEM_FORMAT_FORT_USEGRADE, the ref's Param5 role mask), and for
every family but the siege weapons where (USESPOT, Param2) and when
(USETIME, Param3). Each row is white when the viewer meets it and red when
not. The masks are the port's itemParam5_2ac, itemParam2_2a0 and
itemParam3_2a4.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import { type FortressState, localFortress } from "../gameplay/fortress";
import type { SocialState } from "../gameplay/social";
import { guildSelf } from "../gameplay/social-roster";
import type { TooltipRow } from "./tooltip-rows";

// The packed type word (client 569950 reads it from the ref's first u16).
const TYPE_CASH_BIT = 0x2; // set: the block is skipped
const TID1_MASK = 0x1c;
const TID1_ITEM = 0x0c; // TypeID1 3
const TID2_MASK = 0x60;
const TID2_EQUIP = 0x20; // TypeID2 1
const TID2_ETC = 0x60; // TypeID2 3
const TID3_SHIFT = 7;
const TID3_MASK = 0xf;
const TID4_SHIFT = 11;
const TID4_MASK = 0x1f;
// TypeID3/TypeID4 pairs of the fortress families (client 569950-569B1E).
const TID3_FORTRESS_ETC = 3; // tablets 6, manuals 7..8, flags 9
const TID4_TABLET = 6;
const TID4_FLAG = 9;
const TID3_REPAIR_KIT_LOW = 1; // repair kits sit under TypeID3 1 and 2
const TID3_REPAIR_KIT_HIGH = 2;
const TID4_REPAIR_KIT = 10;
const TID3_BOMB = 6;
const TID4_BOMB = 2;
const TID3_SIEGE_WEAPON = 6; // under TypeID2 1
const TID4_SIEGE_WEAPON = 16;

// Param5's role bits in print order (client 569B8A-569CB8), the member's
// fortress role (+0x5C) tested against them.
const ROLE_TEXTS = [
	"UIIT_STT_FORT_GUILD_COMMANDER",
	"UIIT_STT_FORT_GUILD_SUBCOMMANDER",
	"UIIT_STT_FORT_GUILD_BATTLEMANAGER",
	"UIIT_STT_FORT_GUILD_PRODUCTMANAGER",
	"UIIT_STT_FORT_GUILD_TRAINERMANAGER",
	"UIIT_STT_FORT_GUILD_ENGINEER"
] as const;
// Param2: inside a fortress, outside one. Param3: in the war, outside it.
const PLACE_FORTIN = 1;
const PLACE_FORTOUT = 2;
const TIME_FORTPERIOD = 1;
const TIME_NOTFORTPERIOD = 2;
const WAR_ACTIVE_FLAG = 1; // the war record's flags (client 7E1B25)

const LABEL_SEPARATOR = ": "; // client BD7E6C
const ROLE_SEPARATOR = ", "; // client BD7DDC
const COLOR_MET = 0xffffffff;
const COLOR_UNMET = 0xffff4a4a;

/*
================
FortressItemViewer

What the fortress rows are coloured against. role and guildWar are
undefined outside a guild.
================
*/
export interface FortressItemViewer {
	// The viewer's guild member fortress role (+0x5C).
	readonly role?: number;
	// In a fortress world (CICPlayer_GetFortressWarParticipationRecord).
	readonly inFortress: boolean;
	// The guild's fortress (guild +0x14, 0x3887 case 0's list id) is at war.
	readonly guildWar?: boolean;
}

/*
================
fortressItemViewer

The viewer the fortress rows read, from the session's fortress and social
state. The client finds the member by the local name (client 569CD6) and
asks the war record of the guild's fortress (client 569F8B).
================
*/
export function fortressItemViewer(
	fortress: FortressState | undefined,
	social: SocialState | null | undefined
): FortressItemViewer {
	const inFortress = fortress !== undefined && localFortress( fortress ) !== undefined;
	if ( !social?.guild ) return { inFortress };
	const war = fortress?.wars.find( row => row.id === fortress.listId );
	return {
		role: guildSelf( social )?.role,
		inFortress,
		guildWar: ((war?.flags ?? 0) & WAR_ACTIVE_FLAG) !== 0
	};
}

/*
================
fortressItemFamily

"weapon" for a siege weapon (USEGRADE only), "item" for the other fortress
families, undefined for everything else.
================
*/
function fortressItemFamily( typeFlags: number ): "weapon" | "item" | undefined {
	if ( typeFlags & TYPE_CASH_BIT || (typeFlags & TID1_MASK) !== TID1_ITEM ) return undefined;
	const tid2 = typeFlags & TID2_MASK,
		tid3 = (typeFlags >>> TID3_SHIFT) & TID3_MASK,
		tid4 = (typeFlags >>> TID4_SHIFT) & TID4_MASK;
	if ( tid2 === TID2_EQUIP ) return tid3 === TID3_SIEGE_WEAPON && tid4 === TID4_SIEGE_WEAPON ? "weapon" : undefined;
	if ( tid2 !== TID2_ETC ) return undefined;
	if ( tid3 === TID3_FORTRESS_ETC && tid4 >= TID4_TABLET && tid4 <= TID4_FLAG ) return "item";
	if ( (tid3 === TID3_REPAIR_KIT_LOW || tid3 === TID3_REPAIR_KIT_HIGH) && tid4 === TID4_REPAIR_KIT ) return "item";
	return tid3 === TID3_BOMB && tid4 === TID4_BOMB ? "item" : undefined;
}

/*
================
itemTooltipFortress

The fortress block's rows, or none for an item outside the fortress
families. Native quirks kept: the commander is printed without a leading
separator and every later role with one, so a mask without the commander
bit starts with ", "; FORTIN and FORTOUT (and the two periods) join with
no separator; a place mask naming neither bit keeps the USEGRADE colour.
================
*/
export function itemTooltipFortress(
	item: InventoryItem,
	text: ( symbol: string ) => string,
	viewer: FortressItemViewer
): readonly TooltipRow[] {
	const family = fortressItemFamily( item.typeFlags );
	if ( !family ) return [];
	const fields = item.tooltip?.fields ?? {};
	const roles = fields.itemParam5_2ac ?? 0;
	let grade = text( "UIIT_STT_ITEM_FORMAT_FORT_USEGRADE" ) + LABEL_SEPARATOR;
	if ( roles === 0 ) grade += text( "UIIT_CTL_PARTYMATCH_PSEARCH_OBJECTALL" );
	ROLE_TEXTS.forEach( ( key, bit ) => {
		if ( roles & (1 << bit) ) grade += (bit ? ROLE_SEPARATOR : "") + text( key );
	} );
	// Client 569D00: no member row is red; a member is white when a role
	// bit matches or the mask is empty.
	const gradeMet = viewer.role !== undefined && ((viewer.role & roles) !== 0 || roles === 0);
	const rows: TooltipRow[] = [ { value: " ", color: 0 }, {
		value: grade,
		color: gradeMet ? COLOR_MET : COLOR_UNMET
	} ];
	if ( family === "weapon" ) return rows;
	const place = fields.itemParam2_2a0 ?? 0;
	let spot = text( "UIIT_STT_ITEM_FORMAT_FORT_USESPOT" ) + LABEL_SEPARATOR, spotMet = gradeMet;
	if ( place === 0 ) {
		spot += text( "UIIT_STT_QUEST_UNLIMITED" );
		spotMet = true;
	}
	if ( place & PLACE_FORTIN ) {
		spot += text( "UIIT_STT_FORT_ITEMUSE_CONDITION_PLACE_FORTIN" );
		spotMet = viewer.inFortress;
	}
	if ( place & PLACE_FORTOUT ) {
		spot += text( "UIIT_STT_FORT_ITEMUSE_CONDITION_PLACE_FORTOUT" );
		spotMet = !viewer.inFortress;
	}
	rows.push( { value: spot, color: spotMet ? COLOR_MET : COLOR_UNMET } );
	const time = fields.itemParam3_2a4 ?? 0;
	let when = text( "UIIT_STT_ITEM_FORMAT_FORT_USETIME" ) + LABEL_SEPARATOR, whenMet = true;
	if ( time === 0 ) when += text( "UIIT_STT_QUEST_UNLIMITED" );
	// Outside a guild the client skips the war test: the row stays white.
	if ( time & TIME_FORTPERIOD ) {
		when += text( "UIIT_STT_FORT_ITEMUSE_CONDITION_TIME_FORTPERIOD" );
		if ( viewer.guildWar === false ) whenMet = false;
	}
	if ( time & TIME_NOTFORTPERIOD ) {
		when += text( "UIIT_STT_FORT_ITEMUSE_CONDITION_TIME_NOTFORTPERIOD" );
		if ( viewer.guildWar === true ) whenMet = false;
	}
	rows.push( { value: when, color: whenMet ? COLOR_MET : COLOR_UNMET } );
	return rows;
}

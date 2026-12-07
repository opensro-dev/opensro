/*
===========================================================================

fortress-production.ts - the fortress smith's and trainer's production

CIFFortressMakeItemWnd serves both staff members (+0x7DF: 1 smith, 2
trainer). Its item list is the forge group's vectors (FortressServiceEntry_GetList0 +0x00
smith, FortressServiceEntry_GetList10 +0x10 trainer); a row's price and time come from the
client's own siegefortressitemforge row (SiegeFortressItemForge_GetRowCost: +0xC gold, +0x10
guild points, +0x14 minutes), which the bootstrap carries here. The
0xB1E1 answers (754A40 cases 0x0D..0x14) fill one order per staff member.

===========================================================================
*/
import type { FortressServiceReply } from "./fortress-services";

// The smith's actions; the trainer's are these plus four (754A40 pairs
// 0x0D/0x11, 0x0E/0x12, 0x0F/0x13, 0x10/0x14).
export const FORTRESS_PRODUCTION_QUERY = 0x0d;
export const FORTRESS_PRODUCTION_START = 0x0e;
export const FORTRESS_PRODUCTION_CANCEL = 0x0f;
export const FORTRESS_PRODUCTION_COLLECT = 0x10;
const TRAINER_OFFSET = 4;
// 632660 refuses more than twenty items in one order.
export const FORTRESS_PRODUCTION_MAX_COUNT = 20;
// The fortress role a staff member's discount needs exactly
// (GuildData_FindSmithMember 825DB0: 8; GuildData_FindTrainerMember 825D40:
// 0x10) and the x87 factor it applies.
// GuildMember_IsFortressRole1 (827DB0): the fortress commander, the role
// the guild master holds. Native gates the manager's and the
// staff's windows on it, never on the guild grade.
export const FORTRESS_ROLE_COMMANDER = 0x01;
const ROLE_SMITH = 0x08;
const ROLE_TRAINER = 0x10;
// float32( 0.85 ), the x87 constant 65A280 loads.
const DISCOUNT = 0.8500000238418579;
// The grant window's per-title limits in radio order (deputy, battle
// manager, smith, trainer, engineer; client 5F4FB0) and the roles only a
// fortress owner may grant (battle manager 4, smith, trainer).
const FORTRESS_GRANT_LIMITS = [ 4, 1, 1, 1, 10 ] as const;
const ROLE_BATTLE_MANAGER = 0x04;

export type FortressStaff = "smith" | "trainer";

/*
================
FortressForgeItem

One producible item of one fortress's forge group and its per-item
price and minutes. The worker adds the reference's name, icon and stack
limit once the references arrive.
================
*/
export interface FortressForgeItem {
	// The group's fortress id (siegefortressitemforge.txt column 2, the
	// key client 7F22D0 files the group under).
	readonly fortress: number;
	readonly refObjId: number;
	readonly gold: number;
	readonly gp: number;
	readonly minutes: number;
	readonly staff: FortressStaff;
	readonly name?: string;
	readonly icon?: string;
	readonly maxStack?: number;
	// The plain presented instance the row's hover help shows, once the
	// item reference has arrived (BUG-084).
	readonly item?: import("@/engine/contracts/gameplay").InventoryItem;
}

/*
================
FortressProductionOrder

The staff member's order: the item, how many remain, whether it is done,
and when it ends on the local clock (the answer's remaining seconds
anchored at receipt).
================
*/
export interface FortressProductionOrder {
	readonly refObjId: number;
	readonly count: number;
	readonly done: boolean;
	readonly endsAtMs: number;
}

/*
================
FortressProductionSnapshot

One staff member's latest order and query result. Fold replies in the
worker: the UI may observe only once after several packets have arrived.
The deadline uses simulation time, like fortressPacket's injected clock.
================
*/
export interface FortressProductionSnapshot {
	readonly fortress?: number;
	readonly order: FortressProductionOrder | null;
	readonly pending?: readonly { readonly id: number; readonly fortress: number; }[];
	readonly query?: { readonly id?: number; readonly sequence: number; readonly reply: FortressServiceReply; };
}

export type FortressProductionState = Readonly<Partial<Record<FortressStaff, FortressProductionSnapshot>>>;

/*
================
fortressProductionQuery

Remember successful dispatches in transport order. Native query refusals
have no fortress or request ID; local IDs keep a closed window's answer
from consuming a later window's query. These IDs never enter native wire.
================
*/
export function fortressProductionQuery(
	state: FortressProductionState | undefined,
	staff: FortressStaff,
	id: number | undefined,
	fortress: number
): FortressProductionState {
	if ( !Number.isSafeInteger( id ) || !id || id < 0 ) throw Error( "Invalid fortress production query ID" );
	const previous = state?.[staff];
	return {
		...state,
		[staff]: { order: null, ...previous, pending: [ ...(previous?.pending ?? []), { id, fortress } ] }
	};
}

/*
================
fortressProductionSnapshot

Keep query completion separately from mutations, so a later refusal or
another staff answer cannot hide the query from the next UI snapshot.
================
*/
export function fortressProductionSnapshot(
	state: FortressProductionState | undefined,
	reply: FortressServiceReply,
	sequence: number,
	nowMs: number
): FortressProductionState | undefined {
	const staff = fortressProductionStaff( reply.action );
	if ( !staff ) return state;
	const previous = state?.[staff];
	const query = reply.action === fortressProductionAction( staff, FORTRESS_PRODUCTION_QUERY );
	const context = previous?.pending?.[0];
	if ( query && (!context || reply.result === 1 && reply.fortress !== context.fortress) ) return state;
	if ( reply.result !== 1 && !query ) return state;
	const current = previous?.fortress === reply.fortress ? previous?.order ?? null : null;
	const order = fortressProductionOrder( current, reply, staff, nowMs );
	return {
		...state,
		[staff]: {
			...previous,
			order: order === undefined ? previous?.order ?? null : order,
			...(reply.result === 1 ? { fortress: reply.fortress } : {}),
			...(query ?
				{
					pending: previous?.pending?.slice( 1 ) ?? [],
					query: { id: context?.id, sequence, reply }
				} :
				{})
		}
	};
}

/*
================
fortressGrantRole

5F4D70 maps six radio choices to deputy, battle manager, smith, trainer,
engineer and no role. The master's commander role is never grantable.
================
*/
export function fortressGrantRole( index: number ): number {
	return Number.isInteger( index ) && index >= 0 && index < 5 ? 2 ** (index + 1) : 0;
}

/*
================
fortressGrantChoices

The grant window's five titles as client CIFGuildFortressGrant_OnCreate
(client 5F4FB0) draws them: each "%s (%d)" with the role's limit less
the members holding it, and the battle, production and training manager
radios disabled while the guild owns no fortress (its name finds no
fortress owner, client 5F50DB).
================
*/
export function fortressGrantChoices(
	memberRoles: readonly number[],
	ownsFortress: boolean
): { readonly remaining: number; readonly enabled: boolean; }[] {
	return FORTRESS_GRANT_LIMITS.map( ( limit, index ) => {
		const role = fortressGrantRole( index );
		return {
			remaining: limit - memberRoles.filter( held => held === role ).length,
			enabled: ownsFortress || (role !== ROLE_BATTLE_MANAGER && role !== ROLE_SMITH && role !== ROLE_TRAINER)
		};
	} );
}

/*
================
fortressForgeCatalog

The bootstrap's siegeItemForgeGroups in file order, each item tagged with
its group's fortress and its staff member. Rows outside both vectors are
not producible.
================
*/
export function fortressForgeCatalog( value: unknown ): FortressForgeItem[] {
	const groups = (value as {
		siegeItemForgeGroups?: {
			groupId?: number;
			smithItemRefs?: number[];
			trainerItemRefs?: number[];
			items?: { refObjId: number; gold: number; gp: number; minutes: number; }[];
		}[];
	}).siegeItemForgeGroups ?? [];
	const out: FortressForgeItem[] = [];
	for ( const group of groups ) {
		const fortress = group.groupId ?? -1;
		if ( !Number.isInteger( fortress ) || fortress < 0 ) throw Error( "Invalid fortress forge group" );
		const smith = new Set( group.smithItemRefs ?? [] ), trainer = new Set( group.trainerItemRefs ?? [] );
		for ( const item of group.items ?? [] ) {
			if (
				![ item.refObjId, item.gold, item.gp, item.minutes ].every( n =>
					Number.isInteger( n ) && n >= 0 && n <= 0xffffffff
				)
			) throw Error( "Invalid fortress forge row" );
			const staff = smith.has( item.refObjId ) ? "smith" : trainer.has( item.refObjId ) ? "trainer" : null;
			if ( staff ) out.push( { ...item, fortress, staff } );
		}
	}
	return out;
}

/*
================
fortressForgeItems

One fortress's group, or one staff member's rows of it: 5D7AD0 and the
production window look the group up by the player's current fortress
(GlobalDataManager_LookupMap4DC_Value 7E1480, client 5D7DF9), so another
fortress's items never show. A fortress the table does not name has none.
================
*/
export function fortressForgeItems(
	forge: readonly FortressForgeItem[],
	fortress: number | undefined,
	staff?: FortressStaff
): FortressForgeItem[] {
	return forge.filter( item => item.fortress === fortress && (staff === undefined || item.staff === staff) );
}

/*
================
fortressHireRows

The manager's hire rows (staff flag, text symbol suffix), as 5D7AD0
builds them: the battle aide always; the smith and the trainer only while
the current fortress's forge group has rows in their vector (+0x00 at
client 5D7E1F, +0x10 after 5D7F67). A fortress the table does not name
offers neither (5D7E05).
================
*/
export function fortressHireRows(
	forge: readonly FortressForgeItem[],
	fortress: number | undefined
): [number, string][] {
	const group = fortressForgeItems( forge, fortress );
	const rows: [number, string][] = [ [ 1, "BATTLEAIDE" ] ];
	if ( group.some( item => item.staff === "smith" ) ) rows.push( [ 2, "SMITH" ] );
	if ( group.some( item => item.staff === "trainer" ) ) rows.push( [ 4, "TRAINER" ] );
	return rows;
}

/*
================
fortressProductionAction

The wire action for a staff member's step (the smith's number, plus four
for the trainer).
================
*/
export function fortressProductionAction( staff: FortressStaff, smithAction: number ): number {
	return staff === "trainer" ? smithAction + TRAINER_OFFSET : smithAction;
}

/*
================
fortressProductionStaff

The staff member an answer belongs to, or null for other actions.
================
*/
export function fortressProductionStaff( action: number ): FortressStaff | null {
	if ( action >= FORTRESS_PRODUCTION_QUERY && action <= FORTRESS_PRODUCTION_COLLECT ) return "smith";
	if (
		action >= FORTRESS_PRODUCTION_QUERY + TRAINER_OFFSET && action <= FORTRESS_PRODUCTION_COLLECT + TRAINER_OFFSET
	) {
		return "trainer";
	}
	return null;
}

/*
================
fortressProductionFactor

0.85 when a guild member holds exactly the staff member's fortress role,
else 1 (65A280 tests the guild through GuildData_FindSmithMember 825DB0
or GuildData_FindTrainerMember 825D40).
================
*/
export function fortressProductionFactor(
	members: readonly { readonly role?: number; }[],
	staff: FortressStaff
): number {
	const role = staff === "smith" ? ROLE_SMITH : ROLE_TRAINER;
	return members.some( member => member.role === role ) ? DISCOUNT : 1;
}

/*
================
fortressProductionPrice

The gold, guild points and seconds of count items, truncated as 632660
does (unsigned products, then the x87 factor).
================
*/
export function fortressProductionPrice( item: FortressForgeItem, count: number, factor: number ) {
	return {
		gold: Math.trunc( ((item.gold * count) >>> 0) * factor ),
		gp: Math.trunc( ((item.gp * count) >>> 0) * factor ),
		seconds: Math.trunc( factor * ((item.minutes * count * 60) >>> 0) )
	};
}

/*
================
fortressProductionOrder

The order after one of this staff member's answers; undefined when the
answer is not a success for that staff member (a refusal leaves it).
================
*/
export function fortressProductionOrder(
	order: FortressProductionOrder | null,
	reply: FortressServiceReply,
	staff: FortressStaff,
	nowMs: number
): FortressProductionOrder | null | undefined {
	if ( reply.result !== 1 || fortressProductionStaff( reply.action ) !== staff ) return undefined;
	const step = staff === "trainer" ? reply.action - TRAINER_OFFSET : reply.action;
	const ends = ( seconds: string | undefined ) => nowMs + Number( BigInt( seconds ?? "0" ) ) * 1000;
	switch ( step ) {
		case FORTRESS_PRODUCTION_QUERY:
			return reply.producing ?
				{
					refObjId: reply.reference ?? 0,
					count: reply.quantity ?? 0,
					done: !!reply.ready,
					endsAtMs: ends( reply.productionTime )
				} :
				null;
		case FORTRESS_PRODUCTION_START:
			return {
				refObjId: reply.reference ?? 0,
				count: reply.quantity ?? 0,
				done: false,
				endsAtMs: ends( reply.productionTime )
			};
		case FORTRESS_PRODUCTION_CANCEL:
			return null;
		case FORTRESS_PRODUCTION_COLLECT: {
			// 65AA10 subtracts the collected count; nothing left closes the order.
			if ( !order ) return null;
			const count = order.count - (reply.quantity ?? 0);
			return count > 0 ? { ...order, count } : null;
		}
	}
	return undefined;
}

/*
================
fortressProductionRemaining

Whole seconds left, never below zero, and zero once the order is done.
================
*/
export function fortressProductionRemaining( order: FortressProductionOrder, nowMs: number ): number {
	if ( order.done ) return 0;
	return Math.max( 0, Math.ceil( (order.endsAtMs - nowMs) / 1000 ) );
}

/*
================
fortressProductionMayOperate

CIFFortressMakeItemWnd_ApplyStaffPermissions (659D50): the make, complete
and cancel buttons answer the member whose fortress role is exactly the
commander's (827DB0, 1) or the staff member's (827E40 smith 8, 827E70
trainer 0x10).
================
*/
export function fortressProductionMayOperate(
	member: { readonly role?: number; } | undefined,
	staff: FortressStaff
): boolean {
	const role = member?.role;
	return role === FORTRESS_ROLE_COMMANDER || role === (staff === "smith" ? ROLE_SMITH : ROLE_TRAINER);
}

/*
================
fortressProductionCount

The count edit of MsgBoxMakeItem (52C870 mode 0xA): two digits at most,
numeric, capped at twenty (CIFEdit_SetNumericLimit64 0x14).
================
*/
export function fortressProductionCount( draft: string ): string {
	const digits = draft.replace( /[^0-9]/g, "" ).slice( 0, 2 ).replace( /^0+(?=\d)/, "" );
	if ( !digits ) return "";
	return String( Math.min( Number( digits ), FORTRESS_PRODUCTION_MAX_COUNT ) );
}

/*
================
fortressProductionTimeText

CIFFortressMakeItemWnd_OnTimer (65A5E0): the remaining time in days,
hours and minutes; under an hour it rounds the minutes up, and under a
minute it counts seconds.
================
*/
export function fortressProductionTimeText( seconds: number, copy: ( key: string ) => string ): string {
	const minutes = Math.trunc( seconds / 60 ), hours = Math.trunc( minutes / 60 ), days = Math.trunc( hours / 24 );
	const remain = copy( "UIIT_STT_REMAIN_TIME" ), hour = copy( "UIIT_STT_HOUR" ), minute = copy( "UIIT_STT_MINUTE" );
	if ( days ) {
		return `${remain} : ${days}${copy( "PARAM_DAY" )} ${hours - days * 24}${hour} ${
			minutes - hours * 60
		}${minute} `;
	}
	if ( hours ) return `${remain} : ${hours}${hour} ${minutes - hours * 60}${minute} `;
	if ( !minutes ) return `${remain} : ${seconds} ${copy( "PARAM_SECOND" )}`;
	return `${remain} : ${minutes + 1} ${minute}`;
}

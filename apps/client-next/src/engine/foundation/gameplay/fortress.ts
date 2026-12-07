/*
===========================================================================

fortress.ts - the fortress war as the client sees it

The fortress state built from the entry bootstrap and the 0x3887 stream
(CNetProcessSecond_OnFortressWarState 76C870): the fortress list, the war
periods, the registered war guilds, the local war role and record. Also
the fortress official's protocol: 0x71E1 requests
(CGInterface_SendFortressInteraction71E1 703130) and their 0xB1E1 answers
(CPSMission_OnFortressManagerResponse0xB1E1 754A40).

===========================================================================
*/
import {
	FORTRESS_ROLE_COMMANDER,
	type FortressForgeItem,
	type FortressProductionState,
	fortressForgeCatalog,
	fortressProductionSnapshot
} from "./fortress-production";
import type { WireFrame } from "@/engine/contracts/network";
import type { SystemNotice } from "./system-notices";
import {
	fortressServiceRequest,
	fortressServiceReply,
	FORTRESS_SERVICE_REPLY,
	type FortressServiceReply
} from "./fortress-services";
import type { FortressZoneRecord } from "./fortress-map";
import { viewOf } from "@/engine/foundation/binary/byte-view";

// Enabled v1.150 siegefortressbattlerank.txt rows, in unsigned threshold
// order (7E1C60); names are the 7BB8C0 switch, icons are row column 5.
/*
================
fortressBattleRanks
================
*/
export function fortressBattleRanks() {
	return [
		{ kills: 15, name: "SN_SKILL_ASSAULTING_SOILDER", icon: "rank_assault_soilder" },
		{ kills: 25, name: "SN_SKILL_ELITE_ASSAULTING_SOILDER", icon: "rank_elite_assault_soilder" },
		{ kills: 45, name: "SN_SKILL_CENTURION", icon: "rank_centurion" },
		{ kills: 70, name: "SN_SKILL_ASSAULTING_LEADER", icon: "rank_assault_leader" },
		{ kills: 100, name: "SN_SKILL_ELITE_IMPERIAL_GUARD", icon: "rank_elite_guard" },
		{ kills: 150, name: "SN_SKILL_COMBAT_COMMANDER", icon: "rank_combat_commander" }
	] as const;
}

export const OP_FORTRESS_INTERACTION = 0x71e1;
export const OP_FORTRESS_INTERACTION_RESULT = 0xb1e1;
export const OP_FORTRESS_WAR_STATE = 0x3887;

// 0x71E1 subtypes the official sends (CIFNpcTalk action 0x34 and the
// application window, 6649C0).
export const FORTRESS_WAR_STATUS = 6;
export const FORTRESS_WAR_APPLY = 7;
export const FORTRESS_WAR_WITHDRAW = 8;

// The application kind byte: an attacker, or the owner's ally.
export const FORTRESS_REQUEST_ATTACK = 0;
export const FORTRESS_REQUEST_ALLY = 1;

// 754A40 shows an official refusal as native notice category 0x1E.
export const FORTRESS_NOTICE_CATEGORY = 0x1e;

// The gate pulley's talk-word bit (option 0x1F): 5D8FF0 appends action
// 0x35 for it, and the select grant ends with the gate's state word
// (764E82) that the operate row offers from.
export const FORTRESS_GATE_PULLEY_CAPABILITY = 0x40000000;

// 0x3887 case 7 (76D28E): a fortress's new tax ratio, [7][u32][i16].
const FORTRESS_TAX_RATE_SUBTYPE = 0x07;
const FORTRESS_TAX_RATE_BYTES = 7;

// Port-only 0x13 (#3917): holder About texts; a pre-port client ignores the case.
const FORTRESS_INTRODUCE_SUBTYPE = 0x13;

/*
================
fortressGateOperator

5D7AD0 case 0x35 draws the pulley row in the ordinary color only when
GuildMember_IsFortressRole1/2/4 (827DB0, 827DE0, 827E10) answers, and
5D8E45 sends only then: the commander, sub-commander or battle
commander of the holding guild.
================
*/
export function fortressGateOperator( role: number ): boolean {
	return role === FORTRESS_ROLE_COMMANDER || role === ROLE_SUB_COMMANDER || role === ROLE_BATTLE_COMMANDER;
}

/*
================
FortressRow

One siegefortress.txt row: its id, codename, icon, name symbol and the
official who takes its applications.
================
*/
export interface FortressRow {
	readonly id: number;
	readonly code: string;
	readonly icon?: string;
	readonly nameStrId?: string;
	readonly official?: string;
	readonly officialRefObjId?: number;
	// The gold an attacking guild pays to apply (row +0x80).
	readonly requestFee?: number;
	// Column 10 (+0x96): bits 0..6 tick the tax management window's target
	// boxes (CIFTaxManagement_Refresh 665470).
	readonly taxTargets?: number;
	// Column 6 (+0x90, client CSiegeFortressData_ParseRow 64B2E4): 0 for a
	// big fortress, non-zero for a small one (the world map tooltip's scale).
	readonly scale?: number;
}

/*
================
FortressCrests

The holder's crest identity a list or conquest row carries after its
name: the guild id and crest revision, the union id and its crest
revision. The v1.150 client hands them to its crest manager under the
fortress id (client 76C870 -> 688EE0 -> 833D40), which re-skins the
fortress's crest objects; a zero revision clears that crest.
================
*/
export interface FortressCrests {
	readonly guildId: number;
	readonly guildCrest: number;
	readonly allianceId: number;
	readonly allianceCrest: number;
}

/*
================
FortressState
================
*/
export interface FortressState {
	readonly localKills?: number;
	readonly localDeaths?: number;
	readonly staffFlags?: number;
	readonly staffFortress?: number;
	readonly worldId: number;
	// gameworlddata rows: the id, the war name a fortress row matches and
	// the world codename its event zones name (eventzonedata).
	readonly worlds: readonly { id: number; code: string; world?: string; }[];
	readonly fortresses: readonly FortressRow[];
	// The smith's and trainer's producible items (fortress-production.ts).
	readonly forge?: readonly FortressForgeItem[];
	readonly production?: FortressProductionState;
	readonly wars: readonly {
		id: number;
		name: string;
		flags: number;
		crests?: FortressCrests;
		captureWait?: number;
		stoneWait?: number;
		// The holder guild's About text (v1.696, #3917): the 0x13 rows carry it.
		introduce?: string;
	}[];
	readonly countdownAtMs?: number;
	readonly registered: readonly number[];
	readonly listId: number;
	// The last fortress staff answer (fortress-services.ts); the official's
	// application answers also reach fortressManagerReply.
	readonly service?: FortressServiceReply;
	readonly serviceSequence?: number;
	// Each event zone's structure (fortress-map.ts): the 0x0F roster fills a
	// record, 0x0B moves its state word and the 0x18 list its minutes.
	readonly zones?: readonly FortressZoneRecord[];
	// Each structure reference's upgrade targets, resolved by the server
	// bootstrap from siegestructupgradedata.txt: 754A40's upgrade arm
	// resolves the standing structure's variant from the same table.
	readonly structureUpgrades?: ReadonlyMap<number, readonly number[]>;
}

/*
================
foldZone

Replaces or adds one zone's record, keeping the fields the change does not
carry.
================
*/
function foldZone(
	zones: readonly FortressZoneRecord[],
	zone: number,
	change: Partial<FortressZoneRecord>
): FortressZoneRecord[] {
	const at = zones.findIndex( row => row.zone === zone );
	const base = at < 0 ? { zone, ref: 0, hp: 0, state: 0, guild: "", minutes: 0 } : zones[at]!;
	const next = [ ...zones ], row = { ...base, ...change, zone };
	if ( at < 0 ) next.push( row );
	else next[at] = row;
	return next;
}

/*
================
fortressBootstrap
================
*/
export function fortressBootstrap( value: unknown ): FortressState {
	const b = value as {
		localPlayerEntry?: { fortressWorld?: number; };
		gameWorldData?: { gameWorldId: number; codeName?: string; warName: string; }[];
		siegeFortressData?: {
			fortressId: number;
			codeName: string;
			icon?: string;
			nameStrId?: string;
			officialNpcCode?: string;
			requestFee?: number;
			officialRefObjId?: number;
			taxTargets?: number;
			scale?: number;
		}[];
		siegeStructureUpgrades?: { ref: number; targets: number[]; }[];
	};
	const worlds = (b.gameWorldData ?? []).map( r => ({ id: r.gameWorldId, code: r.warName, world: r.codeName }) ),
		fortresses = (b.siegeFortressData ?? []).map( r => ({
			id: r.fortressId,
			code: r.codeName,
			icon: r.icon,
			nameStrId: r.nameStrId,
			official: r.officialNpcCode,
			requestFee: r.requestFee,
			officialRefObjId: r.officialRefObjId,
			taxTargets: r.taxTargets,
			scale: r.scale
		}) );
	for ( const rows of [ worlds, fortresses ] ) {
		if (
			rows.length > 65536 || new Set( rows.map( r => r.id ) ).size !== rows.length ||
			rows.some( r => !Number.isInteger( r.id ) || r.id < 0 || r.id > 0xffffffff || typeof r.code !== "string" )
		) throw Error( "Invalid fortress reference table" );
	}
	const structureUpgrades = new Map<number, readonly number[]>();
	for ( const row of b.siegeStructureUpgrades ?? [] ) {
		if (
			!Number.isInteger( row?.ref ) || row.ref < 0 || row.ref > 0xffffffff ||
			!Array.isArray( row.targets ) || row.targets.length > 16 ||
			row.targets.some( target => !Number.isInteger( target ) || target < 0 || target > 0xffffffff )
		) throw Error( "Invalid fortress structure upgrade table" );
		structureUpgrades.set( row.ref, [ ...row.targets ] );
	}
	if ( structureUpgrades.size > 65536 ) throw Error( "Invalid fortress structure upgrade table" );
	// 77B220 -> 862B80: preserve the complete packed word, then resolve its low u16.
	const worldId = b.localPlayerEntry?.fortressWorld ?? 0x10001;
	if ( !Number.isInteger( worldId ) || worldId < 0 || worldId > 0xffffffff ) {
		throw Error( "Invalid packed fortress world" );
	}
	return {
		worldId,
		worlds,
		fortresses,
		forge: fortressForgeCatalog( value ),
		wars: [],
		registered: [],
		listId: 0,
		structureUpgrades
	};
}

const FORTRESS_TIMER_PERIOD_MS = 1000;
const FORTRESS_STONE_WAIT_SECONDS = 180;

/*
================
fortressPacket

Folds one 0x3887 frame, or a fortress staff 0xB1E1 answer, into the
state; null for frames it does not own.
================
*/
export function fortressPacket( state: FortressState, frame: WireFrame, now = 0 ): FortressState | null {
	if ( frame.opcode === FORTRESS_SERVICE_REPLY ) {
		const service = fortressServiceReply( frame );
		// 754A40 case 0x18 stores each zone's minutes on its record (+0x1C).
		let zones = state.zones;
		if ( service?.result === 1 && service.action === 0x18 ) {
			for ( const row of service.structures ?? [] ) {
				zones = foldZone( zones ?? [], row.reference, { minutes: row.remainingMinutes } );
			}
		}
		// 754A40: a repair (0x0C, client 75551A) writes the repaired hit points
		// into the zone record (+0xC) and a demolition (0x17, client 7557F0)
		// zeroes them, keeping the record; neither makes a record that is missing.
		if ( service?.result === 1 && (service.action === 0x0c || service.action === 0x17) ) {
			const zone = service.reference;
			if ( zone !== undefined && zones?.some( row => row.zone === zone ) ) {
				zones = foldZone( zones, zone, { hp: service.action === 0x0c ? service.hp ?? 0 : 0 } );
			}
		}
		return service ?
			{
				...state,
				...(zones ? { zones } : {}),
				service,
				serviceSequence: (state.serviceSequence ?? 0) + 1,
				production: fortressProductionSnapshot(
					state.production,
					service,
					(state.serviceSequence ?? 0) + 1,
					now
				),
				...(service.result === 1 && (service.action === 3 || service.action === 4) ?
					{ staffFlags: service.flags } :
					{})
			} :
			null;
	}
	if ( frame.opcode !== OP_FORTRESS_WAR_STATE ) return null;
	const p = frame.payload, v = viewOf( p );
	let o = 0;
	function take( n: number ) {
		if ( o + n > p.length ) throw Error( "Truncated fortress frame" );
		const at = o;
		o += n;
		return at;
	}
	const u8 = () => v.getUint8( take( 1 ) ),
		u16 = () => v.getUint16( take( 2 ), true ),
		u32 = () => v.getUint32( take( 4 ), true );
	function str() {
		const n = u16(), at = take( n );
		return new TextDecoder( "utf-8", { fatal: true } ).decode( p.subarray( at, at + n ) );
	}
	const crests = (): FortressCrests => ({
		guildId: u32(),
		guildCrest: u32(),
		allianceId: u32(),
		allianceCrest: u32()
	});
	const subtype = u8();
	let next = state;
	if ( subtype === 0 ) {
		const count = u8(), wars: FortressState["wars"][number][] = [];
		for ( let i = 0; i < count; i++ ) {
			const id = u32(), name = str(), holder = crests();
			const captureWait = u8() === 1 ? u32() : 0, stoneWait = u8() === 1 ? u32() : 0;
			const at = wars.findIndex( r => r.id === id ),
				// A refresh keeps the 0x13 rows' text (the list names holders only).
				held = state.wars.find( r => r.id === id )?.introduce,
				row = { id, name, flags: 0, crests: holder, captureWait, stoneWait, introduce: held };
			if ( at < 0 ) wars.push( row );
			else wars[at] = row;
		}
		const flags = u8(), listId = u32();
		next = {
			...state,
			wars: wars.map( r => ({ ...r, flags }) ),
			listId,
			countdownAtMs: state.countdownAtMs ?? now
		};
	} else if ( subtype === 8 ) {
		const id = u32(), name = str(), holder = crests();
		// A conquest ends the old holder's About text; its 0x13 row names the new holder's.
		const wars = state.wars.map( r => r.id === id ? { ...r, name, crests: holder, introduce: undefined } : r );
		next = { ...state, wars };
	} else if ( subtype === FORTRESS_INTRODUCE_SUBTYPE ) {
		const count = u8(), texts = new Map<number, string>();
		for ( let i = 0; i < count; i++ ) texts.set( u32(), str() );
		const wars = state.wars.map( r => texts.has( r.id ) ? { ...r, introduce: texts.get( r.id ) } : r );
		next = { ...state, wars };
	} else if ( subtype === 0x0a ) {
		const id = u32();
		next = {
			...state,
			countdownAtMs: state.countdownAtMs ?? now,
			wars: state.wars.map( row => row.id === id ? { ...row, stoneWait: FORTRESS_STONE_WAIT_SECONDS } : row )
		};
	} else if ( subtype === FORTRESS_TAX_RATE_SUBTYPE ) {
		// 76D28E: the fortress list keeps no ratio; the talk context takes
		// it (fortressTaxRateRefresh).
		u32();
		u16();
	} else if ( subtype === 0x0c || subtype === 0x0d ) {
		const id = u32();
		u8();
		next = { ...state, listId: subtype === 0x0c ? id : 0 };
	} else if ( subtype === 0x11 ) {
		u32();
		const localKills = u32(), localDeaths = u32();
		next = { ...state, localKills, localDeaths };
	} else if ( subtype === 0x0f ) {
		// 76C870 case 0xF: every structure of the fortress world, by zone.
		// Before the rows, it walks every event-zone record
		// (GlobalDataManager_GetEventZoneMap 797A00) and zeroes its hit points
		// (+0xC, the old value kept at +0x10): a zone this roster omits keeps
		// its structure and shows it destroyed until a roster names it again.
		u32();
		const count = u8();
		let zones = (state.zones ?? []).map( row => ({ ...row, hp: 0 }) );
		for ( let i = 0; i < count; i++ ) {
			const zone = u32(), ref = u32(), hp = u32(), word = u16(), guild = u8() !== 0 ? str() : "";
			zones = foldZone( zones, zone, { ref, hp, state: word, guild } );
		}
		next = { ...state, zones };
	} else if ( subtype === 0x0b ) {
		// 76C870 case 0xB moves the zone record's state word (+0x20) too.
		const row = fortressStructureState( frame );
		if ( !row ) return null;
		o = p.length;
		next = { ...state, zones: foldZone( state.zones ?? [], row.eventStructId, { state: row.state } ) };
	} else if ( subtype === 0x12 ) {
		const staffFortress = u32();
		next = { ...state, staffFortress, staffFlags: u8() };
	} else if ( subtype === 0x10 ) {
		u32();
		const count = u8(), registered: number[] = [];
		for ( let i = 0; i < count; i++ ) {
			const id = u32();
			if ( id && !registered.includes( id ) ) registered.push( id );
		}
		next = { ...state, registered };
	} else if ( [ 2, 6, 0x31, 0x32, 0x33, 0x34 ].includes( subtype ) ) {
		const bit = subtype === 2 || subtype === 6 ? 1 : subtype < 0x33 ? 4 : 2,
			set = subtype === 2 || subtype === 0x31 || subtype === 0x33;
		// 7E2100 uses XOR on the off arm, not AND-NOT.
		next = {
			...state,
			wars: state.wars.map( r => ({
				...r,
				flags: set ? r.flags | bit : r.flags ^ bit,
				...(subtype === 6 ? { captureWait: 0, stoneWait: 0 } : {})
			}) )
		};
	} else if ( ![ 1, 3, 4, 5, 9 ].includes( subtype ) ) return null;
	if ( o !== p.length ) throw Error( "Trailing fortress frame bytes" );
	return next;
}

/*
================
fortressTaxRateRefresh

76C870 case 7 (76D28E): [u32 fortress][i16 ratio], sent to everyone
after the holder changes the rate. The client rebuilds an open talk
pane whose context names that fortress, so its tax line reads the new
ratio. Null for any other frame.
================
*/
export function fortressTaxRateRefresh( frame: WireFrame ): { fortress: number; rate: number; } | null {
	const p = frame.payload;
	if ( frame.opcode !== OP_FORTRESS_WAR_STATE || p[0] !== FORTRESS_TAX_RATE_SUBTYPE ) return null;
	if ( p.length !== FORTRESS_TAX_RATE_BYTES ) throw Error( "Invalid fortress tax rate" );
	const v = viewOf( p );
	return { fortress: v.getUint32( 1, true ), rate: v.getInt16( 5, true ) };
}

/*
================
fortressRegistrationNotice

76C870 cases 0x0C and 0x0D: the applying guild's banner, naming the
fortress (7D4E70). An application of either kind reads
WARAPPLY_COMPLETE; a withdrawal reads the war or union cancel text.
================
*/
export function fortressRegistrationNotice( state: FortressState, frame: WireFrame ): SystemNotice | null {
	const p = frame.payload;
	if ( frame.opcode !== OP_FORTRESS_WAR_STATE || (p[0] !== 0x0c && p[0] !== 0x0d) || p.length !== 6 ) return null;
	const id = viewOf( p ).getUint32( 1, true ), kind = p[5]!;
	const key = p[0] === 0x0c ?
		"UIIT_MSG_FORT_OFFICIAL_WARAPPLY_COMPLETE" :
		kind === FORTRESS_REQUEST_ATTACK ?
		"UIIT_MSG_FORT_OFFICIAL_WARAPPLY_CANCEL" :
		"UIIT_MSG_FORT_OFFICIAL_UNIONAPPLY_CANCEL";
	const name = state.fortresses.find( r => r.id === id )?.nameStrId ?? null;
	return { key, value: 0, localizedArguments: [ name ], banner: true, bannerOnly: true };
}

/*
================
fortressBattleRankNotice

76C870 case 0x0E reads either the local player or an explicit name, then
7BB8C0's rank name. Both the notice banner and system chat receive it.
================
*/
export function fortressBattleRankNotice( frame: WireFrame, localName: string ): SystemNotice | null {
	const p = frame.payload;
	if ( frame.opcode !== OP_FORTRESS_WAR_STATE || p[0] !== 0x0e ) return null;
	if ( p.length < 3 ) throw Error( "Truncated fortress battle rank" );
	let name = localName, rank = p[2]!;
	if ( p[1] === 0 ) {
		if ( p.length < 5 ) throw Error( "Truncated fortress battle rank name" );
		const n = viewOf( p ).getUint16( 2, true );
		if ( p.length !== n + 5 ) throw Error( "Invalid fortress battle rank length" );
		name = new TextDecoder( "utf-8", { fatal: true } ).decode( p.subarray( 4, 4 + n ) );
		rank = p[4 + n]!;
	} else if ( p.length !== 3 ) throw Error( "Trailing fortress battle rank bytes" );
	if ( !name ) return null;
	return {
		key: "UIIT_MSG_FORT_BATTLERANK_GRANT",
		value: 0,
		arguments: [ name, "" ],
		localizedArguments: [ null, fortressBattleRanks()[rank - 1]?.name ?? null ],
		banner: true
	};
}

export const FORTRESS_CONQUEST = 0x08;
export const FORTRESS_TOWERS_FALLEN = 0x0a;
export const FORTRESS_STRUCTURE_STATE = 0x0b;
// 76C870 case 0xB: state bit 0 shows the destroyed stage and its notice.
const STRUCTURE_STATE_DESTROYED = 1;

/*
================
FortressStructureState

76C870 case 0xB: u32 fortress, u32 object, u32 event zone, u16 state, and
for a headquarters (4F3A80 on the zone's structure) its guild's name.
================
*/
export interface FortressStructureState {
	readonly fortressId: number;
	readonly gid: number;
	readonly eventStructId: number;
	readonly state: number;
	readonly guildName?: string;
}

/*
================
fortressStructureState

Reads a subtype-0x0B frame; null for any other. The guild name follows
only a headquarters' row, so whatever follows the state word is it.
================
*/
export function fortressStructureState( frame: WireFrame ): FortressStructureState | null {
	const p = frame.payload;
	if ( frame.opcode !== OP_FORTRESS_WAR_STATE || p[0] !== FORTRESS_STRUCTURE_STATE ) return null;
	if ( p.length < 15 ) throw Error( "Truncated fortress structure state" );
	const v = viewOf( p );
	const row = {
		fortressId: v.getUint32( 1, true ),
		gid: v.getUint32( 5, true ),
		eventStructId: v.getUint32( 9, true ),
		state: v.getUint16( 13, true )
	};
	if ( p.length === 15 ) return row;
	const n = v.getUint16( 15, true );
	if ( p.length !== 17 + n ) throw Error( "Invalid fortress structure state length" );
	return { ...row, guildName: new TextDecoder( "utf-8", { fatal: true } ).decode( p.subarray( 17 ) ) };
}

/*
================
fortressCaptureNotice

76C870's capture arms: case 8 names the guild and the fortress it took
(UIIT_MSG_FORT_WAR_CONQUER), case 0xA tells that the stone's guard is
falling (UIIT_MSG_FORT_STRUCTURE_STATUS_CANCEL), and case 0xB names a
destroyed structure, or a removed headquarters with its guild.
structureName is the 0xB row's structure as the player sees it; a
structure the player cannot see has no name to print and no notice.
================
*/
export function fortressCaptureNotice(
	state: FortressState,
	frame: WireFrame,
	structureName: string | undefined
): SystemNotice | null {
	const p = frame.payload;
	if ( frame.opcode !== OP_FORTRESS_WAR_STATE ) return null;
	if ( p[0] === FORTRESS_CONQUEST ) {
		const v = viewOf( p );
		if ( p.length < 7 ) throw Error( "Truncated fortress conquest" );
		const id = v.getUint32( 1, true ), n = v.getUint16( 5, true );
		if ( p.length !== 23 + n ) throw Error( "Invalid fortress conquest length" );
		const guild = new TextDecoder( "utf-8", { fatal: true } ).decode( p.subarray( 7, 7 + n ) );
		const fortress = state.fortresses.find( r => r.id === id )?.nameStrId ?? null;
		return {
			key: "UIIT_MSG_FORT_WAR_CONQUER",
			value: 0,
			arguments: [ guild, "" ],
			localizedArguments: [ null, fortress ],
			banner: true
		};
	}
	if ( p[0] === FORTRESS_TOWERS_FALLEN ) {
		if ( p.length !== 5 ) throw Error( "Invalid fortress tower fall" );
		return { key: "UIIT_MSG_FORT_STRUCTURE_STATUS_CANCEL", value: 0, banner: true, bannerOnly: true };
	}
	const row = fortressStructureState( frame );
	if ( !row ) return null;
	const name = structureName;
	if ( name === undefined ) return null;
	if ( row.guildName !== undefined && row.state === 0 ) {
		return { key: "UIIT_MSG_FORT_CAMP_STATUS_DESTROY", value: 0, arguments: [ row.guildName, name ], banner: true };
	}
	if ( !(row.state & STRUCTURE_STATE_DESTROYED) ) return null;
	return { key: "UIIT_MSG_FORT_STRUCTURE_STATUS_DESTROY", value: 0, arguments: [ name ], banner: true };
}

/*
================
localFortress

CICPlayer_GetFortressWarParticipationRecord (8645E0): the player's packed
world (+0x18E4) names its gameworlddata row, whose war name is a fortress.
The fortress id and the world codename, or undefined outside one.
================
*/
export function localFortress( state: FortressState ): { readonly id: number; readonly world?: string; } | undefined {
	const world = state.worlds.find( r => r.id === (state.worldId & 65535) ),
		id = state.fortresses.find( r => r.code === world?.code )?.id;
	return id === undefined ? undefined : { id, world: world?.world };
}

/*
================
fortressActive
================
*/
export function fortressActive( state: FortressState ): boolean {
	const id = localFortress( state )?.id;
	return id !== undefined && ((state.wars.find( r => r.id === id )?.flags ?? 0) & 1) !== 0;
}

// 0x71E1 actions the structure target window's delete button sends.
export const FORTRESS_DISMISS = 0x16;
export const FORTRESS_DEMOLISH = 0x17;

// The fortress introduction doors at the fortress manager (#5341):
// the later dispatcher's 0x19 reads the holding guild's introduction
// and 0x1A writes it. The stock client composes neither; the manager
// window's introduction row sends both, and only behind the
// Experimental Fortress introduction row with SRO_FORT_INTRODUCTION
// on at the server.
export const FORTRESS_INTRO_QUERY = 0x19;
export const FORTRESS_INTRO_SET = 0x1a;

// The Cave of Discipline doors at the fortress manager (#5880): the
// later dispatcher's family continued on this wire - 0x1D asks after
// the cave, 0x1E creates it, 0x1F enters it. The stock client composes
// none of them; the manager window's cave row sends all three.
export const FORTRESS_DUNGEON_QUERY = 0x1d;
export const FORTRESS_DUNGEON_CREATE = 0x1e;
export const FORTRESS_DUNGEON_ENTER = 0x1f;
// Guild member fortress roles; 827DB0, 827DE0 and 827E10 compare the
// member's role (+0x5C) for equality.
const ROLE_SUB_COMMANDER = 2;
const ROLE_BATTLE_COMMANDER = 4;

/*
================
fortressDeleteAction

The 0x71E1 action the structure target window's delete button sends, or 0
when 516BC0 hides the button. By layout kind (fortressTargetKind):
- 1, a guard: outside the war, the local guild holds the fortress, role 1
  or 4; it is dismissed (0x16).
- 2, a barricade: during the war, the local guild holds the fortress, role
  1, 2 or 4; it is demolished (0x17).
- 3, a fortress-war object: during the war, role 1, and the object belongs
  to the local guild; it is dismissed (0x16).
"During the war" is the current fortress's war flag (fortressActive): 7E1AE0
reads the war record's flags & 1.
================
*/
export function fortressDeleteAction( kind: number, context: {
	readonly war: boolean;
	readonly holder: boolean;
	readonly role: number;
	readonly ownObject: boolean;
} ): number {
	const { war, holder, role, ownObject } = context;
	const commander = role === FORTRESS_ROLE_COMMANDER, battle = role === ROLE_BATTLE_COMMANDER;
	if ( kind === 1 && !war && holder && (commander || battle) ) return FORTRESS_DISMISS;
	if ( kind === 2 && war && holder && (commander || role === ROLE_SUB_COMMANDER || battle) ) return FORTRESS_DEMOLISH;
	if ( kind === 3 && war && commander && ownObject ) return FORTRESS_DISMISS;
	return 0;
}

/*
================
fortressDismissNotice

754A40's success arms for the delete button: a dismissal (0x16) writes
UIIT_MSG_FORT_COMMON_DISMISS_COMPLETE to the chat; a demolition (0x17)
only clears the zone's occupant and writes nothing. Refusals take the
generic category-0x1E notice.
================
*/
export function fortressDismissNotice( state: FortressState ): SystemNotice | null {
	const service = state.service;
	if ( !service || service.result !== 1 || service.action !== FORTRESS_DISMISS ) return null;
	return { key: "UIIT_MSG_FORT_COMMON_DISMISS_COMPLETE", value: 0, nativeType: 0 };
}

// 754A40's construction, upgrade and repair success arms.
const STRUCTURE_CONSTRUCTION_COMPLETE = 0x0a;
const STRUCTURE_UPGRADE_COMPLETE = 0x0b;
const STRUCTURE_REPAIR_COMPLETE = 0x0c;
const STRUCTURE_NOTICE_CAPACITY = 0x100;
const STRUCTURE_TYPE_MASK = 0xfffc;
const STRUCTURE_HEADQUARTERS = 0x2ac4;
const STRUCTURE_DEFENSIVE_POSITION = 0x22c4;

/*
================
FortressStructureNoticeReference

The standing structure's catalog fields, independent of visible actors.
upgradeName is the default variant's name (7E14E0 with type -1).
================
*/
export type FortressStructureNoticeReference = {
	readonly name?: string;
	readonly tidWord: number;
	readonly level: number;
	readonly upgradeName?: string;
};

/*
================
fortressStructureNotice

7551BA, 75529A and 7554F9 resolve the reply's event zone to its current
structure. 75537A uses construction wording for headquarters; 7553DC does
so for a level-0 defensive position, naming its default upgrade instead.
The roster copies RefObjChar+1A8 to zone+18 at 76E2A7/76E2B5: this is level,
not the roster's state word or the reply's tower variant. Every branch
sends the same line to type-0 chat and the banner. Missing names skip it.
================
*/
export function fortressStructureNotice(
	state: FortressState,
	reference: FortressStructureNoticeReference | undefined
): SystemNotice | null {
	const service = state.service;
	if ( !service || service.result !== 1 ) return null;
	let name = reference?.name;
	let key: string;
	switch ( service.action ) {
		case STRUCTURE_CONSTRUCTION_COMPLETE:
			key = "UIIT_MSG_FORT_BATTLEAIDE_CONSTRUCTION_COMPLETE";
			break;
		case STRUCTURE_REPAIR_COMPLETE:
			key = "UIIT_MSG_FORT_BATTLEAIDE_REPAIR_COMPLETE";
			break;
		case STRUCTURE_UPGRADE_COMPLETE: {
			if ( !reference ) return null;
			const type = reference.tidWord & STRUCTURE_TYPE_MASK;
			const building = type === STRUCTURE_DEFENSIVE_POSITION && reference.level === 0;
			key = type === STRUCTURE_HEADQUARTERS || building ?
				"UIIT_MSG_FORT_BATTLEAIDE_CONSTRUCTION_COMPLETE" :
				"UIIT_MSG_FORT_BATTLEAIDE_UPGRADE_COMPLETE";
			if ( building ) name = reference.upgradeName;
			break;
		}
		default:
			return null;
	}
	if ( name === undefined ) return null;
	return {
		key,
		value: 0,
		arguments: [ name ],
		formatKinds: [ "s" ],
		formatCapacity: STRUCTURE_NOTICE_CAPACITY,
		nativeType: 0,
		banner: true
	};
}

/*
================
fortressMusicActive
================
*/
export function fortressMusicActive( state: FortressState ): boolean {
	const code = state.worlds.find( r => r.id === (state.worldId & 65535) )?.code;
	const id = state.fortresses.find( r => r.code === code )?.id;
	return !!id && ((state.wars.find( r => r.id === id )?.flags ?? 0) & 1) !== 0;
}

/*
================
fortressMusicMode

76CDD3 chooses 3 AFTER start flags; 76D156 chooses 0 BEFORE end flags.
Other fortress messages do not implicitly recompute the latched music mode.
================
*/
export function fortressMusicMode(
	mode: number,
	before: FortressState,
	after: FortressState,
	subtype: number
): number {
	if ( subtype === 2 && fortressMusicActive( after ) ) return 3;
	if ( subtype === 6 && fortressMusicActive( before ) ) return 0;
	return mode;
}

/*
================
fortressStatus

828150 includes equality with the local guild even when absent from +94.
================
*/
export function fortressStatus(
	state: FortressState,
	local: number,
	target: number,
	allies: readonly number[]
): number {
	if ( !fortressActive( state ) ) return 0xcd;
	if ( !local || !target ) return 0xc8;
	if ( state.registered.includes( local ) ) return state.registered.includes( target ) ? 0xc9 : 0xcc;
	if ( state.registered.includes( target ) ) return 0xca;
	return local === target || allies.includes( target ) ? 0xcb : 0xcc;
}

// ============================================================================

/*
================
fortressInteraction

0x71E1 [u32 npc][u8 subtype], and for an application or withdrawal
[u32 fortress][u8 kind] (703130's generic branch, cases 7 and 8).
================
*/
export function fortressInteraction( npc: number, subtype: number, fortress = 0, kind = 0 ): WireFrame {
	return fortressServiceRequest( { target: npc, action: subtype, fortress, flag: kind } );
}

/*
================
FortressWarTime

The SYSTEMTIME the official sends: the next war's start.
================
*/
export interface FortressWarTime {
	readonly year: number;
	readonly month: number;
	readonly weekday: number;
	readonly day: number;
	readonly hour: number;
	readonly minute: number;
}

/*
================
FortressApplication

The guild's standing at the official: the next war, and the fortress and
kind it applied with, or null.
================
*/
export interface FortressApplication {
	readonly warStart: FortressWarTime | null;
	readonly applied: { readonly fortress: number; readonly kind: number; } | null;
}

/*
================
FortressManagerReply
================
*/
export type FortressManagerReply =
	| { readonly ok: true; readonly subtype: number; readonly application?: FortressApplication; }
	| { readonly ok: false; readonly subtype: number; readonly code: number; };

/*
================
fortressManagerReply

754A40 for the official's subtypes: [u8 subtype][u8 1|2], then on success
subtype 6's SYSTEMTIME, applied flag and application, or subtype 7/8's
fortress and kind; on refusal the code byte. Other subtypes belong to
the fortress manager and answer null here.
================
*/
export function fortressManagerReply(
	frame: WireFrame,
	previous: FortressApplication | null
): FortressManagerReply | null {
	if ( frame.opcode !== OP_FORTRESS_INTERACTION_RESULT ) return null;
	const p = frame.payload, v = viewOf( p ), subtype = p[0];
	if ( subtype !== FORTRESS_WAR_STATUS && subtype !== FORTRESS_WAR_APPLY && subtype !== FORTRESS_WAR_WITHDRAW ) {
		return null;
	}
	if ( p[1] === 2 ) {
		if ( p.length !== 3 ) throw Error( "Invalid fortress official refusal" );
		return { ok: false, subtype, code: p[2]! };
	}
	if ( p[1] !== 1 ) throw Error( "Invalid fortress official result" );
	if ( subtype === FORTRESS_WAR_STATUS ) {
		if ( p.length !== 19 && p.length !== 24 ) throw Error( "Invalid fortress war status" );
		const word = ( at: number ) => v.getUint16( 2 + at * 2, true );
		const warStart = {
			year: word( 0 ),
			month: word( 1 ),
			weekday: word( 2 ),
			day: word( 3 ),
			hour: word( 4 ),
			minute: word( 5 )
		};
		const applied = p[18] === 1 ? { fortress: v.getUint32( 19, true ), kind: p[23]! } : null;
		if ( (applied !== null) !== (p.length === 24) ) throw Error( "Invalid fortress war status" );
		return { ok: true, subtype, application: { warStart, applied } };
	}
	if ( p.length !== 7 ) throw Error( "Invalid fortress application result" );
	const applied = subtype === FORTRESS_WAR_APPLY ? { fortress: v.getUint32( 2, true ), kind: p[6]! } : null;
	return { ok: true, subtype, application: { warStart: previous?.warStart ?? null, applied } };
}

/*
================
advanceFortressCountdowns

7E22F0 decrements every nonzero counter once. A00BE0 fires an overdue
state timer once and resets its baseline to now, without catch-up ticks.
The timer stops on the following tick after all counters reach zero.
================
*/
export function advanceFortressCountdowns( state: FortressState, now: number ): FortressState {
	if ( state.countdownAtMs === undefined || now - state.countdownAtMs < FORTRESS_TIMER_PERIOD_MS ) return state;
	if ( !state.wars.some( row => (row.captureWait ?? 0) > 0 || (row.stoneWait ?? 0) > 0 ) ) {
		return { ...state, countdownAtMs: undefined };
	}
	return {
		...state,
		countdownAtMs: now,
		wars: state.wars.map( row => ({
			...row,
			captureWait: Math.max( 0, (row.captureWait ?? 0) - 1 ),
			stoneWait: Math.max( 0, (row.stoneWait ?? 0) - 1 )
		}) )
	};
}

/*
================
fortressCountdownNotices

6B5A50 announces whole minutes, 90 seconds, and each of the last 30
seconds. These are banner-only notices for the guild's active fortress.
================
*/
export function fortressCountdownNotices( state: FortressState ): SystemNotice[] {
	const war = state.wars.find( row => row.id === state.listId && (row.flags & 1) !== 0 );
	if ( !war ) return [];
	const out: SystemNotice[] = [];
	for (
		const [seconds, key] of [
			[ war.captureWait ?? 0, "UIIT_MSG_FORT_ETC_ENTER_COUNTDOWN" ],
			[ war.stoneWait ?? 0, "UIIT_MSG_FORT_ATTACK_FORT_STONE_COUNTDOWN" ]
		] as const
	) {
		if ( seconds > 0 && (seconds % 60 === 0 || seconds === 90 || seconds <= 30) ) {
			out.push( { key, value: seconds, banner: true, bannerOnly: true } );
		}
	}
	return out;
}

/*
================
fortressTaxNotice

754A40 cases 0..2 after a successful 0xB1E1. A query names the window's
fortress; a rate change reports that fortress and the new ratio
(CIFTaxManagement_ApplyTaxRateResult 665730, which says nothing until a
query has filled the window); a collection reports the levied gold.
================
*/
export function fortressTaxNotice(
	state: FortressState,
	fortress: number | null
): { readonly fortress: number | null; readonly notice: SystemNotice | null; } {
	const service = state.service;
	if ( !service || service.result !== 1 ) return { fortress, notice: null };
	if ( service.action === 0 ) return { fortress: service.fortress ?? null, notice: null };
	if ( service.action === 1 && fortress !== null ) {
		const name = state.fortresses.find( row => row.id === fortress )?.nameStrId ?? null,
			rate = service.taxRate ?? 0;
		return {
			fortress,
			notice: {
				key: "UIIT_MSG_FORT_MANAGER_TAXCHANGE_COMPLETE",
				value: rate,
				localizedArguments: [ name, null ],
				arguments: [ "", String( rate ) ]
			}
		};
	}
	if ( service.action === 2 ) {
		return {
			fortress,
			notice: { key: "UIIT_MSG_FORT_MANAGER_TAXLEVY_COMPLETE", value: 0, arguments: [ service.gold ?? "0" ] }
		};
	}
	return { fortress, notice: null };
}

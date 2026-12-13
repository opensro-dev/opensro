/*
===========================================================================

gm-command.ts - the GM console's 0x75B6 requests and 0xB5B6 replies

The client's ChatInput_HandleGmCommand (509CF0) composes one 0x75B6 frame
per slash line; 751EC0 consumes the 0xB5B6 reply. Only arms whose wire
layout was verified in the client are composed here. Context-dependent
object and waypoint commands need their own reference authority; this
module never sends fabricated IDs. The same published item and monster
rows also feed the console helper's codename lists (runtime/ui/hud/
gm-helper.ts); the decoder there never invents a row the composer cannot
resolve.

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import { viewOf } from "@/engine/foundation/binary/byte-view";
import { JOB_WAR_REF } from "@/engine/foundation/gameplay/jobwar";

const OP_GM_COMMAND = 0x75b6;
const MAX_REFERENCE_ROWS = 65536;
const MAX_GM_NAME_BYTES = 128;
// The port's /SILK name amount (operator tooling, not native): subcommand
// 0xF0, past the native table's last command (0x30).
const GM_GRANT_SILK = 0xf0;
const MAX_SILK_GRANT = 1_000_000;
// The port's /SETSPEED [percent] (GM tooling, not native; the server's
// SRO_GM_SETSPEED): subcommand 0xF1 and a u16 percent of the effective
// speed. A bare /SETSPEED asks for normal speed. The server enforces the
// same range (action/gmspeed.go).
const GM_SET_SPEED = 0xf1;
// The port's /SETBERSERK <character> <level> (GM test tooling, not native; action/hwan.go):
// subcommand 0xF3, a u16-sized ANSI name and a u8 Blue Berserk level 0 to 6 (one digit). The
// server sets the level for the life of the shard process and tells that character.
const GM_SET_BERSERK = 0xf3;
// The port's /SETGAUGE <character> <balls 0-5> (GM test tooling, not native; action/hwan.go):
// subcommand 0xF4, a u16-sized ANSI name and a u8 count of Berserk gauge balls.
const GM_SET_GAUGE = 0xf4;
// The port's moderation commands (not native; the server's
// gmcommand/moderation.go). Each frame is the subcommand and a u16-sized
// ANSI name. /MUTE <character> <minutes> <clause> <reason...> adds a u16
// minutes, a u16-sized clause id and a u16-sized UTF-8 reason;
// /SHADOWMUTE <character> [note...] adds a u16-sized UTF-8 note. The
// original client knows /BLOCKLOGOUT and /ALLOWLOGOUT but sends nothing
// for them (no arm in 509CF0), so the port picks 0xF9 and 0xFA.
// /TRADEBLOCK is /MUTE's twin for the trade sanction (#5746), behind
// the same server switch; 0xF5..0xFE is full, so the pair takes
// 0xEE/0xEF: the port's private band extends down from 0xF0, and no
// client composes a native frame at either byte.
const GM_CHAT_MUTE = 0xf5;
const GM_CHAT_UNMUTE = 0xf6;
const GM_SHADOW_MUTE = 0xf7;
const GM_SHADOW_UNMUTE = 0xf8;
const GM_BLOCK_LOGOUT = 0xf9;
const GM_ALLOW_LOGOUT = 0xfa;
const GM_TRADE_BLOCK = 0xee;
const GM_TRADE_UNBLOCK = 0xef;
const MAX_MUTE_MINUTES = 0xffff;
const MAX_MODERATION_TEXT_BYTES = 1024;
// The port's /NOTICE <text...> (GM tooling, not native; always on, for a
// GM whose staff grant carries the notice box): subcommand 0xFB and a
// u16-sized UTF-8 text the server shows in every player's notice banner.
// The original client has no notice word. The byte bound is the server
// decoder's; the banner's 100-character limit is the server's to answer,
// so the GM reads why a long notice was refused.
const GM_NOTICE = 0xfb;
const MAX_NOTICE_TEXT_BYTES = 400;
// The port's /WEATHER clear|rain|snow [amount] [minutes] (GM tooling, not
// native; behind the server's SRO_GM_WEATHER, for a GM whose staff grant
// carries world control):
// subcommand 0xFC, u8 kind (the 0x3BDE kinds), u8 amount and u16 minutes,
// zero for either meaning the server's default. The bounds are the
// server's (action/weather.go); the reply is the moderation text reply.
const GM_WEATHER = 0xfc;
// The port's /NAMEPLATE ON|OFF (GM tooling, not native; owner 2026-11-28):
// subcommand 0xFD and a u8 switch, 1 on and 0 off, the glow every player
// sees around the GM's own name (staff-nameplate.ts). The reply is the
// moderation text reply.
const GM_NAMEPLATE = 0xfd;
const GM_NAMEPLATE_SWITCH = { ON: 1, OFF: 0 } as const;
// The port's /HONOR eval | <name> [points] (GM tooling for the port-only
// Activity Honor, SRO_ACTIVITY_HONOR): subcommand 0xFE and the u16-sized
// rejoined tail, printable ASCII within the server decoder's bound. The
// server parses the words; the reply is the moderation text reply.
const GM_HONOR = 0xfe;
const MAX_HONOR_TEXT_BYTES = 160;
// The port's /MISSION status | start <id> | complete | fail | progress <n> |
// skipcooldown | reload | cancel <eventInstanceId> (GM tooling for the
// port-only Server Mission Engine, SRO_SERVER_MISSIONS): subcommand 0xED and
// the u16-sized rejoined tail, like /HONOR. The reply is the moderation text
// reply.
const GM_SERVER_MISSION = 0xed;
const MAX_SERVER_MISSION_TEXT_BYTES = 64;
const GM_WEATHER_KINDS = { CLEAR: 1, RAIN: 2, SNOW: 3 } as const;
const GM_WEATHER_MAX_AMOUNT = 255;
const GM_WEATHER_MAX_MINUTES = 120;
// The port's /FORGE <CODENAME> [key=value ...] and /FORGE help <CODENAME>
// (GM tooling, not native; the server's SRO_GM_ITEM_FORGE, off unless a
// shard enables it): subcommand 0xF2 and a u16-sized ANSI string carrying
// the rejoined typed tail. The server derives the legal keys per item
// and validates every one; the composer only bounds the text the way
// the server's decoder does (printable ASCII, at most 1024 bytes).
const GM_FORGE = 0xf2;
const MAX_FORGE_TEXT_BYTES = 1024;
const GM_SPEED_NORMAL_PERCENT = 100;
const GM_SPEED_MIN_PERCENT = 10;
const GM_SPEED_MAX_PERCENT = 1000;
const GM_ZOE = 0x0c;
const GM_MOB_KILL = 0x14;
const GM_INIT_Q = 0x1b;
const GM_RESET_Q = 0x1c;
const GM_COMP_Q = 0x1d;
const GM_REMOVE_Q = 0x1e;
const GM_MOVE_TO_NPC = 0x1f;
const GM_SIEGE_STRUCTURE = 0x20;
const GM_SIEGE_PERIOD = 0x21;
const MAX_OBJECT_ID = 0xffffffff;
const GM_COUNT_MASK = 0xff;

/*
================
siegePeriodAction

Maps the six /SIEGE period tokens (50C1B6..50C38A, matched with CRT_wcsicmp
at 0x009C5F6F) to their 0x21 action byte.
================
*/
function siegePeriodAction( token: string ): number {
	switch ( token.toUpperCase() ) {
		case "STARTWAR":
			return 1;
		case "ENDWAR":
			return 2;
		case "STARTTAX":
			return 3;
		case "ENDTAX":
			return 4;
		case "STARTREQ":
			return 5;
		case "ENDREQ":
			return 6;
		default:
			return 0;
	}
}

/*
================
codenameOrder

The helper lists codenames in their plain ASCII order. localeCompare would
change the order with the browser's language, and the native catalogues are
not localised.
================
*/
function codenameOrder( a: { readonly codename: string; }, b: { readonly codename: string; } ): number {
	return a.codename < b.codename ? -1 : a.codename > b.codename ? 1 : 0;
}

/*
================
GmReply
================
*/
export interface GmReply {
	readonly text?: string;
	readonly key?: string;
	readonly console: boolean;
	// The server accepted a port /WEATHER (event-environment.ts
	// releaseDebugWeather).
	readonly weatherSet?: true;
}

/*
================
GmMonsterReference

A monster row the GM typed by codename, with its static type byte (client
record +0xA0).
================
*/
export interface GmMonsterReference {
	readonly refObjId: number;
	readonly monsterType: number;
}

/*
================
GmRequestContext

The worker owns the reference catalog and current selection. The composer
uses those authorities rather than inventing a target when none is selected.
================
*/
export interface GmRequestContext {
	readonly monster?: ( codename: string ) => GmMonsterReference | undefined;
	readonly targetGid?: number;
}

/*
================
GmMonsterRow

One /LOADMONSTER catalogue row: the codename the GM types, the title the
helper lists, and the level it sorts beside.
================
*/
export interface GmMonsterRow extends GmMonsterReference {
	readonly codename: string;
	readonly name: string;
	readonly level: number;
}

/*
================
GmItemReference
================
*/
export interface GmItemReference {
	readonly refObjId: number;
	readonly codename: string;
	// The English title from textdataname.txt. The server publishes it beside
	// the codename so the GM console can list what each row is.
	readonly name: string;
	readonly typeFlags: number;
	readonly maxStack: number;
}

/*
================
GmCatalogItem
================
*/
export interface GmCatalogItem {
	readonly codename: string;
	readonly name: string;
	// The composer's stackable mask decides the helper's default amount.
	readonly typeFlags: number;
}

/*
================
GmCatalogMonster
================
*/
export interface GmCatalogMonster {
	readonly codename: string;
	readonly name: string;
	// characterdata column 15: 0 normal, 3 unique. The Uniques tab filters it.
	readonly monsterType: number;
}

/*
================
GmCatalog

The compact codename catalogues the GM console helper lists. They are
derived from the public reference file the login already carries, and the
world journal forwards them once so presentation does not duplicate the
full tables.
================
*/
export interface GmCatalog {
	readonly items: readonly GmCatalogItem[];
	readonly monsters: readonly GmCatalogMonster[];
}

/*
================
gmItemReferenceRows

The /MAKEITEM catalog, validated at the worker and presentation boundaries.
Rows are sorted by codename so the helper's list order is stable.
================
*/
export function gmItemReferenceRows( value: unknown ): readonly GmItemReference[] {
	const rows = (value as { itemCommandReferences?: unknown; })?.itemCommandReferences ?? [];
	if ( !Array.isArray( rows ) || rows.length > MAX_REFERENCE_ROWS ) throw Error( "Invalid GM item catalog" );
	const result: GmItemReference[] = [], seen = new Set<string>();
	for ( const row of rows ) {
		const r = row as Partial<GmItemReference>;
		if (
			!r || typeof r.codename !== "string" || !r.codename.startsWith( "ITEM_" ) || r.codename.length > 256 ||
			!Number.isInteger( r.refObjId ) || r.refObjId! <= 0 || r.refObjId! > 0xffffffff ||
			!Number.isInteger( r.typeFlags ) || r.typeFlags! < 0 || r.typeFlags! > 65535 ||
			!Number.isInteger( r.maxStack ) || r.maxStack! < 1 || r.maxStack! > 65535 ||
			(r.name !== undefined && typeof r.name !== "string") ||
			seen.has( r.codename )
		) throw Error( "Invalid GM item reference" );
		const name = typeof r.name === "string" && r.name.length <= 256 ? r.name : r.codename;
		seen.add( r.codename );
		result.push( {
			refObjId: r.refObjId!,
			codename: r.codename,
			name: name || r.codename,
			typeFlags: r.typeFlags!,
			maxStack: r.maxStack!
		} );
	}
	return result.sort( codenameOrder );
}

/*
================
gmItemReferences

The /MAKEITEM catalog keyed by codename, as the composer reads it.
================
*/
export function gmItemReferences( value: unknown ): Map<string, GmItemReference> {
	return new Map( gmItemReferenceRows( value ).map( row => [ row.codename, row ] ) );
}

/*
================
gmMonsterReferences

The /LOADMONSTER catalogue: every published monster row, validated and
sorted by codename. A row without a codename cannot be typed, so it is
not a helper row.
================
*/
export function gmMonsterReferences( value: unknown ): readonly GmMonsterRow[] {
	const rows = (value as { refObjSnapshot?: unknown; })?.refObjSnapshot ?? [];
	if ( !Array.isArray( rows ) || rows.length > MAX_REFERENCE_ROWS ) throw Error( "Invalid GM monster catalog" );
	const result: GmMonsterRow[] = [], seen = new Set<string>();
	for ( const row of rows ) {
		const r = row as {
			refObjId?: unknown;
			codename?: unknown;
			kind?: unknown;
			name?: unknown;
			level?: unknown;
			monsterType?: unknown;
		};
		if ( !r || r.kind !== "monster" || typeof r.codename !== "string" || !r.codename ) continue;
		if (
			!Number.isInteger( r.refObjId ) || (r.refObjId as number) <= 0 ||
			(r.refObjId as number) > 0xffffffff || r.codename.length > 256 ||
			(r.name !== undefined && typeof r.name !== "string") ||
			(r.level !== undefined &&
				(!Number.isInteger( r.level ) || (r.level as number) < 0 || (r.level as number) > 255)) ||
			(r.monsterType !== undefined &&
				(!Number.isInteger( r.monsterType ) || (r.monsterType as number) < 0 ||
					(r.monsterType as number) > 255)) ||
			seen.has( r.codename )
		) throw Error( "Invalid GM monster reference" );
		const name = typeof r.name === "string" && r.name.length <= 256 ? r.name : r.codename;
		seen.add( r.codename );
		result.push( {
			refObjId: r.refObjId as number,
			codename: r.codename,
			name: name || r.codename,
			level: typeof r.level === "number" ? r.level : 0,
			monsterType: typeof r.monsterType === "number" ? r.monsterType : 0
		} );
	}
	return result.sort( codenameOrder );
}

/*
================
gmCatalog

Both helper catalogues from one bootstrap blob. The item rows live in
itemCommandReferences; the monsters are the published refObjSnapshot rows
the /LOADMONSTER composer already resolves.
================
*/
export function gmCatalog( value: unknown ): GmCatalog {
	return {
		items: gmItemReferenceRows( value ).map( row => ({
			codename: row.codename,
			name: row.name,
			typeFlags: row.typeFlags
		}) ),
		monsters: gmMonsterReferences( value ).map( row => ({
			codename: row.codename,
			name: row.name,
			monsterType: row.monsterType
		}) )
	};
}

/*
================
gmReply

B5B6 / 751EC0. The failure byte is passed to category 0 of 689420, not to
a GM-specific error table. Keep unmatched failures visible in the private console.
================
*/
export function gmReply( p: Uint8Array ): GmReply | null {
	if ( !p.length ) throw Error( "Truncated GM reply" );
	const result = p[0];
	if ( result !== 1 && result !== 2 ) return null;
	if ( p.length < 2 ) throw Error( "Truncated GM reply command" );
	const code = p[1]!;
	const string = ( failure = false ) => {
		if ( p.length < 4 ) throw Error( "Truncated GM reply string" );
		const size = viewOf( p ).getUint16( 2, true );
		if ( p.length !== 4 + size + Number( failure ) ) throw Error( "Invalid GM reply string length" );
		return new TextDecoder( "utf-8", { fatal: true } ).decode( p.subarray( 4, 4 + size ) );
	};
	if ( code === 0x19 || code === 0x1a ) {
		const value = string( result === 2 );
		const marked = (result === 1 && code === 0x1a) || (result === 2 && code === 0x19);
		return { console: true, text: (result === 1 ? "-> " : "Failed. -> ") + (marked ? "*" : "") + value };
	}
	if ( result === 1 && code === 1 ) return { console: false, text: string() };
	if ( code === GM_GRANT_SILK ) {
		// The port's /SILK answer: the recipient's new balance, or a refusal.
		if ( result === 2 ) {
			if ( p.length !== 2 ) throw Error( "Trailing GM silk refusal bytes" );
			return { console: true, text: "Failed. -> silk grant refused" };
		}
		if ( p.length !== 6 ) throw Error( "Invalid GM silk reply" );
		const balance = viewOf( p ).getUint32( 2, true );
		return { console: true, text: "-> silk granted, balance " + balance };
	}
	if ( code === GM_SET_GAUGE ) {
		// The port's /SETGAUGE answer: the balls now in the gauge, or a refusal.
		if ( result === 2 ) {
			if ( p.length !== 2 ) throw Error( "Trailing GM gauge refusal bytes" );
			return { console: true, text: "Failed. -> gauge change refused" };
		}
		if ( p.length !== 3 ) throw Error( "Invalid GM gauge reply" );
		return { console: true, text: "-> berserk gauge set to " + p[2] };
	}
	if ( code === GM_SET_BERSERK ) {
		// The port's /SETBERSERK answer: the level now in force, or a refusal.
		if ( result === 2 ) {
			if ( p.length !== 2 ) throw Error( "Trailing GM berserk refusal bytes" );
			return { console: true, text: "Failed. -> berserk level change refused" };
		}
		if ( p.length !== 3 ) throw Error( "Invalid GM berserk reply" );
		return { console: true, text: "-> berserk level set to " + p[2] };
	}
	if ( code === GM_SET_SPEED ) {
		// The port's /SETSPEED answer: the percent now in force, or a refusal.
		if ( result === 2 ) {
			if ( p.length !== 2 ) throw Error( "Trailing GM speed refusal bytes" );
			return { console: true, text: "Failed. -> speed change refused" };
		}
		if ( p.length !== 4 ) throw Error( "Invalid GM speed reply" );
		const percent = viewOf( p ).getUint16( 2, true );
		return { console: true, text: "-> speed set to " + percent + "%" };
	}
	if (
		(code >= GM_CHAT_MUTE && code <= GM_ALLOW_LOGOUT) || code === GM_NOTICE || code === GM_WEATHER ||
		code === GM_NAMEPLATE || code === GM_HONOR || code === GM_TRADE_BLOCK || code === GM_TRADE_UNBLOCK ||
		code === GM_SERVER_MISSION
	) {
		// The port's moderation, notice, weather, nameplate, honor and mission
		// answers carry the server's text on both results (gmcommand/moderation.go,
		// notice.go, admin.go, nameplate.go, honor.go, mission.go), so the GM
		// always reads why.
		const text = (result === 1 ? "-> " : "Failed. -> ") + string();
		return code === GM_WEATHER && result === 1 ?
			{ console: true, text, weatherSet: true } :
			{ console: true, text };
	}
	if ( code === GM_FORGE ) {
		// The port's /FORGE answer: one guide line per ack (the forged
		// item's line, or one line per key for /forge help), or a refusal.
		if ( result === 2 ) {
			if ( p.length !== 2 ) throw Error( "Trailing GM forge refusal bytes" );
			return { console: true, text: "Failed. -> forge refused" };
		}
		return { console: true, text: "-> " + string() };
	}
	if ( result === 1 && code === 4 ) {
		if ( p.length !== 14 ) throw Error( "Invalid GM world status" );
		const v = viewOf( p );
		return {
			console: false,
			text: `Player:${v.getInt32( 2, true )}, NPC_Mob:${v.getInt32( 6, true )}, DroppedItem:${
				v.getInt32( 10, true )
			}`
		};
	}
	if ( p.length !== 2 ) throw Error( "Trailing GM reply bytes" );
	if ( code === 0x20 || (result === 1 && code === 0x21) ) {
		return { console: false, text: "SiegeManager MSG Result - " + (result === 1 ? "Ok." : "Fail.") };
	}
	if ( result === 2 ) {
		const key = ({
			3: "UIIT_STT_ERR_COMMON_INVALID_TARGET",
			4: "UIIT_STT_ERR_COMMON_TOO_FAR",
			5: "UIIT_STT_ERR_COMMON_INVALID_OPERATION"
		} as Record<number, string>)[code];
		if ( key ) return { console: false, key };
		return { console: true, text: "GM command refused (code " + code + ")." };
	}
	return null;
}

/*
================
sizedNameFrame

One subcommand byte, then the u16 length and bytes of the typed name
(4FD5B0). An empty, oversized or NUL-bearing name is a malformed line, not a
frame.
================
*/
function sizedNameFrame( subcommand: number, text: string ): WireFrame {
	const bytes = new TextEncoder().encode( text );
	if ( !bytes.length || bytes.length >= MAX_GM_NAME_BYTES || text.includes( "\0" ) ) {
		throw Error( "Invalid GM name" );
	}
	const payload = new Uint8Array( 3 + bytes.length );
	payload[0] = subcommand;
	new DataView( payload.buffer ).setUint16( 1, bytes.length, true );
	payload.set( bytes, 3 );
	return { opcode: OP_GM_COMMAND, payload };
}

/*
================
sizedText

The u16 length and UTF-8 bytes of a moderation clause, reason or note.
================
*/
function sizedText( text: string ): Uint8Array {
	const bytes = new TextEncoder().encode( text );
	const out = new Uint8Array( 2 + bytes.length );
	new DataView( out.buffer ).setUint16( 0, bytes.length, true );
	out.set( bytes, 2 );
	return out;
}

/*
================
moderationFrame

The port's moderation commands, typed in any case. undefined when the
line is not one of them; null when it is but its arguments are wrong, so
nothing is sent. The server applies the mute book's own rules (duration,
clause, reason length) and answers with the reason it refused.
================
*/
function moderationFrame( tokens: string[] ): WireFrame | null | undefined {
	const word = tokens[0]?.toUpperCase() ?? "";
	const subcommand = ({
		"/MUTE": GM_CHAT_MUTE,
		"/UNMUTE": GM_CHAT_UNMUTE,
		"/SHADOWMUTE": GM_SHADOW_MUTE,
		"/UNSHADOWMUTE": GM_SHADOW_UNMUTE,
		"/BLOCKLOGOUT": GM_BLOCK_LOGOUT,
		"/ALLOWLOGOUT": GM_ALLOW_LOGOUT,
		"/TRADEBLOCK": GM_TRADE_BLOCK,
		"/UNTRADEBLOCK": GM_TRADE_UNBLOCK
	} as Record<string, number>)[word];
	if ( subcommand === undefined ) return undefined;
	const target = tokens[1] ?? "";
	if ( !target ) return null;
	if ( subcommand === GM_CHAT_MUTE || subcommand === GM_TRADE_BLOCK ) {
		if ( tokens.length < 5 || !/^[0-9]+$/.test( tokens[2]! ) ) return null;
		const minutes = Number( tokens[2] );
		if ( minutes < 1 || minutes > MAX_MUTE_MINUTES ) return null;
		const clause = sizedText( tokens[3]! ), reason = sizedText( tokens.slice( 4 ).join( " " ) );
		if ( reason.length - 2 > MAX_MODERATION_TEXT_BYTES || clause.length - 2 >= MAX_GM_NAME_BYTES ) return null;
		const name = sizedNameFrame( subcommand, target ).payload;
		const payload = new Uint8Array( name.length + 2 + clause.length + reason.length );
		payload.set( name );
		new DataView( payload.buffer ).setUint16( name.length, minutes, true );
		payload.set( clause, name.length + 2 );
		payload.set( reason, name.length + 2 + clause.length );
		return { opcode: OP_GM_COMMAND, payload };
	}
	if ( subcommand === GM_SHADOW_MUTE ) {
		const note = sizedText( tokens.slice( 2 ).join( " " ) );
		if ( note.length - 2 > MAX_MODERATION_TEXT_BYTES ) return null;
		const name = sizedNameFrame( subcommand, target ).payload;
		const payload = new Uint8Array( name.length + note.length );
		payload.set( name );
		payload.set( note, name.length );
		return { opcode: OP_GM_COMMAND, payload };
	}
	return tokens.length === 2 ? sizedNameFrame( subcommand, target ) : null;
}

// The port's /HWANARENA <ch|eu> (GM test tooling, not native): the same warp /warp sends (GM
// subcommand 16) to where the Army / Military Test trial's player lands, so a GM can check that the new
// arena is reachable and walkable. The points mirror the server's arena table (quest/hwan_arena.go, the
// trials' entry); the server still validates the destination against the terrain and the GM privilege.
const HWAN_ARENA_WARPS = {
	ch: [ 22966, 1043, 52, 1087 ],
	eu: [ 22454, 1195, 91, 653 ]
} as const;

/*
================
warpFrame

The coordinate warp /warp sends: u8 16, u16 region, float32 XYZ, u16 heading; null for a
value the wire cannot carry.
================
*/
function warpFrame( region: number, x: number, y: number, z: number, heading: number ): WireFrame | null {
	if (
		!Number.isInteger( region ) || region <= 0 || region > 65535 ||
		![ x, y, z ].every( v => Number.isFinite( v ) && Number.isFinite( Math.fround( v ) ) ) ||
		!Number.isInteger( heading ) || heading < 0 || heading > 65535
	) return null;
	const payload = new Uint8Array( 17 ), v = new DataView( payload.buffer );
	payload[0] = 16;
	v.setUint16( 1, region, true );
	v.setFloat32( 3, x, true );
	v.setFloat32( 7, y, true );
	v.setFloat32( 11, z, true );
	v.setUint16( 15, heading, true );
	return { opcode: OP_GM_COMMAND, payload };
}

// Job war (port-only, not native): the GM console rides /LOADMONSTER of the
// Behemoth's reference, the operation in the type byte and its value in the
// count byte (the server's jobwar_gm.go owns the table).
const JOB_WAR_MAX_VALUE = 255;
const JOB_WAR_OPS = {
	start: 1,
	here: 2,
	stop: 3,
	heal: 4,
	"aoe on": 5,
	"aoe off": 6,
	status: 7,
	mark: 8,
	reload: 9,
	"record on": 10,
	"record off": 11,
	ferry: 12,
	"immune on": 13,
	"immune off": 14,
	who: 15,
	settle: 16,
	animal: 17,
	restart: 18,
	debug: 19
} as const;
// The tuning operations carry their value in the count byte.
const JOB_WAR_TUNING = {
	damage: 20,
	heaps: 21,
	qty: 22,
	cooldown: 23,
	radius: 24,
	contribution: 25
} as const;

/*
================
jobWarFrame

/JOBWAR start [route], here, stop, restart, debug, heal, aoe on|off, status, mark, reload,
record on|off, ferry, immune on|off, who, settle, animal <0-4> (the next
caravans' animal: 1 Behemoth, 2 Dark Lizard, 3 White Elephant,
4 Rhinoceros, 0 drawn), or
/JOBWAR tune damage|heaps|qty|cooldown|radius|contribution <0-255>.
Anything else, or a value past a byte, is refused (null).
================
*/
function jobWarFrame( tokens: readonly string[] ): WireFrame | null {
	const rest = tokens.slice( 1 ).join( " " ).toLowerCase();
	let op: number | undefined, value = 0;
	const tuning = /^tune ([a-z]+) ([0-9]{1,3})$/.exec( rest ), start = /^start(?: ([0-9]{1,3}))?$/.exec( rest );
	const animal = /^animal ([0-9]{1,3})$/.exec( rest );
	if ( animal ) {
		op = JOB_WAR_OPS.animal;
		value = Number( animal[1] );
	} else if ( tuning ) {
		op = (JOB_WAR_TUNING as Readonly<Record<string, number>>)[tuning[1]!];
		value = Number( tuning[2] );
	} else if ( start ) {
		op = JOB_WAR_OPS.start;
		value = Number( start[1] ?? 0 );
	} else {
		op = (JOB_WAR_OPS as Readonly<Record<string, number>>)[rest];
	}
	if ( op === undefined || value > JOB_WAR_MAX_VALUE ) return null;
	const payload = Uint8Array.of( 6, 0, 0, 0, 0, value, op );
	new DataView( payload.buffer ).setUint32( 1, JOB_WAR_REF, true );
	return { opcode: OP_GM_COMMAND, payload };
}

/*
================
gmRequest

The verified name and scalar arms of 509CF0. monster resolves a typed
codename the way the native client reads its own character data.
================
*/
export function gmRequest(
	line: string,
	items: ReadonlyMap<string, GmItemReference> = new Map(),
	heading = 0,
	context: GmRequestContext = {}
): WireFrame | null {
	const tokens = line.trim().split( /\s+/ ), name = tokens[0], arg = tokens[1] ?? "";
	const targetGid = context.targetGid ?? 0;
	// Retail 50B303: WP sends u8 16, u16 region, float32 XYZ, u16 heading.
	// Coordinate convenience uses that authority instead of 50BEE0's local warp.
	if ( name === "/warp" ) {
		if ( tokens.length !== 5 ) return null;
		const [region, x, y, z] = tokens.slice( 1 ).map( Number );
		return warpFrame( region!, x!, y!, z!, heading );
	}
	// Any case: the command is port-only. /HWANARENA ch (Army Test) or eu (Military Test).
	if ( name?.toUpperCase() === "/HWANARENA" ) {
		const point = tokens.length === 2 ?
			(HWAN_ARENA_WARPS as Readonly<Record<string, readonly [number, number, number, number]>>)[
				tokens[1]!.toLowerCase()
			] :
			undefined;
		return point ? warpFrame( point[0], point[1], point[2], point[3], heading ) : null;
	}
	// Job war: rides /LOADMONSTER of the Behemoth's reference.
	if ( name?.toUpperCase() === "/JOBWAR" || name?.toUpperCase() === "/CARAVAN" ) return jobWarFrame( tokens );
	// Port-only: dedicated dummy references exist only with SRO_GM_TRAINING_DUMMY on.
	if ( name?.toUpperCase() === "/TRAININGDUMMY" && tokens.length <= 2 ) {
		const level = tokens.length === 1 ? 1 : /^\d+$/.test( arg ?? "" ) ? Number( arg ) : 0;
		if ( !Number.isInteger( level ) || level < 1 || level > 140 ) return null;
		const ref = context.monster?.( `MOB_GM_TRAINING_DUMMY_${String( level ).padStart( 3, "0" )}` );
		if ( !ref ) return null;
		const payload = Uint8Array.of( 6, 0, 0, 0, 0, 1, 0 );
		new DataView( payload.buffer ).setUint32( 1, ref.refObjId, true );
		return { opcode: OP_GM_COMMAND, payload };
	}
	// ChatInput_HandleGmCommand matches with CRT_wcsicmp (0x50A77A).
	if ( name?.toUpperCase() === "/MAKEITEM" && tokens.length === 3 ) {
		const ref = items.get( arg );
		if ( !ref ) return null;
		// 50A838 reads the parsed integer's low byte BEFORE clamping.
		const amount = (Number.parseInt( tokens[2]!, 10 ) || 0) & 255, stackable = (ref.typeFlags & 0x60) === 0x60;
		const parameter = stackable ? Math.min( ref.maxStack, Math.max( 1, amount ) ) & 255 : Math.min( 12, amount );
		const payload = Uint8Array.of( 7, 0, 0, 0, 0, parameter );
		new DataView( payload.buffer ).setUint32( 1, ref.refObjId, true );
		return { opcode: OP_GM_COMMAND, payload };
	}
	// 50A3D3 /LOADMONSTER codename count [CHAMP|GIANT|NORMAL]: subcmd 6, u32 ref,
	// u8 count (low byte, 1..255), u8 type. Without a type token 50A4A6 sends the
	// record's +0xA0 byte; an unrecognized token leaves 0 (50A49F).
	// ChatInput_HandleGmCommand matches with CRT_wcsicmp (0x50A3D5).
	if ( name?.toUpperCase() === "/LOADMONSTER" && (tokens.length === 3 || tokens.length === 4) ) {
		const ref = context.monster?.( arg );
		if ( !ref ) return null;
		const parsed = (Number.parseInt( tokens[2]!, 10 ) || 0) & 255, count = parsed <= 1 ? 1 : parsed;
		const word = tokens[3]?.toUpperCase();
		const type = tokens.length === 3 ?
			ref.monsterType & 255 :
			word === "NORMAL" ?
			0 :
			word === "GIANT" ?
			4 :
			word === "CHAMP" ?
			1 :
			0;
		const payload = Uint8Array.of( 6, 0, 0, 0, 0, count, type );
		new DataView( payload.buffer ).setUint32( 1, ref.refObjId, true );
		return { opcode: OP_GM_COMMAND, payload };
	}
	// 50A5A8..50A6DF /ZOE codename count: subcmd 12, u32 ref, u8 count (the
	// parsed low byte; 0 and 1 become 1 and 255 stays 255, 50A6AB..50A6CD).
	// The server loads the monsters and kills them for rewards.
	if ( name?.toUpperCase() === "/ZOE" && tokens.length === 3 ) {
		const ref = context.monster?.( arg );
		if ( !ref ) return null;
		const parsed = (Number.parseInt( tokens[2]!, 10 ) || 0) & GM_COUNT_MASK, count = parsed <= 1 ? 1 : parsed;
		const payload = Uint8Array.of( GM_ZOE, 0, 0, 0, 0, count );
		new DataView( payload.buffer ).setUint32( 1, ref.refObjId, true );
		return { opcode: OP_GM_COMMAND, payload };
	}
	// 50B645..50B77E /MOBKILL 0|1: subcmd 20, u32 selected object, u16 mode.
	// The native arm sends nothing without a selected target; the worker
	// supplies the target the player clicked.
	if ( name?.toUpperCase() === "/MOBKILL" && tokens.length === 2 && /^[01]$/.test( arg ) ) {
		if ( !Number.isInteger( targetGid ) || targetGid <= 0 || targetGid > MAX_OBJECT_ID ) return null;
		const payload = new Uint8Array( 7 ), view = new DataView( payload.buffer );
		payload[0] = GM_MOB_KILL;
		view.setUint32( 1, targetGid, true );
		view.setUint16( 5, Number( arg ), true );
		return { opcode: OP_GM_COMMAND, payload };
	}
	// Any case: the command is port-only, and players type it as /setspeed.
	if ( name?.toUpperCase() === "/SETSPEED" ) {
		if ( tokens.length > 2 || (tokens.length === 2 && !/^[0-9]+$/.test( tokens[1]! )) ) return null;
		const percent = tokens.length === 2 ? Number( tokens[1] ) : GM_SPEED_NORMAL_PERCENT;
		if ( percent < GM_SPEED_MIN_PERCENT || percent > GM_SPEED_MAX_PERCENT ) return null;
		const payload = Uint8Array.of( GM_SET_SPEED, 0, 0 );
		new DataView( payload.buffer ).setUint16( 1, percent, true );
		return { opcode: OP_GM_COMMAND, payload };
	}
	// Any case: the command is port-only. /SETGAUGE <character> <balls 0-5>.
	if ( name?.toUpperCase() === "/SETGAUGE" ) {
		if ( tokens.length !== 3 || !/^[0-5]$/.test( tokens[2]! ) ) return null;
		const bytes = new TextEncoder().encode( tokens[1]! );
		if ( !bytes.length || bytes.length >= MAX_GM_NAME_BYTES ) throw Error( "Invalid GM name" );
		const payload = new Uint8Array( 3 + bytes.length + 1 );
		payload[0] = GM_SET_GAUGE;
		new DataView( payload.buffer ).setUint16( 1, bytes.length, true );
		payload.set( bytes, 3 );
		payload[3 + bytes.length] = Number( tokens[2] );
		return { opcode: OP_GM_COMMAND, payload };
	}
	// Any case: the command is port-only. /SETBERSERK <character> <level 0-6>.
	if ( name?.toUpperCase() === "/SETBERSERK" ) {
		if ( tokens.length !== 3 || !/^[0-6]$/.test( tokens[2]! ) ) return null;
		const bytes = new TextEncoder().encode( tokens[1]! );
		if ( !bytes.length || bytes.length >= MAX_GM_NAME_BYTES ) throw Error( "Invalid GM name" );
		const payload = new Uint8Array( 3 + bytes.length + 1 );
		payload[0] = GM_SET_BERSERK;
		new DataView( payload.buffer ).setUint16( 1, bytes.length, true );
		payload.set( bytes, 3 );
		payload[3 + bytes.length] = Number( tokens[2] );
		return { opcode: OP_GM_COMMAND, payload };
	}
	// Any case: the moderation commands are port-only.
	const moderation = moderationFrame( tokens );
	if ( moderation !== undefined ) return moderation;
	// Any case: the command is port-only. The words are rejoined with one
	// space, as the moderation reasons are. A bare /NOTICE still sends its
	// empty text, so the GM reads the server's "type the notice text".
	// Any case: the command is port-only. Only ON or OFF leaves.
	if ( name?.toUpperCase() === "/NAMEPLATE" ) {
		const on = (GM_NAMEPLATE_SWITCH as Readonly<Record<string, number>>)[arg.toUpperCase()];
		if ( on === undefined || tokens.length !== 2 ) return null;
		return { opcode: OP_GM_COMMAND, payload: Uint8Array.of( GM_NAMEPLATE, on ) };
	}
	// Any case: the command is port-only. The words are rejoined with one
	// space; a tail outside the decoder's bounds never leaves.
	if ( name?.toUpperCase() === "/HONOR" ) {
		const tail = tokens.slice( 1 ).join( " " );
		if ( !tail || !/^[ -~]+$/.test( tail ) ) return null;
		const text = sizedText( tail );
		if ( text.length - 2 > MAX_HONOR_TEXT_BYTES ) return null;
		const payload = new Uint8Array( 1 + text.length );
		payload[0] = GM_HONOR;
		payload.set( text, 1 );
		return { opcode: OP_GM_COMMAND, payload };
	}
	// Any case, like /HONOR; a bare /MISSION asks for the status.
	if ( name?.toUpperCase() === "/MISSION" ) {
		const tail = tokens.slice( 1 ).join( " " ) || "status";
		if ( !/^[ -~]+$/.test( tail ) ) return null;
		const text = sizedText( tail );
		if ( text.length - 2 > MAX_SERVER_MISSION_TEXT_BYTES ) return null;
		const payload = new Uint8Array( 1 + text.length );
		payload[0] = GM_SERVER_MISSION;
		payload.set( text, 1 );
		return { opcode: OP_GM_COMMAND, payload };
	}
	if ( name?.toUpperCase() === "/NOTICE" ) {
		const text = sizedText( tokens.slice( 1 ).join( " " ) );
		if ( text.length - 2 > MAX_NOTICE_TEXT_BYTES ) return null;
		const payload = new Uint8Array( 1 + text.length );
		payload[0] = GM_NOTICE;
		payload.set( text, 1 );
		return { opcode: OP_GM_COMMAND, payload };
	}
	// Any case: the command is port-only. A missing amount or minutes is
	// zero, the server's default; a number outside the bounds never leaves.
	if ( name?.toUpperCase() === "/WEATHER" ) {
		const kind = (GM_WEATHER_KINDS as Readonly<Record<string, number>>)[arg.toUpperCase()];
		if ( kind === undefined || tokens.length > 4 ) return null;
		const numbers = tokens.slice( 2 ).map( token => /^[0-9]+$/.test( token ) ? Number( token ) : -1 );
		const amount = numbers[0] ?? 0, minutes = numbers[1] ?? 0;
		if ( amount < 0 || amount > GM_WEATHER_MAX_AMOUNT || minutes < 0 || minutes > GM_WEATHER_MAX_MINUTES ) {
			return null;
		}
		const payload = Uint8Array.of( GM_WEATHER, kind, amount, 0, 0 );
		new DataView( payload.buffer ).setUint16( 3, minutes, true );
		return { opcode: OP_GM_COMMAND, payload };
	}
	// Any case: the command is port-only, and players type it as /forge.
	// The tail is rejoined exactly as typed; the server re-derives and
	// validates every key, so a malformed tail is its refusal, while a
	// text outside the decoder's bounds never leaves the client.
	if ( name?.toUpperCase() === "/FORGE" ) {
		if ( tokens.length < 2 ) return null;
		const text = tokens.slice( 1 ).join( " " );
		const bytes = new TextEncoder().encode( text );
		if ( !bytes.length || bytes.length > MAX_FORGE_TEXT_BYTES || !/^[\x20-\x7e]+$/.test( text ) ) return null;
		const payload = new Uint8Array( 3 + bytes.length );
		payload[0] = GM_FORGE;
		new DataView( payload.buffer ).setUint16( 1, bytes.length, true );
		payload.set( bytes, 3 );
		return { opcode: OP_GM_COMMAND, payload };
	}
	if ( name === "/SILK" ) {
		if ( tokens.length !== 3 || !/^[0-9]+$/.test( tokens[2]! ) ) return null;
		const amount = Number( tokens[2] ), bytes = new TextEncoder().encode( arg );
		if ( amount < 1 || amount > MAX_SILK_GRANT ) return null;
		if ( !bytes.length || bytes.length >= MAX_GM_NAME_BYTES || arg.includes( "\0" ) ) {
			throw Error( "Invalid GM name" );
		}
		const payload = new Uint8Array( 3 + bytes.length + 4 ), view = new DataView( payload.buffer );
		payload[0] = GM_GRANT_SILK;
		view.setUint16( 1, bytes.length, true );
		payload.set( bytes, 3 );
		view.setUint32( 3 + bytes.length, amount, true );
		return { opcode: OP_GM_COMMAND, payload };
	}
	// 50C982..50CBE6 /movetonpc, /INITQ, /COMPQ, /REMOVEQ name: the
	// discriminator byte, then 4FD5B0's u16 length and ANSI codename.
	// /RESETQ is the lone token.
	const questTool = ({
		"/INITQ": GM_INIT_Q,
		"/COMPQ": GM_COMP_Q,
		"/REMOVEQ": GM_REMOVE_Q,
		"/MOVETONPC": GM_MOVE_TO_NPC
	} as Record<string, number>)[
		name?.toUpperCase() ?? ""
	];
	if ( questTool !== undefined ) return tokens.length === 2 ? sizedNameFrame( questTool, arg ) : null;
	if ( name?.toUpperCase() === "/RESETQ" ) {
		return tokens.length === 1 ? { opcode: OP_GM_COMMAND, payload: Uint8Array.of( GM_RESET_Q ) } : null;
	}
	const named = ({
		"/FINDUSER": 1,
		"/TOTOWN": 3,
		"/MOVETOUSER": 8,
		"/BAN": 13,
		"/RECALLUSER": 17,
		"/RECALLGUILD": 18,
		"/LIENAME": 25,
		"/REALNAME": 26
	} as Record<string, number>)[name ?? ""];
	if ( named !== undefined ) return tokens.length === 2 ? sizedNameFrame( named, arg ) : null;
	const simple = ({ "/GOTOWN": 2, "/WORLDSTATUS": 4, "/INVISIBLE": 14, "/INVINCIBLE": 15 } as Record<
		string,
		number
	>)[name ?? ""];
	if ( simple !== undefined ) {
		if ( simple >= 14 && tokens.length !== 1 ) return null;
		return { opcode: OP_GM_COMMAND, payload: Uint8Array.of( simple ) };
	}
	if ( name === "/SETTIME" && tokens.length === 2 ) {
		const hour = Number.parseInt( arg, 10 ) || 0;
		return { opcode: OP_GM_COMMAND, payload: Uint8Array.of( 10, hour < 0 || hour >= 24 ? 0 : hour ) };
	}
	if ( name?.toUpperCase() === "/FLAGWORLD" && tokens.length === 2 ) {
		return { opcode: OP_GM_COMMAND, payload: Uint8Array.of( 0x30, Number.parseInt( arg, 10 ) || 0 ) };
	}
	if ( name?.toUpperCase() === "/INSTANCE" && tokens.length === 3 ) {
		const payload = new Uint8Array( 5 ), view = new DataView( payload.buffer );
		payload[0] = 19;
		view.setUint16( 1, Number.parseInt( arg, 10 ) || 0, true );
		view.setUint16( 3, Number.parseInt( tokens[2]!, 10 ) || 0, true );
		return { opcode: OP_GM_COMMAND, payload };
	}
	// 50C1B6..50C66B: /SIEGE period transitions (0x21) and structure actions (0x20),
	// matched case-insensitively with CRT_wcsicmp (0x009C5F6F).
	if ( name?.toUpperCase() === "/SIEGE" && tokens.length >= 2 ) {
		const periodAction = siegePeriodAction( arg );
		if ( periodAction !== 0 ) {
			return tokens.length === 2 ?
				{ opcode: OP_GM_COMMAND, payload: Uint8Array.of( GM_SIEGE_PERIOD, periodAction ) } :
				null;
		}
		const siegeSub = arg.toUpperCase();
		if ( (siegeSub === "STRUCT_BUILD" || siegeSub === "STRUCT_REPAIR") && tokens.length === 3 ) {
			const payload = new Uint8Array( 10 ), view = new DataView( payload.buffer );
			payload[0] = GM_SIEGE_STRUCTURE;
			payload[1] = siegeSub === "STRUCT_BUILD" ? 0x0a : 0x0c;
			view.setUint32( 2, 1, true );
			view.setUint32( 6, Number.parseInt( tokens[2]!, 10 ) || 0, true );
			return { opcode: OP_GM_COMMAND, payload };
		}
		if ( (siegeSub === "STRUCT_UPGRADE" || siegeSub === "GATE") && tokens.length === 4 ) {
			const action = siegeSub === "STRUCT_UPGRADE" ? 0x0b : 0x15;
			let param = (Number.parseInt( tokens[3]!, 10 ) || 0) & GM_COUNT_MASK;
			if ( action === 0x15 && param !== 0 ) param = 2;
			const payload = new Uint8Array( 11 ), view = new DataView( payload.buffer );
			payload[0] = GM_SIEGE_STRUCTURE;
			payload[1] = action;
			view.setUint32( 2, 1, true );
			view.setUint32( 6, Number.parseInt( tokens[2]!, 10 ) || 0, true );
			payload[10] = param;
			return { opcode: OP_GM_COMMAND, payload };
		}
		return null;
	}
	return null;
}

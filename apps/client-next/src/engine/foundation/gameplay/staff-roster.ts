/*
===========================================================================

staff-roster.ts - staff state, roster and nameplates (port-only 0x3FCC/0x3FCD/0x3FD3)

Port-only, not native; the default by owner decision 2026-11-23. The
server's staff book (apps/server/internal/game/staff) decides who is
staff and how each role looks; the console grants and revokes live.
The client learns it from two frames, at world entry and on every
change, so nothing waits for a relog:

	0x3FCC staff state, own character only:
	       u8 gm (0 or 1), u32 capability bits
	0x3FCD staff roster, every player:
	       u16 count, then per entry: u16 len + UTF-8 name,
	       u16 len + UTF-8 tag, u32 name ARGB, u32 chat ARGB
	0x3FD3 staff nameplates off, every player:
	       u16 count, then per entry: u16 len + UTF-8 name

The original draws a name gold only when the name itself starts with
"[GM]" (858810), and paints a GM's All line pink as chat type 3; the
roster generalises both: a rostered player's board shows its role tag
before the name, the name in the role's colour, and its public lines in
the role's chat colour. The native "[GM]" name rule stays the fallback.
A shard with no staff sends neither frame; a client that predates them
drops the unknown opcodes.

0x3FD3 (owner 2026-11-28) names the staff who turned their nameplate glow
off with /NAMEPLATE OFF (staff-nameplate.ts); the worker folds it into the
roster entries (withNameplates), so every player sees each staff
member's choice. It comes with every roster push, and at entry only while
someone is off.

This file holds the decoders and the lookups both the worker and the UI
use; it imports nothing, so Node tests load it as it ships.

===========================================================================
*/

export const OP_STAFF_STATE = 0x3fcc;
export const OP_STAFF_ROSTER = 0x3fcd;
export const OP_STAFF_NAMEPLATES = 0x3fd3;
// The global chat type: public chat on this shard, staff-coloured too.
const GLOBAL_CHAT_CHANNEL = 6;
// Mirrors the server's bound on roles and grants: staff are few.
const MAX_STAFF = 1024;
const STATE_BYTES = 5;

export interface StaffState {
	readonly gm: boolean;
	readonly capabilities: number;
}

export interface StaffRosterEntry {
	readonly name: string;
	readonly tag: string;
	// ARGB, as the entity name colours are kept (name-color.ts).
	readonly nameColor: number;
	readonly chatColor: number;
	// The staff member turned the nameplate glow off (0x3FD3).
	readonly nameplateOff?: boolean;
}

/*
================
decodeStaffState

A malformed frame is a protocol error, never a partial state.
================
*/
export function decodeStaffState( payload: Uint8Array ): StaffState {
	if ( payload.length !== STATE_BYTES || payload[0]! > 1 ) throw Error( "Invalid staff state" );
	const view = new DataView( payload.buffer, payload.byteOffset, payload.byteLength );
	return { gm: payload[0] === 1, capabilities: payload[0] === 1 ? view.getUint32( 1, true ) : 0 };
}

/*
================
decodeStaffRoster

The whole roster, replacing the last; an empty one ends every tag.
================
*/
export function decodeStaffRoster( payload: Uint8Array ): readonly StaffRosterEntry[] {
	const view = new DataView( payload.buffer, payload.byteOffset, payload.byteLength );
	if ( payload.length < 2 ) throw Error( "Invalid staff roster" );
	const count = view.getUint16( 0, true );
	if ( count > MAX_STAFF ) throw Error( "Invalid staff roster count" );
	const utf8 = new TextDecoder( "utf-8", { fatal: true } );
	let offset = 2;
	const text = (): string => {
		if ( offset + 2 > payload.length ) throw Error( "Invalid staff roster text" );
		const length = view.getUint16( offset, true );
		offset += 2;
		if ( offset + length > payload.length ) throw Error( "Invalid staff roster text" );
		const value = utf8.decode( payload.subarray( offset, offset + length ) );
		offset += length;
		return value;
	};
	const colour = (): number => {
		if ( offset + 4 > payload.length ) throw Error( "Invalid staff roster colour" );
		const value = view.getUint32( offset, true );
		offset += 4;
		return value;
	};
	const entries: StaffRosterEntry[] = [];
	for ( let i = 0; i < count; i++ ) {
		const name = text(), tag = text(), nameColor = colour(), chatColor = colour();
		entries.push( { name, tag, nameColor, chatColor } );
	}
	if ( offset !== payload.length ) throw Error( "Invalid staff roster" );
	return entries;
}

/*
================
staffEntry

The roster row for a character name; names compare as logins do, ASCII
case ignored.
================
*/
export function staffEntry(
	roster: readonly StaffRosterEntry[] | undefined,
	name: string | undefined
): StaffRosterEntry | undefined {
	if ( !roster?.length || !name ) return undefined;
	const folded = name.toLowerCase();
	return roster.find( entry => entry.name.toLowerCase() === folded );
}

/*
================
nameWithoutStaffTag

The visible name after a separate role tag on a board or in chat: a name that
already starts with the tag ("[GM]Test2" under "[GM]") drops that copy,
so the line reads "[GM] Test2:" and not "[GM] [GM]Test2:" (owner,
2026-11-28). The whisper target keeps the full name.
================
*/
export function nameWithoutStaffTag( name: string, tag: string ): string {
	const bare = tag.trim();
	if ( !bare || !name.startsWith( bare ) ) return name;
	return name.slice( bare.length ).trimStart() || name;
}

/*
================
staffBoardName

The name board's text for a player: the role tag before the name. A
board alias (a job suit's name, #3214) hides who wears it, so it is
never tagged; neither is anything but a player.
================
*/
export function staffBoardName(
	entity: { readonly kind: string; readonly name?: string; readonly boardName?: string; },
	shown: string,
	roster: readonly StaffRosterEntry[] | undefined
): string {
	if ( entity.kind !== "player" && entity.kind !== "local-player" || entity.boardName !== undefined ) return shown;
	const tag = staffEntry( roster, entity.name )?.tag.trim();
	if ( !tag || !shown || shown === tag ) return shown;
	return tag + " " + nameWithoutStaffTag( shown, tag );
}

/*
================
staffChatColor

A rostered sender's colour for a public line (All 1, GM 3, Global 6),
as RGBA; other channels keep their own colour (whisper, party, guild...).
Global is public chat on this shard, where every player talks, so a GM
there is told apart the same way (owner, 2026-11-27).
================
*/
export function staffChatColor(
	roster: readonly StaffRosterEntry[] | undefined,
	channel: number,
	name: string | undefined
): [number, number, number, number] | undefined {
	if ( channel !== 1 && channel !== 3 && channel !== GLOBAL_CHAT_CHANNEL ) return undefined;
	const entry = staffEntry( roster, name );
	if ( !entry ) return undefined;
	const argb = entry.chatColor;
	return [ ((argb >>> 16) & 255) / 255, ((argb >>> 8) & 255) / 255, (argb & 255) / 255, 1 ];
}

/*
================
decodeStaffNameplates

The 0x3FD3 names whose nameplate glow is off, whole or not at all.
================
*/
export function decodeStaffNameplates( payload: Uint8Array ): readonly string[] {
	const view = new DataView( payload.buffer, payload.byteOffset, payload.byteLength );
	if ( payload.length < 2 ) throw Error( "Invalid staff nameplates" );
	const count = view.getUint16( 0, true );
	if ( count > MAX_STAFF ) throw Error( "Invalid staff nameplates count" );
	const utf8 = new TextDecoder( "utf-8", { fatal: true } );
	const names: string[] = [];
	let offset = 2;
	for ( let i = 0; i < count; i++ ) {
		if ( offset + 2 > payload.length ) throw Error( "Invalid staff nameplates" );
		const length = view.getUint16( offset, true );
		offset += 2;
		if ( offset + length > payload.length ) throw Error( "Invalid staff nameplates" );
		names.push( utf8.decode( payload.subarray( offset, offset + length ) ) );
		offset += length;
	}
	if ( offset !== payload.length ) throw Error( "Invalid staff nameplates" );
	return names;
}

/*
================
withNameplates

The roster with each entry's nameplate switch from the 0x3FD3 names
(compared as logins are, ASCII case ignored). The roster and the names
arrive in separate frames, so the worker keeps both and merges here.
================
*/
export function withNameplates(
	roster: readonly StaffRosterEntry[],
	off: readonly string[]
): readonly StaffRosterEntry[] {
	const names = new Set( off.map( name => name.toLowerCase() ) );
	return roster.map( entry => {
		const nameplateOff = names.has( entry.name.toLowerCase() );
		if ( !!entry.nameplateOff === nameplateOff ) return entry;
		const { nameplateOff: _, ...rest } = entry;
		return nameplateOff ? { ...rest, nameplateOff } : rest;
	} );
}

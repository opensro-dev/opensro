/*
===========================================================================

socket-stones.ts - the socket stones a shard publishes (#3911)

Port-only, not native to v1.150, behind the server's SRO_SOCKET_ALCHEMY. An
item's body names the stone in each socket by its item id and level alone;
this list gives the id its name, its icon and the skill of each level. It is
absent on a shard without the setting.

===========================================================================
*/
import type { ItemSocket } from "@/engine/contracts/gameplay";

const MAX_STONES = 1024;
const MAX_LEVELS = 16;
const MAX_ID = 0xffffffff;
const MAX_TEXT = 256;

export interface SocketStone {
	readonly refObjId: number;
	readonly name: string;
	readonly icon?: string;
	// The lent skill's id by level, level 1 first.
	readonly skills: readonly number[];
}

/*
================
isId
================
*/
function isId( value: unknown ): value is number {
	return typeof value === "number" && Number.isInteger( value ) && value > 0 && value <= MAX_ID;
}

/*
================
isText
================
*/
function isText( value: unknown ): value is string {
	return typeof value === "string" && value.length <= MAX_TEXT;
}

/*
================
publishedStone
================
*/
function publishedStone( value: unknown ): SocketStone {
	const row = value as { refObjId?: unknown; name?: unknown; icon?: unknown; skills?: unknown; } | null;
	if (
		!row || !isId( row.refObjId ) || !isText( row.name ) || (row.icon !== undefined && !isText( row.icon )) ||
		!Array.isArray( row.skills ) || row.skills.length === 0 || row.skills.length > MAX_LEVELS ||
		!row.skills.every( isId )
	) throw Error( "Invalid socket stone" );
	return {
		refObjId: row.refObjId,
		name: row.name,
		...(row.icon === undefined ? {} : { icon: row.icon }),
		skills: [ ...row.skills ]
	};
}

/*
================
publishedSocketStones

The stones a world-entry blob lists, by item id; absent means none. A
malformed list is refused whole.
================
*/
export function publishedSocketStones( value: unknown ): ReadonlyMap<number, SocketStone> {
	if ( value === undefined ) return new Map();
	if ( !Array.isArray( value ) || value.length > MAX_STONES ) throw Error( "Invalid socket stones" );
	return new Map( value.map( publishedStone ).map( stone => [ stone.refObjId, stone ] ) );
}

/*
================
presentedSocket

A socket with its stone's name, icon and lent skill. An empty socket, or a
stone the shard did not list, stays as the item's body gave it.
================
*/
export function presentedSocket( socket: ItemSocket, stones: ReadonlyMap<number, SocketStone> ): ItemSocket {
	const stone = stones.get( socket.stone ), skill = stone?.skills[socket.level - 1];
	return stone ?
		{
			...socket,
			name: stone.name,
			...(stone.icon === undefined ? {} : { icon: stone.icon }),
			...(skill === undefined ? {} : { skill })
		} :
		socket;
}

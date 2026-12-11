/*
===========================================================================

fellow-loadout.ts - later-native Fellow loadout state and command codecs

===========================================================================
*/
export const OP_FELLOW_LOADOUT = 0x3fe2;
export const FELLOW_LOADOUT_TAG = 0xf1;
export const FELLOW_GEAR_NAMES = [
	"Claw",
	"Talisman",
	"Saddle",
	"Scale",
	"Amulet",
	"Necklace",
	"Tattoo 1",
	"Tattoo 2"
] as const;
export const FELLOW_REMOVAL_RONDO = "ITEM_ETC_ARCHEMY_RONDO_01";

export interface FellowSlot {
	readonly id: number;
	readonly name: string;
}

export interface FellowLoadout {
	readonly gid: number;
	readonly ref: number;
	readonly role: number;
	readonly unlocked: number;
	readonly gear: readonly (FellowSlot | null)[];
	readonly skills: readonly (FellowSlot | null)[];
	readonly storedSp: number;
	readonly disabledSkills: number;
}

function integer( value: unknown, min: number, max: number ): value is number {
	return typeof value === "number" && Number.isInteger( value ) && value >= min && value <= max;
}

function slots( value: unknown, size: number ): value is readonly (FellowSlot | null)[] {
	return Array.isArray( value ) && value.length === size &&
		value.every( item =>
			item === null || (typeof item === "object" && integer( item.id, 1, 0xffffffff ) &&
				typeof item.name === "string" && item.name.length <= 256)
		);
}

export function decodeFellowLoadout( payload: Uint8Array ): FellowLoadout {
	if ( payload.length > 4096 ) throw Error( "Fellow loadout exceeds limit" );
	const row = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( payload ) ) as
		| Partial<FellowLoadout>
		| null;
	if (
		!row || !integer( row.gid, 1, 0xffffffff ) || !integer( row.ref, 1, 0xffffffff ) ||
		!integer( row.role, 3, 5 ) || !integer( row.unlocked, 0, 6 ) || !integer( row.storedSp, 0, 0xffffffff ) ||
		!integer( row.disabledSkills, 0, 63 ) || !slots( row.gear, 8 ) || !slots( row.skills, 6 )
	) throw Error( "Invalid Fellow loadout" );
	return row as FellowLoadout;
}

export function fellowLoadoutCommand( gid: number, operation: number, position: number, slot: number ): Uint8Array {
	if (
		!integer( gid, 1, 0xffffffff ) || !integer( operation, 0, 6 ) ||
		!integer( position, 0, 7 ) || !integer( slot, 0, 255 )
	) throw Error( "Invalid Fellow loadout command" );
	const payload = Uint8Array.of( 0, 0, 0, 0, FELLOW_LOADOUT_TAG, operation, position, slot );
	new DataView( payload.buffer ).setUint32( 0, gid, true );
	return payload;
}

export function isFellowBagItem( flags: number, position: number, skills: boolean ): boolean {
	if ( skills ) return (flags & 0xfffc) === 0xffec;
	return (flags & 0x07fc) === 0x07ac && (flags >>> 11) === Math.min( position + 1, 7 );
}

/*
===========================================================================

pet-gear-filter.ts - attack-pet gear pickup filter rules and tint decoding

Port-only, not native (SRO_ATTACK_PET_EXPANSION). Decodes a pet gear drop's
reserved RefObjID (30100..30399) into its degree (D1-D10), slot (Collar,
Harness, Charm) and seal tier (Normal, SoS, SoM, SoSun), and decodes the
ground-item Tint byte packed by the server's companion.PackGearGroundTint
into blue-count rarity tier and affix category flags.

===========================================================================
*/
import { PET_GEAR_FILTER_COPY } from "@/engine/foundation/ui/pet-gear-filter-copy";
import { isPetGearRef, PET_GEAR_REF_FIRST } from "./inventory-item";

// Basic filter masks: D1-D10, slots, seals.
export const PET_GEAR_DEGREE_ALL = 0x3ff; // bits 0..9 -> D1..D10

export const PET_GEAR_SLOT_COLLAR = 1;
export const PET_GEAR_SLOT_HARNESS = 2;
export const PET_GEAR_SLOT_CHARM = 4;
export const PET_GEAR_SLOT_ALL = 0x07;

export const PET_GEAR_SEAL_NORMAL = 1;
export const PET_GEAR_SEAL_STAR = 2;
export const PET_GEAR_SEAL_MOON = 4;
export const PET_GEAR_SEAL_SUN = 8;
export const PET_GEAR_SEAL_ALL = 0x0f;

// Advanced blues filter masks (matches server companion.PackGearGroundTint).
// Rarity bits correspond to tint & 0x03 (0=Normal, 1=Magic 1-2, 2=Rare 3-4, 3=Rare 5-6).
export const PET_GEAR_RARITY_NORMAL = 1;
export const PET_GEAR_RARITY_MAGIC = 2;
export const PET_GEAR_RARITY_RARE = 4;
export const PET_GEAR_RARITY_HIGH_RARE = 8;
export const PET_GEAR_RARITY_ALL = 0x0f;

// Affix category bits correspond to (tint >> 2) & 0x3f.
export const PET_GEAR_AFFIX_OFFENSE = 1;
export const PET_GEAR_AFFIX_DEFENSE = 2;
export const PET_GEAR_AFFIX_SPEED = 4;
export const PET_GEAR_AFFIX_UTILITY = 8;
export const PET_GEAR_AFFIX_PROC = 16;
export const PET_GEAR_AFFIX_SKILLS = 32;
export const PET_GEAR_AFFIX_ALL = 0x3f;

export type PetGearAffixMatchMode = "any" | "all";

/*
================
PetGearFilter
================
*/
export interface PetGearFilter {
	// 10-bit mask: bit (degree - 1) for D1..D10.
	readonly degrees: number;
	// 3-bit mask: Collar, Harness, Charm.
	readonly slots: number;
	// 4-bit mask: Normal, SoS, SoM, SoSun.
	readonly seals: number;
	// 4-bit mask: 0 blues (Normal), 1-2 blues (Magic), 3-4 blues (Rare), 5-6 blues (High Rare).
	readonly rarities: number;
	// 6-bit mask of blue affix categories (Offense, Defense, Speed, Utility, Proc, Skills).
	// 0 disables category filtering; non-zero requires matching categories per affixMatchMode.
	readonly affixCategories: number;
	// Whether a non-zero affixCategories mask requires at least one ("any") or all ("all").
	readonly affixMatchMode: PetGearAffixMatchMode;
	// When true, sealed drops (SoS/SoM/SoSun) bypass the blue rarity and affix category checks.
	readonly alwaysPickSealed: boolean;
}

/*
================
PetGearIdentity
================
*/
export interface PetGearIdentity {
	readonly degree: number; // 1..10
	readonly slotBit: number; // PET_GEAR_SLOT_*
	readonly seal: number; // 0=Normal, 1=SoS, 2=SoM, 3=SoSun
}

/*
================
PetGearTint
================
*/
export interface PetGearTint {
	readonly rarity: number; // 0..3
	readonly affixCategories: number; // 6-bit mask (PET_GEAR_AFFIX_*)
}

/*
================
defaultPetGearFilter
================
*/
export function defaultPetGearFilter(): PetGearFilter {
	return {
		degrees: PET_GEAR_DEGREE_ALL,
		slots: PET_GEAR_SLOT_ALL,
		seals: PET_GEAR_SEAL_ALL,
		rarities: PET_GEAR_RARITY_ALL,
		affixCategories: 0,
		affixMatchMode: "any",
		alwaysPickSealed: false
	};
}

function maskOf( value: unknown, full: number, fallback: number ): number {
	return typeof value === "number" && Number.isInteger( value ) && value >= 0 && value <= full ?
		value :
		fallback;
}

/*
================
petGearFilter

Normalizes a stored or partial filter object into a valid PetGearFilter.
================
*/
export function petGearFilter( value: unknown = null ): PetGearFilter {
	const record = typeof value === "object" && value !== null && !Array.isArray( value ) ?
		value as Record<string, unknown> :
		{};
	return {
		degrees: maskOf( record.degrees, PET_GEAR_DEGREE_ALL, PET_GEAR_DEGREE_ALL ),
		slots: maskOf( record.slots, PET_GEAR_SLOT_ALL, PET_GEAR_SLOT_ALL ),
		seals: maskOf( record.seals, PET_GEAR_SEAL_ALL, PET_GEAR_SEAL_ALL ),
		rarities: maskOf( record.rarities, PET_GEAR_RARITY_ALL, PET_GEAR_RARITY_ALL ),
		affixCategories: maskOf( record.affixCategories, PET_GEAR_AFFIX_ALL, 0 ),
		affixMatchMode: record.affixMatchMode === "all" ? "all" : "any",
		alwaysPickSealed: record.alwaysPickSealed === true
	};
}

/*
================
petGearFilterEqual
================
*/
export function petGearFilterEqual( a: PetGearFilter, b: PetGearFilter ): boolean {
	return a.degrees === b.degrees &&
		a.slots === b.slots &&
		a.seals === b.seals &&
		a.rarities === b.rarities &&
		a.affixCategories === b.affixCategories &&
		a.affixMatchMode === b.affixMatchMode &&
		a.alwaysPickSealed === b.alwaysPickSealed;
}

/*
================
decodePetGearRef

Decodes a reserved pet-gear RefObjID (30100..30399) into its degree (1..10),
slot bit (Collar=301xx, Harness=302xx, Charm=303xx) and seal tier (tens digit
0..3). Matches pet-gear.ts and pet-design-data.ts (D10 occupies the 0 ones digit).
================
*/
export function decodePetGearRef( refObjId: number ): PetGearIdentity | undefined {
	if ( !isPetGearRef( refObjId ) ) return undefined;
	const offset = refObjId - PET_GEAR_REF_FIRST;
	const slotIndex = Math.floor( offset / 100 );
	if ( slotIndex < 0 || slotIndex > 2 ) return undefined;
	const seal = Math.floor( (offset % 100) / 10 );
	if ( seal > 3 ) return undefined;
	const ones = offset % 10;
	const degree = ones === 0 ? 10 : ones;
	return {
		degree,
		slotBit: 1 << slotIndex,
		seal
	};
}

/*
================
decodePetGearTint

Unpacks the server's companion.PackGearGroundTint byte.
================
*/
export function decodePetGearTint( tint: number ): PetGearTint {
	const byte = tint & 0xff;
	return {
		rarity: byte & 0x03,
		affixCategories: (byte >>> 2) & PET_GEAR_AFFIX_ALL
	};
}

// Non-Sun lavender for Rare (3+ blues) pet-gear ground plates so they never
// collide with the port's Seal of Sun gold plate (#1640).
export const PET_GEAR_PLATE_MAGIC = [ 0.4470588235294118, 0.7490196078431373, 1, 1 ] as const;
export const PET_GEAR_PLATE_RARE = [ 0.7686274509803922, 0.5803921568627451, 1, 1 ] as const;

/*
================
petGearPlateColor

Port-only (SRO_ATTACK_PET_EXPANSION): ground nameplate colour for a pet-gear
drop when the Experimental Pet gear pickup filter is active. Returns null for
non-pet-gear, Normal (0-blue) drops, or when the filter is off so native
nameplate colouring stays untouched.
================
*/
export function petGearPlateColor(
	refObjId: number,
	tint: number,
	enabled: boolean
): readonly [number, number, number, number] | null {
	if ( !enabled || !isPetGearRef( refObjId ) ) return null;
	const rarity = tint & 0x03;
	if ( rarity >= 2 ) return PET_GEAR_PLATE_RARE;
	if ( rarity === 1 ) return PET_GEAR_PLATE_MAGIC;
	return null;
}

/*
================
matchesPetGearFilter

Whether a pet-gear ground drop passes both the basic (degree, slot, seal) and
advanced (blue rarity tier, blue affix categories) filters.
================
*/
export function matchesPetGearFilter( refObjId: number, tint: number, filter: PetGearFilter ): boolean {
	const id = decodePetGearRef( refObjId );
	if ( !id ) return false;
	if ( (filter.degrees & (1 << (id.degree - 1))) === 0 ) return false;
	if ( (filter.slots & id.slotBit) === 0 ) return false;
	if ( (filter.seals & (1 << id.seal)) === 0 ) return false;
	if ( id.seal > 0 && filter.alwaysPickSealed ) return true;
	const decoded = decodePetGearTint( tint );
	if ( (filter.rarities & (1 << decoded.rarity)) === 0 ) return false;
	if ( filter.affixCategories !== 0 ) {
		const matched = decoded.affixCategories & filter.affixCategories;
		if ( filter.affixMatchMode === "all" ) {
			if ( matched !== filter.affixCategories ) return false;
		} else if ( matched === 0 ) {
			return false;
		}
	}
	return true;
}

/*
================
summaryEnglish

The summary's English words when the caller has no text lookup of its
own (the Experimental row).
================
*/
function summaryEnglish( key: string ): string {
	return (PET_GEAR_FILTER_COPY as Record<string, string>)[key] ?? key;
}

/*
================
petGearFilterSummary

Short one-line summary of a filter: the window's Active tooltip and the
Experimental row. copy names the words, so the window can show them in
the player's language.
================
*/
export function petGearFilterSummary(
	filter: PetGearFilter,
	copy: ( key: string ) => string = summaryEnglish
): string {
	const parts: string[] = [];
	if ( filter.degrees !== PET_GEAR_DEGREE_ALL ) {
		if ( filter.degrees === 0 ) parts.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_NO_DEGREES" ) );
		else {
			const picked: number[] = [];
			for ( let d = 1; d <= 10; d++ ) {
				if ( filter.degrees & (1 << (d - 1)) ) picked.push( d );
			}
			parts.push(
				picked.length > 2 && picked.at( -1 )! - picked[0]! + 1 === picked.length ?
					`D${picked[0]}-D${picked.at( -1 )}` :
					picked.map( d => "D" + d ).join( "," )
			);
		}
	}
	if ( filter.slots !== PET_GEAR_SLOT_ALL ) {
		const names: string[] = [];
		if ( filter.slots & PET_GEAR_SLOT_COLLAR ) names.push( copy( "UIIT_PORT_PET_FILTER_COLLAR" ) );
		if ( filter.slots & PET_GEAR_SLOT_HARNESS ) names.push( copy( "UIIT_PORT_PET_FILTER_HARNESS" ) );
		if ( filter.slots & PET_GEAR_SLOT_CHARM ) names.push( copy( "UIIT_PORT_PET_FILTER_CHARM" ) );
		parts.push(
			names.length ? names.join( "/" ) : copy( "UIIT_PORT_PET_FILTER_SUMMARY_NO_SLOTS" )
		);
	}
	if ( filter.seals !== PET_GEAR_SEAL_ALL ) {
		const names: string[] = [];
		if ( filter.seals & PET_GEAR_SEAL_NORMAL ) names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_SEAL_NORMAL" ) );
		if ( filter.seals & PET_GEAR_SEAL_STAR ) names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_SEAL_STAR" ) );
		if ( filter.seals & PET_GEAR_SEAL_MOON ) names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_SEAL_MOON" ) );
		if ( filter.seals & PET_GEAR_SEAL_SUN ) names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_SEAL_SUN" ) );
		parts.push(
			names.length ? names.join( "/" ) : copy( "UIIT_PORT_PET_FILTER_SUMMARY_NO_SEALS" )
		);
	}
	if ( filter.rarities !== PET_GEAR_RARITY_ALL ) {
		const names: string[] = [];
		if ( filter.rarities & PET_GEAR_RARITY_NORMAL ) {
			names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_RARITY_NORMAL" ) );
		}
		if ( filter.rarities & PET_GEAR_RARITY_MAGIC ) {
			names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_RARITY_MAGIC" ) );
		}
		if ( filter.rarities & PET_GEAR_RARITY_RARE ) {
			names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_RARITY_RARE" ) );
		}
		if ( filter.rarities & PET_GEAR_RARITY_HIGH_RARE ) {
			names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_RARITY_HIGH" ) );
		}
		parts.push(
			names.length ? names.join( "/" ) : copy( "UIIT_PORT_PET_FILTER_SUMMARY_NO_BLUES" )
		);
	}
	if ( filter.affixCategories !== 0 ) {
		const names: string[] = [];
		if ( filter.affixCategories & PET_GEAR_AFFIX_OFFENSE ) {
			names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_OFFENSE" ) );
		}
		if ( filter.affixCategories & PET_GEAR_AFFIX_DEFENSE ) {
			names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_DEFENSE" ) );
		}
		if ( filter.affixCategories & PET_GEAR_AFFIX_SPEED ) {
			names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_SPEED" ) );
		}
		if ( filter.affixCategories & PET_GEAR_AFFIX_UTILITY ) {
			names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_UTILITY" ) );
		}
		if ( filter.affixCategories & PET_GEAR_AFFIX_PROC ) {
			names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_PROC" ) );
		}
		if ( filter.affixCategories & PET_GEAR_AFFIX_SKILLS ) {
			names.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_SKILLS" ) );
		}
		parts.push(
			(filter.affixMatchMode === "all" ?
				copy( "UIIT_PORT_PET_FILTER_SUMMARY_ALL" ) :
				copy( "UIIT_PORT_PET_FILTER_SUMMARY_ANY" )) + names.join( "+" )
		);
	}
	if ( filter.alwaysPickSealed ) parts.push( copy( "UIIT_PORT_PET_FILTER_SUMMARY_SEALED" ) );
	return parts.length ? parts.join( " · " ) : copy( "UIIT_PORT_PET_FILTER_SUMMARY_EMPTY" );
}

/*
================
applyPetGearFilterAction

Applies a single Pet Gear Filter modal control click to a draft PetGearFilter,
returning the updated filter or null if the id is not a filter mutation control.
================
*/
export function applyPetGearFilterAction( id: string, current: PetGearFilter ): PetGearFilter | null {
	if ( id === "pet-gear-filter-reset" || id === "pet-gear-filter-preset:all" ) {
		return defaultPetGearFilter();
	}
	if ( id === "pet-gear-filter-preset:high" ) {
		return { ...defaultPetGearFilter(), degrees: (1 << 7) | (1 << 8) | (1 << 9) };
	}
	if ( id === "pet-gear-filter-preset:rare" ) {
		return {
			...defaultPetGearFilter(),
			rarities: PET_GEAR_RARITY_RARE | PET_GEAR_RARITY_HIGH_RARE,
			alwaysPickSealed: true
		};
	}
	if ( id === "pet-gear-filter-preset:sealed" ) {
		return {
			...defaultPetGearFilter(),
			seals: PET_GEAR_SEAL_STAR | PET_GEAR_SEAL_MOON | PET_GEAR_SEAL_SUN
		};
	}
	if ( id === "pet-gear-filter-deg-all" ) return { ...current, degrees: PET_GEAR_DEGREE_ALL };
	if ( id === "pet-gear-filter-deg-none" ) return { ...current, degrees: 0 };
	if ( id.startsWith( "pet-gear-filter-deg:" ) ) {
		const degree = Number( id.slice( "pet-gear-filter-deg:".length ) );
		if ( !Number.isInteger( degree ) || degree < 1 || degree > 10 ) return null;
		return { ...current, degrees: current.degrees ^ (1 << (degree - 1)) };
	}
	if ( id.startsWith( "pet-gear-filter-slot:" ) ) {
		const index = Number( id.slice( "pet-gear-filter-slot:".length ) );
		if ( !Number.isInteger( index ) || index < 0 || index > 2 ) return null;
		return { ...current, slots: current.slots ^ (1 << index) };
	}
	if ( id.startsWith( "pet-gear-filter-seal:" ) ) {
		const index = Number( id.slice( "pet-gear-filter-seal:".length ) );
		if ( !Number.isInteger( index ) || index < 0 || index > 3 ) return null;
		return { ...current, seals: current.seals ^ (1 << index) };
	}
	if ( id.startsWith( "pet-gear-filter-rarity:" ) ) {
		const index = Number( id.slice( "pet-gear-filter-rarity:".length ) );
		if ( !Number.isInteger( index ) || index < 0 || index > 3 ) return null;
		return { ...current, rarities: current.rarities ^ (1 << index) };
	}
	if ( id === "pet-gear-filter-cat-clear" ) return { ...current, affixCategories: 0 };
	if ( id.startsWith( "pet-gear-filter-cat:" ) ) {
		const index = Number( id.slice( "pet-gear-filter-cat:".length ) );
		if ( !Number.isInteger( index ) || index < 0 || index > 5 ) return null;
		return { ...current, affixCategories: current.affixCategories ^ (1 << index) };
	}
	if ( id === "pet-gear-filter-match:any" ) return { ...current, affixMatchMode: "any" };
	if ( id === "pet-gear-filter-match:all" ) return { ...current, affixMatchMode: "all" };
	if ( id === "pet-gear-filter-match" ) {
		return { ...current, affixMatchMode: current.affixMatchMode === "all" ? "any" : "all" };
	}
	if ( id === "pet-gear-filter-always-sealed" ) {
		return { ...current, alwaysPickSealed: !current.alwaysPickSealed };
	}
	return null;
}

/*
===========================================================================

equipment-appearance.ts - one item-to-appearance assembly for every actor

The native client dresses the world, the character-select dock, the creation
preview, transforms and the title crowd through one routine,
CCObjCharacter_SetEquipSlotVisual, fed by RefItemIDs (character list,
inventory, creation choices) or by item codenames resolved through
GlobalDataManager_GetItemRecordByCodeName (reference appearance, crowd).
This module is that routine for the port: it owns the per-item catalog
types, the item -> slot resolution, the codename index and the assembly of
attachments, default wear, fortress clothing, Hwan hair and avatar extras.

It does not own resource readiness, renderer registration or per-actor
state; the character owner calls it and commits the result.

===========================================================================
*/
import type { CharacterAttachment } from "@/engine/contracts/character";
import type { CharacterItem } from "@/engine/contracts/session";
import type { EquipmentBranch } from "@/engine/foundation/animation/equipment-sockets";
import { equipmentSocket } from "@/engine/foundation/animation/equipment-sockets";
import { ambientModelParticles, type ModelParticle } from "@/engine/foundation/animation/model-particles";
import { refreshDefaultWear } from "@/engine/foundation/animation/default-wear-policy";
import {
	selectDefaultWear,
	selectEquipmentVisuals,
	type WornItem
} from "@/engine/foundation/animation/equipment-visuals";

export type { WornItem };

// Worn sockets 0..8 (SCharacterInfo_BuildDisplayActor walks nine).
const WORN_SLOT_COUNT = 9;
const WEAPON_SLOT = 6;
const SHIELD_SLOT = 7;
// Port-only, not native: the lowest plus that wears the enchant sparks when a
// row names none (the later client's itemoptionefp rows name their own).
export const ENCHANT_SPARK_PLUS = 8;

export type SetEntry = {
	branches?: readonly EquipmentBranch[];
	glb: string;
	parts: string[];
	covers?: Record<string, number[]>;
	// An animated worn resource drawn as its own handle (the EU shoulder
	// garments): the body entry reserves it and draws nothing itself.
	auxiliary?: AuxiliaryEntry;
	// Port-only, not native: the Moonlit Ash model a level-20 thief suit
	// draws while the server's SRO_MOONLIT_THIEF_SUIT is on.
	moonlit?: SetEntry;
};

// bone: the wearer's socket, or "" for the body's root.
// particleModifiers: the resource's ambient sets, on its own animated bones.
export type AuxiliaryEntry = SetEntry & {
	bone: string;
	clips: readonly string[];
	particleModifiers?: unknown;
	animationBindings?: unknown;
	modifierSets?: unknown;
};

export interface EquipmentRecord {
	code?: string;
	slot: number | null;
	avatarSlot?: number;
	armorClass: number;
	thiefSuit: boolean;
	visualMask: number;
	visualPriority: number;
	model: string | null;
	source: number | null;
	// Port-only, not native (berserk-suit.ts): a whole body, which hides
	// every part of the wearer's own.
	wholeBody?: boolean;
	// Port-only, not native: the linked item an ITEM_EVENT_ copy wears (itemdata column 4), whose glow
	// rows and sparks sit in the same GLB (buildEquipmentVisuals). Native
	// keys glows by the copy's own code (91C970), which itemoption never
	// lists; under "Enhanced item glow" the copy glows like its item.
	glowFrom?: number;
	bodies: Record<string, SetEntry | null>;
}

export interface DressCatalog {
	defaultWear?: Record<string, SetEntry>;
	fortressWear?: Record<string, SetEntry>;
	defaultWearLanguage?: number;
	specialGlows?: Record<string, readonly ModelParticle[]>;
	// Port-only, not native: equipmentEnchantSparks' rows, by item id.
	enchantSparks?: Record<string, readonly ModelParticle[]>;
	// Port-only, not native: the later mall avatars' worn auras
	// (avatarWornEffects), by item id, on the wearer's own bones.
	avatarEffects?: Record<string, readonly ModelParticle[]>;
	avatarVisualOverrides?: Record<string, { animation: string; priority: number; additionalBsr: string; }>;
	avatarAuxiliary?: Record<string, AuxiliaryEntry>;
	equipment?: Record<string, EquipmentRecord>;
	hwan?: Record<string, SetEntry & { clip: string; bone: string; }>;
	// Port-only (SRO_NASRUN, #4407): each lent Spirit skill's costume
	// pieces, avatar records of equipment by reserved id (visual-changes.ts).
	visualChanges?: Record<string, readonly number[]>;
	// Port-only (SRO_BERSERK_LOOKS): each Berserk look's suit, an avatar record
	// of equipment, by look number (berserk-suit.ts).
	berserkLooks?: Record<string, number>;
	// Port-only (SRO_NASRUN): each Spirit's presentation record by transition,
	// by item codename (spirit-effects.ts).
	spiritItemEffects?: Record<string, Readonly<Record<string, string>>>;
}

export interface AppearanceResource {
	readonly codename: string;
	readonly cover?: Record<string, number>;
}

export interface AppearanceInput {
	readonly resource: AppearanceResource;
	readonly dress: DressCatalog;
	// Worn sockets 0..8; other inventory rows are ignored.
	readonly equipment: readonly WornItem[];
	readonly avatars: readonly { readonly refObjId: number; }[];
	readonly hwanHair: boolean;
	readonly mounted: boolean;
	readonly weaponHidden: boolean;
	// The costume's own rule (visual-changes.ts costumeArmsAway): the
	// shield leaves with the weapon; the effects' weaponHidden above
	// stays weapon-only, as its native skills author it.
	readonly shieldHidden: boolean;
	readonly attachmentsHidden: boolean;
	readonly fortressIndex: number;
	readonly player: boolean;
	// Ownerless previews (dock, creation) pass the native player gate for both races.
	readonly ownerless: boolean;
	readonly committedWear: readonly string[];
	readonly freezeWear: boolean;
	// Port-only, not native: the Experimental enchant sparks are on.
	readonly enchantSparks?: boolean;
	// Port-only, not native: the server's SRO_JOB_SUIT_HIDES_ARMOR rule.
	readonly jobSuitHidesArmor?: boolean;
	// Port-only, not native: the server's SRO_MOONLIT_THIEF_SUIT.
	readonly moonlitThiefSuit?: boolean;
}

export interface AppearanceAssembly {
	readonly parts: CharacterAttachment[];
	readonly auxiliary: { id: number; entry: AuxiliaryEntry; }[];
	// Equipment particles: enhancement glows and the items' own ambient sets.
	// The caller adds the body model's ambient particles.
	readonly particles: ModelParticle[];
	readonly defaultWear: readonly string[];
	readonly avatarIds: readonly number[];
}

/*
================
bodyPrefix

"CH_M" / "EU_W" for a player model codename, "" for anything else.
================
*/
export function bodyPrefix( codename: string ): string {
	const race = /^CHAR_(CH|EU)_(MAN|WOMAN)_/.exec( codename );
	return race ? `${race[1]}_${race[2] === "MAN" ? "M" : "W"}` : "";
}

/*
================
coverIndices

The wearer prims an attachment hides: its native cover keys mapped through
the wearer's own {coverKey -> prim} table.
================
*/
function coverIndices( entry: SetEntry, resource: AppearanceResource ): number[] {
	return entry.parts.flatMap( part =>
		(entry.covers?.[part] ?? []).map( index => resource.cover?.[String( index )] ).filter( (
			index
		): index is number => index !== undefined )
	);
}

/*
================
wholeBodyIndices

Every prim of the wearer: a body lists them from 0, and its cover table
always names the last (all 52 v1.150 player bodies).
================
*/
function wholeBodyIndices( resource: AppearanceResource ): number[] {
	const last = Math.max( -1, ...Object.values( resource.cover ?? {} ) );
	return Array.from( { length: last + 1 }, ( _, index ) => index );
}

/*
================
wornItemsFromList

Native character-list and creation items carry no slot:
SCharacterInfo_BuildDisplayActor asks the item record for it
(ItemRecord_GetEquipSlotIndex). Items without a visual socket (jewelry,
ammunition) are dropped, as the native slot index is negative for them.
================
*/
export function wornItemsFromList( items: readonly CharacterItem[], dress: DressCatalog ): WornItem[] {
	const worn: WornItem[] = [];
	for ( const item of items ) {
		const record = dress.equipment?.[String( item.refObjId )];
		if ( !record ) throw Error( "Missing native equipment visual catalog/reference " + item.refObjId );
		if ( record.slot === null ) continue;
		worn.push( { slot: record.slot, refObjId: item.refObjId, plus: item.plus } );
	}
	return worn;
}

/*
================
createItemCodenameIndex

codename -> RefItemID over the published catalog, the port of
GlobalDataManager_GetItemRecordByCodeName for appearance paths.
================
*/
export function createItemCodenameIndex( dress: DressCatalog ): ReadonlyMap<string, number> {
	const index = new Map<string, number>();
	for ( const [id, record] of Object.entries( dress.equipment ?? {} ) ) {
		if ( record.code ) index.set( record.code, Number( id ) );
	}
	return index;
}

/*
================
branchAmbientParticles

A worn resource's own ambient set (ModDataParticle kind 2) on its private
bones, socketed under slot. A worn item and a worn avatar are both CRes
models, so both start their set through this one path; only the socket
differs (the compound slot, or the avatar's own socket).
================
*/
function branchAmbientParticles( slot: number, branches: readonly EquipmentBranch[] | undefined ): ModelParticle[] {
	const particles: ModelParticle[] = [];
	for ( const branch of branches ?? [] ) {
		for ( const particle of ambientModelParticles( branch.particleModifiers ) ) {
			particles.push( {
				...particle,
				source: "equipment",
				bone: equipmentSocket( slot, branch.part, particle.bone )
			} );
		}
	}
	return particles;
}

/*
================
assembleEquipmentAppearance

Native slot visuals for one wearer. Validation is strict: a referenced item
missing from the catalog, or published for another socket or body, is an
error, never a silently undressed actor.
================
*/
export function assembleEquipmentAppearance( input: AppearanceInput ): AppearanceAssembly {
	const { resource, dress } = input;
	const prefix = bodyPrefix( resource.codename ), race = prefix.slice( 0, 2 );
	const parts: CharacterAttachment[] = [];
	const auxiliary: { id: number; entry: AuxiliaryEntry; }[] = [];
	const particles: ModelParticle[] = [];
	const worn = [
		...input.equipment.filter( i => i.slot >= 0 && i.slot < WORN_SLOT_COUNT ).map( i => ({
			slot: i.slot,
			refObjId: i.refObjId,
			avatar: false
		}) ),
		...input.avatars.map( i => ({ slot: -1, refObjId: i.refObjId, avatar: true }) )
	];
	for ( const item of worn ) {
		const visual = dress.equipment?.[String( item.refObjId )];
		if ( !visual ) throw Error( "Missing native equipment visual catalog/reference " + item.refObjId );
		if (
			item.avatar ?
				visual.avatarSlot === undefined :
				visual.slot !== null && visual.slot !== item.slot
		) throw Error( "Equipment visual socket mismatch " + item.refObjId );
		if ( (visual.slot !== null || item.avatar) && visual.bodies[prefix] === undefined ) {
			throw Error( "Equipment visual body mismatch " + item.refObjId + ": " + prefix );
		}
	}
	const resolvable = new Set(
		worn.filter( item => {
			const v = dress.equipment![String( item.refObjId )]!;
			return (item.avatar || v.slot !== null) && v.bodies[prefix] !== null;
		} ).map( item => item.refObjId )
	);
	const selectedVisuals = selectEquipmentVisuals(
		worn,
		dress.equipment ?? {},
		resolvable,
		input.hwanHair,
		input.mounted,
		input.fortressIndex >= 0,
		input.jobSuitHidesArmor === true
	);
	const equipmentIds = new Set( selectedVisuals.filter( i => !i.avatar ).map( i => i.refObjId ) ),
		avatarIds = new Set( selectedVisuals.filter( i => i.avatar ).map( i => i.refObjId ) );
	const defaultWear = refreshDefaultWear(
		input.committedWear,
		input.fortressIndex >= 0 ?
			[] :
			selectDefaultWear(
				worn,
				selectedVisuals,
				dress.equipment ?? {},
				// The native player type covers both Chinese and European models.
				!!race,
				input.jobSuitHidesArmor === true
			),
		input.freezeWear
	);
	if ( input.fortressIndex >= 0 ) {
		const entry = dress.fortressWear?.[prefix + "_" + input.fortressIndex];
		if ( !entry ) throw Error( "Missing native fortress clothing " + prefix + "_" + input.fortressIndex );
		parts.push( { model: entry.glb, parts: entry.parts, covers: coverIndices( entry, resource ) } );
	}
	for ( const key of defaultWear ) {
		const entry = dress.defaultWear?.[prefix + "_" + key];
		if ( !entry ) throw Error( "Missing native default clothing " + prefix + "_" + key );
		parts.push( { model: entry.glb, parts: entry.parts, covers: coverIndices( entry, resource ) } );
	}
	for ( const item of input.equipment ) {
		if ( item.slot < 0 || item.slot >= WORN_SLOT_COUNT ) continue;
		if ( !equipmentIds.has( item.refObjId ) ) continue;
		if ( item.slot === WEAPON_SLOT && input.weaponHidden ) continue;
		if ( item.slot === SHIELD_SLOT && input.shieldHidden ) continue;
		if ( item.slot >= WEAPON_SLOT && input.attachmentsHidden ) continue;
		const visual = dress.equipment![String( item.refObjId )]!;
		// Inventory-only categories (jewelry/ammunition) have no compound slot.
		if ( visual.slot === null ) continue;
		const published = visual.bodies[prefix];
		// Explicit null means BOTH native resource sources are empty. A
		// missing conversion remains an error, never a fabricated helmet.
		if ( published === undefined ) throw Error( `Equipment visual body mismatch ${item.refObjId}: ${prefix}` );
		if ( published === null ) continue;
		// Port-only, not native: the level-20 thief suit's Moonlit Ash model.
		const entry = input.moonlitThiefSuit && published.moonlit ? published.moonlit : published;
		if ( entry.auxiliary ) {
			// Reserve resource/coverage with the body transaction; the animated
			// geometry is a private-skeleton socket child, as for avatars.
			auxiliary.push( { id: item.refObjId, entry: entry.auxiliary } );
			parts.push( { model: entry.auxiliary.glb, parts: [], covers: coverIndices( entry.auxiliary, resource ) } );
			continue;
		}
		const armament = item.slot === WEAPON_SLOT || item.slot === SHIELD_SLOT,
			glowRef = input.enchantSparks && visual.glowFrom !== undefined ? visual.glowFrom : item.refObjId;
		parts.push( {
			model: entry.glb,
			parts: entry.parts,
			...(entry.branches ? { branches: { slot: item.slot, entries: entry.branches } } : {}),
			...(armament ?
				{
					equipment: {
						refObjId: item.refObjId,
						plus: item.plus,
						enhanced: input.enchantSparks === true,
						glowRef
					}
				} :
				{}),
			covers: coverIndices( entry, resource )
		} );
		// The resource's own ambient set (the shoulder garments' orbs and
		// crystals) on its private bones.
		particles.push( ...branchAmbientParticles( item.slot, entry.branches ) );
		if ( !armament ) continue;
		const sparks = input.enchantSparks ?
			(dress.enchantSparks?.[glowRef] ?? []).filter( spark =>
				item.plus >= (spark.threshold ?? ENCHANT_SPARK_PLUS)
			) :
			[];
		for ( const effect of [ ...(dress.specialGlows?.[item.refObjId] ?? []), ...sparks ] ) {
			for ( const part of entry.parts ) {
				if ( !entry.branches?.find( b => b.part === part )?.nodes.some( n => n.name === effect.bone ) ) {
					throw Error( "Missing published equipment particle socket" );
				}
				particles.push( {
					...effect,
					source: "equipment",
					bone: equipmentSocket( item.slot, part, effect.bone )
				} );
			}
		}
	}
	for ( const item of input.avatars ) {
		if ( !avatarIds.has( item.refObjId ) ) continue;
		const visual = dress.equipment?.[String( item.refObjId )];
		if ( visual?.avatarSlot === undefined ) throw Error( `Missing native avatar visual ${item.refObjId}` );
		const entry = visual.bodies[prefix];
		if ( entry === undefined ) throw Error( `Missing cosmetic attachment ${prefix}/${item.refObjId}` );
		if ( entry === null ) continue;
		// Port-only, not native: a later mall avatar's worn aura, on the
		// wearer's bones (or origin) like the body's own ambient set.
		particles.push( ...(dress.avatarEffects?.[item.refObjId] ?? []) );
		// Native item masks already decide admission. Mesh coverage hides
		// base-body geometry; it must not remove another accepted item.
		if ( entry.auxiliary ) {
			// An animated avatar resource (the Santa hats) is its own handle.
			auxiliary.push( { id: item.refObjId, entry: entry.auxiliary } );
			parts.push( { model: entry.auxiliary.glb, parts: [], covers: coverIndices( entry.auxiliary, resource ) } );
		} else {
			parts.push( {
				model: entry.glb,
				parts: entry.parts,
				...(entry.branches ? { branches: { slot: visual.avatarSlot, entries: entry.branches } } : {}),
				covers: visual.wholeBody ? wholeBodyIndices( resource ) : coverIndices( entry, resource )
			} );
			// The avatar resource's own ambient set (the noblesse and halloween
			// dresses' fires), socketed under the avatar's own slot.
			particles.push( ...branchAmbientParticles( visual.avatarSlot, entry.branches ) );
		}
		// A second handle beside the item's own: an override's additional
		// resource, or a worn balloon's left half (#4668).
		const extra = dress.avatarAuxiliary?.[item.refObjId];
		if ( dress.avatarVisualOverrides?.[item.refObjId]?.additionalBsr && !extra ) {
			throw Error( "Missing auxiliary avatar " + item.refObjId );
		}
		if ( extra ) {
			auxiliary.push( { id: item.refObjId, entry: extra } );
			// Reserve resource/coverage with the body transaction. The animated
			// geometry is published as a private-skeleton socket child.
			parts.push( { model: extra.glb, parts: [], covers: coverIndices( extra, resource ) } );
		}
	}
	if ( input.hwanHair ) {
		const hair = dress.hwan?.[prefix];
		if ( !hair ) throw new Error( `Missing Hwan hair ${prefix}` );
		parts.push( { model: hair.glb, parts: [], covers: coverIndices( hair, resource ) } );
	}
	return { parts, auxiliary, particles, defaultWear, avatarIds: [ ...avatarIds ] };
}

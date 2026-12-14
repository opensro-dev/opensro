/*
===========================================================================

appearance-lookup.ts - which model, skin and equipment an entity presents

Resolves an entity to what it is drawn as: a transform skin (a mask's own
model, msch 1) or a reference disguise (msch 3, the body redressed) before
its own refObjId, the equipment the active skin wears, and the catalogue
resource with any structure stage or authored material variant applied. A
thief or hunter monster wears its trade appearance (trade-appearance.ts,
861720): a player body dressed once per spawn.

It keeps only memos (the trade skins, and each resource's derived bodies so
a derived body keeps its identity); it reads the reference appearances, the
published catalogue and the structure visuals, which characters.ts owns.

===========================================================================
*/
import type { createReferenceAppearances } from "@/engine/foundation/animation/reference-appearance";
import { cosMaterialSlot, monsterMaterialSlot } from "@/engine/foundation/rendering/monster-scale";
import type { ModelParticle } from "@/engine/foundation/animation/model-particles";
import type { EntityState, TransformSkin } from "@/engine/contracts/world";
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { DeathModel, Resource } from "./internal/catalogue-rows";
import {
	type CrowdArmorParts,
	DEFAULT_WEAPON_TYPE,
	tradeAppearance,
	type TradeSkinPools
} from "@/engine/foundation/animation/trade-appearance";

// The thief and hunter type words (TID4 2 and 3 over the monster word).
const THIEF_TYPE_WORD = 0x10c6, HUNTER_TYPE_WORD = 0x18c6;
// CRT rand() returns 0..RAND_MAX.
const RAND_MAX = 0x7fff;
// Dressed bandits remembered at once; a revisit past it dresses again.
const TRADE_SKIN_LIMIT = 4096;

/*
================
AppearanceSources

The owners the lookups read. The catalogue is read through the object on
every call, so a newly admitted catalogue is current.
================
*/
export interface AppearanceSources {
	readonly referenceAppearances: Pick<ReturnType<typeof createReferenceAppearances>, "skin" | "get">;
	readonly published: {
		readonly catalog: ReadonlyMap<number, Resource>;
		readonly deathModels: ReadonlyMap<string, DeathModel>;
		readonly tradeSkinPools: TradeSkinPools;
		readonly tradeBandits: ReadonlyMap<number, { readonly route: number; }>;
		readonly itemIds: ReadonlyMap<string, number>;
		readonly dress: { readonly equipment?: Readonly<Record<string, { readonly slot?: number | null; }>>; };
	};
	// Whether presentation entered death with the characterInfo death model
	// (presentation-state enterDeath, native 8E64F0).
	readonly deathShown: ( gid: number ) => boolean;
	// CRT rand() for the trade appearance's draws (0..RAND_MAX); Math.random
	// unless a caller supplies its own.
	readonly random?: () => number;
	readonly structureVisuals: {
		appearance(
			gid: number,
			glb: string,
			particles: readonly ModelParticle[]
		): { glb: string; particles: readonly ModelParticle[]; } | undefined;
	};
}

/*
================
deathBody

A body shown with its characterInfo death model (8E64F0): the record and
its sounds stay the body's, its mesh is the death model's.
================
*/
function deathBody( resource: Resource, death: DeathModel ): Resource {
	const { materialVariants: _variants, previewGlb: _previewGlb, previewClips: _previewClips, ...body } = resource;
	return { ...body, ...death };
}

/*
================
createAppearanceLookup
================
*/
export function createAppearanceLookup( sources: AppearanceSources ) {
	const { referenceAppearances, published, structureVisuals, deathShown } = sources;
	// 8703F0's part codes are one array for the whole session.
	const parts: CrowdArmorParts = { first: "CA" };
	const tradeSkins = new Map<number, { readonly key: string; readonly skin: TransformSkin | undefined; }>();
	// Each catalogue resource's derived bodies (a death model, a structure
	// stage, a material variant) by what they were made from (derived).
	const derivations = new WeakMap<Resource, Map<unknown, Resource>>();
	/*
	================
	derived

	The body resourceFor answers over base for one derivation, made once per
	(base, from) pair. A body spread afresh on every call broke identity:
	the appearance stamp compares resource by identity, so a staged fortress
	structure, a dead body or a variant monster was resolved, decided and
	copied in full every frame (#4751: guard towers were rebuilt on 1,541
	of 1,543 frames in the settle scenario).
	================
	*/
	function derived( base: Resource, from: unknown, make: () => Resource ): Resource {
		let bodies = derivations.get( base );
		if ( !bodies ) {
			bodies = new Map();
			derivations.set( base, bodies );
		}
		let body = bodies.get( from );
		if ( !body ) {
			body = make();
			bodies.set( from, body );
		}
		return body;
	}
	/*
	================
	tradeSkin

	A thief or hunter's dress, drawn once per spawn (861720 runs in the spawn
	reader): the rand() draws repeat only for a new spawn of the gid.
	================
	*/
	function tradeSkin( entity: EntityState ): TransformSkin | undefined {
		const word = (entity.tidWord ?? 0) & 0xfffe;
		if ( entity.kind !== "monster" || entity.tradeVariant === undefined ) return undefined;
		if ( word !== THIEF_TYPE_WORD && word !== HUNTER_TYPE_WORD ) return undefined;
		// 861720 reads the weapon route (skill +0xD8) of the bandit's column-89
		// skill (common base +0x210): a bow for HSKILL_BOW_*, a spear for
		// HSKILL_SPEAR_*. A record the table lacks keeps 861720's default 2.
		const route = published.tradeBandits.get( entity.refObjId )?.route ?? DEFAULT_WEAPON_TYPE;
		const key = entity.refObjId + ":" + entity.tradeVariant + ":" + published.tradeSkinPools.china.length + ":" +
			route;
		const seen = tradeSkins.get( entity.gid );
		if ( seen?.key === key ) return seen.skin;
		const dress = tradeAppearance(
			{
				selector: entity.tradeVariant,
				race: entity.countryByte9c ?? -1,
				level: entity.level ?? 1,
				thief: word === THIEF_TYPE_WORD,
				weaponType: route
			},
			published.tradeSkinPools,
			codename => {
				const id = published.itemIds.get( codename ),
					slot = id === undefined ?
						undefined :
						published.dress.equipment?.[String( id )]?.slot;
				return id === undefined || typeof slot !== "number" ? undefined : { refObjId: id, slot };
			},
			sources.random ?? (() => Math.floor( Math.random() * (RAND_MAX + 1) )),
			parts
		);
		const skin = dress ?
			{
				refObjId: dress.refObjId,
				player: true,
				equipment: dress.equipment.map( item => ({ ...item, typeFlags: 0, plus: 0 }) ),
				revision: 0
			} :
			undefined;
		if ( tradeSkins.size >= TRADE_SKIN_LIMIT ) tradeSkins.clear();
		tradeSkins.set( entity.gid, { key, skin } );
		return skin;
	}
	// A mask's skin (msch 1) replaces the model outright; an msch 3 disguise
	// keeps the body and redresses it.
	/*
	================
	transformSkinRef
	================
	*/
	function transformSkinRef( entity: EntityState ) {
		return referenceAppearances.skin( entity.gid, entity.transformSkin );
	}
	/*
	================
	appearanceRef
	================
	*/
	function appearanceRef( entity: EntityState ) {
		return transformSkinRef( entity ) ?? referenceAppearances.get( entity.gid )?.model ??
			tradeSkin( entity )?.refObjId ?? borrowedModelRef( entity );
	}
	/*
	================
	borrowedModelRef

	Port-only, custom (SRO_SERVER_MISSIONS): an Enraged unique wears its
	base unique's model (modelRefObjId). A reference the build publishes
	a model of its own for (the Treasure Rush chests, treasureChests.mjs)
	wears that one; the borrowed model is its fallback in a build without.
	================
	*/
	function borrowedModelRef( entity: EntityState ) {
		if ( entity.modelRefObjId === undefined || published.catalog.has( entity.refObjId ) ) return entity.refObjId;
		return entity.modelRefObjId;
	}
	// The skin in force: a Duplicate (player skin) wears the copied player's
	// items; a mask wears nothing of the player's (85C060).
	/*
	================
	activeSkin
	================
	*/
	function activeSkin( entity: EntityState ) {
		return transformSkinRef( entity ) !== undefined ? entity.transformSkin : tradeSkin( entity );
	}
	/*
	================
	wornEquipment
	================
	*/
	function wornEquipment(
		entity: EntityState,
		gameplay: GameplayState | null
	): readonly {
		readonly slot: number;
		readonly refObjId: number;
		readonly typeFlags: number;
		readonly plus: number;
	}[] {
		const skin = activeSkin( entity );
		if ( skin ) return skin.equipment;
		return entity.gid === gameplay?.localGid ? gameplay.inventory : entity.equipment ?? [];
	}
	/*
	================
	resourceFor
	================
	*/
	function resourceFor( entity: EntityState ): Resource | undefined {
		// 0x351E kind 0x10 flag 1: the Forgotten World zone object is open.
		// The native zone enables its model only while closed; the port hides
		// the standing gate instead of guessing an open animation.
		if ( entity.zoneEnabled ) return undefined;
		// Port-only reserved summon namespace; a native pet name cannot change its model.
		const egg = entity.kind === "cos" && entity.gid >= 0x08000000 && entity.gid < 0x0a800000 &&
			entity.name === "Stormbrood Egg";
		// Port-only GM dummy levels share the published wooden Mangnyang body.
		const dummy = entity.kind === "monster" && entity.refObjId >= 5000101 && entity.refObjId <= 5000240;
		const resource = published.catalog.get( egg ? 5000001 : dummy ? 1933 : appearanceRef( entity ) );
		// 8E64F0 reloads the mesh from characterInfo +0x28 (LoadVisualMeshFromBSR,
		// keeping scale and transform); the record and its sounds stay the body's.
		const death = resource && deathShown( entity.gid ) ? published.deathModels.get( resource.codename ) : undefined;
		if ( resource && death ) return derived( resource, death, () => deathBody( resource, death ) );
		const staged = resource?.structureVisuals &&
			structureVisuals.appearance( entity.gid, resource.glb, resource.ambientParticles ?? [] );
		if ( resource && staged ) {
			return derived(
				resource,
				staged,
				() => ({ ...resource, glb: staged.glb, ambientParticles: staged.particles })
			);
		}
		// A record's authored material kind binds its BMT slot at spawn for
		// companions as for monsters (8554E0 and 861B00 share 853E70): the
		// Spotted Rabbit's kind 1 is its clone material set (#4695).
		const variant = resource && entity.kind === "monster" ?
			resource.materialVariants
				?.[String( monsterMaterialSlot( entity.rarity ?? 0, entity.tidWord ?? 0, resource.materialKind ) )] :
			resource && entity.kind === "cos" ?
			resource.materialVariants?.[String( cosMaterialSlot( resource.materialKind ) )] :
			undefined;
		return resource && variant ? derived( resource, variant, () => ({ ...resource, glb: variant }) ) : resource;
	}
	return { appearanceRef, activeSkin, wornEquipment, resourceFor };
}

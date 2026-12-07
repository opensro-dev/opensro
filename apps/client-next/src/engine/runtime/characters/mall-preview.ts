/*
===========================================================================

mall-preview.ts - Item Mall mannequin lifetime and shared equipment assembly

The mannequin borrows character resources and never changes the world actor
or authoritative inventory. Cold replacements keep the last complete outfit.
Native 6BBEA0 clones the player; 6BB0A0 replaces the matching avatar family.
The skin change window (CIFChangePlayerModel) shows the same mannequin in
another body and shape; its scale follows 6D0B40's height and volume steps.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
import type { Renderer } from "@/engine/contracts/runtime";
import type { MallPreviewState } from "@/engine/contracts/item-mall";
import {
	assembleEquipmentAppearance,
	bodyPrefix,
	type AppearanceAssembly,
	type AppearanceResource,
	type DressCatalog,
	type WornItem
} from "@/engine/foundation/animation/equipment-appearance";
import type { ModelParticle } from "@/engine/foundation/animation/model-particles";
import { radians } from "@/engine/foundation/math/angles";
import { compoundPart } from "@/engine/foundation/rendering/compound-part";

// Above both the unsigned wire GID range and the party portrait range.
export const MALL_PREVIEW_GID = 0x200000000;
// The costume-free inventory doll's parts (presentation-finalize.ts
// costumeFreeDoll): its body takes the local gid, its children this band,
// clear of the mannequin's few children above MALL_PREVIEW_GID.
export const COSTUME_DOLL_CHILD_GID = MALL_PREVIEW_GID + 0x10000;
const APPEARANCE_EQUIPMENT_SLOTS = 9;
// Character creation's body scale: 0.94 plus 0.03 a step.
const SHAPE_SCALE_BASE = .94;
const SHAPE_SCALE_STEP = .03;
const SHAPE_MAX_STEP = 4;

/*
================
MallPreviewFrame
================
*/
interface MallPreviewFrame {
	readonly resource: AppearanceResource & { readonly glb: string; };
	readonly dress: DressCatalog;
	readonly equipment: readonly WornItem[];
	readonly avatars: readonly { readonly refObjId: number; }[];
	readonly seconds: number;
	readonly source?: CharacterActor;
	// The skin change window's shape byte: height low, volume high.
	readonly shape?: number;
	// The body's gid; absent, the mannequin's MALL_PREVIEW_GID.
	readonly gid?: number;
}

/*
================
MallSkin

The body the skin change window shows.
================
*/
export interface MallSkin {
	readonly model: number;
	readonly shape: number;
}

/*
================
createMallPreview

One dressed clone of the player. The Item Mall's mannequin presents it
as MALL_PREVIEW_GID; the inventory doll's costume-free copy presents it
under the frame's gid (the local player's) with its children from
childBase.
================
*/
export function createMallPreview( childBase = MALL_PREVIEW_GID ) {
	let request: readonly number[] | null = null;
	let skin: MallSkin | null = null;
	let catalog: DressCatalog | undefined;
	let body = "";
	let state: MallPreviewState = { wearable: [] };
	let planned: { signature: string; assembly: AppearanceAssembly; model: string; paths: string[]; } | null = null;
	let committed: {
		actors: CharacterActor[];
		paths: string[];
		particles: readonly ModelParticle[];
	} | null = null;

	/*
	================
	reset
	================
	*/
	function reset() {
		request = null;
		skin = null;
		catalog = undefined;
		body = "";
		state = { wearable: [] };
		planned = null;
		committed = null;
	}

	return {
		/*
		================
		request
		================
		*/
		request( items: readonly number[] | null, body: MallSkin | null = null ) {
			if ( items === null && body === null ) {
				if ( request !== null ) reset();
				return;
			}
			request = [ ...(items ?? []) ];
			skin = body;
		},
		/*
		================
		skin
		================
		*/
		skin: () => skin,
		/*
		================
		step

		Use the same body coverage, default garments and auxiliary sockets as
		world equipment. The render-only identities never enter simulation.
		================
		*/
		step(
			frame: MallPreviewFrame,
			resources: { ready( path: string ): boolean; plan( paths: readonly string[] ): boolean; },
			renderer: Pick<Renderer, "setCharacterAssembly" | "enchantSparks">
		): readonly CharacterActor[] {
			if ( request === null ) return [];
			// Port-only, not native: the Experimental enchant sparks, from
			// the same renderer answer the world dresses by - the mannequin
			// clones the player, weapon included (#3145).
			const enchantSparks = renderer.enchantSparks?.() === true;
			const prefix = bodyPrefix( frame.resource.codename );
			if ( catalog !== frame.dress || body !== prefix ) {
				const changedBody = body !== "" && body !== prefix;
				catalog = frame.dress;
				body = prefix;
				state = {
					wearable: Object.entries( frame.dress.equipment ?? {} ).filter( ( [, row] ) =>
						row.avatarSlot !== undefined && row.bodies[prefix] !== undefined
					).map( ( [id] ) => Number( id ) )
				};
				// A body change precedes the next UI publication; retire incompatible
				// local choices immediately instead of failing the character frame.
				if ( changedBody ) request = request.filter( id => state.wearable.includes( id ) );
				planned = null;
				committed = null;
			}
			if ( committed ) resources.plan( committed.paths );
			const avatars = new Map<number, { refObjId: number; }>();
			for ( const item of frame.avatars ) {
				const slot = frame.dress.equipment?.[String( item.refObjId )]?.avatarSlot;
				if ( slot === undefined ) throw Error( "Missing mannequin avatar slot " + item.refObjId );
				avatars.set( slot, item );
			}
			for ( const id of request ) {
				if ( !state.wearable.includes( id ) ) throw Error( "Invalid mannequin garment " + id );
				avatars.set( frame.dress.equipment![String( id )]!.avatarSlot!, { refObjId: id } );
			}
			const signature = JSON.stringify( [
				frame.resource.glb,
				frame.equipment.filter( item => item.slot >= 0 && item.slot < APPEARANCE_EQUIPMENT_SLOTS ).map(
					item => [ item.slot, item.refObjId, item.plus ]
				),
				[ ...avatars.values() ],
				Number( enchantSparks )
			] );
			if ( !planned || planned.signature !== signature ) {
				const assembly = assembleEquipmentAppearance( {
					resource: frame.resource,
					dress: frame.dress,
					equipment: frame.equipment,
					avatars: [ ...avatars.values() ],
					hwanHair: false,
					mounted: false,
					weaponHidden: false,
					shieldHidden: false,
					attachmentsHidden: false,
					fortressIndex: -1,
					player: true,
					ownerless: true,
					committedWear: [],
					freezeWear: false,
					enchantSparks
				} );
				planned = {
					signature,
					assembly,
					model: "mall:" + frame.resource.glb + ":" + JSON.stringify( assembly.parts ),
					paths: [
						frame.resource.glb,
						...assembly.parts.map( part => part.model ),
						...assembly.auxiliary.map( part => part.entry.glb )
					]
				};
			}
			// ready admits every missing source incrementally under the shared budget.
			if ( planned.paths.map( path => resources.ready( path ) ).every( Boolean ) ) {
				renderer.setCharacterAssembly( planned.model, frame.resource.glb, planned.assembly.parts );
				const gid = frame.gid ?? MALL_PREVIEW_GID;
				const actor: CharacterActor = {
					gid,
					model: planned.model,
					pose: { regionId: 0, x: 0, y: 0, z: 0, yaw: radians( 0 ) },
					clip: "stand",
					previewClip: frame.source?.previewClip,
					bodyVolume: frame.shape === undefined ? frame.source?.bodyVolume : {
						index: Math.min( SHAPE_MAX_STEP, frame.shape >>> 4 & 15 ),
						female: frame.resource.codename.includes( "_WOMAN_" )
					},
					time: frame.seconds,
					loop: true,
					scale: frame.shape === undefined ?
						1 :
						Math.fround(
							SHAPE_SCALE_BASE + Math.min( SHAPE_MAX_STEP, frame.shape & 15 ) * SHAPE_SCALE_STEP
						),
					pickable: false
				};
				// The mannequin is one compound too, so its children take
				// compoundPart; the preview actor carries no tint and its
				// parts cast no attachment shadow, so both arrive unset,
				// exactly as the hand-built fields had them.
				const children: CharacterActor[] = planned.assembly.auxiliary.map( ( { entry }, index ) => ({
					...compoundPart( actor, gid, entry.bone ),
					gid: childBase + index + 1,
					model: entry.glb,
					clip: entry.clips.includes( "stand" ) ? "stand" : entry.clips[0]!,
					time: frame.seconds
				}) );
				committed = {
					actors: [ actor, ...children ],
					paths: planned.paths,
					particles: planned.assembly.particles
				};
				if ( state.gid === undefined ) state = { ...state, gid };
			}
			return committed?.actors ?? [];
		},
		/*
		================
		glow

		The committed mannequin's emission holder for the portrait pass:
		its body actor and the committed outfit assembly's particles (the
		rare items' glows the assembler resolved). The particles are the
		assembly's own array, so an unchanged outfit keeps its emitter
		identities across frames (the #2416 rule); a new commit swaps
		them with the outfit, and no commit yet offers nothing.
		================
		*/
		glow(): { actor: CharacterActor; particles: readonly ModelParticle[]; } | null {
			return committed ?
				{ actor: committed.actors[0]!, particles: committed.particles } :
				null;
		},
		/*
		================
		state
		================
		*/
		state: () => state,
		/*
		================
		plannedPaths

		The sources the standing try-on is dressed from, planned or
		committed: the frame declares them beside the wearer's own worn
		sources, so an outfit the player just asked for takes the next
		free load slot ahead of the crowd's actors instead of waiting
		behind them frame after frame (#5919).
		================
		*/
		plannedPaths() {
			return planned?.paths ?? committed?.paths ?? [];
		},
		reset
	};
}

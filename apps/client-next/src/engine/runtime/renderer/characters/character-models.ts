/*
===========================================================================

character-models.ts - resident character models, their textures and
residency

Owns every model the renderer can draw (ModelResource): owned decoded
sources, borrowed ones and assembled views, with their byte charge, image
draws, pick boxes and bind bounds. Residency keeps what the retained,
published and portrait actors use and what was requested since the last
publication; the rest retires. A hidden tab runs no prepare pass yet keeps
admitting the actors it presents, so admission relieves residency itself
(BUG-070); the GPU half waits for the next visible frame.

===========================================================================
*/
import type { CharacterActor, CharacterAttachment, CharacterModel } from "@/engine/contracts/character";
import type { WorldTexture } from "@/engine/contracts/texture";
import { isEffectProgramModel } from "@/engine/foundation/assets/effect-programs";
import { bindNativeClip, type NativeClip } from "@/engine/foundation/animation/native-clip";
import {
	createCharacterRenderPlan,
	isCharacterAnimationExtension
} from "@/engine/foundation/animation/character-render-plan";
import { characterBindBounds, characterPickVolume } from "@/engine/foundation/animation/character-pick-volume";
import { characterRadius, createCharacterBoundsCache } from "@/engine/foundation/animation/character-bounds";
import {
	CHARACTER_ASSEMBLIES,
	CHARACTER_MODELS,
	CHARACTER_RESIDENT_BYTES,
	characterBytes,
	type createCharacterPlanCaches
} from "@/engine/foundation/animation/character-budget";
import type { PickBounds } from "@/engine/foundation/rendering/picking";
import type { GeometryCommands, ImageCommands, ImageDraw } from "../internal/gpu-contract";
import { assembleCharacter } from "./character-assembly";
import type { ActorPublication } from "./actor-publication";
import type { CharacterBatches } from "./character-batches";
import type { MaterialClocks, ModelResource } from "./character-types";

// The clips one body may admit.
const MAX_CLIPS = 512;

type PlanCaches = ReturnType<typeof createCharacterPlanCaches>;

/*
================
closeImages

Closes the images this renderer owns; a texture kind is not a bitmap.
================
*/
function closeImages( images: readonly WorldTexture[] ) {
	for ( const image of images ) {
		if ( !("kind" in image) ) image.close();
	}
}

/*
================
ModelPorts

The owners residency reads and retires through.
================
*/
export type ModelPorts = {
	planCaches: PlanCaches;
	batches: CharacterBatches;
	publication: ActorPublication;
	materialClocks: MaterialClocks;
};

/*
================
createCharacterModels
================
*/
export function createCharacterModels( ports: ModelPorts ) {
	const { planCaches, batches, publication, materialClocks } = ports;
	const models = new Map<string, ModelResource>();
	const textures = new Map<WorldTexture, ImageDraw>();
	// Per-geometry radius work: an assembled character reuses its parts'.
	const bounds = createCharacterBoundsCache();
	// ownedModels counts the owned entries of models (decoded sources); the
	// rest are borrowed or assembled views, so their count is the difference.
	let residentBytes = 0, ownedModels = 0, residencyPasses = 0;
	// Residency depends on model membership, not interpolated poses or
	// clocks.
	let residencyDirty = true, materialsClocked = false, disposed = false;
	let retained: Set<string> | null = null;
	// Assembly requests precede actor publication. Protect every requested
	// assembly, including cache hits, until that publication takes ownership.
	const requestedAssemblies = new Set<string>();
	// Per admitted model: the native pick box, and the bind bounds that size
	// labels and shadows. The pick box is immutable for the model's
	// lifetime. The bind bounds are the clip-less rest pose, which reads
	// only the nodes and primitives; a clip admission replaces every
	// assembly's model object but keeps both arrays, so they are keyed by
	// those arrays. Keyed by model, each admitted clip re-posed every
	// assembly of its body: 1.3 ms a frame in a 200-player town (2026-10-21).
	const pickVolumes = new WeakMap<CharacterModel, PickBounds>();
	const bindBounds = new WeakMap<
		CharacterModel["primitives"],
		{ nodes: CharacterModel["nodes"]; bounds: PickBounds; }
	>();

	/*
	================
	resourceOf

	A resident entry for model under id.
	================
	*/
	function resourceOf( id: string, model: CharacterModel, images: WorldTexture[], owned: boolean ): ModelResource {
		return {
			model,
			plan: createCharacterRenderPlan( model, planCaches ),
			effect: isEffectProgramModel( id ),
			images,
			textures: [],
			owned,
			bytes: 0,
			radius: characterRadius( model, bounds )
		};
	}

	/*
	================
	residencyKeep

	The retained, published and portrait models, their dependencies, and
	the sources a caller is about to use.
	================
	*/
	function residencyKeep( inUse: readonly CharacterActor[], pending: readonly string[] = [] ) {
		const keep = new Set( [
			...(retained ?? []),
			...requestedAssemblies,
			...pending,
			...inUse.map( actor => actor.model ),
			...publication.portraits().map( actor => actor.model )
		] );
		for ( const id of keep ) {
			for ( const dependency of models.get( id )?.dependencies ?? [] ) keep.add( dependency );
		}
		return keep;
	}

	/*
	================
	forgetModel

	Drops one model's CPU residency: owned images close and the counts fall.
	================
	*/
	function forgetModel( id: string, resource: ModelResource ) {
		if ( resource.owned ) {
			closeImages( resource.images );
			ownedModels--;
		}
		models.delete( id );
		residentBytes -= resource.bytes;
	}

	/*
	================
	retireModels

	Drops the models and assemblies no retained, published or portrait
	actor uses. CPU bookkeeping only: their batches' draws wait for the
	next full prepare pass, so this may run between frames.
	================
	*/
	function retireModels( inUse: readonly CharacterActor[], pending: readonly string[] = [] ) {
		if ( !retained ) return;
		const keep = residencyKeep( inUse, pending );
		for ( const [id, resource] of models ) {
			if ( keep.has( id ) ) continue;
			batches.retireModel( id );
			forgetModel( id, resource );
		}
	}

	/*
	================
	relieveResidency

	A model or assembly at its budget first retires what nothing uses.
	pending names the sources the caller is about to use, which this step's
	retain may not list yet.
	================
	*/
	function relieveResidency( pending: readonly string[] = [] ) {
		retireModels( publication.actors(), pending );
		residencyDirty = true;
	}

	/*
	================
	releaseUnusedTextures

	Releases the image draws no resident model reads.
	================
	*/
	function releaseUnusedTextures( images: ImageCommands ) {
		const liveImages = new Set( [ ...models.values() ].flatMap( resource => resource.images ) );
		for ( const [bitmap, draw] of textures ) {
			if ( liveImages.has( bitmap ) ) continue;
			images.release( draw );
			textures.delete( bitmap );
		}
	}

	/*
	================
	releaseUnkept

	Releases every model the frame does not keep, batches first.
	================
	*/
	function releaseUnkept( geometry: GeometryCommands, frameActors: readonly CharacterActor[] ) {
		if ( !retained ) return;
		const keep = residencyKeep( frameActors );
		for ( const [id, resource] of models ) {
			if ( keep.has( id ) ) continue;
			batches.releaseModel( geometry, id );
			forgetModel( id, resource );
		}
	}

	/*
	================
	refreshRows

	Rebuilds the plan of model id and of every assembly over it for a new
	clip catalogue; returns the keys rebuilt.
	================
	*/
	function refreshRows( id: string, clips: CharacterModel["clips"] ): string[] {
		const rebuilt: string[] = [];
		for ( const [key, row] of models ) {
			if ( key !== id && row.dependencies?.[0] !== id ) continue;
			row.model = { ...row.model, clips };
			row.plan = createCharacterRenderPlan( row.model, planCaches );
			// Admission precedes visibility; include new root motion before any
			// actor or outgoing layer can sample the appended catalog.
			row.radius = Math.max( row.radius, characterRadius( row.model, bounds ) );
			rebuilt.push( key );
		}
		return rebuilt;
	}

	/*
	================
	admitAssembly

	Checks an assembly may be admitted: a free slot (relieving residency
	first) and a resident body.
	================
	*/
	function admitAssembly( base: string, parts: readonly CharacterAttachment[] ): ModelResource {
		if ( models.size - ownedModels >= CHARACTER_ASSEMBLIES ) {
			relieveResidency( [ base, ...parts.map( part => part.model ) ] );
		}
		if ( models.size - ownedModels >= CHARACTER_ASSEMBLIES ) {
			throw new Error( "Character assembly residency exceeds budget" );
		}
		const body = models.get( base );
		if ( !body ) throw new Error( "Assembly body is not admitted" );
		return body;
	}

	/*
	================
	admitOwned

	Admits an owned source; throws when the budget stays full.
	================
	*/
	function admitOwned( id: string, model: CharacterModel, images: WorldTexture[] ) {
		const bytes = characterBytes( model, images );
		const full = () => ownedModels >= CHARACTER_MODELS || residentBytes + bytes > CHARACTER_RESIDENT_BYTES;
		if ( full() ) relieveResidency();
		if ( full() ) throw new Error( "Character model residency exceeds budget" );
		const admitted = structuredClone( model );
		const resource = resourceOf( id, admitted, [ ...images ], true );
		resource.bytes = bytes;
		resource.radius = characterRadius( model, bounds );
		models.set( id, resource );
		residentBytes += bytes;
		ownedModels++;
		residencyDirty = true;
	}

	return {
		get: ( id: string ) => models.get( id ),
		has: ( id: string ) => models.has( id ),
		values: () => models.values(),
		dirty: () => residencyDirty,
		passes: () => residencyPasses,
		materialsClocked: () => materialsClocked,
		markDirty() {
			residencyDirty = true;
		},
		/*
		================
		published

		A publication took ownership of the requested assemblies.
		================
		*/
		published() {
			requestedAssemblies.clear();
		},
		/*
		================
		pickVolumeOf
		================
		*/
		pickVolumeOf( model: CharacterModel ): PickBounds {
			let volume = pickVolumes.get( model );
			if ( !volume ) {
				volume = characterPickVolume( model );
				pickVolumes.set( model, volume );
			}
			return volume;
		},
		/*
		================
		bindBoundsOf
		================
		*/
		bindBoundsOf( model: CharacterModel ): PickBounds {
			let entry = bindBounds.get( model.primitives );
			if ( !entry || entry.nodes !== model.nodes ) {
				// Without clips the pose registers none: the rest pose never reads them.
				entry = { nodes: model.nodes, bounds: characterBindBounds( { ...model, clips: [] } ) };
				bindBounds.set( model.primitives, entry );
			}
			return entry.bounds;
		},
		/*
		================
		radiusOf

		model's all-clip radius for clips, from the shared bounds cache.
		================
		*/
		radiusOf: ( model: CharacterModel ): number => characterRadius( model, bounds ),
		/*
		================
		residentTextures

		Uploads a model's images once; later batches share the draws.
		================
		*/
		residentTextures( resource: ModelResource, images: ImageCommands ) {
			if ( resource.textures.length ) return;
			resource.textures = resource.images.map( image => {
				let draw = textures.get( image );
				if ( !draw ) {
					draw = images.upload( image );
					textures.set( image, draw );
				}
				return draw;
			} );
		},
		/*
		================
		retireResidency

		Releases models, batches and textures no retained or framed actor
		uses, and notes whether any framed actor has material clocks.
		================
		*/
		retireResidency( geometry: GeometryCommands, images: ImageCommands, frameActors: readonly CharacterActor[] ) {
			residencyPasses++;
			batches.releaseRetired( geometry );
			releaseUnkept( geometry, frameActors );
			releaseUnusedTextures( images );
			materialsClocked = frameActors.some( actor => models.get( actor.model )?.plan.materialClocked );
			if ( !materialsClocked ) materialClocks.reset();
			residencyDirty = false;
		},
		/*
		================
		retain

		Records the sources and assemblies that must survive the next prepare
		pass. A new set each call, not a long-lived scratch cleared and
		refilled every frame: V8 allocates a long-lived set's next table in
		the old generation, where only a full collection frees it.
		================
		*/
		retain( ids: readonly string[] ) {
			const next = new Set( ids );
			if ( retained && retained.size === next.size && ids.every( id => retained!.has( id ) ) ) return;
			retained = next;
			residencyDirty = true;
		},
		/*
		================
		borrowModel

		Retains a borrowed source without taking ownership of its image lifetime.
		================
		*/
		borrowModel( id: string, model: CharacterModel, images: readonly WorldTexture[] ) {
			if ( disposed || models.has( id ) ) throw Error( "Invalid borrowed character resource" );
			models.set( id, resourceOf( id, model, [ ...images ], false ) );
			residencyDirty = true;
		},
		/*
		================
		model

		Admits source bytes once; every rejection releases only owned bitmap
		resources.
		================
		*/
		model( id: string, model: CharacterModel, images: WorldTexture[] ) {
			if ( disposed || models.has( id ) ) {
				closeImages( images );
				if ( disposed ) throw new Error( "Characters disposed" );
				return;
			}
			try {
				admitOwned( id, model, images );
			} catch ( error ) {
				closeImages( images );
				throw error;
			}
		},
		/*
		================
		assembly

		Composes equipment from resident sources without duplicating their
		image ownership.
		================
		*/
		assembly( id: string, base: string, parts: readonly CharacterAttachment[] ) {
			if ( disposed ) throw new Error( "Characters disposed" );
			if ( models.has( id ) ) {
				requestedAssemblies.add( id );
				return;
			}
			const body = admitAssembly( base, parts );
			const assembled = assembleCharacter( body, parts, models );
			const resource = resourceOf( id, assembled.model, assembled.images, false );
			resource.dependencies = [ base, ...parts.map( part => part.model ) ];
			models.set( id, resource );
			requestedAssemblies.add( id );
			residencyDirty = true;
		},
		/*
		================
		animation

		Admits a native clip and updates the retained source charge before
		binding it. Returns the body's bytes and the model keys whose plans
		were rebuilt. A new action must not reset every standing peer's pose,
		cloth or resident geometry: skeleton bindings and buffer layouts are
		unchanged.
		================
		*/
		animation( id: string, name: string, source: NativeClip ): { bytes: number; rebuilt: string[]; } {
			const base = models.get( id );
			if ( disposed || !base?.owned ) throw Error( "Animation body is not admitted" );
			if ( base.plan.clips.has( name ) ) return { bytes: base.bytes, rebuilt: [] };
			if ( base.model.clips.length >= MAX_CLIPS ) throw Error( "Character animation count budget" );
			const clip = bindNativeClip( structuredClone( source ), name, base.model.nodes ),
				model = { ...base.model, clips: [ ...base.model.clips, clip ] },
				bytes = characterBytes( model, base.images );
			// Hidden presentation can drop cache entries without a GPU prepare.
			// Reclaim those charges before rejecting growth of the active body.
			if ( residentBytes + bytes - base.bytes > CHARACTER_RESIDENT_BYTES ) relieveResidency( [ id ] );
			if ( residentBytes + bytes - base.bytes > CHARACTER_RESIDENT_BYTES ) {
				throw Error( "Character animation residency budget" );
			}
			residentBytes += bytes - base.bytes;
			base.bytes = bytes;
			return { bytes, rebuilt: refreshRows( id, model.clips ) };
		},
		/*
		================
		extendBorrowedAnimations

		Portraits own evaluators and draws but borrow the world's clip
		catalogue. Refreshes only an append-only catalogue with identical
		source topology; true when it changed.
		================
		*/
		extendBorrowedAnimations( id: string, model: CharacterModel ): boolean {
			const resource = models.get( id );
			if ( !resource || resource.owned || !isCharacterAnimationExtension( resource.model, model ) ) {
				throw Error( "Invalid borrowed animation extension" );
			}
			if ( resource.model === model ) return false;
			// Borrowed catalogues follow the same envelope lifetime as owned ones.
			resource.radius = Math.max( resource.radius, characterRadius( model, bounds ) );
			resource.model = model;
			resource.plan = createCharacterRenderPlan( model, planCaches );
			return true;
		},
		/*
		================
		invalidate

		Drops the device-bound image draws; CPU sources stay for restoration.
		================
		*/
		invalidate() {
			textures.clear();
			for ( const resource of models.values() ) resource.textures = [];
		},
		/*
		================
		dispose

		Closes owned images and releases every image draw; borrowed sources
		remain with their owner.
		================
		*/
		dispose( images: ImageCommands | null ) {
			disposed = true;
			residentBytes = 0;
			ownedModels = 0;
			for ( const resource of models.values() ) {
				if ( resource.owned ) closeImages( resource.images );
			}
			for ( const draw of textures.values() ) images?.release( draw );
			textures.clear();
			models.clear();
			retained?.clear();
			retained = null;
			requestedAssemblies.clear();
		}
	};
}

export type CharacterModels = ReturnType<typeof createCharacterModels>;

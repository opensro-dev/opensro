import { createHarbour } from "@/engine/foundation/gameplay/harbour";
/*
===========================================================================

character-models.ts - resident character models, their textures and
residency

Owns every model the renderer can draw (ModelResource): owned decoded
sources, borrowed ones and assembled views, with their byte charge, image
draws, pick boxes and bind bounds. Residency is refcounted: the retained
dress set, the assemblies requested since the last publication and the
published and portrait actors (by model multiset) each hold the models
they name, a held model holds its dependency closure, and a model
retires when its last hold goes. A hidden tab runs no prepare pass yet
keeps admitting the actors it presents, so admission relieves residency
itself (BUG-070); the GPU half waits for the next visible frame.

===========================================================================
*/
import { withSilkMotion } from "@/engine/foundation/animation/kali-motion";
import { withDartThrow } from "@/engine/foundation/animation/dart-throw";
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
	for ( let imageIndex = 0, imageList = images; imageIndex < imageList.length; imageIndex++ ) {
		const image = imageList[imageIndex]!;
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
export function createCharacterModels( ports: ModelPorts, harbour = createHarbour() ) {
	const { meals: { withDining }, pipa: { withPipa } } = harbour;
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
	// A temporary hold lasts only through the normal residency sweep.
	// Admission pressure (relieveResidency) can evict every idle model.
	const idleSources: string[] = [];
	let sweepIdle = false;
	let retained: Set<string> | null = null;
	// Assembly requests precede actor publication. Protect every requested
	// assembly, including cache hits, until that publication takes ownership.
	const requestedAssemblies = new Set<string>();
	// Sources admitted since the frame last settled them (settleAdmitted):
	// a relief must not sweep what a caller already counts as loaded.
	const admittedUnnamed = new Set<string>();
	// Residency holds by model id: the retained set, the requested
	// assemblies and the actors' models each hold what they name, and a
	// held model holds its dependency closure (holdModel). A model whose
	// count reaches zero retires at the next sweep.
	const kept = new Map<string, number>();
	// The published and portrait actors' models, counted per hold sync:
	// each model's count at the current and previous sync, stamped with
	// the sync that counted it, so a sync allocates no map of its own.
	const actorModelStamps = new Map<string, { count: number; prev: number; sync: number; }>();
	let actorSync = 0;
	// The models the current and the previous sync counted.
	const actorTouched: string[] = [], actorTouchedLast: string[] = [];
	// Resident models per image; an image draw outlives its last model.
	const textureHolds = new Map<WorldTexture, number>();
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
	adjustKept

	One raw hold more or less on id; the count it leaves behind. Zero
	deletes: a missing id is an unheld one.
	================
	*/
	function adjustKept( id: string, delta: number ): number {
		const count = (kept.get( id ) ?? 0) + delta;
		if ( count > 0 ) kept.set( id, count );
		else kept.delete( id );
		return count;
	}

	/*
	================
	closureIds

	A resident resource's transitive dependencies, each once: assemblies
	name their body and part sources, sources name none. Collected with
	an explicit stack, and naming a dependency counts whether or not it
	is resident yet (noteAdmitted takes its closure when it arrives).
	================
	*/
	function closureIds( resource: ModelResource ): string[] {
		const out: string[] = [], seen = new Set<string>(), walk = [ ...(resource.dependencies ?? []) ];
		while ( walk.length ) {
			const id = walk.pop()!;
			if ( seen.has( id ) ) continue;
			seen.add( id );
			out.push( id );
			const dependency = models.get( id );
			if ( dependency?.dependencies ) walk.push( ...dependency.dependencies );
		}
		return out;
	}

	/*
	================
	shiftClosure

	Holds or releases a resource's whole closure at once. The closure is
	flattened, so its members' own closures are already inside it and
	their closureHeld flags stay untouched.
	================
	*/
	function shiftClosure( resource: ModelResource, delta: number ) {
		for ( let idIndex = 0, idList = closureIds( resource ); idIndex < idList.length; idIndex++ ) {
			const id = idList[idIndex]!;
			adjustKept( id, delta );
		}
	}

	/*
	================
	holdModel

	One more hold on id. The crossing from zero takes the model's
	dependency closure with it, once, while the resource is resident;
	a model admitted later takes it at admission (noteAdmitted).
	================
	*/
	function holdModel( id: string ) {
		if ( (kept.get( id ) ?? 0) > 0 ) {
			adjustKept( id, 1 );
			return;
		}
		adjustKept( id, 1 );
		const resource = models.get( id );
		if ( resource && !resource.closureHeld ) {
			resource.closureHeld = true;
			shiftClosure( resource, 1 );
		}
	}

	/*
	================
	dropModel

	One hold less on id; the drop to zero releases the closure it took.
	An id nobody holds drops nothing (the holders pair their calls).
	================
	*/
	function dropModel( id: string ) {
		if ( !(kept.get( id ) ?? 0) ) return;
		if ( adjustKept( id, -1 ) > 0 ) return;
		const resource = models.get( id );
		if ( resource?.closureHeld ) {
			resource.closureHeld = false;
			shiftClosure( resource, -1 );
		}
	}

	/*
	================
	countActorModels

	Counts rows' models into the current sync's stamps.
	================
	*/
	function countActorModels( rows: readonly CharacterActor[] ) {
		for ( let actorIndex = 0, actorList = rows; actorIndex < actorList.length; actorIndex++ ) {
			const actor = actorList[actorIndex]!;
			let entry = actorModelStamps.get( actor.model );
			if ( !entry ) {
				entry = { count: 0, prev: 0, sync: 0 };
				actorModelStamps.set( actor.model, entry );
			}
			if ( entry.sync !== actorSync ) {
				entry.prev = entry.sync === actorSync - 1 ? entry.count : 0;
				entry.count = 0;
				entry.sync = actorSync;
				actorTouched.push( actor.model );
			}
			entry.count++;
		}
	}

	/*
	================
	syncActorHolds

	Reconciles the actor holds with the published and portrait actors:
	models entering the multiset are held, models leaving it released.
	Runs at retirements and at admission relief (a hidden tab admits
	without a prepare pass, BUG-070), not once per frame.
	================
	*/
	function syncActorHolds( frameActors: readonly CharacterActor[] ) {
		actorSync++;
		actorTouched.length = 0;
		countActorModels( frameActors );
		countActorModels( publication.portraits() );
		for ( let idIndex2 = 0, idList2 = actorTouched; idIndex2 < idList2.length; idIndex2++ ) {
			const id = idList2[idIndex2]!;
			const entry = actorModelStamps.get( id )!;
			let delta = entry.count - entry.prev;
			while ( delta > 0 ) {
				holdModel( id );
				delta--;
			}
			while ( delta < 0 ) {
				dropModel( id );
				delta++;
			}
		}
		for ( let idIndex3 = 0, idList3 = actorTouchedLast; idIndex3 < idList3.length; idIndex3++ ) {
			const id = idList3[idIndex3]!;
			const entry = actorModelStamps.get( id );
			if ( !entry || entry.sync === actorSync ) continue;
			let count = entry.count;
			while ( count-- > 0 ) dropModel( id );
			actorModelStamps.delete( id );
		}
		actorTouchedLast.length = 0;
		actorTouchedLast.push( ...actorTouched );
	}

	/*
	================
	noteAdmitted

	Bookkeeping for a model entering residency: each of its images
	gains a resident holder, and a model that arrives already held
	(retained or requested before it decoded) takes its closure now.
	================
	*/
	function noteAdmitted( id: string, resource: ModelResource ) {
		for ( const image of new Set( resource.images ) ) {
			textureHolds.set( image, (textureHolds.get( image ) ?? 0) + 1 );
		}
		if ( (kept.get( id ) ?? 0) > 0 && !resource.closureHeld ) {
			resource.closureHeld = true;
			shiftClosure( resource, 1 );
		}
	}

	/*
	================
	requestAssembly

	Protects an assembly from its request until the publication takes
	ownership (published), cache hits included: one hold per id, so
	repeated requests pair with the single release at publication.
	================
	*/
	function requestAssembly( id: string ) {
		if ( requestedAssemblies.has( id ) ) return;
		requestedAssemblies.add( id );
		holdModel( id );
	}

	/*
	================
	forgetModel

	Drops one model's CPU residency: owned images close and the counts
	fall. A swept model holds nothing (its count is zero), so its
	closure is already released; the flag check only keeps the pairing
	honest if that ever changes. Its images lose their resident holder.
	================
	*/
	function forgetModel( id: string, resource: ModelResource ) {
		if ( resource.closureHeld ) {
			resource.closureHeld = false;
			shiftClosure( resource, -1 );
		}
		for ( const image of new Set( resource.images.concat( resource.kaliImages ?? [] ) ) ) {
			const count = (textureHolds.get( image ) ?? 0) - 1;
			if ( count > 0 ) textureHolds.set( image, count );
			else textureHolds.delete( image );
		}
		if ( resource.owned ) {
			closeImages( resource.images );
			ownedModels--;
		}
		models.delete( id );
		residentBytes -= resource.bytes;
	}

	/*
	================
	forgetUnkept

	Releases every model no hold keeps, batches first. With geometry
	null the release is CPU bookkeeping only: the batches' draws wait
	for the next full prepare pass, so this may run between frames.
	Until the dress owner first retains (retained null), nothing
	retires: startup admissions must not sweep what nobody has named.
	================
	*/
	function forgetUnkept( geometry: GeometryCommands | null, assembliesOnly = false ) {
		if ( !retained ) return;
		for ( const [id, resource] of models ) {
			if ( kept.has( id ) || (assembliesOnly && resource.owned) ) continue;
			if ( geometry ) batches.releaseModel( geometry, id );
			else batches.retireModel( id );
			forgetModel( id, resource );
		}
	}

	/*
	================
	settleAdmitted

	Only the next source publication can release these holds. In a split
	crowd frame the GPU still draws the previous actors after prepareEvents
	has admitted a new hit effect but before completeStaged assembles it.
	A draw or a budget sweep cannot decide whether that source is unused.
	================
	*/
	function settleAdmitted() {
		for ( const id of admittedUnnamed ) dropModel( id );
		admittedUnnamed.clear();
	}

	/*
	================
	relieveResidency

	A model or assembly at its budget first retires what nothing uses.
	pending names the sources the caller is about to use, which this
	step's retain may not list yet: they are held for the sweep only.
	================
	*/
	function relieveResidency( pending: readonly string[] = [], assembliesOnly = false ) {
		syncActorHolds( publication.actors() );
		for ( let idIndex4 = 0, idList4 = pending; idIndex4 < idList4.length; idIndex4++ ) {
			const id = idList4[idIndex4]!;
			holdModel( id );
		}
		forgetUnkept( null, assembliesOnly );
		for ( let idIndex5 = 0, idList5 = pending; idIndex5 < idList5.length; idIndex5++ ) {
			const id = idList5[idIndex5]!;
			dropModel( id );
		}
		residencyDirty = true;
	}

	/*
	================
	releaseUnusedTextures

	Releases the image draws no resident model reads.
	================
	*/
	function releaseUnusedTextures( images: ImageCommands ) {
		for ( const [bitmap, draw] of textures ) {
			if ( textureHolds.has( bitmap ) ) continue;
			images.release( draw );
			textures.delete( bitmap );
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
			// Source models do not consume assembly slots. Retiring one
			// here can discard another actor's freshly decoded body or
			// equipment before this frame publishes its retention set.
			relieveResidency( [ base, ...parts.map( part => part.model ) ], true );
		}
		if ( models.size - ownedModels >= CHARACTER_ASSEMBLIES ) {
			throw new Error( "Character assembly residency exceeds budget" );
		}
		const body = models.get( base );
		if ( !body ) {
			throw new Error(
				`Assembly body is not admitted: ${base.slice( 0, 180 )} (retained=${
					retained?.has( base ) ?? false
				}, sources=${ownedModels})`
			);
		}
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
		noteAdmitted( id, resource );
		residentBytes += bytes;
		ownedModels++;
		residencyDirty = true;
		if ( !retained?.has( id ) ) {
			holdModel( id );
			admittedUnnamed.add( id );
		}
	}

	return {
		get: ( id: string ) => models.get( id ),
		ensureTavernClip( id: string, clip: string ) {
			const row = models.get( id );
			if ( !row || row.plan.clips.has( clip ) ) return [];
			const source = row.dependencies?.[0] ?? id, base = models.get( source );
			if ( !base?.owned || base.model.clips.length >= MAX_CLIPS ) return [];
			const model = clip === "inn-service" || clip === "inn-bench" || clip === "inn-cushion" ?
				withDining( base.model, clip ) :
				clip === "kali-pipa" ?
				withPipa( base.model ) :
				clip === "kali-silk" ?
				withSilkMotion( base.model ) :
				withDartThrow( base.model );
			if ( model === base.model ) return [];
			const bytes = characterBytes( model, base.images );
			if ( residentBytes + bytes - base.bytes > CHARACTER_RESIDENT_BYTES ) return [];
			residentBytes += bytes - base.bytes;
			base.bytes = bytes;
			return refreshRows( source, model.clips );
		},
		has: ( id: string ) => models.has( id ),
		values: () => models.values(),
		dirty: () => residencyDirty,
		sweepIdle: () => sweepIdle,
		batchDropped( id: string ) {
			if ( !kept.has( id ) ) sweepIdle = true;
		},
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
			for ( const id of requestedAssemblies ) dropModel( id );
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
		residentTextures( resource: ModelResource, images: ImageCommands, kali?: ImageBitmap[] ) {
			const upload = ( image: WorldTexture ) => {
				let draw = textures.get( image );
				if ( !draw ) {
					draw = images.upload( image );
					textures.set( image, draw );
				}
				return draw;
			};
			if ( !resource.textures.length ) resource.textures = resource.images.map( upload );
			if ( kali && !resource.kaliDraws ) {
				if ( !resource.kaliImages ) {
					resource.kaliImages = kali;
					for ( const image of kali ) textureHolds.set( image, (textureHolds.get( image ) ?? 0) + 1 );
				}
				resource.kaliDraws = resource.kaliImages.map( upload );
			}
		},
		/*
		================
		retireResidency

		Releases models, batches and textures no retained or framed actor
		uses, and notes whether any framed actor has material clocks.
		================
		*/
		retireResidency(
			geometry: GeometryCommands,
			images: ImageCommands,
			frameActors: readonly CharacterActor[],
			holdDraws = false,
			keepIdle = false
		) {
			residencyPasses++;
			if ( !holdDraws ) batches.releaseRetired( geometry );
			syncActorHolds( frameActors );
			// The batch plan already budgets and expires unused draws.
			// A source disappearing for a camera turn must not defeat that
			// cache. Include its dependency closure until the batch expires.
			sweepIdle = false;
			if ( keepIdle && retained?.size ) {
				const list = batches.list();
				for ( let i = 0; i < list.length; i++ ) {
					const id = list[i]!.model;
					if ( kept.has( id ) ) continue;
					holdModel( id );
					idleSources.push( id );
				}
			}
			try {
				forgetUnkept( holdDraws ? null : geometry );
			} finally {
				for ( let i = 0; i < idleSources.length; i++ ) dropModel( idleSources[i]! );
				idleSources.length = 0;
			}
			if ( !holdDraws ) releaseUnusedTextures( images );
			materialsClocked = frameActors.some( actor => models.get( actor.model )?.plan.materialClocked );
			if ( !materialsClocked ) materialClocks.reset();
			residencyDirty = false;
		},
		finishRetirement( geometry: GeometryCommands, images: ImageCommands ) {
			batches.releaseRetired( geometry );
			releaseUnusedTextures( images );
		},
		/*
		================
		retain

		Records the sources and assemblies that must survive the next prepare
		pass: newcomers are held, leavers released, an unchanged set is
		free. A new set each call, not a long-lived scratch cleared and
		refilled every frame: V8 allocates a long-lived set's next table in
		the old generation, where only a full collection frees it.
		================
		*/
		retain( ids: readonly string[] ) {
			const next = new Set( ids );
			const unchanged = retained && retained.size === next.size && ids.every( id => retained!.has( id ) );
			if ( retained && !unchanged ) {
				for ( const id of retained ) if ( !next.has( id ) ) dropModel( id );
			}
			if ( !unchanged ) {
				for ( const id of next ) if ( !retained?.has( id ) ) holdModel( id );
				retained = next;
			}
			if ( admittedUnnamed.size || !unchanged ) residencyDirty = true;
			settleAdmitted();
		},
		/*
		================
		borrowModel

		Retains a borrowed source without taking ownership of its image lifetime.
		================
		*/
		borrowModel( id: string, model: CharacterModel, images: readonly WorldTexture[] ) {
			if ( disposed || models.has( id ) ) throw Error( "Invalid borrowed character resource" );
			const resource = resourceOf( id, model, [ ...images ], false );
			models.set( id, resource );
			noteAdmitted( id, resource );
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
				requestAssembly( id );
				return;
			}
			const body = admitAssembly( base, parts );
			const assembled = assembleCharacter( body, parts, models );
			const resource = resourceOf( id, assembled.model, assembled.images, false );
			resource.dependencies = [ base, ...parts.map( part => part.model ) ];
			models.set( id, resource );
			noteAdmitted( id, resource );
			requestAssembly( id );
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
			for ( const resource of models.values() ) {
				resource.textures = [];
				resource.kaliDraws = undefined;
			}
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
			admittedUnnamed.clear();
		}
	};
}

export type CharacterModels = ReturnType<typeof createCharacterModels>;

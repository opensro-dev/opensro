import type { Harbour } from "@/engine/foundation/gameplay/harbour";
/*
===========================================================================

characters.ts - admitted character models, world batches and separate
portrait sources

The character renderer's owner. It composes the owners of each piece of
state and runs a prepared frame in a visible order:

	actor-publication  the published world and portrait actors
	character-models   resident models, textures and residency
	character-poses    every actor's evaluated pose
	actor-transforms   placement through mounts and attachments
	character-culling  the view test and the culling census
	character-emitters particle simulation and held clocks
	frame-actors       the frame's sampled actors and light-effect queries
	batch-plan         admission under the render budget
	character-batches  batch storage and its lifetime
	character-rows     rows, instance matrices and palettes
	character-draws    each planned batch's draws: its key, rows and primitives
	mesh-draws         mesh and cloth primitives' draws
	particle-draws     particle primitives' draws
	group-order        the batches' submission order

prepare: publish the frame's actors, retire what residency no longer
keeps, step material clocks, build the hierarchy, test held emitters,
plan, simulate emitters, retire unplanned storage, evaluate the needed
poses, then build each planned batch in submission order.

===========================================================================
*/
import type {
	ActorClocks,
	CharacterActor,
	CharacterAttachment,
	CharacterModel,
	CharacterSlots
} from "@/engine/contracts/character";
import type { Degradation } from "@/engine/contracts/network";
import type { LabelPoints } from "@/engine/foundation/ui/world-labels";
import type { PresentationRandom } from "@/engine/contracts/presentation-random";
import type { FrameWork, RenderFrameProbe } from "@/engine/contracts/runtime";
import type { DungeonBlockLight } from "@/engine/contracts/scene";
import type { WorldTexture } from "@/engine/contracts/texture";
import type { NativeClip } from "@/engine/foundation/animation/native-clip";
import { createCharacterHierarchy } from "@/engine/foundation/animation/character-hierarchy";
import { createDeferredParticles } from "@/engine/foundation/animation/deferred-particles";
import { createModelMaterialClocks } from "@/engine/foundation/animation/model-material-clock";
import { createCharacterPlanCaches } from "@/engine/foundation/animation/character-budget";
import { GRAPHIC_OPTION_CHARACTERS } from "@/engine/foundation/rendering/graphic-options";
import { prepareViewFrustum } from "@/engine/foundation/rendering/world-math";
import type { PickBounds, PickRay } from "@/engine/foundation/rendering/picking";
import type { PortraitSource } from "@/engine/contracts/portrait";
import type { GeometryCommands, GeometryDraw, ImageCommands } from "../internal/gpu-contract";
import { createActorPublication } from "./actor-publication";
import { createActorScene } from "./actor-scene";
import { createActorTransforms } from "./actor-transforms";
import { createGpuSockets } from "./gpu-sockets";
import { createBatchPlan } from "./batch-plan";
import { createCharacterBatches } from "./character-batches";
import { createCharacterCloth } from "./character-cloth";
import { createCharacterCulling } from "./character-culling";
import { createCharacterDraws } from "./character-draws";
import { createCharacterEmitters } from "./character-emitters";
import { createCharacterModels } from "./character-models";
import { createCharacterModifiers } from "./character-modifiers";
import { createCharacterPicking } from "./character-picking";
import { createCharacterPoses } from "./character-poses";
import { createCharacterQueries } from "./character-queries";
import { createCharacterRibbons } from "./character-ribbons";
import { createCharacterRows } from "./character-rows";
import type { PrepareFrame } from "./character-types";
import { actorOpacity, createFrameActors } from "./frame-actors";
import { createPortraitSources } from "./portrait-source";
import { createRenderHooks } from "./render-hooks";
import { clearRowStreams, rowStreamBytes, type RowStreams } from "./row-streams";
import { createShadowCandidates } from "./shadow-candidates";

export { BATCH_IDLE_PREPARES, BATCH_IDLE_SECONDS } from "./batch-plan";
export { createPoseOrder } from "./character-poses";
export { fillRowOpacities, fillRowPointLights } from "./row-streams";

/*
================
FrameOptions

One prepare() call's frame flags.
================
*/
type FrameOptions = {
	crowd: boolean;
	preview: boolean;
	seconds: number;
	deferredEnabled: boolean;
	night: boolean;
	dynamicAnimation: boolean;
	world: boolean;
};

/*
================
createOwners

Every owner of the renderer's state, wired to the owners it reads.
================
*/
function createOwners( random: PresentationRandom | undefined, harbour?: Harbour ) {
	const hooks = createRenderHooks(), publication = createActorPublication();
	// Per-clip and per-primitive-list pose charges: re-planning every assembly
	// of a body when a clip is admitted reads each clip's key times and each
	// primitive list's bindings once.
	const planCaches = createCharacterPlanCaches();
	const materialClocks = createModelMaterialClocks(), deferred = createDeferredParticles();
	const hierarchy = createCharacterHierarchy();
	// prepareGroup consumes this scratch synchronously before the next group.
	// Account it separately from admission: caching must not remove actors
	// that fit the existing draw budget. Actor snapshots bound both arrays.
	const rowStreams: RowStreams = {};
	const batches = createCharacterBatches( hooks );
	const models = createCharacterModels( { planCaches, batches, publication, materialClocks }, harbour );
	const poses = createCharacterPoses( models, planCaches, hooks );
	const sockets = createGpuSockets( poses );
	// The drawn actors' one persistent scene: every GPU subsystem's records.
	const scene = createActorScene();
	const transforms = createActorTransforms( poses, sockets, scene );
	const culling = createCharacterCulling( models, poses, transforms );
	const emitters = createCharacterEmitters( { models, transforms, sockets, culling, deferred } );
	const frameActors = createFrameActors( { publication, models, emitters, transforms, hierarchy, deferred } );
	const plan = createBatchPlan( { models, batches, poses, emitters, frameActors, materialClocks, hooks } );
	const rows = createCharacterRows( publication, poses, transforms, hooks );
	const draws = createCharacterDraws( {
		pipaCurl: harbour?.pipa.pipaCurl,
		models,
		batches,
		plan,
		poses,
		rows,
		emitters,
		ribbons: createCharacterRibbons( emitters, hooks ),
		cloth: createCharacterCloth( poses, planCaches, random ),
		modifiers: createCharacterModifiers( rowStreams, materialClocks ),
		rowStreams,
		materialClocks,
		hooks,
		sockets,
		scene
	} );
	return {
		hooks,
		publication,
		materialClocks,
		deferred,
		hierarchy,
		rowStreams,
		batches,
		models,
		poses,
		sockets,
		scene,
		transforms,
		culling,
		emitters,
		frameActors,
		plan,
		rows,
		draws,
		queries: createCharacterQueries( publication, models, poses, transforms ),
		picking: createCharacterPicking( publication, models, batches ),
		portraits: createPortraitSources( publication, models ),
		shadows: createShadowCandidates( publication, models, batches )
	};
}

/*
================
createCharacters

Own source resources separately from borrowed assemblies and per-frame
draw batches. world: whether this is the world's owner, the one owner of
the geometry's world-scoped GPU state: the skeleton pass's render clock
(its poses' clocked layers run on it) and the actor table (it publishes
its scene there and its culled rows are placed from it). A portrait or
doll owner prepares on the same geometry after the world, with its own
scene and at time 0: it must touch neither, or the world's walk read a
clock of 0 (weighing nothing: the T-pose) and the world's culled rows
read the doll's actor records (the player vanished with the inventory
open).
================
*/
export function createCharacters( random?: PresentationRandom, { world = true } = {}, harbour?: Harbour ) {
	const owners = createOwners( random, harbour );
	const { hooks, publication, materialClocks, deferred, hierarchy, rowStreams, batches, models } = owners;
	const scene = owners.scene;
	let pending = false;
	let queued: {
		frame: PrepareFrame;
		frusta: Float64Array[];
		planned: ReturnType<typeof owners.plan.plan>;
		view: Float32Array;
		reflection?: Float32Array;
		retire: boolean;
	} | undefined;
	let retained: {
		geometry: GeometryCommands;
		origin: number;
		view: Float32Array;
		reflection?: Float32Array;
		deferredEnabled: boolean;
		night: boolean;
		dynamicAnimation: boolean;
		output: GeometryDraw[];
	} | undefined;
	const { poses, culling, emitters, frameActors, plan, rows, draws } = owners;
	// The current scene's authored per-block dungeon lights (dungeonLights());
	// rows index it by their own dungeonBlock.
	let blockLights: readonly (readonly DungeonBlockLight[])[] | undefined;
	// Graphic option 0x16 as negated by /char (graphic-options.ts), standing
	// as SWorld_Construct seeds it. While clear, prepare submits no character
	// draws; the portrait instances are their own owners and never hear it.
	let charactersShown = true;
	let gpuAnimation: GeometryCommands["gpuAnimationStats"];
	let frameGroups = 0, disposed = false;

	/*
	================
	beginFrame

	Opens a prepared frame on every owner that counts per frame.
	================
	*/
	function beginFrame(
		geometry: GeometryCommands,
		seconds: number,
		deferredEnabled: boolean,
		night: boolean,
		phase: "reuse" | "plan" | "upload"
	) {
		if ( world && geometry.clockGpuBones ) geometry.clockGpuBones( seconds );
		if ( phase === "reuse" ) return;
		const probe = hooks.probe();
		probe?.characterBegin();
		if ( phase === "upload" ) return;
		deferred.begin( seconds, frameActors.hasDeferred() ? publication.actors() : [], deferredEnabled, night );
		poses.beginFrame( seconds, !!geometry.prepareGpuBones, world );
		gpuAnimation = geometry.gpuAnimationStats;
		draws.beginFrame();
		frameGroups = 0;
	}

	/*
	================
	frameOf

	The frame's actors, residency retired and material clocks stepped,
	with their hierarchy, as the record every phase shares.
	================
	*/
	function frameOf(
		geometry: GeometryCommands,
		images: ImageCommands,
		origin: number,
		view: Float32Array | undefined,
		options: FrameOptions,
		holdDraws = false
	): PrepareFrame {
		const { frameActors: list, cycles } = frameActors.sampleFrameActors();
		// Moving or casting must refresh immediately, but the same crowd
		// is still resident. Keep its caches through those refreshes.
		const crowd = options.crowd || (options.world && !options.preview &&
			list.some( actor => actor.animationLod?.crowded ));
		if ( models.dirty() || models.sweepIdle() ) {
			models.retireResidency( geometry, images, list, holdDraws, crowd );
		}
		if ( models.materialsClocked() ) {
			materialClocks.step( publication.actors(), options.seconds, path => models.get( path )?.model );
		}
		const { byGid, chains } = hierarchy.update( list );
		const transforms = new Map<number, Float32Array>();
		owners.transforms.beginFrame( transforms );
		owners.sockets.begin( geometry, transforms );
		scene.sync( byGid, transforms );
		return {
			geometry,
			images,
			origin,
			view,
			...options,
			crowd,
			frameActors: list,
			dungeonLights: blockLights,
			cycles,
			byGid,
			chains,
			transforms,
			opacity: actorOpacity( byGid ),
			output: []
		};
	}

	// Invalidation, hidden maintenance and mode changes cannot keep
	// work pointing at a lost device or an obsolete publication.
	function discardPlan() {
		if ( !queued ) return;
		if ( queued.retire ) models.markDirty();
		poses.endFrame();
		queued = undefined;
	}

	return {
		/*
		================
		frameWork
		================
		*/
		frameWork( work: FrameWork ) {
			hooks.setFrameWork( work );
		},
		/*
		================
		profile
		================
		*/
		profile( value: RenderFrameProbe | undefined ) {
			hooks.setProbe( value );
		},
		/*
		================
		labelAnchors

		Project retained actor anchors through the same world view used by
		rendering (character-queries.ts).
		================
		*/
		labelAnchors( origin: number, view: Float32Array, width: number, height: number, gids: ReadonlySet<number> ) {
			return owners.queries.labelAnchors( origin, view, width, height, gids );
		},
		/*
		================
		labelPoints

		Write retained actor label points for the GPU projection
		(character-queries.ts).
		================
		*/
		labelPoints( origin: number, gids: ReadonlySet<number>, points: LabelPoints ) {
			return owners.queries.labelPoints( origin, gids, points );
		},
		/*
		================
		particleSnapshot

		Expose the retained emitter snapshot without advancing its
		simulation clock.
		================
		*/
		particleSnapshot( gid: number ) {
			const row = rows.particleSnapshot( gid );
			return row ? { matrix: row.matrix.slice(), regionId: row.regionId } : null;
		},
		/*
		================
		particleTime

		Report the emitter clock belonging to this actor lifetime.
		================
		*/
		particleTime( gid: number ) {
			return deferred.sample( gid )?.time;
		},
		/*
		================
		localMatrix

		Resolve a bone transform from the current actor pose.
		================
		*/
		localMatrix( rows: readonly CharacterActor[], gid: number, bone: string ) {
			return owners.queries.localMatrix( rows, gid, bone );
		},
		/*
		================
		matrix

		Resolve an actor placement through its mount and attachment hierarchy.
		================
		*/
		matrix( rows: readonly CharacterActor[], gid: number ) {
			return owners.queries.matrix( rows, gid );
		},
		/*
		================
		socket

		A bone position with a native model-space offset (8D6880); see
		character-queries.ts.
		================
		*/
		socket(
			rows: readonly CharacterActor[],
			gid: number,
			bone: string | { name: string | null; fallback: "mount-root"; },
			offset: readonly [number, number, number]
		) {
			return owners.queries.socket( rows, gid, bone, offset );
		},
		/*
		================
		pickFrontend

		Pick only the supplied frontend actors against their authored volumes.
		================
		*/
		pickFrontend( ray: PickRay, ids: readonly number[] ) {
			return owners.picking.pickFrontend( ray, ids );
		},
		/*
		================
		pick

		Resolve world selection against visible actor volumes in ray order
		(character-picking.ts).
		================
		*/
		pick(
			rays: readonly PickRay[],
			excluded: number,
			blindHeld = false,
			filtered = false,
			visible?: ( ray: number, depth: number ) => boolean
		) {
			return owners.picking.pick( { rays, excluded, blindHeld, filtered, visible } );
		},
		/*
		================
		portraitSource

		Borrow the same retained model and textures used by the world actor
		(portrait-source.ts).
		================
		*/
		portraitSource( gid: number, withRide = false ): PortraitSource | null {
			return owners.portraits.portraitSource( gid, withRide );
		},
		// Port-only (the 3D viewer's stills, character-emitters.ts).
		restartParticleRandom: emitters.restartRandom,
		/*
		================
		bindBounds

		Port-only (the 3D viewer's framing): the doll's bounds in its
		preview clip's first frame (portrait-source.ts).
		================
		*/
		bindBounds( gid: number ): PickBounds | null {
			return owners.portraits.bindBounds( gid );
		},
		/*
		================
		hasModel

		Whether a source with this id is resident (owned or borrowed).
		================
		*/
		hasModel( id: string ): boolean {
			return models.has( id );
		},
		/*
		================
		borrowModel

		Retain a borrowed source without taking ownership of its image lifetime.
		================
		*/
		borrowModel( id: string, model: CharacterModel, images: readonly WorldTexture[] ) {
			models.borrowModel( id, model, images );
		},
		/*
		================
		shadowCandidates

		Select shadow geometry from the existing visible draw submissions.
		================
		*/
		shadowCandidates( draws: readonly GeometryDraw[], eye: readonly number[], mode: number ) {
			return owners.shadows.shadowCandidates( draws, eye, mode );
		},
		/*
		================
		stats

		Report owned sources, assemblies and retained byte charges
		independently. details adds the pose eligibility and culling
		census; posed lets the census evaluate CPU poses.
		================
		*/
		stats( details = false, posed = false ) {
			const cullSlack = details ? culling.census( posed ) : undefined;
			const poseEligibility = details ? poses.eligibility() : undefined;
			const poseStats = poses.stats();
			return {
				poseEligibility,
				cullSlack,
				actors: publication.actors().length,
				draws: batches.drawCount(),
				renderBytes: plan.renderBytes(),
				rowStreamBytes: rowStreamBytes( rowStreams ),
				deferredActors: plan.deferredActors(),
				deferredBodies: plan.deferredBodies(),
				poseRequests: poseStats.poseRequests,
				poseEvaluations: poseStats.poseEvaluations,
				poseSharingHits: poseStats.poseSharingHits,
				poseCreations: poseStats.poseCreations,
				poseReuses: poseStats.poseReuses,
				boneUploadBytes: draws.boneUploadBytes(),
				visibleActors: plan.visibleActors(),
				frameGroups,
				hierarchyRebuilds: hierarchy.stats().rebuilds,
				actorRecordsCreated: publication.snapshots.stats().created,
				residencyPasses: models.passes(),
				gpuAnimation: gpuAnimation?.(),
				actorScene: scene.stats(),
				gpuSockets: owners.sockets.stats(),
				liveOwnedCpuEvaluations: poseStats.liveOwnedCpuEvaluations,
				cpuEvaluations: poseStats.cpuEvaluations,
				cpuReasons: poseStats.cpuReasons,
				poseWork: poseStats.poseWork
			};
		},
		/*
		================
		retain

		Record the sources and assemblies that must survive the next prepare pass.
		================
		*/
		retain( ids: readonly string[] ) {
			models.retain( ids );
		},
		/*
		================
		animation

		Admit a native clip and update the retained source charge before
		binding it; the rebuilt plans' shared samples of this frame go stale.
		================
		*/
		animation( id: string, name: string, source: NativeClip ): number {
			// Appending a clip or admitting a model changes the next publication.
			// Old buffers remain live until retireResidency in the next full prepare.
			pending = true;
			const { bytes, rebuilt } = models.animation( id, name, source );
			for ( let keyIndex = 0, keyList = rebuilt; keyIndex < keyList.length; keyIndex++ ) {
				const key = keyList[keyIndex]!;
				poses.forgetModel( key );
			}
			return bytes;
		},
		/*
		================
		extendBorrowedAnimations

		Portraits own evaluators and draws but borrow the world's clip
		catalogue (character-models.ts).
		================
		*/
		extendBorrowedAnimations( id: string, model: CharacterModel ) {
			if ( models.extendBorrowedAnimations( id, model ) ) poses.forgetModel( id );
		},
		/*
		================
		model

		Admit source bytes once; every rejection releases only owned bitmap
		resources.
		================
		*/
		model( id: string, model: CharacterModel, images: WorldTexture[] ) {
			if ( !models.has( id ) ) pending = true;
			models.model( id, model, images );
		},
		/*
		================
		assembly

		Compose equipment from resident sources without duplicating their
		image ownership.
		================
		*/
		assembly( id: string, base: string, parts: readonly CharacterAttachment[] ) {
			if ( !models.has( id ) ) pending = true;
			models.assembly( id, base, parts );
		},
		/*
		================
		currentActors

		The retained actor snapshots, for read-only observation.
		================
		*/
		currentActors: (): readonly CharacterActor[] => publication.actors(),
		/*
		================
		presentationView

		The last main frame's views and culling radii, for the
		presentation's off-view sleep (presentation-view.ts).
		================
		*/
		presentationView: culling.presentationView,
		/*
		================
		takeDegradations

		The snapshot owners' held-clock reports since the last take
		(#2407), the pose reports and the mesh draws' overwritten-palette
		reports, in the Degradation shape every owner hands its reporter.
		================
		*/
		takeDegradations(): Degradation[] {
			return [ ...publication.takeDegradations(), ...poses.takeDegradations(), ...draws.takeDegradations() ];
		},
		/*
		================
		actors

		Publish the frame actor lists used by poses, picking and rendering.
		================
		*/
		actors(
			value: readonly CharacterActor[],
			portraitActors: readonly CharacterActor[] = [],
			clocks?: ActorClocks
		) {
			const changed = publication.publish( value, portraitActors, clocks );
			pending = true;
			models.published();
			rows.published();
			frameActors.published();
			if ( changed ) models.markDirty();
		},
		/*
		================
		slots

		Publish the frame's slot table (contracts/character.ts
		CharacterSlots), the persistent-actor counterpart of actors():
		the same frame bookkeeping, fed by the table instead of the list.
		================
		*/
		slots(
			value: CharacterSlots,
			portraitActors: readonly CharacterActor[] = []
		) {
			const changed = publication.publishSlots( value, portraitActors );
			pending = true;
			models.published();
			rows.published();
			frameActors.published();
			if ( changed ) models.markDirty();
		},
		/*
		================
		dungeonLights

		Publish the current scene's authored per-block dungeon lights; rows
		standing in a block take its nearest light at row build.
		================
		*/
		dungeonLights( value: readonly (readonly DungeonBlockLight[])[] | undefined ) {
			if ( blockLights !== value ) {
				discardPlan();
				retained = undefined;
			}
			blockLights = value;
		},
		/*
		================
		deferredPlan

		The occlusion query of the light effects the last main pass queued
		(frame-actors.ts).
		================
		*/
		deferredPlan( camera: readonly number[] ) {
			return frameActors.deferredPlan( camera );
		},
		deliverDeferred: deferred.deliver,
		/*
		================
		setRenderMode

		Graphic option 0x16 negated by /char. Every other option belongs to
		another owner and is ignored here.
		================
		*/
		setRenderMode( mode: number, enabled: boolean ) {
			discardPlan();
			retained = undefined;
			if ( mode === GRAPHIC_OPTION_CHARACTERS ) charactersShown = enabled;
		},
		/*
		================
		releaseRetired

		Drain retired draws without a frame: the GPU half of retirement
		waited for the next visible prepare (BUG-070), so a hidden tab with
		actors coming and going kept their buffers alive without bound. A
		failed release leaves the draw queued, exactly as in retireResidency.
		================
		*/
		releaseRetired( geometry: GeometryCommands ) {
			discardPlan();
			retained = undefined;
			owners.picking.reset();
			batches.releaseRetired( geometry );
		},
		/*
		================
		prepare

		Retire unwanted resources, evaluate visible actors and reuse bounded
		GPU batches. Option 0x16 clear: no character draws this frame. Poses
		and clocks read absolute seconds, so the first frame back shows the
		current pose, not a caught-up one; the last pass's light effects
		leave the queue too.
		================
		*/
		prepare(
			geometry: GeometryCommands,
			images: ImageCommands,
			origin: number,
			view?: Float32Array,
			preview = false,
			seconds = 0,
			deferredEnabled = true,
			night = true,
			dynamicAnimation = false,
			reflectedView?: Float32Array,
			crowdFrame?: "refresh" | "reuse" | "stage" | "plan"
		): GeometryDraw[] {
			// A retained world still submits all its draws. The device samples
			// clocked skeletons and culls opaque instances every display frame.
			// A turning camera retests what the CPU excluded (including effects).
			const previous = retained;
			const probe = hooks.probe();
			const job = queued;
			queued = undefined;
			const compatible = previous && world && !preview && charactersShown &&
				geometry === previous.geometry && origin === previous.origin &&
				deferredEnabled === previous.deferredEnabled && night === previous.night &&
				dynamicAnimation === previous.dynamicAnimation;
			const covered = compatible && culling.covered( job?.view ?? previous.view, view ) &&
				culling.covered( job ? job.reflection : previous.reflection, reflectedView );
			const dirty = models.dirty();
			if ( !job && covered && (crowdFrame === "stage" || (crowdFrame === "reuse" && !pending && !dirty)) ) {
				beginFrame( geometry, seconds, deferredEnabled, night, "reuse" );
				geometry.repeatParticles?.();
				if ( crowdFrame === "stage" ) probe?.characterCount( "crowd-staged", 1 );
				probe?.characterCount( "crowd-reused", 1 );
				return previous.output;
			}
			const resume = job && covered && !pending && !dirty && crowdFrame === "reuse" &&
				job.frame.images === images;
			if ( job?.retire && previous ) models.finishRetirement( previous.geometry, job.frame.images );
			if ( job && !resume ) poses.endFrame();
			retained = undefined;
			pending = false;
			owners.picking.reset();
			if ( !resume ) frameActors.begin();
			for ( const actor of publication.actors() ) {
				if (
					actor.clip === "inn-service" || actor.clip === "inn-bench" || actor.clip === "inn-cushion" ||
					actor.clip === "gull-throw" ||
					actor.clip === "kali-silk" || actor.clip === "kali-pipa"
				) {
					for ( const id of models.ensureTavernClip( actor.model, actor.clip ) ) poses.forgetModel( id );
				}
			}
			if ( !charactersShown ) return [];
			let frame: PrepareFrame, frusta: Float64Array[], planned: ReturnType<typeof plan.plan>;
			if ( resume ) {
				beginFrame( geometry, seconds, deferredEnabled, night, "upload" );
				probe?.characterCount( "crowd-upload", 1 );
				frame = { ...job.frame, view };
				frusta = job.frusta;
				planned = job.planned;
			} else {
				const split = crowdFrame === "plan" && covered && !!view && !job;
				beginFrame( geometry, seconds, deferredEnabled, night, "plan" );
				const options = {
					preview,
					seconds,
					deferredEnabled,
					night,
					dynamicAnimation,
					world,
					crowd: !!crowdFrame && world && !preview
				};
				const retire = dirty || models.sweepIdle();
				frame = frameOf( geometry, images, origin, view, options, split );
				frusta = [ view, reflectedView ].filter( ( v ): v is Float32Array => !!v ).map( prepareViewFrustum );
				culling.beginView( !!crowdFrame && world && !preview );
				emitters.testHeld( frame, frusta );
				planned = plan.plan( frame, culling.selectBodies( frame, frusta ) );
				if ( split ) {
					// Poses are CPU-owned. Finish them while the last set of
					// GPU batches stays available for this display frame.
					probe?.characterMark( "character-planning" );
					poses.retireUnneeded( planned.needed );
					poses.evaluateNeeded( frame.frameActors, planned.needed );
					queued = {
						frame,
						frusta,
						planned,
						view: view.slice(),
						reflection: reflectedView?.slice(),
						retire
					};
					retained = previous;
					geometry.repeatParticles?.();
					probe?.characterCount( "crowd-planned", 1 );
					probe?.characterCount( "crowd-reused", 1 );
					return previous.output;
				}
			}
			probe?.detailBegin?.( "upload-simulation" );
			emitters.simulate( frame, planned.simulated );
			probe?.detailEnd?.( "upload-simulation" );
			probe?.detailBegin?.( "upload-retire" );
			culling.recordVisible( frame, frusta, planned.visible );
			plan.retireUnplanned( frame, planned.grouped, resume ? undefined : planned.needed );
			probe?.characterCount( "character-render-bytes", plan.renderBytes() );
			probe?.characterCount( "character-deferred", plan.deferredActors() );
			probe?.characterCount( "character-visible", plan.visibleActors() );
			probe?.characterCount( "character-groups", planned.grouped.size );
			plan.countPlan( frame, planned.visible, planned.needed, planned.particleNeeded );
			if ( !resume ) poses.evaluateNeeded( frame.frameActors, planned.needed );
			probe?.detailEnd?.( "upload-retire" );
			probe?.detailBegin?.( "upload-order" );
			const rowList = draws.orderGroups( frame, planned.grouped );
			probe?.detailEnd?.( "upload-order" );
			probe?.detailBegin?.( "upload-groups" );
			for ( let rowIndex = 0; rowIndex < rowList.length; rowIndex++ ) {
				const { id, rows: group } = rowList[rowIndex]!;
				draws.prepareGroup( frame, id, group );
			}
			probe?.detailEnd?.( "upload-groups" );
			probe?.detailBegin?.( "upload-sockets" );
			owners.sockets.queue( draws.prepared() );
			probe?.detailEnd?.( "upload-sockets" );
			probe?.detailBegin?.( "upload-scene" );
			if ( world ) geometry.publishActors?.( scene.update() );
			probe?.detailEnd?.( "upload-scene" );
			probe?.characterMark( "character-upload" );
			probe?.characterCount( "pose-evaluations", poses.evaluations() );
			frameGroups = planned.grouped.size;
			poses.endFrame();
			if ( crowdFrame && world && !preview && view ) {
				retained = {
					geometry,
					origin,
					view: resume ? job.view : view.slice(),
					reflection: resume ? job.reflection : reflectedView?.slice(),
					deferredEnabled,
					night,
					dynamicAnimation,
					output: frame.output
				};
			}
			return frame.output;
		},
		/*
		================
		invalidate

		Drop device-bound handles while retaining CPU sources for restoration.
		================
		*/
		invalidate() {
			discardPlan();
			retained = undefined;
			owners.picking.reset();
			clearRowStreams( rowStreams );
			scene.invalidate();
			batches.invalidate();
			models.invalidate();
		},
		/*
		================
		dispose

		Retire GPU batches and owned images; borrowed sources remain with
		their owner.
		================
		*/
		dispose( geometry: GeometryCommands | null, images: ImageCommands | null ) {
			discardPlan();
			retained = undefined;
			owners.picking.reset();
			if ( disposed ) return;
			disposed = true;
			clearRowStreams( rowStreams );
			batches.dispose( geometry );
			models.dispose( images );
			poses.dispose();
			culling.dispose();
			emitters.dispose();
			materialClocks.reset();
			deferred.reset();
			rows.dispose();
			owners.sockets.dispose();
			frameActors.dispose();
			hierarchy.reset();
			publication.reset();
		}
	};
}

import { createHarbour } from "@/engine/foundation/gameplay/harbour";
import type { Harbour } from "@/engine/foundation/gameplay/harbour";
/*
===========================================================================

characters.ts - character assemblies and their presentation lifetime

Owns resource admission, actor assembly, animation and effects for roster
previews and world entities. Readiness belongs to each required assembly;
scenery and auxiliary actors cannot satisfy a player readiness barrier.

===========================================================================
*/

import { createCharacterSlots } from "./character-slots";
import { createStatusOwner } from "@/engine/foundation/animation/status-presentation";
import { OTHER_PLAYER_EFFECTS_DEFAULT, type OtherPlayerEffects } from "@/engine/foundation/animation/effect-owner";
import type { AvatarOverrideSelection } from "@/engine/foundation/animation/avatar-override";
import { createAnimationEmission } from "@/engine/foundation/animation/animation-emission";
import { createEntityLod } from "@/engine/foundation/animation/entity-lod";
import { createModifierDelta } from "@/engine/foundation/rendering/modifier-delta";
import { createPresentationIds } from "@/engine/foundation/animation/presentation-ids";
import { createModelEmission } from "@/engine/foundation/animation/model-emission";
import { actorQueryRows } from "@/engine/foundation/animation/actor-query-rows";
import { createRepublisher, type FrameClocks } from "@/engine/foundation/animation/actor-clock";
import { createStructureVisuals } from "./structure-visuals";
import { createSceneryEmission } from "@/engine/foundation/animation/scenery-emission";
import { createReferenceAppearances } from "@/engine/foundation/animation/reference-appearance";
import { createDamageFeedback } from "./damage-feedback";
import { createKnockbackPresentation } from "./knockback-presentation";
import { skillLookup, type SkillLookup } from "@/engine/foundation/ui/buff-viewer";
import { createPosePresentation } from "./pose-presentation";
import { createPresentationSamples } from "./presentation-samples";
import { createPresentationState } from "./presentation-state";
import { createPresentationActions } from "./presentation-actions";
import { createPresentationEvents } from "./presentation-events";
import { castYaw, heldPoses, resolveDrawnPoses } from "./presentation-poses";
import { createFootprints } from "./footprints";
import { createSunDropMarkers } from "./sun-drop-markers";
import { createGroundRings } from "./ground-rings";
import { createCharacterStateIndex } from "./state-index";
import { createSkillObjects, SKILL_OBJECT_MANIFESTS } from "./skill-objects";
import { createCatalogueAdmission } from "./catalogue-admission";
import type { PresentationRandom } from "@/engine/contracts/presentation-random";
import { createOrbs } from "./orbs/orbs";
import { CHARACTER_ACTORS } from "@/engine/foundation/animation/character-budget";
import { createCharacterSelection, dungeonCharacterAdmission } from "@/engine/foundation/animation/character-selection";
import { createCharacterEffects } from "./effects/effects";
import { createCharacterSounds } from "./sounds/sounds";
import { createCharacterResources } from "./resources/resources";
import { COSTUME_DOLL_CHILD_GID, createMallPreview } from "./mall-preview";
import type { CharacterRecord, SuitRuleFlags } from "@/engine/contracts/session";
import type { AssetOwner } from "@/engine/contracts/assets";
import type { RenderFrameProbe, Renderer } from "@/engine/contracts/runtime";
import type { EntityState } from "@/engine/contracts/world";
import type { GameplayState, Pose, SpectatorFocus } from "@/engine/contracts/gameplay";
import type { CharacterActor } from "@/engine/contracts/character";
import { createPresentationCatalog } from "./presentation-catalog";
import { createActorPresentation } from "./actor-presentation";
import { createPresentationView, keepShown } from "./presentation-view";
import { PRESENTATION_DUE } from "./presentation-due";
import { createDockPreview } from "./dock-preview";
import { createPresentationWeather, type WeatherLifecycleEvent } from "./presentation-weather";
import { createSpawnFades } from "./spawn-fades";
import { receiveVisualFeedback } from "./visual-feedback";
import { createDespawnRetirement } from "./despawn-retirement";
import { createAppearanceLookup } from "./appearance-lookup";
import { createViewerQueries } from "./viewer-queries";
import { uncensoredShard } from "@/engine/foundation/animation/default-wear-policy";
import { initialCameraPitch } from "@/engine/foundation/rendering/camera-options";
import { createAuxiliaryPresentation } from "./presentation-auxiliary";
import { createFortressFlagPresentation, type FortressFlagBindings } from "./fortress-flags";
import {
	selectCameraTarget,
	applyCharacterVisibility,
	presentDisappearing,
	presentEmission,
	publishCharacters
} from "./presentation-finalize";
import type {
	Auxiliary,
	CharacterPresentationState,
	GroundClock,
	PresentationAppearance
} from "./internal/character-state";
import type { PresentationOutput } from "./internal/presentation-contract";
import type { PresentationDue } from "./internal/presentation-retention";
/*
================
CharacterFrameProbe
Optional measurements supplied by the runtime; presentation never discovers globals.
================
*/
export interface CharacterFrameProbe extends Pick<RenderFrameProbe, "characterCount"> {
	detailBegin( stage: string ): void;
	detailEnd( stage: string ): void;
	sampleDetails(): boolean;
}

/*
================
TeardownMode

reset clears the presenter for the next world and keeps it usable; dispose
retires it for good. Both run the one ordered teardown.
================
*/
type TeardownMode = "reset" | "dispose";

const GOLD_DROP_MODELS = [
	"item/etc/drop_ch_money_ing.bsr",
	"item/etc/drop_ch_money_small.bsr",
	"item/etc/drop_ch_money_normal.bsr",
	"item/etc/drop_ch_money_large.bsr"
] as const;
// orbs.step's full detail: every orb flies. At 1 or below orbs are consumed
// without visuals.
const ORB_DETAIL_FULL = 3;

/*
================
stackOf

The bounded stack of a caught value, for the incident report (#2559):
the session bounds what it files at the same 8192, so a stack cut here
loses nothing. Not an Error, no stack.
================
*/
function stackOf( cause: unknown ): string | undefined {
	return cause instanceof Error && cause.stack ? cause.stack.slice( 0, 8192 ) : undefined;
}

// The catalogue manifests one viewer subject resolves from (#5237): a lone
// monster needs its model row and its motions; a dressed look also needs
// the roster's dress and the mission item rows. The character-info, sound
// and drop planes serve the world's labels, combat and audio, none of
// which a still exercises, so the viewer never downloads them.
const VIEWER_MONSTER_CATALOGUES: readonly string[] = [
	"/assets/npc/manifest.json",
	"/assets/anim/manifest.json"
];
const VIEWER_LOOK_CATALOGUES: readonly string[] = [
	"/assets/char/roster.json",
	"/assets/data/missionPresentation.json",
	"/assets/anim/manifest.json"
];

/*
================
viewerCatalogueDemand

The demand list a viewer presentation is built with, by subject kind
(viewer-runtime.ts startViewerRuntime). The world client passes no demand and
admits the full published set.
================
*/
export function viewerCatalogueDemand( kind: "monster" | "look" ): readonly string[] {
	return kind === "look" ? VIEWER_LOOK_CATALOGUES : VIEWER_MONSTER_CATALOGUES;
}

/*
================
CharacterPorts

What the character presentation is built with. The first five are
required; an omitted optional port keeps its default.
================
*/
export interface CharacterPorts {
	harbour?: Harbour;
	assets: AssetOwner;
	renderer: Renderer;
	// The page origin model and texture URLs resolve against.
	origin: string;
	play: ( event: import("@/engine/contracts/audio").SoundEvent ) => void;
	random: PresentationRandom;
	// The ground sound under a pose; none when omitted.
	soundSurface?: ( pose: import("@/engine/contracts/gameplay").Pose ) => string | undefined;
	health?: {
		impact(
			gid: number,
			key: string,
			impact: import("@/engine/contracts/gameplay").CastImpact,
			now: number,
			source?: "cast" | "hawk"
		): boolean;
		currentResult( gid: number, key: string ): boolean;
		dead( gid: number ): boolean;
		release( key: string, now: number ): void;
		finishedCasts(): void;
	};
	soundEnabled?: () => boolean;
	// The server casts' motion facts for the simulation (cast-motion-end.ts):
	// drawn, or when their last clip ended. None when omitted (a viewer).
	motion?: ( reports: readonly import("@/engine/foundation/gameplay/cast-motion-end").CastMotionReport[] ) => void;
	// When an entity's appearance is resolved and its motion decided again
	// (presentation-due.ts); a test passes always-due rules to compare
	// against every entity in full.
	due?: PresentationDue;
	// The catalogue manifests this presentation admits (presentation-
	// catalog.ts): the full set when omitted, a viewer subject's subset
	// (viewerCatalogueDemand) for the embeddable viewer.
	catalogueDemand?: readonly string[];
	// Monster catalogue stills exclude free-running scenery particles.
	batchPortrait?: boolean;
}

/*
================
createCharacterPresentation

Own character catalog admission and actor assembly across the dock, creation
preview, world and the viewer's lone subjects. An active empty dock still
needs its catalog admitted.
================
*/
export function createCharacterPresentation( ports: CharacterPorts ) {
	const harbour = ports.harbour ?? createHarbour();
	// Plain property reads, not destructuring: the execution map follows them.
	const assets = ports.assets, renderer = ports.renderer, origin = ports.origin, play = ports.play;
	const random = ports.random, health = ports.health, soundEnabled = ports.soundEnabled, motion = ports.motion;
	const catalogueDemand = ports.catalogueDemand;
	const soundSurface = ports.soundSurface ?? (() => undefined), due = ports.due ?? PRESENTATION_DUE;
	let probe: CharacterFrameProbe | undefined;
	let frameWork: import("@/engine/contracts/runtime").FrameWork | undefined;
	// The frame-clock reading the presenter last published with; step never
	// lets it run backwards (#2561).
	let lastSeconds = Number.NEGATIVE_INFINITY;
	// One id index per published catalogue, as GlobalDataManager keeps it.
	let concealmentCatalog: readonly import("@/engine/foundation/gameplay/skill-catalog").SkillMetadata[] | undefined,
		concealmentLookup: SkillLookup = skillLookup( undefined );
	const concealmentSkills = ( catalog: typeof concealmentCatalog ): SkillLookup => {
		if ( catalog !== concealmentCatalog ) {
			concealmentCatalog = catalog;
			concealmentLookup = skillLookup( catalog );
		}
		return concealmentLookup;
	};
	const entityLod = createEntityLod();
	const mallPreview = createMallPreview();
	// Port-only (#4407): the inventory doll without a Spirit costume; its
	// body takes the local gid (presentation-finalize.ts publishCharacters).
	const costumeDoll = createMallPreview( COSTUME_DOLL_CHILD_GID );
	let animationDelta = createModifierDelta();
	const footprints = createFootprints( renderer, soundSurface );
	const sunDropMarkers = createSunDropMarkers( renderer );
	const groundRings = createGroundRings( renderer );
	const groundClocks = new Map<number, GroundClock>();
	const referenceAppearances = createReferenceAppearances( () => random.range( 0, 32768 ) );
	const presentationState = createPresentationState();
	const presentationEvents = createPresentationEvents();
	const feedback = createDamageFeedback( ( key, at ) => health?.release( key, at ) );
	const knockbacks = createKnockbackPresentation();
	const allocateActor = createPresentationIds(), lizardGid = allocateActor();
	// The frame's published results; several phases write them (presentation-contract.ts).
	const output: PresentationOutput = {
		displayed: new Map<number, CharacterActor>(),
		displayedClocks: new Map(),
		failure: null,
		failureCause: null,
		cameraTarget: null,
		cameraFade: null,
		previewReady: false,
		dockReady: false,
		commonReady: false,
		degradations: [],
		degradedKeys: new Set()
	};
	const weather = createPresentationWeather();
	const states = new Map<number, CharacterPresentationState>();
	// The frame's drawn poses (presentation-poses.ts), refilled each frame.
	const drawnPoseMap = new Map<number, Pose>();
	const animationEmission = createAnimationEmission( allocateActor );
	const auxiliary = createAuxiliaryPresentation( allocateActor );
	const fortressFlags = createFortressFlagPresentation( allocateActor );
	// The session's crest source for the fortress banners (crestSource).
	let crests: FortressFlagBindings["crests"];
	const modelEmission = createModelEmission( allocateActor );
	// The Item Mall mannequin's glow steps in the same frame as the world
	// pass, so its emitters get their own lane: one emission owner sees
	// one lane's step per frame. Party portraits publish no glow.
	const portraitEmission = createModelEmission( allocateActor );
	// The presented actors' persistent slots (#6049 S3, character-slots.ts).
	const characterSlots = createCharacterSlots();
	const structureVisuals = createStructureVisuals();
	const orbs = createOrbs( play, random, allocateActor ), scenery = createSceneryEmission( allocateActor );
	const statusOwner = createStatusOwner();
	const skillObjects = createSkillObjects( allocateActor );
	const resources = createCharacterResources( assets, renderer, origin ),
		// 8F9280 measures each rule's 600-unit reach from the audio listener.
		sounds = createCharacterSounds( play, random.range, () => renderer.audioListener()?.position, soundEnabled );
	const published = createPresentationCatalog( { resources, sounds, referenceAppearances }, catalogueDemand );
	const effects = createCharacterEffects(
		assets,
		origin,
		play,
		random,
		id => {
			const item = published.items[String( id )];
			return item ? { ...item, model: published.dropModels[item.dropModelPath ?? ""] } : undefined;
		},
		allocateActor,
		statusOwner
	);
	const catalogueAdmission = createCatalogueAdmission(
		{ resources, published, skillObjects, skillObjectManifests: SKILL_OBJECT_MANIFESTS }
	);
	const posePresentation = createPosePresentation();
	const selection = createCharacterSelection( CHARACTER_ACTORS, auxiliary.effectDistances );
	const stateIndex = createCharacterStateIndex();
	const presentationActions = createPresentationActions();
	const { appearanceRef, activeSkin, wornEquipment, resourceFor } = createAppearanceLookup(
		{
			referenceAppearances,
			published,
			structureVisuals,
			deathShown: gid => presentationState.idleStates.get( gid )?.deathModel === true
		}
	);
	const dockPreview = createDockPreview( { renderer, resources, scenery, modelEmission, lizardGid } );
	const displayedDependencies = new Map<number, readonly string[]>();
	// Appearance topology is independent of pose time. Revalidate resource
	// readiness each frame, but derive garment/cosmetic parts only on change.
	// characterInfo rides: each live rider's presentation-owned ride actor
	// (CICMonster_DeserializeSpawnPacket); the ride models are published.ridesByRider.
	const linkedRides = auxiliary.linkedRides;
	const spawnFades = createSpawnFades( linkedRides );
	// The finalize presenter's held copies (actor-clock.ts
	// createRepublisher), shared by its visibility, emission and
	// publication passes: a held fade or hide is the same copy again.
	const republish = createRepublisher();
	const avatarOverrides = new Map<number, AvatarOverrideSelection>();
	const committedAuxiliary = new Map<number, readonly Auxiliary[]>();
	const auxiliaryActors = auxiliary.auxiliaryActors;
	const retirement = createDespawnRetirement(
		{ output, states, allocateActor, modelEmission, auxiliaryActors, avatarOverrides, committedAuxiliary }
	);
	const appearances = new Map<number, PresentationAppearance>();
	let hideSilkCos = false;
	// The GM console's /id byte (0xCCB5D8, ships standing): 8D5856 spawns a
	// hit's damage number only while it stands (setDamageNumbers).
	let damageNumbers = true;
	// Port-only, custom (server SRO_PVP_QUEUE): a duel spectator's eye,
	// which the damage numbers' range measures from (setObserver).
	let observer: SpectatorFocus | null = null;
	// Port-only, not native (#3921): the crowd step for other players'
	// skill effects (otherPlayerEffects). "all" is the native frame.
	let otherPlayerEffectsTier: OtherPlayerEffects = OTHER_PLAYER_EFFECTS_DEFAULT;
	// The per-actor phase borrows these owners for the presenter's lifetime.
	// The frame's off-view tiers (presentation-view.ts), sorted once in
	// beginFrame and read by every phase.
	const presentationView = createPresentationView();
	const castYawOf = ( gid: number ) => castYaw( states, gid );
	const actorPresentation = createActorPresentation( {
		view: presentationView,
		keepShown: ( gid, frame ) => keepShown( output, frame, gid ),
		activeSkin,
		allocateActor,
		appearances,
		avatarOverrides,
		committedAuxiliary,
		concealmentSkills,
		displayedDependencies,
		effects,
		entityLod,
		footContact: footprints.footContact,
		groundClocks,
		health,
		output,
		posePresentation,
		published,
		referenceAppearances,
		renderer,
		resourceFor,
		resources,
		skillObjects,
		soundSurface,
		sounds,
		states,
		statusOwner,
		wornEquipment,
		presentationState,
		due
	} );
	/*
	================
	teardown

	The one ordered teardown that reset and dispose share. A reset keeps the
	presenter usable for the next world; a dispose retires it. The order is
	the original one, statement for statement: the owners are independent,
	but nothing here is reordered without its own proof. Only skill objects,
	effects and resources dispose instead of resetting, and only a reset
	renews the modifier delta and drops common readiness.

	The partial resets on a world reset event (receiveLifecycle) and its
	replay (eventRain) are a different trigger and stay where they are.
	================
	*/
	function teardown( mode: TeardownMode ) {
		staged = undefined;
		mallPreview.reset();
		costumeDoll.reset();
		if ( mode === "reset" ) skillObjects.reset();
		else skillObjects.dispose();
		footprints.clearFootprints();
		sunDropMarkers.clear();
		groundRings.clear();
		if ( mode === "reset" ) animationDelta = createModifierDelta();
		presentationActions.resetWarm();
		if ( mode === "reset" ) output.commonReady = false;
		scenery.reset();
		entityLod.reset();
		modelEmission.reset();
		portraitEmission.reset();
		structureVisuals.reset();
		fortressFlags.reset();
		animationEmission.reset();
		auxiliary.resetStages();
		groundClocks.clear();
		selection.reset();
		stateIndex.reset();
		feedback.reset();
		knockbacks.reset();
		presentationEvents.resetSequence();
		appearances.clear();
		auxiliary.resetHair();
		committedAuxiliary.clear();
		avatarOverrides.clear();
		auxiliary.resetChildren();
		posePresentation.reset();
		lastSeconds = Number.NEGATIVE_INFINITY;
		presentationState.reset();
		retirement.reset();
		spawnFades.reset();
		presentationEvents.resetDamageTexts();
		catalogueAdmission.reset();
		weather.reset();
		orbs.reset();
		output.previewReady = false;
		output.dockReady = false;
		dockPreview.reset();
		output.cameraTarget = null;
		output.cameraFade = null;
		if ( mode === "reset" ) effects.reset();
		else effects.dispose();
		referenceAppearances.reset();
		sounds.reset();
		if ( mode === "reset" ) resources.reset();
		else resources.dispose();
		states.clear();
		presentationActions.resetClocks();
		output.displayed.clear();
		output.displayedClocks = new Map();
		displayedDependencies.clear();
	}
	// ============================================================================
	// The frame phases step runs, in order. Each body is the original step code.
	/*
	================
	beginFrame

	Opens the frame: entity LOD from where the local player is drawn, the
	animation delta, the resource budget and the pose samples, then the
	catalogue admissions in published order and their parallel requests.
	================
	*/
	function beginFrame(
		entities: readonly EntityState[],
		gameplay: GameplayState | null,
		seconds: number,
		dock: readonly CharacterRecord[] | undefined,
		preview: import("@/engine/contracts/frontend").CreationSnapshot | null | undefined
	) {
		// The local player (and the mount it rides) is where its movement owner
		// put it; its entity row can still hold the spawn point, and a LOD
		// measured from that drifts while running (equipment glow, effects).
		// Detail tiers are selection logic (#1442): the origin stays the
		// logical pose, not the presented one.
		entityLod.step(
			entities,
			gameplay?.localGid,
			renderer.presentationCamera?.() ?? null,
			Math.trunc( seconds * 1000 ),
			gameplay?.pose ?? undefined,
			entities.find( e => e.gid === gameplay?.localGid )?.mountedOn
		);
		// Off camera nothing visual runs (owner 2026-12-08); the local player,
		// its ride and its target stay awake: the HUD reads their impacts.
		presentationView.classify( {
			view: dock || preview ? null : renderer.presentationView(),
			camera: renderer.presentationCamera(),
			keepAwake: [
				gameplay?.localGid,
				entities.find( e => e.gid === gameplay?.localGid )?.mountedOn,
				gameplay?.target,
				gameplay?.targetPending
			]
		}, entities );
		const animationDeltaMs = animationDelta( seconds );
		skillObjects.retain( entities );
		resources.begin( seconds );
		// The wearer's worn parts own the next free load slot; declare
		// them before anything can start this frame. The mall
		// mannequin's try-on sources ride the same lane: the mannequin
		// is the wearer cloned, and an outfit the player just asked
		// for must not wait behind the crowd's actors (#5919).
		resources.prioritize( [
			...(gameplay?.localGid !== undefined ? appearances.get( gameplay.localGid )?.dependencies ?? [] : []),
			...mallPreview.plannedPaths()
		] );
		output.failure = null;
		output.failureCause = null;
		const { localMover, logicalPose, samples } = createPresentationSamples( entities, gameplay );
		posePresentation.samples( samples );
		catalogueAdmission.step( entities, !!dock || !!preview );
		return { animationDeltaMs, localMover, logicalPose, samples };
	}
	/*
	================
	selectPresented

	Chooses the frame's presented entities and plans their resident models
	before any transient effect asks for the budget, then decides whether
	the common baseline (catalogues, local player, gold drops) is ready.
	================
	*/
	function selectPresented( entities: readonly EntityState[], gameplay: GameplayState | null ) {
		// Choose presentation work before requesting assets. Keep the local player
		// and its mount, then nearest entities with a stable identity tie-break.
		const sampleActorDetails = probe?.sampleDetails();
		probe?.detailBegin( "presentation-selection" );
		// Which entities earn resident models and dungeon admission is budget
		// logic (#1442): the anchor is the logical pose, not the presented one.
		const anchor = gameplay?.pose;
		const local = entities.find( entity => entity.gid === gameplay?.localGid );
		const priority = ( entity: EntityState ) =>
			entity.gid === local?.gid ? 0 : entity.gid === local?.mountedOn ? 1 : 2;
		const admit = dungeonCharacterAdmission( {
			entities,
			anchor: anchor ?? undefined,
			gameplay,
			localGid: local?.gid,
			mountedOn: local?.mountedOn,
			dungeonBlockHides: renderer.dungeonBlockHides
		} );
		// Port-only survival arena: dense spells must not evict live enemies and their pick meshes.
		const definition = (gameplay?.fortress?.worldId ?? 0) & 65535;
		const survival = anchor?.regionId === 25580 && (definition === 30 || definition === 31);
		const selected = selection.select(
			entities,
			anchor ?? undefined,
			local?.gid,
			local?.mountedOn,
			admit,
			survival
		);
		// Resident actor assemblies own their dependencies before transient
		// effects compete for the frame's resource budget. A cold hit effect
		// must never evict the fighter or strip its already admitted clothing.
		for ( let entityIndex = 0, entityList = selected; entityIndex < entityList.length; entityIndex++ ) {
			const entity = entityList[entityIndex]!;
			const paths = displayedDependencies.get( entity.gid );
			if ( paths ) resources.plan( paths );
			else if ( priority( entity ) < 2 ) {
				const resource = published.catalog.get( appearanceRef( entity ) );
				if ( resource ) resources.plan( [ resource.glb ] );
			}
		}
		// Baseline drops own residency before one-shot combat effects compete.
		output.commonReady = published.manifest === published.manifests.length && !!local &&
			output.displayed.has( local.gid );
		if ( gameplay?.localGid && output.commonReady ) {
			for ( let keyIndex = 0, keyList = GOLD_DROP_MODELS; keyIndex < keyList.length; keyIndex++ ) {
				const key = keyList[keyIndex]!;
				const model = published.dropModels[key];
				if ( !model ) {
					output.commonReady = false;
					output.failure ??= `Missing world-entry drop model: ${key}`;
					continue;
				}
				if ( !resources.ready( model.glb ) ) output.commonReady = false;
			}
		}
		probe?.detailEnd( "presentation-selection" );
		return { sampleActorDetails, local, selected, survival };
	}
	/*
	================
	prepareEvents

	Indexes the delivered state, advances the action clocks and adopts their
	gameplay, then turns the frame's casts, hits and deaths into effects.

	The action phase returns a replaced gameplay snapshot: the same state with
	cast cancellation times adopted ({ ...gameplay, casts }): the cast objects
	are replaced, but their length, order, tokens and casters are unchanged. The pose samples and indexes built from
	the delivered snapshot stay valid for it, so every later phase reads the
	returned one, as the original single step did.
	================
	*/
	function prepareEvents(
		input: {
			entities: readonly EntityState[];
			gameplay: GameplayState | null;
			seconds: number;
			simulationMs: number | undefined;
			effectDetail: number;
			bloodEnabled: boolean;
			otherPlayerEffects: OtherPlayerEffects;
		},
		begun: ReturnType<typeof beginFrame>,
		presented: ReturnType<typeof selectPresented>
	) {
		const { entities, seconds, simulationMs, effectDetail, bloodEnabled, otherPlayerEffects } = input;
		let { gameplay } = input;
		const { localMover, logicalPose, samples } = begun;
		const { local, selected } = presented;
		probe?.detailBegin( "presentation-events" );
		// The per-batch indices and sets, rebuilt only when their rows change.
		// deadGids stands for the vitals the actions phase returns: death
		// cancellation changes cast timing only.
		const { castByActor, castTokens, vitalsByGid, entitiesByGid, structures, adoptingTokens, deadGids } = stateIndex
			.update( entities, gameplay );
		// A sleeper's own casts and auras are not presented (castWakes).
		gameplay = presentationView.wokenGameplay( gameplay );
		const actionFrame = presentationActions.step(
			{
				entities,
				gameplay,
				seconds,
				simulationMs,
				local,
				entitiesByGid,
				castTokens,
				structures,
				adoptingTokens,
				vitalsByGid,
				groundClocks,
				combatStanceEnds: presentationState.combatStanceEnds,
				resourceFor,
				appearanceRef,
				logicalPose,
				wornEquipment,
				referenceAppearances,
				random,
				resources,
				effects,
				feedback,
				health,
				structureVisuals,
				sounds
			},
			output,
			published
		);
		gameplay = actionFrame.gameplay;
		const { actionLayersByActor, waitingActors, triggers, soundContext } = actionFrame;
		if ( actionFrame.motionReports.length ) motion?.( actionFrame.motionReports );
		// The frame's drawn poses resolve here (#1442c): after the action
		// phase, whose waiting and active casts the navigation-hold
		// decision reads, and before presentation-events and actor-motion
		// read them. The presenter advances once per character per frame;
		// everything drawn reads the same pose.
		probe?.detailBegin( "present-poses" );
		const drawnPoses = resolveDrawnPoses( {
			selected: presentationView.seen( selected ),
			gameplay,
			seconds,
			logicalPose,
			localMover,
			states,
			vitalsByGid,
			health,
			pendingDeaths: feedback.pendingDeaths( gameplay?.casts ?? [], health?.currentResult ),
			pendingKnockbacks: feedback.pendingKnockbacks( gameplay?.casts ?? [], health?.currentResult ),
			knockbacks,
			statusOwner,
			posePresentation
		}, drawnPoseMap );
		probe?.detailEnd( "present-poses" );
		const held = heldPoses( {
			entities,
			gameplay,
			states,
			index: { entitiesByGid, vitalsByGid, castByActor },
			actions: actionFrame,
			samples: begun,
			health,
			asleep: presentationView.asleep
		} );
		// The clocks of the actors the frame republishes unchanged: a new
		// table each frame, published with next (actor-clock.ts). It is made
		// before the event step so effect actors publish into it as the
		// bodies do below.
		const clocks: FrameClocks = new Map();
		const selectedGids = new Set<number>();
		for ( let i = 0; i < selected.length; i++ ) selectedGids.add( selected[i]!.gid );
		const { hitByActor, effectActors, pendingDeaths } = presentationEvents.step(
			{
				entities: presentationView.heard( entities ),
				clocks,
				selectedGids,
				gameplay,
				seconds,
				simulationMs,
				entitiesByGid,
				actionClocks: presentationActions.actionClocks,
				combatStanceEnds: presentationState.combatStanceEnds,
				triggers,
				samples,
				heldPoses: held,
				castYaw: castYawOf,
				localMover,
				logicalPose,
				appearanceRef,
				soundContext,
				drawnPoses,
				referenceAppearances,
				effects,
				effectDetail,
				bloodEnabled,
				otherPlayerEffects,
				damageNumbers,
				observer,
				resources,
				renderer,
				feedback,
				health,
				sounds,
				knockbacks
			},
			output,
			published
		);
		const active = new Set<number>(), next = new Map<number, CharacterActor>();
		for ( let i = 0; i < entities.length; i++ ) active.add( entities[i]!.gid );
		probe?.detailEnd( "presentation-events" );
		return {
			gameplay,
			castByActor,
			drawnPoses,
			vitalsByGid,
			entitiesByGid,
			actionLayersByActor,
			waitingActors,
			soundContext,
			hitByActor,
			effectActors,
			pendingDeaths,
			selectedGids,
			active,
			next,
			clocks,
			deadGids
		};
	}
	/*
	================
	presentActors

	The posture and idle state of every entity, then every selected entity's
	actor: appearance, animation layers and sounds, written into next.
	================
	*/
	function presentActors(
		input: {
			entities: readonly EntityState[];
			seconds: number;
			simulationMs: number | undefined;
			nativeServerName: string | undefined;
			normalFortressClothes: boolean;
			uncensored: boolean;
		},
		begun: ReturnType<typeof beginFrame>,
		presented: ReturnType<typeof selectPresented>,
		events: ReturnType<typeof prepareEvents>
	) {
		const { entities, seconds, simulationMs, nativeServerName, normalFortressClothes, uncensored } = input;
		const { animationDeltaMs, localMover, logicalPose } = begun;
		const { sampleActorDetails, selected } = presented;
		const {
			gameplay,
			castByActor,
			drawnPoses,
			vitalsByGid,
			actionLayersByActor,
			waitingActors,
			soundContext,
			hitByActor,
			pendingDeaths,
			active,
			next,
			clocks,
			deadGids,
			entitiesByGid
		} = events;
		probe?.detailBegin( "presentation-state" );
		presentationState.step(
			{
				entities: presentationView.heard( entities ),
				seconds,
				simulationMs,
				logicalPose,
				appearanceRef,
				states,
				health,
				deadGids,
				hitByActor,
				castByActor,
				resources,
				random,
				active,
				pendingDeaths,
				uncensored
			},
			output,
			published
		);
		probe?.detailEnd( "presentation-state" );
		probe?.detailBegin( "presentation-actors" );
		const { animationHolders, particleHolders } = actorPresentation.present( {
			selectedGids: events.selectedGids,
			actionLayersByActor,
			active,
			animationDeltaMs,
			castByActor,
			drawnPoses,
			entities,
			entitiesByGid,
			gameplay,
			hitByActor,
			localMover,
			logicalPose,
			nativeServerName,
			next,
			clocks,
			normalFortressClothes,
			pendingDeaths,
			probe,
			sampleActorDetails,
			seconds,
			selected,
			soundContext,
			vitalsByGid,
			waitingActors
		} );
		probe?.detailEnd( "presentation-actors" );
		return { animationHolders, particleHolders };
	}
	/*
	================
	finishFrame

	Retires the state of characters that left, settles finished deaths, adds
	orbs, stage effects and auxiliary actors, then the original finalization
	order: camera target, visibility, fading copies, emission, publication.
	================
	*/
	function finishFrame(
		input: {
			entities: readonly EntityState[];
			seconds: number;
			cameraPitch: number;
			blindHeld: boolean;
			poolEffects: boolean;
		},
		begun: ReturnType<typeof beginFrame>,
		presented: ReturnType<typeof selectPresented>,
		events: ReturnType<typeof prepareEvents>,
		actors: ReturnType<typeof presentActors>
	) {
		const { entities, seconds, cameraPitch, blindHeld } = input;
		const { animationDeltaMs, localMover } = begun;
		const { local } = presented;
		const { gameplay, active, next, clocks, castByActor, actionLayersByActor, entitiesByGid, effectActors } =
			events;
		const { animationHolders, particleHolders } = actors;
		probe?.detailBegin( "presentation-finalize" );
		for ( const gid of states.keys() ) {
			if ( !active.has( gid ) ) {
				states.delete( gid );
				displayedDependencies.delete( gid );
			}
		}
		footprints.step( seconds );
		sunDropMarkers.step( entities );
		groundRings.step( entities, drawnPoseMap, states );
		const settled = new Set<number>();
		for ( let entityIndex3 = 0, entityList3 = entities; entityIndex3 < entityList3.length; entityIndex3++ ) {
			const entity = entityList3[entityIndex3]!;
			// Only a dead character reads its resource. presentation-state's
			// pass already asked appearanceRef for every entity this frame,
			// so the trade dress and skin it consults change nothing here.
			const state = states.get( entity.gid );
			if ( !state?.dead ) continue;
			const resource = published.catalog.get( appearanceRef( entity ) );
			if ( resource ) {
				const clip = state.postureClip ??
						(state.clip === "deathquick" || state.clip === "downdie" ? state.clip : "death"),
					start = state.postureStarted ?? state.started;
				if ( seconds - start >= resources.duration( resource.glb, clip ) ) {
					state.feedbackSettled = true;
					settled.add( entity.gid );
				}
			}
		}
		// The socket reads only the holder and its mount chain, at the clocks
		// this frame publishes (actor-clock.ts clocked).
		const orbActors = orbs.step(
			entitiesByGid,
			seconds,
			settled,
			( gid, bone ) =>
				renderer.characterSocket( actorQueryRows( next, [ next.get( gid ) ], clocks ), gid, bone, [ 0, 0, 0 ] ),
			resources.ready,
			resources.duration,
			ORB_DETAIL_FULL,
			resources.failed
		);
		// The stage budget ranks effect actors by distance to the player: budget
		// logic (#1442), so the anchor is the logical pose, not the drawn one.
		auxiliary.presentStages(
			{
				orbActors,
				poolEffects: input.poolEffects,
				effectActors,
				next,
				seconds,
				animationHolders,
				particleHolders,
				player: gameplay?.pose ?? undefined,
				clocks,
				arenaLoot: presented.survival ?
					entities.filter( entity => entity.groundItem && entity.refObjId !== 9272 ) :
					undefined
			},
			{ renderer, resources, effects, probe }
		);
		// An off-view owner's children stand as last shown (keptUnseen).
		const unseen = presentationView.unseen, kept = ( gid: number ) => keepShown( output, { next, clocks }, gid );
		auxiliary.step(
			{
				entities,
				unseen,
				keepShown: kept,
				seconds,
				next,
				clocks,
				gameplay,
				localMover,
				castByActor,
				actionLayersByActor,
				particleHolders,
				animationHolders
			},
			{
				resourceFor,
				dress: published.dress,
				resources,
				ridesByRider: published.ridesByRider,
				riderModes: published.riderModes,
				committedAuxiliary
			}
		);
		auxiliary.presentBooths(
			{ entities, unseen, keepShown: kept, seconds, next, animationHolders, particleHolders, clocks },
			{ boothModels: published.boothModels, items: published.items, resources, renderer }
		);
		fortressFlags.present(
			{ gameplay, next, clocks },
			{ flags: [ ...published.fortressFlags.values() ], crests, resources, renderer }
		);
		for ( const gid of avatarOverrides.keys() ) if ( !active.has( gid ) ) avatarOverrides.delete( gid );
		sounds.retain( active );
		posePresentation.retain( active );
		selectCameraTarget( { local, gameplay, next, entitiesByGid, seconds }, output, published );
		applyCharacterVisibility(
			{ entities, next, clocks, republish, local, gameplay, seconds, cameraPitch, concealmentSkills, entityLod },
			output
		);
		presentDisappearing(
			{
				disappearing: retirement.disappearing,
				seconds,
				next,
				animationDeltaMs,
				resources,
				animationHolders,
				particleHolders
			}
		);
		// Only assembled dolls wait for worn glows (viewer-queries). A
		// bare monster's ambient particles otherwise enter the photograph
		// when their resources happen to arrive, changing even the framing.
		if ( ports.batchPortrait ) {
			for ( let i = particleHolders.length - 1; i >= 0; i-- ) {
				const holder = particleHolders[i]!.actor;
				if ( !holder.attachment && !appearances.has( holder.gid ) ) particleHolders.splice( i, 1 );
			}
		}
		const reservedActors = presentEmission(
			{ entities, next, clocks, republish, seconds, hideSilkCos, particleHolders, animationHolders, frameWork },
			{
				resources,
				renderer,
				modelEmission,
				animationEmission,
				scenery,
				entityLod,
				applySpawnFades: spawnFades.apply
			}
		);
		publishCharacters(
			{
				local,
				gameplay,
				next,
				clocks,
				republish,
				seconds,
				blindHeld,
				reservedActors,
				entities,
				spectating: observer !== null
			},
			output,
			published,
			{ renderer, resources, mallPreview, costumeDoll, portraitEmission, characterSlots },
			harbour
		);
		probe?.detailEnd( "presentation-finalize" );
	}
	// Port-only, custom. An entered stationary world may spread a character
	// update across two display callbacks. The second half runs before any
	// new session, world or mover inputs can overwrite these owner tables.
	type Publication = {
		input: Parameters<typeof presentActors>[0];
		cameraPitch: number;
		blindHeld: boolean;
		begun: ReturnType<typeof beginFrame>;
		presented: ReturnType<typeof selectPresented>;
		events: ReturnType<typeof prepareEvents>;
	};
	let staged: Publication | undefined;

	/*
	================
	completePublication
	================
	*/
	function completePublication( work: Publication, poolEffects = false ) {
		const { input, cameraPitch, blindHeld, begun, presented, events } = work;
		const actors = presentActors( input, begun, presented, events );
		finishFrame(
			{ entities: input.entities, seconds: input.seconds, cameraPitch, blindHeld, poolEffects },
			begun,
			presented,
			events,
			actors
		);
	}

	const feedbackPorts = { effects, orbs, published };
	const viewerQueries = createViewerQueries(
		{ published, appearances, output, ready: resources.ready },
		resourceFor
	);
	return {
		/*
		================
		frameWork
		================
		*/
		frameWork( work: import("@/engine/contracts/runtime").FrameWork ) {
			frameWork = work;
		},
		/*
		================
		mallOutfit / mallPreviewState
		================
		*/
		mallOutfit( items: readonly number[] | null, skin: import("./mall-preview").MallSkin | null = null ) {
			mallPreview.request( items, skin );
		},
		/*
		================
		mallPreviewState
		================
		*/
		mallPreviewState() {
			return mallPreview.state();
		},
		/*
		================
		options
		================
		*/
		options( value: import("@/engine/foundation/gameplay/game-options").GameOptions ) {
			hideSilkCos = value.hideSilkCos;
		},
		/*
		================
		setDamageNumbers

		The GM console's /id byte (0xCCB5D8, case 137). 8D5856 tests it after
		the distance gate, so while it is clear a hit spawns no damage number
		(nor 8D4DD0's blocking sound); numbers already floating finish.
		================
		*/
		setDamageNumbers( shown: boolean ) {
			damageNumbers = shown;
		},
		/*
		================
		setObserver

		Port-only, custom (server SRO_PVP_QUEUE): while a ranked duel's
		spectator flies the camera, the 200-unit range for a hit's
		number (presentation-events.ts) measures from their eye, not
		from the hidden body at the spot's centre (owner, 2026-12-12: no
		damage numbers while watching); null puts it back on the local
		pose.
		================
		*/
		setObserver( focus: SpectatorFocus | null ) {
			observer = focus;
		},
		/*
		================
		otherPlayerEffects

		Port-only, not native (#3921): the saved crowd step for other
		players' skill effects. Applies from the next frame; the effects
		owner withholds only the actors it hands over, never a lifecycle.
		================
		*/
		otherPlayerEffects( tier: OtherPlayerEffects ) {
			otherPlayerEffectsTier = tier;
		},
		/*
		================
		enragedAura

		Port-only, custom: the saved "Enraged Berserk aura" switch
		(effects/enraged-auras.ts). Applies from the next frame.
		================
		*/
		enragedAura( enabled: boolean ) {
			effects.enragedAura( enabled );
		},
		// 856480 sets a global bit on admission; 85FA80 clears it on removal.
		// It is not a count: a surviving actor cannot re-enable a cleared bit.
		/*
		================
		receiveLifecycle
		================
		*/
		receiveLifecycle( events: readonly import("@/engine/contracts/world").WorldEvent[] ) {
			auxiliary.receiveBooths( events );
			entityLod.receive( events );
			const next: WeatherLifecycleEvent[] = [];
			for ( let eventIndex = 0, eventList = events; eventIndex < eventList.length; eventIndex++ ) {
				const event = eventList[eventIndex]!;
				if ( event.kind === "reset" ) {
					presentationState.clearStances();
					modelEmission.reset();
					portraitEmission.reset();
					structureVisuals.reset();
					fortressFlags.reset();
					animationEmission.reset();
					auxiliary.resetStages();
					groundClocks.clear();
					retirement.reset();
					// A journal resync rebuilds the same world (#1481): the
					// held characters keep their spawn ramps.
					if ( !event.resync ) spawnFades.reset();
					next.length = 0;
					next.push( { kind: "reset" } );
				} else if ( event.kind === "spawn" || event.kind === "state" ) {
					if ( event.kind === "spawn" ) {
						presentationState.forgetStance( event.entity.gid );
						// A respawn under a live gid is a new CICharactor: fade it again.
						// A journal resync republishes the held character instead (#1481).
						if ( !event.resync ) spawnFades.respawn( event.entity.gid );
					}
					retirement.vanishes( event.entity.gid, event.entity.vanishes );
					next.push( { kind: event.kind, gid: event.entity.gid, refObjId: event.entity.refObjId } );
				} else if ( event.kind === "despawn" ) {
					presentationState.forgetStance( event.gid );
					retirement.despawn( event.gid );
					next.push( { kind: "despawn", gid: event.gid } );
				}
			}
			weather.receive( next );
		},
		/*
		================
		eventRain
		================
		*/
		eventRain() {
			// A replayed world reset first resets the owners a reset retires.
			return weather.eventRain( published, () => {
				presentationState.clearStances();
				modelEmission.reset();
				portraitEmission.reset();
				structureVisuals.reset();
				animationEmission.reset();
				auxiliary.resetStages();
				groundClocks.clear();
				retirement.reset();
				presentationEvents.resetDamageTexts();
			} );
		},
		/*
		================
		receiveFeedback
		================
		*/
		receiveFeedback(
			events: readonly import("@/engine/contracts/orb").VisualFeedback[],
			entities: readonly EntityState[]
		) {
			for ( const event of events ) {
				if ( event.kind === "item-effect" ) {
					harbour.dine( event.source.gid, event.item, performance.now() / 1000 );
				}
			}
			receiveVisualFeedback( feedbackPorts, events, entities );
		},
		completeStaged() {
			if ( !staged ) return false;
			const work = staged;
			staged = undefined;
			completePublication( work, true );
			return true;
		},
		/*
		================
		step

		One presented frame. The host's frame clock is not monotonic:
		visible frames carry the animation-frame callback timestamp while
		maintenance frames carry performance.now(), and their interleave
		steps the reading back by milliseconds. Every clock inside is
		stamped from this reading and published as a difference, so a
		rewound frame would publish negative times (#2561). The presenter
		therefore presents the latest reading it has ever seen, kept in
		lastSeconds across frames and reset by teardown. Times anchored
		on simulationMs offset from the same reading, so they move with
		it; nothing inside may read the raw argument instead.
		================
		*/
		step(
			entities: readonly EntityState[],
			gameplay: GameplayState | null,
			seconds: number,
			simulationMs?: number,
			cameraPitch = initialCameraPitch(),
			dock?: readonly CharacterRecord[],
			preview?: import("@/engine/contracts/frontend").CreationSnapshot | null,
			lizard = false,
			effectDetail = 2,
			blindHeld = false,
			nativeServerName?: string,
			normalFortressClothes = false,
			suitRules?: SuitRuleFlags,
			stage = false
		) {
			if ( staged ) throw Error( "Unfinished character publication" );
			const frameSeconds = Math.max( seconds, lastSeconds );
			lastSeconds = frameSeconds;
			const begun = beginFrame( entities, gameplay, frameSeconds, dock, preview );
			if (
				dockPreview.step(
					{ seconds: frameSeconds, dock, preview, lizard, nativeServerName, suitRules },
					output,
					published
				)
			) return;
			retirement.retire( frameSeconds, entities );
			const presented = selectPresented( entities, gameplay );
			// GameConfig +0x12E (745D10) forces the death model (8E655D) on an
			// uncensored Korean shard. It also picks the authored blood over the
			// green one (8D5631); deliberate deviation (owner, 2026-10-08): every
			// shard shows the authored blood.
			const uncensored = uncensoredShard( published.dress.defaultWearLanguage ?? 4, nativeServerName );
			const events = prepareEvents(
				{
					entities,
					gameplay,
					seconds: frameSeconds,
					simulationMs,
					effectDetail,
					bloodEnabled: true,
					otherPlayerEffects: otherPlayerEffectsTier
				},
				begun,
				presented
			);
			const work = {
				input: {
					entities,
					seconds: frameSeconds,
					simulationMs,
					nativeServerName,
					normalFortressClothes,
					uncensored
				},
				cameraPitch,
				blindHeld,
				begun,
				presented,
				events
			};
			if ( stage ) staged = work;
			else completePublication( work, entityLod.crowded() );
		},
		/*
		================
		crestSource

		Where the fortress banners' crests load from: the session's /marks/
		base and crest prefix (guildCrestFiles); none before a shard.
		================
		*/
		crestSource( marksBase: string | undefined, prefix: number | undefined ) {
			crests = marksBase && prefix !== undefined ? { marksBase, prefix } : undefined;
		},
		/*
		================
		uncensored

		GameConfig +0x129/+0x12D/+0x12E for the login shard (745D10): the
		client language with the shard name's #$T marker. Before a shard is
		chosen there is none, and nothing reads the flags.
		================
		*/
		uncensored( nativeServerName: string | undefined ) {
			return nativeServerName !== undefined &&
				uncensoredShard( published.dress.defaultWearLanguage ?? 4, nativeServerName );
		},
		ready: ( gid: number ) => output.displayed.has( gid ),
		displayedPose: ( gid: number ) => output.displayed.get( gid )?.pose,
		// Port-only: the 3D viewer's read-only queries (viewer-queries.ts).
		knows: viewerQueries.knows,
		itemType: viewerQueries.itemType,
		dressed: viewerQueries.dressed,
		glows: viewerQueries.glows,
		glowing: viewerQueries.glowing,
		effects: viewerQueries.effects,
		linkedRide: viewerQueries.linkedRide,
		describe: viewerQueries.describe,
		/*
		================
		entryReady

		Keep first-use baseline work behind world entry without spawning fake drops.
		================
		*/
		entryReady: () => output.commonReady && presentationActions.warmed() && effects.loaded(),
		previewReady: () => output.previewReady,
		previewProgress: dockPreview.progress,
		dockReady: () => output.dockReady,
		/*
		================
		shownCharacters

		The characters this frame presents: the roster's models at the dock,
		the world's characters in world. The renderer's actor count also holds
		the item glows and scenery emitters beside them, so it is not this.
		================
		*/
		shownCharacters: () => output.displayed.size,
		/*
		================
		profile
		================
		*/
		profile( value: CharacterFrameProbe | undefined ) {
			probe = value;
		},
		cameraTarget: () => output.cameraTarget,
		takeCameraScripts: () => effects.takeCameraScripts(),
		orbGauge: () => orbs.gauge(),
		damageText: () =>
			presentationEvents.state.damageTexts as readonly import("@/engine/contracts/damage-text").DamageText[],
		error: () => output.failure ?? resources.error() ?? effects.error(),
		// The skill effect catalogue the effects owner admitted, or null.
		effectCatalog: () => effects.catalog(),
		/*
		================
		takePresentationDegradations

		The skipped presentation steps since the last call (runtime.ts files
		them as degraded client reports); each is recorded once per lifetime.
		================
		*/
		takePresentationDegradations() {
			const taken = output.degradations;
			output.degradations = [];
			// The resource owner's missing effect programs ride the same
			// drain (#4823): one skipped cosmetic step, never a failure.
			return [ ...taken, ...resources.takeDegradations() ];
		},
		failure: () =>
			resources.failure() ??
				(effects.error() ?
					{ path: null, message: effects.error() as string } :
					output.failure ?
					{ path: null, message: output.failure, stack: stackOf( output.failureCause ) } :
					null),
		/*
		================
		simulationOrigin

		Frame-clock milliseconds of simulation time zero; local poses carry their
		simulation time (GameplayState.poseAtMs).
		================
		*/
		simulationOrigin( ms: number ) {
			posePresentation.origin( ms );
		},
		/*
		================
		ownMover

		This frame's main-thread mover state for the local player (#1440,
		port-only) and the mount it rides (#1566): the presenter draws their
		pose while it predicts.
		================
		*/
		ownMover( gid: number, frame: import("./pose-presentation").OwnMoverFrame, mount?: number ) {
			posePresentation.ownMover( gid, frame, mount );
		},
		/*
		================
		drawnPose

		The pose last drawn for a character: where a predicted walk starts.
		================
		*/
		drawnPose( gid: number ) {
			// A cast can hold the body while interpolation settles behind it.
			// Hand input the same point the follow camera saw. The retained
			// pose is mutable, so a walk must take its own copy.
			const state = states.get( gid );
			if ( state?.navigationHold && state.lastDrawnPose ) return { ...state.lastDrawnPose };
			return posePresentation.drawn( gid );
		},
		/*
		================
		reset
		================
		*/
		reset() {
			teardown( "reset" );
			output.failure = null;
			output.failureCause = null;
			renderer.setCharacterActors( [] );
			characterSlots.reset();
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			teardown( "dispose" );
			published.dispose();
		}
	};
}

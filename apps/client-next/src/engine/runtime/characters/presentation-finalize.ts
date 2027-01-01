import { planeKindOf } from "@/engine/foundation/world/plane";
import { createHarbour } from "@/engine/foundation/gameplay/harbour";
import { atOche } from "@/engine/foundation/gameplay/dart-geometry";
/*
===========================================================================

presentation-finalize.ts - camera follow and final character visibility

Reads the completed actor map, including linked rides, before publication.
The shared output owner retains the camera target and fade between frames.

===========================================================================
*/
import { tavernCrowd, houseTime } from "@/engine/foundation/gameplay/tavern-crowd";
import { roomAt, innLocal } from "@/engine/foundation/gameplay/tavern-walk";
import { shipPose } from "@/engine/foundation/gameplay/ship-deck";
import type { ActorClocks, CharacterActor, CharacterSlots } from "@/engine/contracts/character";
import type { EntityState } from "@/engine/contracts/world";
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { Renderer, FrameWork } from "@/engine/contracts/runtime";
import { actorQueryRows } from "@/engine/foundation/animation/actor-query-rows";
import type { FrameClocks, Republisher } from "@/engine/foundation/animation/actor-clock";
import { ritualSoulOpacity } from "@/engine/foundation/rendering/ritual-soul";
import { dressedAvatars } from "@/engine/foundation/gameplay/avatar-socket";
import { berserkSuit } from "@/engine/foundation/animation/berserk-suit";
import { visualChangeAvatars } from "@/engine/foundation/animation/visual-changes";
import type { DressCatalog, WornItem } from "@/engine/foundation/animation/equipment-appearance";
import type { SkillLookup } from "@/engine/foundation/ui/buff-viewer";
import type { Resource } from "./internal/catalogue-rows";
import type { PresentationDisappear } from "./internal/character-state";
import type { FadeFrame, PresentationOutput } from "./internal/presentation-contract";
import { advanceCharacterFade } from "@/engine/foundation/animation/character-fade";
import {
	concealmentState,
	concealmentAlpha,
	hasConcealmentEffects,
	seenAlpha
} from "@/engine/foundation/gameplay/concealment";
import { partyMembers, partyPortraitGid } from "@/engine/foundation/ui/party-overlay";
import { radians } from "@/engine/foundation/math/angles";
import {
	CHARACTER_ACTORS,
	MODEL_PARTICLE_ACTORS,
	SCENERY_ACTORS
} from "@/engine/foundation/animation/character-budget";
import { disappearActor } from "@/engine/foundation/animation/disappear";
import { hiddenSilkCos } from "@/engine/foundation/ui/name-visibility";
import type { ModelParticle } from "@/engine/foundation/animation/model-particles";
import type {
	AnimationParticleSet,
	createAnimationEmission,
	AnimationHolder
} from "@/engine/foundation/animation/animation-emission";
import type { createModelEmission } from "@/engine/foundation/animation/model-emission";
import type { createSceneryEmission } from "@/engine/foundation/animation/scenery-emission";

/*
================
CameraOutput
================
*/
type CameraOutput = Pick<PresentationOutput, "cameraTarget" | "cameraFade">;

/*
================
CameraFrame
================
*/
interface CameraFrame {
	readonly seconds?: number;
	readonly local: EntityState | undefined;
	readonly gameplay: GameplayState | null;
	readonly next: Map<number, CharacterActor>;
	readonly entitiesByGid: ReadonlyMap<number, EntityState>;
}

/*
================
CameraCatalog
================
*/
interface CameraCatalog {
	readonly heights: ReadonlyMap<string, number>;
	readonly catalog: ReadonlyMap<number, Resource>;
}

/*
================
selectCameraTarget
================
*/
export function selectCameraTarget( frame: CameraFrame, output: CameraOutput, published: CameraCatalog ) {
	const { local, gameplay, next, entitiesByGid } = frame;
	const { heights, catalog } = published;
	output.cameraTarget = null;
	if ( local && gameplay?.pose ) {
		const height = heights.get( catalog.get( local.refObjId )?.codename ?? "" );
		const mount = local.mountedOn ? entitiesByGid.get( local.mountedOn ) : undefined;
		const mountHeight = mount ? heights.get( catalog.get( mount.refObjId )?.codename ?? "" ) : undefined;
		// A rider whose mount has not spawned (yet) is drawn alone; follow it.
		const riding = mount && mountHeight !== undefined && next.has( mount.gid ) ? mount : undefined;
		const rendered = next.get( riding?.gid ?? local.gid )?.pose;
		if ( rendered && height !== undefined ) {
			const focus = gameplay.deck?.mode === "helm" ?
				shipPose( rendered, gameplay.deck, frame.seconds ) :
				rendered;
			output.cameraTarget = {
				...(gameplay.deck ? { boatView: gameplay.deck.mode, boatDeck: gameplay.deck } : {}),
				height,
				mounted: !!riding,
				// Actor yaw is pi minus the native yaw (characterHeadingYaw).
				yaw: Math.PI - rendered.yaw,
				pose: {
					regionId: focus.regionId,
					x: focus.x,
					y: riding ?
						Math.fround( Math.fround( rendered.y + mountHeight! ) - 13 ) :
						focus === rendered ?
						rendered.y :
						focus.y + 85,
					z: focus.z,
					// The local mover drives the mount, so its heading is the mount's.
					// pose.angle is that snapped logical heading by contract: the
					// camera follows yaw above, the drawn body's (FollowCameraTarget).
					angle: gameplay.pose.angle
				}
			};
		}
	}
}

/*
================
VisibilityFrame
================
*/
interface VisibilityFrame {
	readonly entities: readonly EntityState[];
	readonly next: Map<number, CharacterActor>;
	readonly clocks: FrameClocks;
	// The presenter's held copies (actor-clock.ts createRepublisher): a
	// fade or hide whose value holds publishes the same copy again.
	readonly republish: Republisher;
	readonly local: EntityState | undefined;
	readonly gameplay: GameplayState | null;
	readonly seconds: number;
	readonly cameraPitch: number;
	readonly concealmentSkills: ( catalog: GameplayState["skillCatalog"] ) => SkillLookup;
	readonly entityLod: { distance( gid: number ): number; };
}

/*
================
applyCharacterVisibility

Keep body status, party concealment and camera fade in their original order.
================
*/
export function applyCharacterVisibility( frame: VisibilityFrame, output: CameraOutput ) {
	const { entities, next, clocks, republish, local, gameplay, seconds, cameraPitch, concealmentSkills, entityLod } =
		frame;
	// 85EC00 sets body state 4's alpha 0x50 on the model and its mount,
	// but 85D890 runs on every update of every character except the
	// local player (CICUser/CICCos_OnUpdate) and restores 0xFF unless
	// the concealment rule hides it. Body 4 therefore stays only on the
	// local player's own model, and 6/7 follow concealment.ts.
	for ( let entityIndex = 0, entityList = entities; entityIndex < entityList.length; entityIndex++ ) {
		const entity = entityList[entityIndex]!;
		const actor = next.get( entity.gid );
		if ( !actor ) continue;
		const opacity = ritualSoulOpacity( actor.model, gameplay?.inventory );
		if ( actor.opacity !== opacity ) {
			next.set( entity.gid, republish( actor, { opacity }, clocks ) );
		}
	}
	// 866B90 (CICPlayer_OnUpdate): when camera fade is not transitioning,
	// body 4 (0x866BD1..0x866BF5) or an active hide effect on body 6/7 via
	// 85CBD0 (0x866C04..0x866C26) keeps the local player at alpha 0x50.
	const localBody = local?.appearanceState?.[2] ?? 0,
		localConcealed = local !== undefined && (localBody === 6 || localBody === 7) &&
			hasConcealmentEffects(
				localBody,
				(gameplay?.attachedEffects ?? []).filter( e => e.gid === local.gid ),
				concealmentSkills( gameplay?.skillCatalog )
			),
		localTranslucent = localBody === 4 || localConcealed;
	if ( local && localTranslucent ) {
		const actor = next.get( local.gid );
		if ( actor ) next.set( local.gid, republish( actor, { opacity: seenAlpha() }, clocks ) );
	}
	if (
		entities.some( e => e.gid !== local?.gid && (e.appearanceState?.[2] === 6 || e.appearanceState?.[2] === 7) )
	) {
		const lookup = concealmentSkills( gameplay?.skillCatalog ),
			byGid = new Map<number, import("@/engine/foundation/gameplay/attached-effects").AttachedEffect[]>();
		for (
			let effectIndex = 0, effectList = gameplay?.attachedEffects ?? [];
			effectIndex < effectList.length;
			effectIndex++
		) {
			const effect = effectList[effectIndex]!;
			let list = byGid.get( effect.gid );
			if ( !list ) byGid.set( effect.gid, list = [] );
			list.push( effect );
		}
		const viewer = local ? byGid.get( local.gid ) ?? [] : [],
			party = new Set( gameplay?.social?.members.map( m => m.name ) ?? [] );
		for ( let entityIndex2 = 0, entityList2 = entities; entityIndex2 < entityList2.length; entityIndex2++ ) {
			const entity = entityList2[entityIndex2]!;
			const body = entity.appearanceState?.[2] ?? 0;
			if ( entity.gid === local?.gid || body !== 6 && body !== 7 ) continue;
			const state = concealmentState(
				body,
				byGid.get( entity.gid ) ?? [],
				viewer,
				entityLod.distance( entity.gid ),
				lookup
			);
			const alpha = concealmentAlpha( state, party.has( entity.name ) );
			const actor = next.get( entity.gid );
			if ( actor && alpha !== undefined ) {
				next.set( entity.gid, republish( actor, { opacity: alpha }, clocks ) );
			}
		}
	}
	if ( local ) {
		if ( output.cameraFade?.gid !== local.gid ) {
			output.cameraFade = { gid: local.gid, time: seconds, mode: false, current: 255, start: 255, progress: 1 };
		}
		const hidden = cameraPitch < -0.8999999761581421,
			transition = output.cameraFade.mode !== hidden || output.cameraFade.progress < 1;
		const alpha = advanceCharacterFade(
			output.cameraFade,
			hidden,
			Math.max( 0, seconds - output.cameraFade.time )
		);
		output.cameraFade.time = seconds;
		// 866B90 applies camera interpolation first while it is live;
		// after it finishes, the body-4 or 85CBD0 concealment branch restores alpha 0x50.
		const actor = next.get( local.gid );
		if ( actor && (transition || !localTranslucent) ) {
			next.set( local.gid, republish( actor, { opacity: alpha }, clocks ) );
		}
	} else output.cameraFade = null;
}

/*
================
DisappearingFrame
================
*/
interface DisappearingFrame {
	readonly disappearing: ReadonlyMap<number, PresentationDisappear>;
	readonly seconds: number;
	readonly next: Map<number, CharacterActor>;
	readonly animationDeltaMs: number;
	readonly resources: { duration( path: string, clip: string ): number; };
	readonly animationHolders: AnimationHolder[];
	readonly particleHolders: { actor: CharacterActor; particles: readonly ModelParticle[]; }[];
}

/*
================
presentDisappearing
================
*/
export function presentDisappearing( frame: DisappearingFrame ) {
	const { disappearing, seconds, next, animationDeltaMs, resources, animationHolders, particleHolders } = frame;
	for ( const row of disappearing.values() ) {
		let actor = disappearActor( row, seconds );
		if ( actor && next.size < CHARACTER_ACTORS ) {
			if ( row.animation && actor.layers ) {
				const { resource, dispatch, selection } = row.animation;
				const ranges = dispatch.step(
					actor.layers,
					animationDeltaMs,
					name =>
						resource.animationStates?.[name]?.durationMs ??
							Math.round( resources.duration( resource.glb, name ) * 1000 )
				);
				actor = {
					...actor,
					modelAnimation: selection.step(
						ranges,
						resource.modifierBindings ?? [],
						resource.modifierSelectors ?? []
					)
				};
				if ( resource.animationParticles?.length ) {
					animationHolders.push( { actor, sets: resource.animationParticles, notifies: selection.notifies } );
				}
			}
			next.set( actor.gid, actor );
			for ( let childIndex = 0, childList = row.children ?? []; childIndex < childList.length; childIndex++ ) {
				const child = childList[childIndex]!;
				if ( next.size >= CHARACTER_ACTORS ) break;
				const age = seconds - row.started;
				next.set( child.gid, {
					...child,
					time: child.time + age,
					layers: child.layers?.map( layer => ({ ...layer, time: layer.time + age }) )
				} );
			}
			if ( row.particles.length ) particleHolders.push( { actor, particles: row.particles } );
		}
	}
}

/*
================
EmissionFrame
================
*/
interface EmissionFrame {
	readonly entities: readonly EntityState[];
	readonly next: Map<number, CharacterActor>;
	readonly clocks: FrameClocks;
	readonly republish: Republisher;
	readonly seconds: number;
	readonly hideSilkCos: boolean;
	readonly particleHolders: { actor: CharacterActor; particles: readonly ModelParticle[]; }[];
	readonly animationHolders: AnimationHolder[];
	readonly frameWork: FrameWork | undefined;
}

/*
================
EmissionBindings
================
*/
interface EmissionBindings {
	readonly resources: { ready( path: string ): boolean; duration( path: string, clip: string ): number; };
	readonly renderer: Renderer;
	readonly modelEmission: ReturnType<typeof createModelEmission>;
	readonly animationEmission: ReturnType<typeof createAnimationEmission>;
	readonly scenery: ReturnType<typeof createSceneryEmission>;
	readonly entityLod: { fraction( gid: number ): number; };
	readonly applySpawnFades: ( entities: readonly EntityState[], frame: FadeFrame ) => void;
}

/*
================
presentEmission

Opacity and holder replacement precede particle publication, as in the parent.
The model particles (a Seal item's glow, a garment's ambient set) take, in
holder order (the local player first, then nearest first,
character-selection.ts), their own MODEL_PARTICLE_ACTORS plus whatever the
scene leaves free. A crowd and its loot fill the scene's CHARACTER_ACTORS and
used to leave them no slot at all; a sparse scene still shows every glow, as
before the reserved room. The animation particles share the scene's room,
less the glows that spilled into it. The scenery comes last, with a room of
its own as well (SCENERY_ACTORS) plus what the scene leaves free: a party
fight's skill effects used to take its last slots (#6063). Returns how many
actors sit outside the scene's room (at most MODEL_PARTICLE_ACTORS +
SCENERY_ACTORS; publishCharacters leaves them out of it too).
================
*/
export function presentEmission( frame: EmissionFrame, bindings: EmissionBindings ): number {
	const { entities, next, clocks, republish, seconds, hideSilkCos, particleHolders, animationHolders, frameWork } =
		frame;
	const { resources, renderer, modelEmission, animationEmission, scenery, entityLod, applySpawnFades } = bindings;
	for ( let entityIndex3 = 0, entityList3 = entities; entityIndex3 < entityList3.length; entityIndex3++ ) {
		const entity = entityList3[entityIndex3]!;
		if ( hiddenSilkCos( entity, hideSilkCos ) ) {
			const actor = next.get( entity.gid );
			if ( actor ) next.set( entity.gid, republish( actor, { opacity: 0 }, clocks ) );
		}
	}
	applySpawnFades( entities, { next, clocks, seconds } );
	for ( let holderIndex = 0, holderList = particleHolders; holderIndex < holderList.length; holderIndex++ ) {
		const holder = holderList[holderIndex]!;
		holder.actor = next.get( holder.actor.gid )!;
	}
	let modelParticles = 0;
	for (
		let actorIndex = 0,
			actorList = modelEmission.step(
				particleHolders,
				seconds,
				resources.ready,
				CHARACTER_ACTORS + MODEL_PARTICLE_ACTORS - next.size,
				gid => frameWork?.level() && next.get( gid )?.animationLod?.optional ? 1 : entityLod.fraction( gid ),
				clocks
			);
		actorIndex < actorList.length;
		actorIndex++
	) {
		const actor = actorList[actorIndex]!;
		next.set( actor.gid, actor );
		modelParticles++;
	}
	// Only the reserved share stands outside the scene's room; glows past it
	// took free scene slots, so what follows counts them.
	const reserved = Math.min( modelParticles, MODEL_PARTICLE_ACTORS );
	for ( let holderIndex2 = 0, holderList2 = animationHolders; holderIndex2 < holderList2.length; holderIndex2++ ) {
		const holder = holderList2[holderIndex2]!;
		holder.actor = next.get( holder.actor.gid )!;
	}
	for (
		let actorIndex2 = 0,
			actorList2 = animationEmission.step(
				animationHolders,
				seconds,
				resources.ready,
				CHARACTER_ACTORS - (next.size - reserved),
				renderer.presentationNight?.() ?? true,
				( gid, actor ) => {
					if ( !actor ) return renderer.characterParticleSnapshot( gid );
					// The matrix resolves this holder through its own attachment
					// chain; spreading the whole actor table into the query (plus
					// the holder, per emission, per frame) rebuilt the resolver's
					// gid index over every actor for one row it reads.
					const matrix = renderer.characterMatrix( actorQueryRows( next, [ actor ], clocks ), gid );
					return matrix ? { matrix, regionId: actor.pose.regionId } : null;
				},
				gid => renderer.characterParticleTime?.( gid ),
				path => resources.duration( path, "effect" ),
				clocks
			);
		actorIndex2 < actorList2.length;
		actorIndex2++
	) {
		const actor = actorList2[actorIndex2]!;
		next.set( actor.gid, actor );
	}
	const sceneFree = Math.max( 0, CHARACTER_ACTORS - (next.size - reserved) );
	let sceneryActors = 0;
	for (
		let actorIndex3 = 0,
			actorList3 = scenery.step(
				renderer.scenery?.() ?? null,
				seconds,
				resources.ready,
				SCENERY_ACTORS + sceneFree
			);
		actorIndex3 < actorList3.length;
		actorIndex3++
	) {
		const actor = actorList3[actorIndex3]!;
		next.set( actor.gid, actor );
		sceneryActors++;
	}
	return reserved + Math.min( sceneryActors, SCENERY_ACTORS );
}

/*
================
PortraitFrame
================
*/
interface PortraitFrame {
	readonly entities?: readonly EntityState[];
	readonly local: EntityState | undefined;
	readonly gameplay: GameplayState | null;
	readonly next: Map<number, CharacterActor>;
	readonly clocks: FrameClocks;
	readonly republish: Republisher;
	readonly seconds: number;
	readonly blindHeld: boolean;
	// Port-only, custom (server SRO_PVP_QUEUE): a ranked duel's spectator
	// flies the camera; their own body is not drawn (owner, 2026-12-12:
	// not even the invisible body mode's see-through one).
	readonly spectating?: boolean;
	// The reserved actors presentEmission published into next (model
	// particles and scenery in their own rooms): outside the scene's room.
	readonly reservedActors: number;
}

/*
================
PortraitCatalog
================
*/
interface PortraitCatalog {
	readonly catalog: ReadonlyMap<number, Resource>;
	readonly dress: DressCatalog;
	readonly manifest: number;
}

/*
================
PortraitResources
================
*/
interface PortraitResources {
	ready( path: string ): boolean;
	plan( paths: readonly string[] ): boolean;
	retainWanted( paths: readonly string[] ): void;
}

/*
================
PortraitBindings

Borrow only the mall mannequin operations this publication phase consumes.
================
*/
interface PortraitBindings {
	readonly renderer: Pick<
		Renderer,
		| "setBoat"
		| "setCharacterAssembly"
		| "setCharacterActors"
		| "setCharacterSlots"
		| "vHidesCompanions"
		| "enchantSparks"
	>;
	readonly resources: PortraitResources;
	// The presented actors' slots: published through them when the renderer
	// takes slots (contracts/runtime.ts setCharacterSlots).
	readonly characterSlots?: {
		publish( actors: readonly CharacterActor[], clocks: ActorClocks | undefined, seconds: number ): CharacterSlots;
	};
	readonly portraitEmission: Pick<ReturnType<typeof createModelEmission>, "step">;
	readonly mallPreview: MannequinLane & {
		skin(): { model: number; shape: number; } | null;
	};
	// Port-only (SRO_NASRUN, #4407): the inventory doll's costume-free clone.
	readonly costumeDoll: MannequinLane & {
		request( items: readonly number[] | null ): void;
	};
}

/*
================
MannequinLane

A dressed clone of the player (mall-preview.ts createMallPreview).
================
*/
interface MannequinLane {
	glow(): { actor: CharacterActor; particles: readonly ModelParticle[]; } | null;
	step(
		frame: {
			resource: Resource;
			dress: DressCatalog;
			equipment: readonly WornItem[];
			avatars: readonly { readonly refObjId: number; }[];
			seconds: number;
			source?: CharacterActor;
			shape?: number;
			gid?: number;
		},
		resources: Pick<PortraitResources, "ready" | "plan">,
		renderer: Pick<Renderer, "setCharacterAssembly" | "enchantSparks">
	): readonly CharacterActor[];
}

/*
================
publishCharacters

Portraits share admission but do not enter the world actor map.
================
*/
export function publishCharacters(
	frame: PortraitFrame,
	output: Pick<PresentationOutput, "displayed" | "displayedClocks">,
	published: PortraitCatalog,
	bindings: PortraitBindings,
	harbour = createHarbour()
) {
	const {
		scene,
		diners,
		tableActor,
		syncService,
		serviceFrame,
		shiftTime,
		meals: { diningReady },
		pipa: { pipaTime }
	} = harbour;
	const { local, gameplay, next, seconds, blindHeld, reservedActors, spectating } = frame;
	const { catalog, dress, manifest } = published;
	const { renderer, resources, mallPreview, costumeDoll, portraitEmission } = bindings;
	// 5BAF70 -> 5B9DF0 builds a slot-owned preview from the roster model.
	// It remains admitted even when no world entity exists for that member.
	const portraits: CharacterActor[] = [];
	const skin = mallPreview.skin(), localResource = local && catalog.get( local.refObjId );
	const mallResource = local && catalog.get( skin?.model ?? local.refObjId );
	if ( mallResource && localResource && local && gameplay && manifest >= 3 ) {
		// A body of the other sex cannot wear the worn set; 4EFE50 refuses
		// that change until the armour and avatars are off anyway.
		const worn = mallResource.codename.includes( "_WOMAN_" ) ===
			localResource.codename.includes( "_WOMAN_" );
		portraits.push( ...mallPreview.step(
			{
				resource: mallResource,
				dress,
				equipment: worn ? gameplay.inventory : [],
				// The try-on dresses what the world actor dresses: no Spirit.
				avatars: worn ? dressedAvatars( local.avatars ?? [] ) : [],
				seconds,
				source: next.get( local.gid ),
				shape: skin?.shape
			},
			resources,
			renderer
		) );
		// The mannequin's rare items glow as the player's do (native
		// 6BBEA0 clones the player's composite, glow attachments
		// included). Its emitters ride the portrait lane, not the world
		// pass's owner: step() retires every row its own call does not
		// present, so one owner sees one lane's call per frame. A closed
		// mannequin (glow() null) still steps the lane with no holders,
		// so its rows retire that frame instead of idling until reset.
		// Port-only (SRO_NASRUN, #4407): a lent Spirit skill's costume dresses
		// the world actor alone. The native doll is its own character built
		// from the worn items (8EADC0, see renderer portraitSource), so it
		// keeps the gear: while a costume is on, a clone dressed as the world
		// actor would be without it presents under the local gid, which the
		// portrait lookup prefers over the world actor.
		// A Berserk look's suit (SRO_BERSERK_LOOKS) keeps the doll the same way.
		const costume = berserkSuit( local, gameplay.berserkLooks, dress.berserkLooks ) ??
			visualChangeAvatars( local.gid, gameplay.attachedEffects, dress.visualChanges );
		costumeDoll.request( costume ? [] : null );
		if ( costume ) {
			portraits.push( ...costumeDoll.step(
				{
					resource: localResource,
					dress,
					equipment: gameplay.inventory,
					avatars: dressedAvatars( local.avatars ?? [] ),
					seconds,
					source: next.get( local.gid ),
					gid: local.gid
				},
				resources,
				renderer
			) );
		}
		const glow = mallPreview.glow(), dollGlow = costume ? costumeDoll.glow() : null;
		portraits.push(
			...portraitEmission.step(
				[ glow, dollGlow ].filter( holder => holder !== null ),
				seconds,
				resources.ready,
				CHARACTER_ACTORS - (next.size - reservedActors) - portraits.length,
				undefined,
				frame.clocks
			)
		);
	}
	for (
		let memberIndex = 0, memberList = gameplay ? partyMembers( gameplay ) : [];
		memberIndex < memberList.length;
		memberIndex++
	) {
		const member = memberList[memberIndex]!;
		const resource = catalog.get( member.model );
		if ( !resource || !resources.ready( resource.glb ) ) continue;
		portraits.push( {
			gid: partyPortraitGid( member.id ),
			model: resource.glb,
			pose: { regionId: 0, x: 0, y: 0, z: 0, yaw: radians( 0 ) },
			clip: "stand",
			time: 0,
			loop: true,
			scale: 1
		} );
	}
	output.displayed = next;
	output.displayedClocks = frame.clocks;
	// One pass builds both the published actors and the wanted models, in the
	// same order the spread-and-map version produced, without temporaries.
	const captain = gameplay?.deck && local ? next.get( local.gid )?.pose : undefined;
	const fleet = (gameplay?.ships ?? []).filter( s => !s.crew.some( m => m.gid === local?.gid ) ).map( s => ({
		...s.pose,
		gid: s.gid,
		yaw: radians( s.yaw ),
		seconds,
		wheel: 0
	}) );
	if ( captain && gameplay?.deck && local ) {
		fleet.push( {
			...shipPose( captain, gameplay.deck, seconds ),
			angle: 0,
			gid: local.gid,
			wheel: gameplay.deck.wheel
		} );
	}
	syncService( gameplay?.waitress );
	const visitor = gameplay?.boat && gameplay.pose;
	const inn = visitor && planeKindOf( visitor.regionId ) === "outdoor" ? innLocal( visitor ) : null;
	renderer.setBoat?.( fleet, inn && visitor && Math.hypot( inn.x, inn.z ) < 2800 ? roomAt( visitor ) : -1 );
	const presentedActors: CharacterActor[] = [], wanted: string[] = [];
	const companionsBlind = blindHeld && renderer.vHidesCompanions?.() === true;
	// /hideme (690C40 case 113): the shown byte (CICPlayer +0xB8) cleared
	// on the local player's record drops its body like a blinded actor's;
	// a duel spectator's body drops the same way.
	const localHiddenGid = local && (local.debugHidden || spectating) ? local.gid : -1;
	// A blinded character hides whole (2570): everything riding on it -
	// attachments and the staged effects chained through attachment.gid,
	// the same links the renderer's fades walk - goes invisible with the
	// body instead of outdrawing it. The native draw submits a character
	// with its attachments as one unit (8602C0 behind 855DA0), so the
	// hide resolves the holder chain to its root before publishing.
	const hiddenGids = new Set<number>();
	for ( const actor of next.values() ) {
		if (
			blindHeld && actor.blindable || companionsBlind && actor.blindableCompanion ||
			actor.gid === localHiddenGid
		) hiddenGids.add( actor.gid );
	}
	// Only a hidden holder hides what rides on it.
	let grew = hiddenGids.size > 0;
	while ( grew ) {
		grew = false;
		for ( const actor of next.values() ) {
			if (
				actor.attachment && !hiddenGids.has( actor.gid ) &&
				hiddenGids.has( actor.attachment.gid )
			) {
				hiddenGids.add( actor.gid );
				grew = true;
			}
		}
	}
	// The publication contract (actor-snapshots.ts): what reaches the
	// renderer is frozen, and nothing it references changes after it is
	// published but its clocks. Every producer replaces a changed value
	// rather than writing into it, so a stage effect, a fading copy or a
	// booth whose other fields hold is published as its kept actor again,
	// its clocks in the frame's table, and the renderer copies those
	// alone; any other actor is validated and copied in full. A steady
	// character is its kept actor again, its clocks in the frame's table.
	const { clocks, republish } = frame;
	scene?.syncBoard(
		gameplay?.boat === 1 && gameplay.darts?.Room === roomAt( gameplay.pose ) ? gameplay.darts : undefined,
		performance.now(),
		gameplay?.localGid
	);
	const mealTime = performance.now() / 1000;
	const { performanceStart, match: darts, focused, residentSilks } = scene ?? {};
	const dining = diners(
		frame.entities ?? [],
		local?.gid,
		inn && Math.abs( inn.x ) < 80 && Math.abs( inn.z ) < 65 && gameplay?.boat === 1 ?
			gameplay.pose ?? undefined :
			undefined,
		mealTime
	);
	for ( const resident of next.values() ) {
		const detail = resident.gid === 289602 && visitor ? scene?.residentDetail() : undefined;
		const actor = detail ?
			Object.freeze( { ...resident, kaliDetail: detail, kaliTextures: residentSilks } ) :
			resident;
		if ( (actor.gid === 289601 || actor.gid === 289602) && roomAt( visitor || null ) !== 1 ) continue;
		wanted.push( actor.model );
		if ( performanceStart ) {
			if ( actor.gid === 289602 ) {
				const elapsed = (performance.now() - performanceStart) / 1000;
				presentedActors.push(
					Object.freeze( {
						...actor,
						pose: { ...actor.pose, yaw: radians( -Math.PI / 4 ) },
						clip: "kali-silk",
						silkOffset: scene?.silkTouch.sample( performance.now() / 1000 ),
						// Balance the lantern fill across the frontal pose.
						pointLight: {
							pose: {
								regionId: actor.pose.regionId,
								x: actor.pose.x - 13,
								y: actor.pose.y + 20,
								z: actor.pose.z + 13
							},
							ambient: [ .093, .074, .059 ] as const,
							diffuse: [ .31, .21, .135 ] as const,
							attenuation: .035,
							attenuationConstant: 1,
							range: 55
						},
						time: elapsed < 7 ? elapsed : 7 + (elapsed - 7) % 4,
						loop: false,
						layers: undefined,
						clock: undefined,
						animationLod: undefined,
						boneRotation: undefined
					} )
				);
			}
			continue;
		}
		if (
			darts && actor.gid === darts.gid &&
			(focused || darts.shot || actor.gid !== gameplay?.localGid && !gameplay?.darts?.Game?.Result)
		) {
			presentedActors.push( Object.freeze( atOche( actor, darts ) ) );
			continue;
		}
		if ( darts && focused ) continue;
		const diner = dining.get( actor.gid );
		if ( diner && !hiddenGids.has( actor.gid ) ) {
			presentedActors.push( tableActor( actor, diner, mealTime ) );
			continue;
		}
		if (
			actor.attachment && dining.has( actor.attachment.gid ) && /hand|weapon/i.test( actor.attachment.bone ?? "" )
		) continue;
		if ( actor.gid === 289602 && detail ) {
			const time = pipaTime( performance.now() );
			if ( time !== undefined ) {
				presentedActors.push(
					Object.freeze( {
						...actor,
						pose: { ...actor.pose, yaw: radians( -Math.PI / 4 ) },
						clip: "kali-pipa",
						time,
						loop: true,
						clock: undefined,
						layers: undefined,
						modelAnimation: undefined,
						boneRotation: undefined,
						animationLod: undefined
					} )
				);
				continue;
			}
		}
		const shown = hiddenGids.has( actor.gid ) ?
			republish( actor, { opacity: 0, pickable: false }, clocks ) :
			actor;
		presentedActors.push( Object.isFrozen( shown ) ? shown : Object.freeze( shown ) );
	}
	if (
		inn && visitor && Math.abs( inn.x ) < 80 && Math.abs( inn.z ) < 65 && gameplay?.boat === 1 &&
		!performanceStart && !(darts && focused) && diningReady()
	) {
		for ( const actor of tavernCrowd( roomAt( visitor ), houseTime(), serviceFrame( mealTime ), shiftTime() ) ) {
			if ( next.has( actor.gid ) || presentedActors.length + portraits.length >= CHARACTER_ACTORS ) continue;
			wanted.push( actor.model );
			if ( resources.ready( actor.model ) && resources.plan( [ actor.model ] ) ) {
				presentedActors.push( Object.freeze( actor ) );
			}
		}
	}
	for ( let actorIndex4 = 0, actorList4 = portraits; actorIndex4 < actorList4.length; actorIndex4++ ) {
		const actor = actorList4[actorIndex4]!;
		wanted.push( actor.model );
	}
	if ( renderer.setCharacterSlots && bindings.characterSlots ) {
		renderer.setCharacterSlots( bindings.characterSlots.publish( presentedActors, clocks, seconds ), portraits );
	} else {
		renderer.setCharacterActors( presentedActors, portraits, clocks );
	}
	resources.retainWanted( wanted );
}

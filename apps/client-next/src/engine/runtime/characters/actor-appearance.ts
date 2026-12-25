/*
===========================================================================

actor-appearance.ts - the first half of the per-actor pass: what an actor is

A skill object and a ground item (ground-drops.ts) are written straight
into frame.next. For a character it resolves the resource and its dress
(worn-appearance.ts), or replays the steady resolve of the frame before
when nothing it reads changed (presentation-due.ts). Moved verbatim from
the per-actor loop: a loop `continue` is a null result here.

===========================================================================
*/
import { radians } from "@/engine/foundation/math/angles";
import { effectProgramModel } from "@/engine/foundation/assets/effect-programs";
import { flagWarDoor } from "@/engine/foundation/gameplay/flagwar";
import { carryClock } from "@/engine/foundation/animation/actor-clock";
import type { EntityState } from "@/engine/contracts/world";
import { weaponLightsOf } from "@/engine/foundation/decor/decor-of";
import { createGroundDrops } from "./ground-drops";
import { createWornAppearance, type Dressed } from "./worn-appearance";
import type { ActorAppearance, ActorFrame, ActorOwner, ActorPass } from "./internal/presentation-contract";
import type { AppearanceRetained, AppearanceStamp, StampScratch } from "./internal/presentation-retention";

// The stamp's local team when there is no local player, and an arena team
// the local player is not on (fortress-appearance.ts).
const NO_LOCAL_TEAM = -1;
const NO_ARENA_TEAM = 255;

const FLAG_WAR_GLOW = effectProgramModel( "map/guild/light_gate_blue.efp" );

type Resource = ActorAppearance["resource"];

/*
================
createActorAppearance
================
*/
export function createActorAppearance( owner: ActorOwner ) {
	const groundDrops = createGroundDrops( owner ), worn = createWornAppearance( owner );
	// The stamp resolve fills each frame; a due entity's is copied before
	// resolve, and only a steady resolve retains the copy.
	const scratch = {} as StampScratch<AppearanceStamp>;
	// The presentation frame resolve last ran in, and its count: a retained
	// resolve stands only on the frame after the one it was resolved at.
	let presentedFrame: ActorFrame | undefined, frameIndex = 0;

	/*
	================
	appearanceStamp

	Every input a steady resolve reads but the residency it asks again
	(AppearanceStamp), read as resolve reads it, into the owner's one
	scratch stamp. Pure reads: resourceFor's trade dress is drawn by
	presentation-state's earlier call each frame.
	================
	*/
	function appearanceStamp( entity: EntityState, frame: ActorFrame, pass: ActorPass ): AppearanceStamp {
		const {
			activeSkin,
			decor,
			effects,
			presentationState,
			published,
			referenceAppearances,
			renderer,
			resourceFor,
			states
		} = owner;
		const { gameplay } = frame;
		const state = states.get( entity.gid ), local = pass.localEntity, stamp = scratch;
		stamp.entity = entity;
		stamp.manifest = published.manifest;
		stamp.resource = resourceFor( entity );
		stamp.disguise = referenceAppearances.get( entity.gid );
		stamp.skin = activeSkin( entity );
		stamp.local = entity.gid === gameplay?.localGid;
		stamp.weaponHidden = effects.appearance( entity.gid ).weaponHidden || worn.armsAway( entity, frame );
		stamp.emoteHidden = !!presentationState.idleStates.get( entity.gid )?.attachmentsHidden;
		stamp.dead = !!state?.dead;
		stamp.fortressIndex = state?.fortressIndex;
		stamp.localTeam = local === undefined ? NO_LOCAL_TEAM : local.arenaTeam ?? NO_ARENA_TEAM;
		stamp.normalFortressClothes = frame.normalFortressClothes;
		stamp.fortress = gameplay?.fortress;
		stamp.social = gameplay?.social;
		stamp.serverName = frame.nativeServerName;
		stamp.enchantSparks = renderer.enchantSparks?.() === true;
		stamp.jobSuitHidesArmor = gameplay?.jobSuitHidesArmor === true;
		stamp.moonlitThiefSuit = gameplay?.moonlitThiefSuit === true;
		stamp.weaponLights = weaponLightsOf( entity, gameplay?.decor, decor );
		return stamp;
	}
	/*
	================
	particlesReady

	Whether every authored particle program of the body is ready; each is
	asked, as the resource owner counts the asking.
	================
	*/
	function particlesReady( resource: Resource ): boolean {
		const { resources } = owner, paths = resource.animationParticlePaths ?? [];
		let ready = true;
		for ( let pathIndex = 0; pathIndex < paths.length; pathIndex++ ) {
			if ( !resources.ready( paths[pathIndex]! ) ) ready = false;
		}
		return ready;
	}
	/*
	================
	replay

	The resource owner's calls of a steady resolve, in its order: the body,
	every particle program, the worn parts, then the assembly. False at the
	first source that is not ready: the resolve then runs in full, and asks
	the sources this replay asked again, which changes nothing (ready is
	idempotent within a frame: a source planned and moved stays so).
	================
	*/
	function replay( retained: AppearanceRetained, gid: number ): boolean {
		const { renderer, resources } = owner, { resource, model } = retained.result;
		if ( !resources.ready( resource.glb ) || !particlesReady( resource ) ) return false;
		if ( retained.parts && !worn.replayParts( retained.parts, gid ) ) return false;
		if ( retained.assembly ) renderer.setCharacterAssembly( model, resource.glb, retained.assembly );
		return true;
	}
	/*
	================
	presentSkillObject

	A skill object's actor, its dependencies and its particles, straight
	into the frame.
	================
	*/
	function presentSkillObject( entity: EntityState, frame: ActorFrame, pass: ActorPass ): null {
		const { concealmentSkills, displayedDependencies, resources, skillObjects } = owner, { gameplay } = frame;
		const visual = skillObjects.frame( entity, frame.seconds, resources, {
			localGid: gameplay?.localGid ?? 0,
			effects: gameplay?.attachedEffects ?? [],
			skill: concealmentSkills( gameplay?.skillCatalog )
		} );
		if ( !visual ) return null;
		frame.next.set( entity.gid, visual.actor );
		displayedDependencies.set( entity.gid, visual.paths );
		if ( visual.particles.length ) {
			pass.particleHolders.push( { actor: visual.actor, particles: visual.particles } );
		}
		return null;
	}
	/*
	================
	holdDisplayed

	A body whose model is not ready keeps the actor last displayed, at its
	clock, while its dependencies can still be planned.
	================
	*/
	function holdDisplayed( entity: EntityState, frame: ActorFrame ): null {
		const { displayedDependencies, output, resources } = owner;
		const previous = output.displayed.get( entity.gid ), paths = displayedDependencies.get( entity.gid );
		if ( !previous || !paths || !resources.plan( paths ) ) return null;
		frame.next.set( entity.gid, previous );
		carryClock( previous, output.displayedClocks, frame.clocks );
		displayedDependencies.set( entity.gid, paths );
		return null;
	}
	/*
	================
	bareBody

	The body before its dress: the resource's own model and particles. Only
	another player's resolve can be steady; the local player's dress also
	warms and prioritizes.
	================
	*/
	function bareBody( entity: EntityState, resource: Resource, frame: ActorFrame ): Dressed {
		return {
			model: resource.glb,
			dependencies: [ resource.glb ],
			auxiliaryCommit: [],
			particleCommit: resource.ambientParticles ?? [],
			overrideCommit: [],
			defaultWearCommit: [],
			steady: entity.gid !== frame.gameplay?.localGid,
			wornModels: undefined,
			wornAssembly: undefined
		};
	}
	/*
	================
	retain

	A steady resolve (it took the ready path, changed no state it reads and
	asked nothing a frame later could answer differently with the same
	stamp) is retained on the entity's state, where decide keeps its own;
	any other clears it.
	================
	*/
	function retain(
		entity: EntityState,
		frame: ActorFrame,
		pass: ActorPass,
		resolved: { readonly result: ActorAppearance; readonly dressed: Dressed; readonly taken?: AppearanceStamp; }
	): void {
		const state = owner.states.get( entity.gid ), { result, dressed, taken } = resolved;
		if ( !state ) return;
		if ( !dressed.steady ) {
			state.appearance = undefined;
			return;
		}
		state.appearance = {
			result,
			stamp: taken ?? { ...appearanceStamp( entity, frame, pass ) },
			parts: dressed.wornModels,
			assembly: dressed.wornAssembly,
			frame: frameIndex
		};
	}
	/*
	================
	resolveCharacter

	Character-info supplies native height, hit anchors and audio: a
	retried manifest can leave models resident first, so no body is
	published before every manifest is in. A steady resolve from the
	previous frame with the same inputs stands when its sources are still
	ready; a steady resolve reads what the stamp reads and changes none of
	it, so the stamp taken before it stands for it. Authored particle
	programs resolve before the holder clock starts: a cold decoder must
	not consume and lose a time-zero BAN key.
	================
	*/
	function resolveCharacter( entity: EntityState, frame: ActorFrame, pass: ActorPass ): ActorAppearance | null {
		const { published, resourceFor, resources } = owner;
		if ( published.manifest < published.manifests.length ) return null;
		const retained = owner.states.get( entity.gid )?.appearance;
		const previous = retained?.frame === frameIndex - 1 ? retained : undefined;
		const stamp = previous && appearanceStamp( entity, frame, pass );
		if ( !owner.due.appearance( previous, stamp ) && previous && replay( previous, entity.gid ) ) {
			previous.frame = frameIndex;
			return previous.result;
		}
		const taken = stamp && { ...stamp };
		const resource = resourceFor( entity );
		if ( !resource ) return null;
		if ( !resources.ready( resource.glb ) ) return holdDisplayed( entity, frame );
		if ( !particlesReady( resource ) ) return null;
		const dressed = bareBody( entity, resource, frame );
		if ( !worn.dress( entity, resource, frame, pass, dressed ) ) return null;
		const result = {
			resource,
			model: dressed.model,
			dependencies: dressed.dependencies,
			auxiliaryCommit: dressed.auxiliaryCommit,
			particleCommit: dressed.particleCommit,
			overrideCommit: dressed.overrideCommit,
			defaultWearCommit: dressed.defaultWearCommit
		};
		retain( entity, frame, pass, { result, dressed, taken } );
		return result;
	}

	return {
		/*
		================
		resolve

		Null when the original loop moved on to the next entity.
		================
		*/
		resolve( entity: EntityState, frame: ActorFrame, pass: ActorPass ): ActorAppearance | null {
			if ( frame !== presentedFrame ) {
				presentedFrame = frame;
				frameIndex++;
			}
			// Publish the glow under the door's own gid. Despawning the
			// door removes it without a separate timer or a pickable mesh.
			if ( flagWarDoor( entity ) ) {
				if ( owner.resources.ready( FLAG_WAR_GLOW ) ) {
					const { regionId, x, y, z, gid } = entity;
					frame.next.set( gid, {
						gid,
						model: FLAG_WAR_GLOW,
						clip: "effect",
						time: frame.seconds,
						pose: { regionId, x, y, z, yaw: radians( 0 ) },
						loop: true,
						scale: 1,
						pickable: false
					} );
				}
				return null;
			}
			if ( entity.skillObject ) return presentSkillObject( entity, frame, pass );
			if ( !entity.groundItem ) return resolveCharacter( entity, frame, pass );
			groundDrops.present( entity, frame, pass, frameIndex );
			return null;
		}
	};
}

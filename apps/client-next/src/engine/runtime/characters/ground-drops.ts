/*
===========================================================================

ground-drops.ts - what a ground item draws, and its retained actor

A ground item is a static body: a drop model, a gold heap's drop-in
fanfare, a borrowed glow. Unreal registers such a primitive with the
scene once and touches it again only when it changes; this owner does the
same for the per-actor pass. A lying drop whose entity record is the one
it resolved from (the presentation replaces a record only when its update
arrives) republishes the actor it built, with its time on a clock line,
and resolves nothing. A new, moved, claimed or fanfaring drop resolves in
full. Its sources are asked for once per distinct path list per frame.

===========================================================================
*/
import { createTimeEntries } from "@/engine/foundation/animation/actor-clock";
import { advanceGroundVisual, groundVisualClock } from "@/engine/foundation/animation/ground-visual";
import { isDropInAppear, isGoldHeapType, isSurvivalPowerEgg } from "@/engine/foundation/gameplay/ground-item";
import { characterHeadingYaw } from "@/engine/foundation/math/angles";
import type { ModelParticle } from "@/engine/foundation/animation/model-particles";
import type { CharacterActor } from "@/engine/contracts/character";
import type { EntityState } from "@/engine/contracts/world";
import type { DropModel } from "./internal/catalogue-rows";
import type { GroundClock, GroundDrop } from "./internal/character-state";
import type { ActorFrame, ActorOwner, ActorPass } from "./internal/presentation-contract";

// A survival-power egg draws the catalog's egg model (isSurvivalPowerEgg).
const SURVIVAL_EGG_REF = 5000001;
// The gold heap's drop-in fanfare.
const GOLD_FANFARE_MODEL = "item/etc/drop_ch_money_ing.bsr";
// The rare chest drop whose glow a sealed pet item borrows (port-only).
const RARE_DROP_MODEL = "item/etc/drop_ch_equip_rare.bsr";
// Port-only: the sealed pet items that borrow the rare chest glow.
const SEALED_PET_CODENAME = /^ITEM_COS_PET_.*_(STAR|MOON|SUN)$/;
// The clip a drop model plays while it lies, when it has one.
const LYING_CLIP = "stand";
// Joins a fanfare path and a drop path into one interned-list key.
const PATH_KEY_SEPARATOR = "|";

/*
================
createGroundDrops
================
*/
export function createGroundDrops( owner: ActorOwner ) {
	// The ground items' time lines (createTimeEntries), keyed by the actor
	// each publishes.
	const groundTimes = createTimeEntries();
	// Drop path lists by model (internedPaths).
	const dropPaths = new Map<string, readonly string[]>();
	// The lists asked in admittedFrame, with their answers (admitted).
	const admittedPaths = new Map<readonly string[], boolean>();
	let admittedFrame = -1;

	/*
	================
	internedPaths

	One path list per drop model and fanfare, shared by every drop that
	draws them, so a frame admits each list once (admitted).
	================
	*/
	function internedPaths( fanfare: string | undefined, glb: string ): readonly string[] {
		const key = fanfare ? fanfare + PATH_KEY_SEPARATOR + glb : glb;
		let paths = dropPaths.get( key );
		if ( paths ) return paths;
		paths = Object.freeze( fanfare ? [ fanfare, glb ] : [ glb ] );
		dropPaths.set( key, paths );
		return paths;
	}
	/*
	================
	pathsReady

	Whether every path is ready; each is asked, as the resource owner
	counts the asking.
	================
	*/
	function pathsReady( paths: readonly string[] ): boolean {
		const { resources } = owner;
		let ready = true;
		for ( let i = 0; i < paths.length; i++ ) {
			if ( !resources.ready( paths[i]! ) ) ready = false;
		}
		return ready;
	}
	/*
	================
	admitted

	Whether a drop's sources are ready and planned this frame. A list is
	asked once per frame: a frame's planning only spends budget, so a
	second ask could not change the first answer.
	================
	*/
	function admitted( paths: readonly string[], frameIndex: number ): boolean {
		if ( admittedFrame !== frameIndex ) {
			admittedFrame = frameIndex;
			admittedPaths.clear();
		}
		const known = admittedPaths.get( paths );
		if ( known !== undefined ) return known;
		const { resources } = owner;
		const ready = pathsReady( paths ) && resources.plan( paths );
		admittedPaths.set( paths, ready );
		return ready;
	}
	/*
	================
	dropModel

	The model a ground item lies in: the catalog's egg for a survival-power
	egg, else its item's authored drop model. Undefined while the manifest
	that publishes it is not admitted.
	================
	*/
	function dropModel( entity: EntityState, worldId: number, dropModelPath: string | undefined ) {
		const { published } = owner;
		// An egg the catalog does not hold yet draws the item's own model.
		const egg = isSurvivalPowerEgg( entity.refObjId, entity.regionId, worldId ) ?
			published.catalog.get( SURVIVAL_EGG_REF ) :
			undefined;
		if ( !egg ) return published.dropModels[dropModelPath ?? ""];
		return { glb: egg.glb, clips: egg.clips, clipLoop: true, ambientParticles: [] };
	}
	/*
	================
	resolveGroundDrop

	A ground item's drop model, gold fanfare and glow from the published
	manifest. A missing drop model fails once every manifest is admitted.
	================
	*/
	function resolveGroundDrop( entity: EntityState, worldId: number ): GroundDrop | null {
		const { published } = owner, ground = entity.groundItem!;
		const item = published.items[String( entity.refObjId )];
		const drop = dropModel( entity, worldId, item?.dropModelPath );
		if ( !drop && published.manifest === published.manifests.length ) {
			throw Error( "Missing authored drop model for item " + entity.refObjId );
		}
		if ( !drop ) return null;
		// The fanfare is the drop-in's: an item met already lying
		// (appear byte clear, #5900) stands in its plain drop model.
		const fanfared = isGoldHeapType( ground.typeFlags ) && isDropInAppear( ground.appear );
		const fanfare = fanfared ? published.dropModels[GOLD_FANFARE_MODEL] : undefined;
		if ( fanfared && !fanfare ) throw Error( "Missing native gold fanfare model" );
		// Port-only sealed pet gear keeps its collar mesh and uses the native rare chest glow.
		const sealedPet = SEALED_PET_CODENAME.test( item?.codename ?? "" );
		const glow = sealedPet ? published.dropModels[RARE_DROP_MODEL] : undefined;
		if ( sealedPet && !glow ) throw Error( "Missing native sealed pet drop glow" );
		return {
			refObjId: entity.refObjId,
			regionId: entity.regionId,
			worldId,
			typeFlags: ground.typeFlags,
			appear: ground.appear,
			manifest: published.manifest,
			items: published.items,
			dropModels: published.dropModels,
			drop,
			fanfare,
			paths: internedPaths( fanfare?.glb, drop.glb ),
			glow
		};
	}
	/*
	================
	groundDrop

	What a ground item draws (GroundDrop): kept, when every input it was
	resolved from holds, else resolved again. Null while its drop model is
	not published yet.
	================
	*/
	function groundDrop( kept: GroundDrop | undefined, entity: EntityState, worldId: number ): GroundDrop | null {
		const { published } = owner, item = entity.groundItem!;
		if ( !kept || kept.manifest !== published.manifest || kept.worldId !== worldId ) {
			return resolveGroundDrop( entity, worldId );
		}
		const same = kept.refObjId === entity.refObjId && kept.regionId === entity.regionId &&
			kept.typeFlags === item.typeFlags && kept.appear === item.appear &&
			kept.items === published.items && kept.dropModels === published.dropModels;
		return same ? kept : resolveGroundDrop( entity, worldId );
	}
	/*
	================
	lyingDrop

	Whether a ground item is the drop its clock last published, lying in
	its plain model: the same entity record (an update replaces it), the
	same published manifest and fortress world, and no fanfare pending or
	scheduled (advanceGroundVisual then only adds time).
	================
	*/
	function lyingDrop( clock: GroundClock, entity: EntityState, worldId: number ): boolean {
		const { published } = owner, kept = clock.drop;
		if ( clock.lying !== entity || !clock.actor || !kept ) return false;
		if ( clock.pendingModel || clock.scheduledAt !== null ) return false;
		return kept.manifest === published.manifest && kept.items === published.items &&
			kept.dropModels === published.dropModels && kept.worldId === worldId;
	}
	/*
	================
	startClock

	A ground item's first clock: its fanfare pending when it drops in, its
	actor's modifier id, advanced once to the frame.
	================
	*/
	function startClock( entity: EntityState, ground: GroundDrop, seconds: number ): GroundClock {
		const { allocateActor, resources } = owner, { fanfare } = ground;
		const clock: GroundClock = {
			...groundVisualClock( seconds, !!fanfare ),
			modifierId: allocateActor(),
			duration: fanfare ? resources.duration( fanfare.glb, LYING_CLIP ) : 0
		};
		owner.groundClocks.set( entity.gid, clock );
		advanceGroundVisual( clock, seconds, !!entity.groundItem!.claimantGid, clock.duration );
		return clock;
	}
	/*
	================
	sameGroundPose
	================
	*/
	function sameGroundPose( actor: CharacterActor, entity: EntityState, yaw: number ): boolean {
		const pose = actor.pose;
		return pose.regionId === entity.regionId && pose.x === entity.x && pose.y === entity.y &&
			pose.z === entity.z && pose.yaw === yaw;
	}
	/*
	================
	groundActor

	The actor a lying ground item publishes: the one it published last
	while every field it was built from holds, else a new one, kept in its
	clock (GroundClock). Its time reaches the renderer through its clock
	line, not the actor.
	================
	*/
	function groundActor(
		clock: GroundClock,
		entity: EntityState,
		model: Pick<DropModel, "glb" | "clips" | "clipLoop">
	): CharacterActor {
		const kept = clock.actor, yaw = characterHeadingYaw( entity.heading );
		const same = kept && kept.model === model.glb && kept.modifierId === clock.modifierId &&
			sameGroundPose( kept, entity, yaw );
		if ( same ) return kept;
		clock.actor = {
			groundItem: true,
			modifierId: clock.modifierId,
			gid: entity.gid,
			model: model.glb,
			clip: model.clips.includes( LYING_CLIP ) ? LYING_CLIP : "",
			time: clock.time,
			loop: model.clipLoop,
			scale: 1,
			pose: { regionId: entity.regionId, x: entity.x, y: entity.y, z: entity.z, yaw }
		};
		return clock.actor;
	}
	/*
	================
	publish

	One ground actor into the frame: the actor, its clock line, and the
	particles that glow on it.
	================
	*/
	function publish(
		actor: CharacterActor,
		clock: GroundClock,
		particles: readonly ModelParticle[] | undefined,
		frame: ActorFrame,
		pass: ActorPass
	): void {
		frame.next.set( actor.gid, actor );
		frame.clocks.set( actor, groundTimes( actor, clock.time, frame.seconds ) );
		if ( particles?.length ) pass.particleHolders.push( { actor, particles } );
	}
	/*
	================
	republishLying

	A lying drop publishes the actor it published last, at its clock's
	time, with its glow; nothing about it is resolved again.
	================
	*/
	function republishLying( clock: GroundClock, frame: ActorFrame, pass: ActorPass, frameIndex: number ): void {
		const ground = clock.drop!;
		if ( !admitted( ground.paths, frameIndex ) ) return;
		publish( clock.actor!, clock, (ground.glow ?? ground.drop).ambientParticles, frame, pass );
	}

	return {
		/*
		================
		present

		One ground item through the per-actor pass. A claimed item keeps its
		clock and draws nothing (the claimant's pick-up shows it).
		================
		*/
		present( entity: EntityState, frame: ActorFrame, pass: ActorPass, frameIndex: number ): void {
			const worldId = frame.gameplay?.fortress?.worldId ?? 0;
			const kept = owner.groundClocks.get( entity.gid );
			if ( kept && lyingDrop( kept, entity, worldId ) ) return republishLying( kept, frame, pass, frameIndex );
			const ground = groundDrop( kept?.drop, entity, worldId );
			if ( !ground || !admitted( ground.paths, frameIndex ) ) return;
			const clock = kept ?? startClock( entity, ground, frame.seconds );
			clock.drop = ground;
			clock.lying = undefined;
			if ( entity.groundItem!.claimantGid ) return;
			// 86DB40 event 100 schedules state 1 for the next 1-ms timer.
			const model = ground.fanfare && clock.pendingModel ? ground.fanfare : ground.drop;
			if ( model === ground.drop ) clock.lying = entity;
			owner.displayedDependencies.set( entity.gid, ground.paths );
			publish( groundActor( clock, entity, model ), clock, (ground.glow ?? model).ambientParticles, frame, pass );
		}
	};
}

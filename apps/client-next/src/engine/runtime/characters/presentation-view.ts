/*
===========================================================================

presentation-view.ts - which characters the presentation may leave asleep

Owner ruling 2026-12-08: nothing outside the camera costs visual CPU or
GPU, but what the player hears still plays. The renderer culls by the
view it draws, but the presentation runs before it and used to decide,
advance, sound and publish every fighter, in view or not; a fight behind
the camera cost as much as one in front (teamfight-away census: actors
present 0.417 ms of 0.368 in view).

The listening tier is native. CImitationObj_OnRender (853880) sets the
object's visible byte (+0xB8) from the last render's bounding-box test
against the camera frustum, and CICharactor_AdvanceAnimation (853600)
passes applyPose = visible && !hidden (+0xB9): an unseen model still runs
CRTAniGroup_Update (the key cursors and their sound dispatch) but skips
CRTAniGroup_ApplyPose (CCompound_AdvanceAnimation*, A9EFB0). Here a
character off view inside native's 300-unit voice range (A89190) is
listening: its motion is decided and its key cursors and sound keys
advance, but no actor is rebuilt or published, no particle or pose work
runs.

Two departures, port-only: one beyond hearing is asleep and runs nothing
(native still advanced its clocks, whose sounds A89190 then rejected; a
sleeper's cursors resume where they stopped), and the view test widens
each sphere by a margin where native tests the bare box and draws a
stale pose the frame an object enters the view.

The test uses the last main frame's view (the renderer's), as native
does, since this frame's camera is placed after the presentation step.
A character is off view when its last culling sphere, widened by a
margin that grows with its distance from the camera, misses every view
of that frame: the margin covers the camera turning or moving between
two frames, so a character entering the view is presented the frame
before it is drawn. Both off-view tiers keep their last published actor
and clocks (keepShown).

A rider stands where its vehicle is: only the vehicle's row moves, the
rider's own keeps the place it mounted at.

A sleeper's attached effects leave the frame and come back with it as rows
restored from a spawn are: the lasting stage alone. Their start had its
moment while nobody saw it, and native never replays it: the effect stays on
the unseen object (853600 skips the pose, not the object).

===========================================================================
*/
import type { ActorClock, ActorClocks, CharacterActor } from "@/engine/contracts/character";
import type { EntityState } from "@/engine/contracts/world";
import type { FrameClocks } from "@/engine/foundation/animation/actor-clock";
import type { PresentationView } from "@/engine/contracts/runtime";
import type { CastState } from "@/engine/contracts/gameplay";
import type { AttachedEffect } from "@/engine/foundation/gameplay/attached-effects";
import { visibleFrustumSphere } from "@/engine/foundation/rendering/world-math";
import { regionRelativeXZ } from "@/engine/foundation/world/world-space";
import type { LodPoint } from "@/engine/foundation/animation/entity-lod";
import { nativeEntityDistance } from "@/engine/foundation/animation/entity-lod";

// The least widening of a sphere, in world units (a character stands
// about 18 high): the camera moving between two frames.
const MARGIN_UNITS = 60;
// The widening per unit of camera distance: a camera turning up to
// about 14 degrees between two frames still meets the character.
const MARGIN_PER_DISTANCE = 0.25;
// The entity kinds that are drawn bodies; every other row (ground items,
// skill objects, structures, booths) is presented as before.
const SLEEPING_KINDS: ReadonlySet<string> = new Set( [ "player", "monster", "npc", "cos" ] );
// A89190 rejects a positional voice this far or farther from the
// listener (the camera eye, renderer.ts's soundListener).
const HEARING_UNITS = 300;
// The hearing range's widening: a character or the camera moving between
// two frames, so a sound key never falls in a frame its owner slept.
const HEARING_MARGIN = 60;

// What an off-view character still runs.
export type ViewTier = "awake" | "listening" | "asleep";

// One frame's inputs to classify.
export interface ViewFrame {
	readonly view: PresentationView | null;
	readonly camera: LodPoint | null;
	readonly keepAwake: readonly (number | undefined)[];
}

// The gameplay fields wokenGameplay filters.
interface WokenGameplay {
	readonly casts: readonly CastState[];
	readonly attachedEffects?: readonly AttachedEffect[];
}

// One slept effect: its row, and the row it comes back as once its owner wakes.
interface SleptEffect {
	readonly row: AttachedEffect;
	readonly woken: AttachedEffect;
}

// The clock entry each bare shown actor republishes under (ownEntry),
// built once per actor: a sleeper republishes one object every frame.
const ownEntries = new WeakMap<CharacterActor, ActorClock>();

/*
================
viewMisses

Whether entity's sphere of radius, widened, misses every frustum of view.
================
*/
function viewMisses( view: PresentationView, entity: EntityState, radius: number, distance: number ): boolean {
	const reach = radius + MARGIN_UNITS + MARGIN_PER_DISTANCE * distance;
	const [x, z] = regionRelativeXZ( view.origin, entity );
	for ( let planesIndex = 0, planesList = view.frusta; planesIndex < planesList.length; planesIndex++ ) {
		const planes = planesList[planesIndex]!;
		if ( visibleFrustumSphere( planes, x, entity.y, z, reach ) ) return false;
	}
	return true;
}

/*
================
keepShown

An off-view character publishes the actor and clocks it was last shown
with; false when it was never shown (it is presented, to be culled). An
actor shown without a clock entry republishes under its own clocks as
the entry's base (ownEntry): the renderer trusts a republication only
by its clock entry, never by identity (actor-snapshots.ts).
================
*/
export function keepShown(
	shown: { readonly displayed: ReadonlyMap<number, CharacterActor>; readonly displayedClocks: ActorClocks; },
	frame: { readonly next: Map<number, CharacterActor>; readonly clocks: FrameClocks; },
	gid: number
): boolean {
	const actor = shown.displayed.get( gid );
	if ( !actor ) return false;
	frame.next.set( gid, actor );
	frame.clocks.set( actor, shown.displayedClocks.get( actor ) ?? ownEntry( actor ) );
	return true;
}

/*
================
ownEntry

A bare actor's clocks as an entry based on the actor itself.
================
*/
function ownEntry( actor: CharacterActor ): ActorClock {
	let entry = ownEntries.get( actor );
	if ( entry ) return entry;
	entry = {
		base: actor,
		time: actor.time,
		clock: actor.clock,
		layers: actor.layers,
		modelAnimation: actor.modelAnimation
	};
	ownEntries.set( actor, entry );
	return entry;
}

/*
================
viewTier

Awake in view or when unknown; off view, listening within hearing of the
camera eye, asleep beyond it. at is the row that places the entity: its
own, or its vehicle's.
================
*/
function viewTier(
	view: PresentationView,
	camera: LodPoint | null,
	entity: EntityState,
	at: EntityState
): ViewTier {
	if ( !SLEEPING_KINDS.has( entity.kind ) ) return "awake";
	const radius = view.radius( entity.gid );
	if ( radius === undefined ) return "awake";
	const distance = camera ? nativeEntityDistance( camera, at ) : 0;
	if ( !viewMisses( view, at, radius, distance ) ) return "awake";
	return camera && distance >= HEARING_UNITS + HEARING_MARGIN ? "asleep" : "listening";
}

/*
================
castWakes

A cast runs while its caster or any target is not asleep: an unseen
archer's arrow still flies into the view.
================
*/
function castWakes( cast: CastState, offView: ReadonlyMap<number, ViewTier> ): boolean {
	if ( offView.get( cast.caster ) !== "asleep" || offView.get( cast.target ) !== "asleep" ) return true;
	return cast.results?.some( row => offView.get( row.target ) !== "asleep" ) === true;
}

/*
================
placeOf

The row that places an entity: its vehicle's while it rides one that is
here (85E000), else its own.
================
*/
function placeOf( entity: EntityState, entities: readonly EntityState[] ): EntityState {
	const mount = entity.mountedOn;
	if ( mount === undefined ) return entity;
	for ( let i = 0; i < entities.length; i++ ) if ( entities[i]!.gid === mount ) return entities[i]!;
	return entity;
}

/*
================
createPresentationView

classify sorts the frame's entities once, before any phase runs; every
phase then asks by gid. Nothing is off view when anything is unknown: no
view, no frustum, a body the renderer has not culled yet. The kept-awake
gids (the local player, what it rides, its target) never leave the view.
================
*/
export function createPresentationView() {
	// The frame's off-view characters by gid; every other gid is awake.
	const offView = new Map<number, ViewTier>();
	const awake = new Set<number>();
	// The effects whose owner slept while they were on, by server instance.
	const slept = new Map<number, SleptEffect>();
	// The rows slept was last pruned against.
	let pruned: readonly AttachedEffect[] | undefined;
	// The last list wokenEffects built: readers compare it by identity.
	let wokenRows: readonly AttachedEffect[] = [];

	/*
	================
	pruneSlept

	Forgets the slept effects the server ended.
	================
	*/
	function pruneSlept( effects: readonly AttachedEffect[] ) {
		if ( !slept.size || effects === pruned ) return;
		pruned = effects;
		const live = new Set<number>();
		for ( let i = 0; i < effects.length; i++ ) live.add( effects[i]!.token );
		for ( const token of slept.keys() ) if ( !live.has( token ) ) slept.delete( token );
	}

	/*
	================
	noteSleeper

	Keeps an effect that is on while its owner sleeps. A one-shot (token 0)
	is not kept: it is over before the owner wakes.
	================
	*/
	function noteSleeper( effect: AttachedEffect ) {
		if ( !effect.token || slept.get( effect.token )?.row === effect ) return;
		slept.set( effect.token, { row: effect, woken: effect.restored ? effect : { ...effect, restored: true } } );
	}

	/*
	================
	wokenEffect

	The row the frame presents for an effect of someone awake. The row that
	slept is told by its identity fields: a publication may copy it.
	================
	*/
	function wokenEffect( effect: AttachedEffect ): AttachedEffect {
		const held = slept.get( effect.token );
		if ( !held || held.row.gid !== effect.gid || held.row.receivedAtMs !== effect.receivedAtMs ) return effect;
		if ( held.row === effect ) return held.woken;
		const woken = { ...effect, restored: true };
		slept.set( effect.token, { row: effect, woken } );
		return woken;
	}

	/*
	================
	wokenEffects

	The effects of everyone awake, a sleeper's kept for its waking; the same
	list when nothing changes, and the last frame's when its rows are the
	same.
	================
	*/
	function wokenEffects( effects: readonly AttachedEffect[] ): readonly AttachedEffect[] {
		pruneSlept( effects );
		if ( !offView.size && !slept.size ) return effects;
		const result: AttachedEffect[] = [];
		let same = true;
		for ( let i = 0; i < effects.length; i++ ) {
			const effect = effects[i]!;
			if ( offView.get( effect.gid ) === "asleep" ) {
				noteSleeper( effect );
				same = false;
				continue;
			}
			const woken = wokenEffect( effect );
			if ( woken !== effect ) same = false;
			result.push( woken );
		}
		if ( same ) return effects;
		if ( result.length !== wokenRows.length || result.some( ( row, i ) => row !== wokenRows[i] ) ) {
			wokenRows = result;
		}
		return wokenRows;
	}

	return {
		/*
		================
		classify
		================
		*/
		classify( frame: ViewFrame, entities: readonly EntityState[] ) {
			offView.clear();
			awake.clear();
			for ( let gidIndex = 0, gidList = frame.keepAwake; gidIndex < gidList.length; gidIndex++ ) {
				const gid = gidList[gidIndex];
				if ( gid !== undefined ) awake.add( gid );
			}
			const view = frame.view?.frusta.length ? frame.view : null;
			if ( !view ) return;
			for ( let entityIndex = 0, entityList = entities; entityIndex < entityList.length; entityIndex++ ) {
				const entity = entityList[entityIndex]!;
				if ( awake.has( entity.gid ) ) continue;
				const tier = viewTier( view, frame.camera, entity, placeOf( entity, entities ) );
				if ( tier !== "awake" ) offView.set( entity.gid, tier );
			}
		},
		/*
		================
		tier
		================
		*/
		tier( gid: number ): ViewTier {
			return offView.get( gid ) ?? "awake";
		},
		/*
		================
		asleep
		================
		*/
		asleep( gid: number ): boolean {
			return offView.get( gid ) === "asleep";
		},
		/*
		================
		unseen

		Off view, listening or asleep: no visual work.
		================
		*/
		unseen( gid: number ): boolean {
			return offView.has( gid );
		},
		/*
		================
		seen

		The rows in view; the same list when none is off view.
		================
		*/
		seen<T extends { readonly gid: number; }>( rows: readonly T[] ): readonly T[] {
			if ( !offView.size ) return rows;
			return rows.filter( row => !offView.has( row.gid ) );
		},
		/*
		================
		heard

		The rows not asleep (in view or listening); the same list when none
		sleeps.
		================
		*/
		heard<T extends { readonly gid: number; }>( rows: readonly T[] ): readonly T[] {
			if ( !offView.size ) return rows;
			return rows.filter( row => offView.get( row.gid ) !== "asleep" );
		},
		/*
		================
		wokenGameplay

		The frame's gameplay without the casts (castWakes) and attached
		effects (wokenEffects) of sleepers; the same object when nothing
		changes.
		================
		*/
		wokenGameplay<T extends WokenGameplay>( gameplay: T | null ): T | null {
			if ( !gameplay || (!offView.size && !slept.size) ) return gameplay;
			const casts = gameplay.casts.filter( cast => castWakes( cast, offView ) );
			const attached = gameplay.attachedEffects && wokenEffects( gameplay.attachedEffects );
			const castsKept = casts.length === gameplay.casts.length;
			const attachedKept = attached === gameplay.attachedEffects;
			if ( castsKept && attachedKept ) return gameplay;
			return { ...gameplay, casts, ...(attached ? { attachedEffects: attached } : {}) };
		}
	};
}
export type PresentationViewGate = ReturnType<typeof createPresentationView>;

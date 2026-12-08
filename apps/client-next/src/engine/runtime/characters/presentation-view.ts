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

===========================================================================
*/
import type { ActorClocks, CharacterActor } from "@/engine/contracts/character";
import type { EntityState } from "@/engine/contracts/world";
import type { FrameClocks } from "@/engine/foundation/animation/actor-clock";
import type { PresentationView } from "@/engine/contracts/runtime";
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

/*
================
viewMisses

Whether entity's sphere of radius, widened, misses every frustum of view.
================
*/
function viewMisses( view: PresentationView, entity: EntityState, radius: number, distance: number ): boolean {
	const reach = radius + MARGIN_UNITS + MARGIN_PER_DISTANCE * distance;
	const [x, z] = regionRelativeXZ( view.origin, entity );
	for ( const planes of view.frusta ) {
		if ( visibleFrustumSphere( planes, x, entity.y, z, reach ) ) return false;
	}
	return true;
}

/*
================
keepShown

An off-view character publishes the actor and clocks it was last shown
with; false when it was never shown (it is presented, to be culled).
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
	const clock = shown.displayedClocks.get( actor );
	if ( clock ) frame.clocks.set( actor, clock );
	return true;
}

/*
================
createPresentationView

begin takes the frame's view once; tier answers per entity. Awake
whenever anything is unknown: no view, no frustum, a body the renderer
has not culled yet, the local player or what it rides.
================
*/
export function createPresentationView() {
	let view: PresentationView | null = null, camera: LodPoint | null = null;
	let localGid: number | undefined, localMount: number | undefined;
	return {
		/*
		================
		begin
		================
		*/
		begin(
			frameView: PresentationView | null,
			frameCamera: LodPoint | null,
			local: number | undefined,
			mount: number | undefined
		) {
			view = frameView?.frusta.length ? frameView : null;
			camera = frameCamera;
			localGid = local;
			localMount = mount;
		},
		/*
		================
		tier

		Awake in view or when unknown; off view, listening within hearing of
		the camera eye, asleep beyond it.
		================
		*/
		tier( entity: EntityState ): ViewTier {
			if ( !view || !SLEEPING_KINDS.has( entity.kind ) ) return "awake";
			if ( entity.gid === localGid || entity.gid === localMount ) return "awake";
			const radius = view.radius( entity.gid );
			if ( radius === undefined ) return "awake";
			const distance = camera ? nativeEntityDistance( camera, entity ) : 0;
			if ( !viewMisses( view, entity, radius, distance ) ) return "awake";
			return camera && distance >= HEARING_UNITS + HEARING_MARGIN ? "asleep" : "listening";
		}
	};
}

export type PresentationViewGate = ReturnType<typeof createPresentationView>;

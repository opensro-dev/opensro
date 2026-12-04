/*
===========================================================================

fortress-flags.ts - draws the fortress crest banners force_addobject.txt adds

Each banner is a client-only actor on the NPC manifest's fortress-flag
resource (fortressFlagRoster.mjs). It is added when the player comes near
its region and dropped when the player leaves, as the native world adds
the object with its cell (SWorldCell_InitCollision client 8C03B8) and
removes it with the cell (client 8C2EE2). The crest it wears is
foundation/gameplay/fortress-flags.ts's choice; the renderer draws the
cloth with the crest through an assembly whose crest part skins it.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { Renderer } from "@/engine/contracts/runtime";
import { CHARACTER_ACTORS } from "@/engine/foundation/animation/character-budget";
import { previewYaw } from "@/engine/foundation/math/angles";
import {
	FORTRESS_FLAG_CLOTH,
	fortressFlagCrest,
	fortressFlagRefresh,
	type FortressFlagPlacement,
	type FortressFlagRefresh
} from "@/engine/foundation/gameplay/fortress-flags";
import { guildCrestUrl } from "@/engine/foundation/ui/guild-crest";
import type { FortressFlagModel } from "./internal/presentation-contract";

// A dungeon region id has this bit; the banners stand outdoors.
const DUNGEON_REGION = 0x8000;
const REGION_AXIS_BITS = 8;
const REGION_AXIS_MASK = 0xff;
// Inference: a banner's cell is loaded while the player stands in its
// region or one beside it (the native cell load ring is not read here).
const NEAR_REGIONS = 1;

/*
================
FortressFlagFrame
================
*/
export interface FortressFlagFrame {
	readonly gameplay: GameplayState | null;
	readonly next: Map<number, CharacterActor>;
}

/*
================
FortressFlagBindings
================
*/
export interface FortressFlagBindings {
	readonly flags: readonly FortressFlagModel[];
	// The session's crest source: the Agent's /marks/ base and the shard's
	// crest prefix; absent before a shard is chosen.
	readonly crests: { readonly marksBase: string; readonly prefix: number; } | undefined;
	readonly resources: { ready( path: string ): boolean; plan( paths: readonly string[] ): boolean; };
	readonly renderer: Pick<Renderer, "setCharacterAssembly">;
}

/*
================
nearRegion
================
*/
export function nearRegion( regionId: number, playerRegion: number ): boolean {
	if ( (regionId | playerRegion) & DUNGEON_REGION ) return false;
	const dx = (regionId & REGION_AXIS_MASK) - (playerRegion & REGION_AXIS_MASK);
	const dy = ((regionId >> REGION_AXIS_BITS) & REGION_AXIS_MASK) -
		((playerRegion >> REGION_AXIS_BITS) & REGION_AXIS_MASK);
	return Math.abs( dx ) <= NEAR_REGIONS && Math.abs( dy ) <= NEAR_REGIONS;
}

/*
================
createFortressFlagPresentation
================
*/
export function createFortressFlagPresentation( allocateActor: () => number ) {
	// The added banners by "<flag>:<placement>": the actor id and the
	// refresh current when the banner was added.
	const added = new Map<string, { gid: number; addedWith: FortressFlagRefresh | undefined; }>();
	return {
		/*
		================
		present

		Add the banners near the player, drop the rest, and publish each
		added banner whose model is resident.
		================
		*/
		present( frame: FortressFlagFrame, bindings: FortressFlagBindings ) {
			const { gameplay, next } = frame, player = gameplay?.pose?.regionId;
			const near = new Set<string>();
			for ( const [f, flag] of bindings.flags.entries() ) {
				for ( const [p, placement] of flag.placements.entries() ) {
					if ( player === undefined || !nearRegion( placement.regionId, player ) ) continue;
					const key = `${f}:${p}`;
					near.add( key );
					let state = added.get( key );
					if ( !state ) {
						state = { gid: allocateActor(), addedWith: fortressFlagRefresh( placement, gameplay ) };
						added.set( key, state );
					}
					const actor = flagActor( state, flag.resource.glb, placement, frame, bindings );
					if ( actor ) next.set( actor.gid, actor );
				}
			}
			for ( const key of added.keys() ) if ( !near.has( key ) ) added.delete( key );
		},
		/*
		================
		reset
		================
		*/
		reset() {
			added.clear();
		}
	};
}

/*
================
flagActor

The banner's actor, wearing its crest once the crest is resident (its own
cloth until then), or undefined while the banner is not.
================
*/
function flagActor(
	state: { gid: number; addedWith: FortressFlagRefresh | undefined; },
	glb: string,
	placement: FortressFlagPlacement,
	frame: FortressFlagFrame,
	bindings: FortressFlagBindings
): CharacterActor | undefined {
	const { resources, renderer, crests } = bindings;
	if ( !resources.ready( glb ) || !resources.plan( [ glb ] ) || frame.next.size >= CHARACTER_ACTORS ) {
		return undefined;
	}
	const file = crests && fortressFlagCrest( placement, frame.gameplay, crests.prefix, state.addedWith );
	const crest = file && guildCrestUrl( crests.marksBase, file );
	let model = `fortress-flag:${glb}`;
	if ( crest && resources.ready( crest ) && resources.plan( [ glb, crest ] ) ) {
		model = `fortress-flag:${glb}:${crest}`;
		renderer.setCharacterAssembly( model, glb, [ {
			model: crest,
			parts: [],
			covers: [],
			skins: [ FORTRESS_FLAG_CLOTH ]
		} ] );
	} else renderer.setCharacterAssembly( model, glb, [] );
	return {
		gid: state.gid,
		model,
		pose: {
			regionId: placement.regionId,
			x: placement.x,
			y: placement.y,
			z: placement.z,
			// The row holds the native model yaw; actors face the other way.
			yaw: previewYaw( placement.yaw )
		},
		clip: "",
		time: 0,
		loop: true,
		scale: 1,
		pickable: false
	};
}

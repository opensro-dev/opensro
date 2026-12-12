/*
===========================================================================

character-picking.ts - which actor a click selects

Picks against the authored pick volumes of the actors the batches drew,
at the instance matrices they drew with. Native 856540 uses the
aggregate transformed box, independent of texture alpha and animated
limb triangles, and 692680 keeps the nearest box hit.

===========================================================================
*/
import type { CharacterActor, CharacterModel } from "@/engine/contracts/character";
import {
	dropOccludedCandidates,
	selectPickCandidate,
	structureMeshDepth,
	structurePickParts,
	type PickCandidate,
	type StructurePickPart
} from "@/engine/foundation/animation/character-pick";
import { pickVolume, pickVolumeDepth } from "@/engine/foundation/rendering/pick-volume";
import type { PickBounds, PickRay } from "@/engine/foundation/rendering/picking";
import { hypot3 } from "@/engine/foundation/math/hypot";
import type { ActorPublication } from "./actor-publication";
import type { CharacterBatches } from "./character-batches";
import type { CharacterModels } from "./character-models";

// An instance matrix's floats.
const MATRIX_FLOATS = 16;

type Hit = { ray: number; depth: number; distance: number; };

/*
================
PickQuery

One world pick: the rays, the actor excluded (the player, and its ride),
whether blindable actors are held out, whether the filter admits the
filtered-only actors, and the scenery test.
================
*/
export type PickQuery = {
	rays: readonly PickRay[];
	excluded: number;
	blindHeld: boolean;
	filtered: boolean;
	visible?: ( ray: number, depth: number ) => boolean;
};

/*
================
rayHits

The rays that meet the volume bounds placed by matrix, with their depth
and distance. With parts (a structure picked by its mesh), a ray inside
the box hits only where it meets the structure's body.
================
*/
function rayHits( rays: readonly PickRay[], bounds: PickBounds, matrix: Float32Array, parts?: StructurePickPart[] ) {
	let hits: Hit[] | undefined;
	for ( let r = 0; r < rays.length; r++ ) {
		const ray = rays[r]!, boxDepth = pickVolumeDepth( ray, bounds, matrix );
		const depth = boxDepth !== null && parts ? structureMeshDepth( ray, parts, matrix ) : boxDepth;
		if ( depth === null ) continue;
		(hits ??= []).push( {
			ray: r,
			depth,
			distance: depth * hypot3( ray.delta[0]!, ray.delta[1]!, ray.delta[2]! )
		} );
	}
	return hits;
}

/*
================
createCharacterPicking
================
*/
export function createCharacterPicking(
	publication: ActorPublication,
	models: CharacterModels,
	batches: CharacterBatches
) {
	// A structure's pickable body, built once per model (structurePickParts).
	const structureParts = new WeakMap<CharacterModel, StructurePickPart[]>();
	let matrices: Map<number, Float32Array> | undefined;

	/*
	================
	structurePartsOf
	================
	*/
	function structurePartsOf( model: CharacterModel ): StructurePickPart[] {
		let parts = structureParts.get( model );
		if ( !parts ) {
			parts = structurePickParts( model );
			structureParts.set( model, parts );
		}
		return parts;
	}

	/*
	================
	drawnMatrices

	Every drawn actor's instance matrix, by gid.
	================
	*/
	function drawnMatrices(): Map<number, Float32Array> {
		if ( matrices ) return matrices;
		const drawn = new Map<number, Float32Array>();
		for ( const batch of batches.values() ) {
			for ( let i = 0; i < batch.gids.length; i++ ) {
				const at = i * MATRIX_FLOATS;
				drawn.set( batch.gids[i]!, batch.instances.subarray( at, at + MATRIX_FLOATS ) );
			}
		}
		matrices = drawn;
		return drawn;
	}

	/*
	================
	pickable

	Whether a world pick may select actor.
	================
	*/
	function pickable( actor: CharacterActor, query: PickQuery, ride: number | undefined ): boolean {
		if ( query.blindHeld && actor.blindable ) return false;
		if ( actor.gid === query.excluded || actor.gid === ride || actor.attachment ) return false;
		if ( (actor.opacity ?? 1) <= 0 ) return false;
		return actor.pickable !== false || query.filtered && !!actor.pickWhenFiltered;
	}

	/*
	================
	drawnPick

	Whether ray meets actor gid's volume in any batch that drew it.
	================
	*/
	function drawnPick( ray: PickRay, gid: number, bounds: PickBounds ): boolean {
		for ( const batch of batches.values() ) {
			const index = batch.gids.indexOf( gid );
			if ( index < 0 ) continue;
			const matrix = batch.instances.subarray( index * MATRIX_FLOATS, index * MATRIX_FLOATS + MATRIX_FLOATS );
			if ( pickVolume( ray, bounds, matrix ) ) return true;
		}
		return false;
	}

	return {
		// All pointer samples against the same batch list share one index.
		// The next preparation can move both the backing arrays and the gids.
		reset() {
			matrices = undefined;
		},
		/*
		================
		pickFrontend

		Pick only the supplied frontend actors against their authored
		volumes. CPSCharacterSelect 0x73a220 tests visible models in roster
		order.
		================
		*/
		pickFrontend( ray: PickRay, ids: readonly number[] ): number | null {
			const current = publication.snapshots.index;
			for ( const gid of ids ) {
				const actor = current.get( gid );
				if ( !actor || actor.attachment || (actor.opacity ?? 1) <= 0 ) continue;
				const resource = models.get( actor.model );
				if ( resource && drawnPick( ray, gid, models.pickVolumeOf( resource.model ) ) ) return gid;
			}
			return null;
		},
		/*
		================
		pick

		Resolve world selection against visible actor volumes in ray order.
		692680 keeps the nearest box hit: it has no mesh test, so a click on
		a body's authored box selects it even where the posed triangles sit
		off the rays (a thief mid-swing beside a transport whose still body
		fills its box). A mesh-confirmation override here used to hand such
		clicks to the farther confirmed body - the transport - and is
		removed for the native rule (thread 1562057167144493107 item 7).
		#4125 (owner ruling 2026-11-23): when the caller supplies the scenery
		test, a candidate every hit ray loses to scenery is dropped first
		(dropOccludedCandidates); the nearest-box rule then runs unchanged
		over what the player can see. 692680: a mounted winner answers with
		its rider, as does a linked ride.
		================
		*/
		pick( query: PickQuery ) {
			const actors = publication.actors();
			const ride = publication.snapshots.index.get( query.excluded )?.mountedOn;
			const drawn = drawnMatrices(), candidates: PickCandidate[] = [];
			for ( const actor of actors ) {
				const matrix = drawn.get( actor.gid ), resource = models.get( actor.model );
				if ( !pickable( actor, query, ride ) || !matrix || !resource ) continue;
				const parts = actor.pickByMesh ? structurePartsOf( resource.model ) : undefined;
				const hits = rayHits( query.rays, models.pickVolumeOf( resource.model ), matrix, parts );
				if ( hits ) candidates.push( { actor, matrix, model: resource.model, hits } );
			}
			const visible = query.visible;
			const result = selectPickCandidate( visible ? dropOccludedCandidates( candidates, visible ) : candidates );
			if ( !result ) return null;
			const rider = actors.find( actor => actor.mountedOn === result.gid );
			const winner = actors.find( actor => actor.gid === result.gid );
			return { gid: rider?.gid ?? winner?.pickOwner ?? result.gid, depth: result.depth, ray: result.ray };
		}
	};
}

export type CharacterPicking = ReturnType<typeof createCharacterPicking>;

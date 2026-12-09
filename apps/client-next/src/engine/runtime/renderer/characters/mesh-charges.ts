/*
===========================================================================

mesh-charges.ts - the frame's ledger of charged shared meshes

The device keeps one GPU copy of each shared mesh, whatever batches draw
it, so the render budget charges a mesh once per frame. The batch plan
asks this ledger what a plan's meshes would add and marks them charged
when it admits them. Split out of batch-plan.ts: the ledger owns its own
retained state (entries, generation, resolution epoch) and nothing else
in the plan reads it.

===========================================================================
*/

import type { ModelResource } from "./character-types";

// Past this many charged geometries the stale generations are pruned
// (nextFrame): a scene change must not keep every geometry it once drew
// reachable through its positions array.
const CHARGED_PRUNE_SIZE = 1024;

type Meshes = ModelResource["plan"]["meshes"];
type MeshCharge = { gen: number; list: (readonly unknown[])[]; };

/*
================
sameArrays

Whether two array tuples hold the same arrays (the foundation's
sameMesh test, without its per-call closure: this runs per mesh).
================
*/
function sameArrays( a: readonly unknown[], b: readonly unknown[] ): boolean {
	if ( a.length !== b.length ) return false;
	for ( let i = 0; i < a.length; i++ ) {
		if ( a[i] !== b[i] ) return false;
	}
	return true;
}

/*
================
knownMesh

Whether list holds a mesh with the same arrays.
================
*/
function knownMesh( list: readonly (readonly unknown[])[] | undefined, arrays: readonly unknown[] ): boolean {
	for ( let i = 0; list && i < list.length; i++ ) {
		if ( sameArrays( list[i]!, arrays ) ) return true;
	}
	return false;
}

/*
================
createMeshCharges

The ledger, owned by one batch plan.
================
*/
export function createMeshCharges() {
	// Meshes charged in the current frame, by positions array, with the
	// generation that charged them: a fight's mesh set is near-steady,
	// so the map and its lists are retained across frames and a stale
	// generation simply reads as uncharged (charge).
	const chargedMeshes = new Map<Float32Array, MeshCharge>();
	let chargeGen = 0;
	// The charge entries of one plan's meshes, resolved once per epoch:
	// a plan lists the same meshes every frame, so the per-mesh map walk
	// becomes an array walk. chargedMeshes stays the truth entries are
	// shared through; a prune bumps the epoch and every resolution is
	// taken again through the map (resolved).
	let chargeEpoch = 0;
	const planCharge = new WeakMap<Meshes, { epoch: number; entries: MeshCharge[]; }>();

	/*
	================
	resolved

	The charge entries of meshes, taken through chargedMeshes once per
	epoch.
	================
	*/
	function resolved( meshes: Meshes ): MeshCharge[] {
		const cached = planCharge.get( meshes );
		if ( cached && cached.epoch === chargeEpoch ) return cached.entries;
		const entries: MeshCharge[] = new Array( meshes.length );
		for ( let i = 0; i < meshes.length; i++ ) {
			const positions = meshes[i]!.positions;
			let entry = chargedMeshes.get( positions );
			if ( !entry ) {
				entry = { gen: chargeGen, list: [] };
				chargedMeshes.set( positions, entry );
			}
			entries[i] = entry;
		}
		planCharge.set( meshes, { epoch: chargeEpoch, entries } );
		return entries;
	}

	return {
		/*
		================
		charge

		The bytes of the shared meshes in meshes that this frame has not
		charged yet; with mark, they become charged. A plan lists each of
		its meshes once (character-render-plan.ts), so only another batch
		can have charged one.
		================
		*/
		charge( meshes: Meshes, mark: boolean ): number {
			const entries = resolved( meshes );
			let bytes = 0;
			for ( let i = 0; i < meshes.length; i++ ) {
				const mesh = meshes[i]!, entry = entries[i]!;
				if ( entry.gen !== chargeGen ) {
					entry.gen = chargeGen;
					entry.list.length = 0;
				}
				if ( knownMesh( entry.list, mesh.arrays ) ) continue;
				bytes += mesh.bytes;
				if ( mark ) entry.list.push( mesh.arrays );
			}
			return bytes;
		},

		/*
		================
		nextFrame

		Starts a frame with nothing charged, pruning the stale
		generations past CHARGED_PRUNE_SIZE.
		================
		*/
		nextFrame() {
			chargeGen++;
			if ( chargedMeshes.size <= CHARGED_PRUNE_SIZE ) return;
			// Resolutions taken before this prune may point at entries
			// it drops; the new epoch makes resolved take them again.
			chargeEpoch++;
			for ( const [positions, entry] of chargedMeshes ) {
				if ( entry.gen !== chargeGen - 1 ) chargedMeshes.delete( positions );
			}
		}
	};
}

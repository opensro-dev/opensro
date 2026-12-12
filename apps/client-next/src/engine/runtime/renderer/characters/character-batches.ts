/*
===========================================================================

character-batches.ts - the character renderer's draw batches and their
storage lifetime

Owns every batch (CharacterBatch) by key and the draws of retired models
still waiting for a geometry release. Visibility changes a batch's active
rows, not its storage: a batch keeps its capacity band (the plan decides
which it keeps, batch-plan.ts), the budget charges the padded storage,
and GPU submission uses only live rows.

A model's batches are its plain key and each variant key batchKey
suffixes "\0" + state; a variant holds palette streams of its own, and
one missed at retirement would outlive its model with a GPU animation row
still bound to the retired model's identity.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
import type { GeometryCommands, GeometryDraw } from "../internal/gpu-contract";
import { createPaletteStreams } from "./palette-streams";
import { createParticleStream } from "./particle-streams";
import type { CharacterBatch, ModelResource, PrepareFrame } from "./character-types";
import type { RenderHooks } from "./render-hooks";
import { NO_ACTOR_SLOT } from "@/engine/foundation/rendering/actor-scene-layout";

// A variant batch key's separator after its model id (batchKey).
const VARIANT_SEPARATOR = "\0";
// Floats in an instance matrix, and in one row's appearance (color, window).
const MATRIX_FLOATS = 16;
const APPEARANCE_FLOATS = 8;

/*
================
sameGids

Whether a batch's retained row gids are rows' gids, in order: the
membership test admitBatch runs in place of the signature string the
two used to be encoded as.
================
*/
function sameGids( gids: readonly number[], rows: readonly CharacterActor[] ): boolean {
	if ( gids.length !== rows.length ) return false;
	for ( let i = 0; i < rows.length; i++ ) {
		if ( gids[i] !== rows[i]!.gid ) return false;
	}
	return true;
}

/*
================
newBatch

A batch's storage for capacity rows of resource, admitted under
preview for rows.
================
*/
function newBatch(
	resource: ModelResource,
	rows: readonly CharacterActor[],
	preview: boolean,
	capacity: number,
	id: string
): CharacterBatch {
	const { model, plan } = resource;
	const streams = plan.sharedPalette ? createPaletteStreams( model, capacity ) : undefined;
	const instances = new Float32Array( capacity * MATRIX_FLOATS );
	return {
		preview,
		id,
		capacity,
		gids: rows.map( row => row.gid ),
		draws: [],
		instances,
		drawn: instances.subarray( 0, 0 ),
		times: new Float64Array( capacity ).fill( NaN ),
		actorSlots: new Int32Array( capacity ).fill( NO_ACTOR_SLOT ),
		mappedSlots: new Int32Array( 0 ),
		slotRevision: 0,
		streams,
		palettes: streams ?
			streams.streams.map( s => s.data ) :
			model.primitives.map( p =>
				new Float32Array(
					capacity * (p.emission?.capacity ?? p.emission?.births.length ?? 1) * p.joints.length *
						MATRIX_FLOATS
				)
			),
		// A pure graph has no mesh palette or skinned rows. Nothing except
		// the graph pass reads its particles' animation.
		graphOnly: !!model.particleGraph && model.primitives.length > 0 &&
			model.primitives.every( primitive => !!primitive.emission && !primitive.ribbon ),
		particles: model.primitives.map( ( p, index ) =>
			p.emission && !p.ribbon ? createParticleStream( model, index, capacity ) : undefined
		),
		appearances: model.primitives.map( p =>
			!p.emission && (p.materialFrames || rows[0]!.materialTint) ?
				new Float32Array( capacity * APPEARANCE_FLOATS ) :
				undefined
		),
		ribbons: [],
		idleSince: NaN,
		idlePrepares: 0,
		model: rows[0]!.model,
		bytes: plan.batchBytes( capacity )
	};
}

/*
================
createCharacterBatches
================
*/
export function createCharacterBatches( hooks: RenderHooks ) {
	const batches = new Map<string, CharacterBatch>();
	// Draws of models retired outside a prepare pass (residency relief
	// under budget pressure, as in a hidden tab, which draws nothing).
	// The next full pass releases them through the geometry commands.
	let retiredDraws: GeometryDraw[] = [];
	// admitBatch's result, refilled per call: groupFrame (its only
	// caller) reads it before the next admission, so one record serves
	// every batch of every frame instead of a fresh one per batch.
	const admitScratch: { batch: CharacterBatch; capacity: number; countChanged: boolean; } = {
		batch: undefined as unknown as CharacterBatch,
		capacity: 0,
		countChanged: false
	};
	// Every live batch, in creation order (list): the plan scans it
	// per frame, where the map's entry pairs were per-frame garbage.
	const batchList: CharacterBatch[] = [];

	/*
	================
	forgetBatch

	Takes batch out of batchList: swap-remove, as its readers scan
	in any order. Batch death is rare; the scan for it may be linear.
	================
	*/
	function forgetBatch( batch: CharacterBatch ) {
		const at = batchList.indexOf( batch );
		if ( at < 0 ) return;
		batchList[at] = batchList[batchList.length - 1]!;
		batchList.length--;
	}

	/*
	================
	keysOfModel

	Every batch key model id owns: the plain key and each variant key.
	================
	*/
	function keysOfModel( id: string ): string[] {
		const keys: string[] = [];
		for ( const key of batches.keys() ) {
			if ( key === id || key.startsWith( id + VARIANT_SEPARATOR ) ) keys.push( key );
		}
		return keys;
	}

	/*
	================
	releaseDraws
	================
	*/
	function releaseDraws( geometry: GeometryCommands, draws: readonly GeometryDraw[] ) {
		for ( let drawIndex = 0, drawList = draws; drawIndex < drawList.length; drawIndex++ ) {
			const draw = drawList[drawIndex]!;
			geometry.release( draw );
		}
	}

	/*
	================
	reviveCloth

	A kept batch starts its cloth afresh where a batch used to be made
	anew: back from idle, or at a row count whose planned capacity
	differs. Its solvers' state (clothStreams, cloth, clothInputs) is the
	last wearer's, which a new wearer must not inherit.
	================
	*/
	function reviveCloth( batch: CharacterBatch, plan: ModelResource["plan"], capacity: number ) {
		const revived = Number.isFinite( batch.idleSince ) ||
			plan.capacity( Math.max( batch.gids.length, 1 ) ) !== capacity;
		if ( !revived ) return;
		batch.clothStreams = undefined;
		batch.clothSchedules = undefined;
		batch.cloth = undefined;
		batch.clothInputs = undefined;
	}

	return {
		get: ( id: string ) => batches.get( id ),
		values: () => batches.values(),
		entries: () => batches.entries(),
		list: (): readonly CharacterBatch[] => batchList,
		/*
		================
		drawCount
		================
		*/
		drawCount(): number {
			let count = 0;
			for ( const batch of batches.values() ) count += batch.draws.length;
			return count;
		},
		/*
		================
		release

		Releases batch id's draws through geometry and forgets it.
		================
		*/
		release( geometry: GeometryCommands, id: string ) {
			const batch = batches.get( id );
			releaseDraws( geometry, batch?.draws ?? [] );
			if ( batch ) {
				batches.delete( id );
				forgetBatch( batch );
			}
		},
		/*
		================
		retireModel

		CPU bookkeeping only: a retired model's batches leave now, their draws
		wait in retiredDraws for the next full prepare pass, so this may run
		between frames.
		================
		*/
		retireModel( id: string ) {
			for ( let keyIndex = 0, keyList = keysOfModel( id ); keyIndex < keyList.length; keyIndex++ ) {
				const key = keyList[keyIndex]!;
				const batch = batches.get( key );
				if ( batch ) {
					retiredDraws.push( ...batch.draws );
					forgetBatch( batch );
				}
				batches.delete( key );
			}
		},
		/*
		================
		releaseModel

		Releases a model's batches before the model is forgotten, so a failed
		release leaves it resident for the retry.
		================
		*/
		releaseModel( geometry: GeometryCommands, id: string ) {
			for ( let keyIndex2 = 0, keyList2 = keysOfModel( id ); keyIndex2 < keyList2.length; keyIndex2++ ) {
				const key = keyList2[keyIndex2]!;
				const batch = batches.get( key );
				releaseDraws( geometry, batch?.draws ?? [] );
				if ( batch ) forgetBatch( batch );
				batches.delete( key );
			}
		},
		/*
		================
		releaseRetired

		A draw leaves the list only once released, so a failed release is
		retried by the next pass.
		================
		*/
		releaseRetired( geometry: GeometryCommands ) {
			while ( retiredDraws.length ) {
				geometry.release( retiredDraws[retiredDraws.length - 1]! );
				retiredDraws.pop();
			}
		},
		/*
		================
		admitBatch

		The batch's storage for these rows: the batch id holds when kept (the
		plan's keptBatch), else a new one at the planned capacity.
		================
		*/
		admitBatch(
			frame: PrepareFrame,
			id: string,
			rows: readonly CharacterActor[],
			resource: ModelResource,
			kept: boolean
		) {
			const probe = hooks.probe();
			const capacity = resource.plan.capacity( rows.length );
			let batch = batches.get( id );
			const membershipChanged = !!batch &&
				(batch.preview !== frame.preview || !sameGids( batch.gids, rows ));
			if ( !batch || !kept ) {
				if ( batch ) {
					releaseDraws( frame.geometry, batch.draws );
					forgetBatch( batch );
				}
				batch = newBatch( resource, rows, frame.preview, capacity, id );
				batches.set( id, batch );
				batchList.push( batch );
				probe?.characterCount( "batch-creations" );
			}
			reviveCloth( batch, resource.plan, capacity );
			batch.idleSince = NaN;
			const countChanged = batch.gids.length !== rows.length;
			if ( membershipChanged ) {
				batch.preview = frame.preview;
				batch.gids.length = rows.length;
				for ( let i = 0; i < rows.length; i++ ) batch.gids[i] = rows[i]!.gid;
				batch.poseKey = undefined;
			}
			// A kept batch may hold a band more than the rows plan (keptBatch).
			admitScratch.batch = batch;
			admitScratch.capacity = batch.capacity;
			admitScratch.countChanged = countChanged;
			return admitScratch;
		},
		/*
		================
		dropBatch

		Releases a batch the plan resized or dropped.
		================
		*/
		dropBatch( geometry: GeometryCommands, id: string, batch: CharacterBatch ) {
			releaseDraws( geometry, batch.draws );
			batches.delete( id );
			forgetBatch( batch );
		},
		/*
		================
		drawnInstances

		The batch's instance words for rows rows, kept while the count holds:
		every primitive of every batch took a new view each frame.
		================
		*/
		drawnInstances( batch: CharacterBatch, rows: number ): Float32Array {
			if ( batch.drawn.length !== rows * MATRIX_FLOATS ) {
				batch.drawn = batch.instances.subarray( 0, rows * MATRIX_FLOATS );
			}
			return batch.drawn;
		},
		/*
		================
		invalidate

		Drops device-bound handles: the device that drew them is gone.
		================
		*/
		invalidate() {
			batches.clear();
			batchList.length = 0;
			retiredDraws = [];
		},
		/*
		================
		dispose
		================
		*/
		dispose( geometry: GeometryCommands | null ) {
			for ( const batch of batches.values() ) {
				for ( let drawIndex2 = 0, drawList2 = batch.draws; drawIndex2 < drawList2.length; drawIndex2++ ) {
					const draw = drawList2[drawIndex2]!;
					geometry?.release( draw );
				}
			}
			for ( let drawIndex3 = 0, drawList3 = retiredDraws; drawIndex3 < drawList3.length; drawIndex3++ ) {
				const draw = drawList3[drawIndex3]!;
				geometry?.release( draw );
			}
			retiredDraws = [];
			batches.clear();
			batchList.length = 0;
		}
	};
}

export type CharacterBatches = ReturnType<typeof createCharacterBatches>;

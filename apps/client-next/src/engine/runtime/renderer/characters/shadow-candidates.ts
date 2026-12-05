/*
===========================================================================

shadow-candidates.ts - which drawn actors cast a character shadow

Selects shadow geometry from the frame's visible draw submissions: each
shadowed root actor (an attachment follows its root unless it casts its
own) with the draws of its body and parts, nearest the eye first, at most
SHADOW_LIMIT, within SHADOW_DISTANCE in the distance mode. Blob mode
(1) sizes a blob from the root's shadow size; projected mode projects the
parts through the root's bind height.

===========================================================================
*/
import type { CharacterActor, CharacterModel } from "@/engine/contracts/character";
import { shadowProjection, SHADOW_LIMIT, SHADOW_DISTANCE } from "@/engine/foundation/rendering/character-shadow";
import { hypot3 } from "@/engine/foundation/math/hypot";
import type { GeometryDraw } from "../internal/gpu-contract";
import type { ActorPublication } from "./actor-publication";
import type { CharacterBatches } from "./character-batches";
import type { CharacterBatch } from "./character-types";
import type { CharacterModels } from "./character-models";

// Shadow modes: none, blob, projected within SHADOW_DISTANCE.
const MODE_NONE = 0;
const MODE_BLOB = 1;
const MODE_DISTANCE = 2;
// A blob grows the root's shadow size by this much.
const BLOB_MARGIN = 5;
// An instance matrix's floats and where it holds its translation.
const MATRIX_FLOATS = 16;
const TRANSLATION = 12;
// The bind bounds' bottom and top (characterBindBounds).
const BOUNDS_BOTTOM = 1;
const BOUNDS_TOP = 4;

type Part = { draw: GeometryDraw; instance: number; };
type ShadowFrame = {
	active: ReadonlySet<GeometryDraw>;
	byId: ReadonlyMap<number, CharacterActor>;
	parts: Map<number, Part[]>;
	points: Map<number, readonly [number, number, number]>;
};

/*
================
shadowRoot

The actor whose shadow actor's draws join: its attachment root.
================
*/
function shadowRoot( actor: CharacterActor, byId: ReadonlyMap<number, CharacterActor> ): CharacterActor {
	let root = actor;
	const visited = new Set<number>();
	while ( root.attachment && !visited.has( root.gid ) ) {
		visited.add( root.gid );
		const parent = byId.get( root.attachment.gid );
		if ( !parent ) break;
		root = parent;
	}
	return root;
}

/*
================
admittedParts

Row i's active draws of batch that are meshes (not emitters).
================
*/
function admittedParts( frame: ShadowFrame, batch: CharacterBatch, model: CharacterModel, i: number ): Part[] {
	const admitted: Part[] = [];
	for ( let p = 0; p < batch.draws.length; p++ ) {
		const draw = batch.draws[p]!, primitive = model.primitives[p];
		if ( !frame.active.has( draw ) || primitive?.emission || primitive?.particleProgram ) continue;
		admitted.push( { draw, instance: i } );
	}
	return admitted;
}

/*
================
createShadowCandidates
================
*/
export function createShadowCandidates(
	publication: ActorPublication,
	models: CharacterModels,
	batches: CharacterBatches
) {
	/*
	================
	collectRow

	Row i of batch into its root's parts, and the root's point when the row
	is the root.
	================
	*/
	function collectRow( frame: ShadowFrame, batch: CharacterBatch, i: number ) {
		const actor = frame.byId.get( batch.gids[i]! );
		if ( !actor || actor.attachment && !actor.shadowAttachment ) return;
		const root = shadowRoot( actor, frame.byId );
		if ( root.shadowSize === undefined || (root.opacity ?? 1) <= 0 || root.drawGeometry === false ) return;
		const model = models.get( actor.model )?.model;
		if ( !model ) return;
		const admitted = admittedParts( frame, batch, model, i );
		if ( !admitted.length ) return;
		const list = frame.parts.get( root.gid ) ?? [];
		list.push( ...admitted );
		frame.parts.set( root.gid, list );
		if ( root !== actor ) return;
		const at = i * MATRIX_FLOATS + TRANSLATION;
		frame.points.set( root.gid, [ batch.instances[at]!, batch.instances[at + 1]!, batch.instances[at + 2]! ] );
	}

	/*
	================
	shadowOf

	The shadow of root gid at point: none for a blob mode actor without a
	shadow size.
	================
	*/
	function shadowOf( frame: ShadowFrame, gid: number, point: readonly [number, number, number], mode: number ) {
		const actor = frame.byId.get( gid )!, resource = models.get( actor.model )!;
		const b = models.bindBoundsOf( resource.model );
		if ( mode === MODE_BLOB && actor.shadowSize === 0 ) return [];
		return [ {
			projection: shadowProjection( point, (b[BOUNDS_TOP] - b[BOUNDS_BOTTOM]) * actor.scale ),
			blobSize: mode === MODE_BLOB ? actor.shadowSize! + BLOB_MARGIN : undefined,
			parts: frame.parts.get( gid )!
		} ];
	}

	return {
		/*
		================
		shadowCandidates

		Select shadow geometry from the existing visible draw submissions.
		================
		*/
		shadowCandidates( draws: readonly GeometryDraw[], eye: readonly number[], mode: number ) {
			if ( mode === MODE_NONE ) return [];
			const frame: ShadowFrame = {
				active: new Set( draws ),
				byId: new Map( publication.actors().map( a => [ a.gid, a ] ) ),
				parts: new Map(),
				points: new Map()
			};
			for ( const batch of batches.values() ) {
				for ( let i = 0; i < batch.gids.length; i++ ) collectRow( frame, batch, i );
			}
			return [ ...frame.points ]
				.map( ( [gid, point] ) => ({
					gid,
					point,
					distance: hypot3( point[0]! - eye[0]!, point[1]! - eye[1]!, point[2]! - eye[2]! )
				}) )
				.sort( ( a, b ) => a.distance - b.distance || a.gid - b.gid )
				.filter( r => mode !== MODE_DISTANCE || r.distance <= SHADOW_DISTANCE )
				.slice( 0, SHADOW_LIMIT )
				.flatMap( ( { gid, point } ) => shadowOf( frame, gid, point, mode ) );
		}
	};
}

export type ShadowCandidates = ReturnType<typeof createShadowCandidates>;

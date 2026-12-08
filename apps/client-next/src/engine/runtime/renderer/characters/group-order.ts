/*
===========================================================================

group-order.ts - the order the frame's batches submit in

Opaque batches first in frame order, then fading bodies, then effects and
blended batches, each tier back to front by its farthest row's view depth
(ties in frame order). The depth sort is what makes translucent batches
overlap correctly; an opaque batch needs none, the depth buffer orders it.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
import { writeRegionOffsetXZ } from "@/engine/foundation/world/world-space";
import type { CharacterModels } from "./character-models";
import type { PrepareFrame } from "./character-types";

// Submission tiers: opaque, a fading body, an effect or blended batch.
const TIER_OPAQUE = 0;
const TIER_FADING = 1;
const TIER_BLENDED = 2;
// A view matrix's W row (column-major words 3, 7, 11, 15).
const VIEW_W = [ 3, 7, 11, 15 ] as const;
// Fewer batches than this need no ordering.
const MIN_ORDERED_GROUPS = 2;

/*
================
GroupOrder

One batch's place in the submission: its tier, its depth (deepest row)
and its frame index, the tie-breaker.
================
*/
type GroupOrder = { tier: number; depth: number; index: number; };

// actorDepth's region offset, written in place for every row.
const depthOffset: [number, number] = [ 0, 0 ];

/*
================
actorDepth

The view depth of the root of actor's chain.
================
*/
function actorDepth( frame: PrepareFrame, actor: CharacterActor ): number {
	const m = frame.view!, root = frame.chains.get( actor.gid )?.[0] ?? actor;
	writeRegionOffsetXZ( frame.origin, root.pose.regionId, depthOffset );
	const x = root.pose.x + depthOffset[0], z = root.pose.z + depthOffset[1], y = root.pose.y;
	return m[VIEW_W[0]]! * x + m[VIEW_W[1]]! * y + m[VIEW_W[2]]! * z + m[VIEW_W[3]]!;
}

/*
================
groupOrder

A group's submission tier and depth: opaque groups keep frame order, a
blended group sorts by its farthest row's view depth.
================
*/
function groupOrder(
	models: CharacterModels,
	frame: PrepareFrame,
	rows: readonly CharacterActor[],
	index: number
): GroupOrder {
	const sample = rows[0]!, fading = frame.opacity( sample ) < 1;
	const resource = models.get( sample.model )!, effect = resource.effect;
	const blended = fading || effect || resource.plan.blended;
	if ( !blended ) return { tier: TIER_OPAQUE, depth: -Infinity, index };
	let depth = -Infinity;
	for ( let i = 0; i < rows.length; i++ ) depth = Math.max( depth, actorDepth( frame, rows[i]! ) );
	return { tier: fading && !effect ? TIER_FADING : TIER_BLENDED, depth, index };
}

/*
================
compareOrders

Tier first; opaque by frame index, the others back to front.
================
*/
function compareOrders( left: GroupOrder, right: GroupOrder ): number {
	if ( left.tier !== right.tier ) return left.tier - right.tier;
	if ( left.tier === TIER_OPAQUE ) return left.index - right.index;
	return right.depth - left.depth || left.index - right.index;
}

/*
================
orderGroups

The planned groups in submission order. A preview or a frame with no
view keeps the planned order.
================
*/
export function orderGroups(
	models: CharacterModels,
	frame: PrepareFrame,
	grouped: ReadonlyMap<string, CharacterActor[]>
): [string, CharacterActor[]][] {
	const ordered = [ ...grouped.entries() ];
	if ( !frame.view || frame.preview || ordered.length < MIN_ORDERED_GROUPS ) return ordered;
	const orders = new Map<string, GroupOrder>();
	for ( let i = 0; i < ordered.length; i++ ) {
		const [id, rows] = ordered[i]!;
		orders.set( id, groupOrder( models, frame, rows, i ) );
	}
	return ordered.sort( ( [a], [b] ) => compareOrders( orders.get( a )!, orders.get( b )! ) );
}

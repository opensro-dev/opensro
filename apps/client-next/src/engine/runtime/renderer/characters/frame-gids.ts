/*
================
PlanStamp / FrameGids

A plan generation and one frame's membership in it (the actors a
frame needs, refuses, emits from): a retained map from gid to the
generation that marked it, so membership is a stamp comparison and
a frame costs no deletion and no refill. GPUScene's per-index
state arrays are never cleared either, only rewritten in place.
The view is what leaves the plan (countPlan, the pose owner): the
current generation's has and size.
================
*/
export type PlanStamp = { gen: number; };
// What leaves the plan (countPlan, the pose owner): the current
// generation's membership test and count. The full record below is
// the same object; only this shape is named outside createFrameGids.
export type FrameGidsView = { has( gid: number ): boolean; readonly size: number; };
export type FrameGids = {
	has( gid: number ): boolean;
	size: number;
	begin(): void;
	add( gid: number ): void;
	marked(): readonly number[];
};
export function createFrameGids( stamp: PlanStamp ): FrameGids {
	const map = new Map<number, number>(), list: number[] = [];
	const gids: FrameGids = {
		has: ( gid: number ) => map.get( gid ) === stamp.gen,
		size: 0,
		begin() {
			gids.size = 0;
			list.length = 0;
		},
		add( gid: number ) {
			if ( map.get( gid ) === stamp.gen ) return;
			map.set( gid, stamp.gen );
			gids.size++;
			list.push( gid );
		},
		marked: () => list
	};
	return gids;
}

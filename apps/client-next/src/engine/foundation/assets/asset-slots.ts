/*
===========================================================================

asset-slots.ts - how many foreground asset loads may run, by lane

The retail client reads interface art synchronously from its local PK2, so
a window opens on the frame it is asked for. In the browser every image is
a request, and the requests share a few execution slots with the world,
character and effect streams. A shop's icons queued behind town models
held the shop closed for seconds (#3977).

One rule, used by both counts that admit a load: the main thread's
request handles (assets.ts) and the worker's executions (loader.ts). If
they differed, the worker would queue a load the main thread had admitted.

- ASSET_STREAM_SLOTS + INTERFACE_RESERVED_SLOTS (five) loads run at once.
- The interface lane (the UI's image demand) may take any slot but one.
- Every other load may take any slot but one: the interface lane always
  has a slot of its own, so a window never waits behind streaming. While
  the interface lane is idle, the others keep the four slots they had
  before the lane existed.

The streams keep one slot of their own too. A finished load holds its
slot until its owner takes it, and the UI owner refills every slot it
took on the same step, before a world owner looks: with no stream slot
the world-entry warm-up (every window's chrome and the world map's
overview tiles, hundreds of images) held all five slots and the world's
models waited behind the whole of it, 45 s and more after a recall.

The entry lane takes any free slot, the interface's own and the
streams' reserved one included, and it counts as a stream once it holds
one. Its owner is world entry's navigation, which the loading screen
waits on: as a stream it waited behind the world stream's burst, which
steps first each frame and took every slot as it freed (2.2 to 2.6 s
from loading-world to its first read in the Jangan bench).

Which demand is interface demand is its owner's call: a UI owner whose
loads a player waits on in an open window (its art, the M window's
catalogues, the stall network's categories) passes the lane at each of its
own calls to the asset owner, so execution-contract.json keeps naming every
owner that reaches it. Loads taken once behind the loading screen
(layouts, catalogues, text) stay stream loads: on the lane they would only
compete with an opening window.

===========================================================================
*/
import type { AssetLane } from "@/engine/contracts/assets";

// The slots a stream load can ever hold: the four every load shared before
// the interface lane. Abandoned jobs holding all of them mean the world can
// never load again: the owner treats the worker as dead.
export const ASSET_STREAM_SLOTS = 4;
// The interface lane's own slot, on top of the streams'.
const INTERFACE_RESERVED_SLOTS = 1;
// The slot the streams keep however much interface demand is queued.
const STREAM_RESERVED_SLOTS = 1;

/*
================
assetSlotsFree

How many more loads of this lane may start, given every load holding a
slot (a main-thread job or a worker execution; each names its lane, and
no lane is the stream). At most five are held, so the walk is short.
================
*/
export function assetSlotsFree(
	lane: AssetLane | undefined,
	held: Iterable<{ readonly lane?: AssetLane | undefined; }>
): number {
	const slots = ASSET_STREAM_SLOTS + INTERFACE_RESERVED_SLOTS;
	let interfaces = 0, streams = 0;
	for ( const load of held ) {
		if ( load.lane === "interface" ) interfaces++;
		else streams++;
	}
	if ( lane === "interface" ) return Math.max( 0, slots - interfaces - Math.max( streams, STREAM_RESERVED_SLOTS ) );
	if ( lane === "entry" ) return Math.max( 0, slots - interfaces - streams );
	const reserved = Math.max( interfaces, INTERFACE_RESERVED_SLOTS );
	return Math.max( 0, slots - reserved - streams );
}

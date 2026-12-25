/*
===========================================================================

ground-loot.mjs - an unowned gold drop for the Auto Hunt tests

===========================================================================
*/

/*
================
goldDrop

A drop beside the hunt fixture's player. onLook runs each time the client
reads the item, so a test can tell whether the loot was searched at all.
================
*/
/** @param {number} x @param {() => void} [onLook] */
export function goldDrop( x, onLook = () => {} ) {
	return {
		gid: 4,
		refObjId: 1,
		kind: /** @type {const} */ ("ground-item"),
		name: "loot",
		regionId: 257,
		x,
		y: 0,
		z: 310,
		heading: 0,
		get groundItem() {
			onLook();
			return { typeFlags: 0, goldAmount: 1, tint: 0 };
		}
	};
}

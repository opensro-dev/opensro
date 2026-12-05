/*
===========================================================================

hd-set.ts - the HD texture set's own index, and the entries it serves

With the HD row on (#2061), a native texture is served from the chosen
format's member of the HD set when the set holds one. The set's index is
fetched from /hd only while a format is chosen; with the row off this
owner never names an /hd path. The retail texture is the fallback at
every step.

===========================================================================
*/

import { hdTextureVariantPath } from "@/engine/foundation/assets/texture-variants";
import type { PackIndex } from "../internal/pack-contract";
import { PACK_INDEX_LIMIT_BYTES, parseIndex, storedSizes } from "./manifests";
import type { PacksState, Served } from "./state";

const HD_MANIFEST_PATH = "/hd/packs/manifest.json";
// The root the HD index's paths are published under.
const HD_ROOT = "/hd";

/*
================
hdRegistry

The HD set's own index, fetched from /hd only while a format is
chosen (hdTextures). Any failure - a build without the set, a cut
connection - admits an empty set: the originals serve, and the
answer is kept for the rest of the decision so a missing set costs
one fetch, not one per texture. A new decision learns again.
================
*/
export function hdRegistry( state: PacksState, base: string ): Promise<PackIndex | null> {
	state.hd.index ??= state.download( base + HD_MANIFEST_PATH, PACK_INDEX_LIMIT_BYTES, state.lifetime.signal )
		.then( bytes => {
			const admitted = parseIndex( state, bytes, HD_ROOT );
			state.persistent.addSizes( base, storedSizes( admitted ) );
			return admitted;
		} )
		.catch( () => null );
	return state.hd.index;
}

/*
================
hdServed

The HD member a texture path is served from under the current decision,
or undefined: no decision, no HD form of the path, or a set that does
not hold it.
================
*/
export async function hdServed( state: PacksState, base: string, pathname: string ): Promise<Served | undefined> {
	const decision = state.hd.decision;
	if ( !decision ) return undefined;
	const hdPath = hdTextureVariantPath( pathname, decision );
	if ( !hdPath ) return undefined;
	const registry = await hdRegistry( state, base );
	const entry = registry?.assets.get( hdPath );
	return registry && entry ? { registry, entry } : undefined;
}

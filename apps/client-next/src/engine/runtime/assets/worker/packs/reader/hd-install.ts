/*
===========================================================================

hd-install.ts - the chosen HD set made local, and the live decision

The HD row's decision (#2061) may change while the worker runs: a format
starts the set (index first, then the download), null stops the download
and forgets the set, so the originals serve and a later switch-on learns
afresh. No decision, no fetch.

===========================================================================
*/

import type { HdTextureVariant } from "@/engine/foundation/assets/texture-variants";
import { HD_TEXTURE_VARIANT_ROOT } from "@/engine/foundation/assets/texture-variants";
import { hdRegistry } from "./hd-set";
import { install } from "./reads";
import type { PacksState } from "./state";

// The published root of the originals an HD member upgrades.
const ASSETS_ROOT = "/assets/";

/*
================
setHdDecision

The live HD decision: a format starts the set, null stops its download
and forgets it.
================
*/
export function setHdDecision( state: PacksState, format: HdTextureVariant | null ) {
	if ( state.disposed || format === state.hd.decision ) return;
	state.hd.install?.abort();
	state.hd.install = null;
	state.hd.kicked = false;
	state.hd.decision = format;
	state.hd.index = null;
	kickHdInstall( state );
}

/*
================
kickHdInstall

Starts the chosen set's download once its origin is known: the decision
may arrive before the first manifest read names it, and the manifest
read calls here when it does (state.originKnown). No decision, no fetch -
with the row off this owner never names an /hd path.
================
*/
export function kickHdInstall( state: PacksState ) {
	if ( state.disposed || !state.hd.decision || !state.origin || state.hd.kicked ) return;
	state.hd.kicked = true;
	const controller = new AbortController();
	state.hd.install = controller;
	void installHdSet( state, state.origin, controller.signal ).catch( () => {
		// The set stays demand-served; a foreground read of any of its
		// textures still upgrades on its own.
	} );
}

/*
================
installHdSet

Makes the whole chosen set local, with activity reported so the
download shows: each member is installed under its original path,
whose read resolves to the HD entry (reads.ts servedEntry), so the bytes
land in the persistent store under the HD digest. Members are manual
load, never startup-pinned, so the store's ordinary eviction owns them
once the row is off again.
================
*/
async function installHdSet( state: PacksState, base: string, signal: AbortSignal ) {
	const registry = await hdRegistry( state, base );
	if ( !registry ) return;
	for ( const entry of registry.assets.values() ) {
		if ( state.disposed || signal.aborted ) return;
		// The original a member upgrades: the HD path minus its root and
		// format, under /assets again.
		const prefix = HD_TEXTURE_VARIANT_ROOT + state.hd.decision + "/";
		if ( !entry.path.startsWith( prefix ) ) continue;
		await installMember( state, new URL( base + ASSETS_ROOT + entry.path.slice( prefix.length ) ), signal );
	}
}

/*
================
installMember

One member installed. One absent or failed member stops nothing; its
first read falls back to the original, as any miss does.
================
*/
async function installMember( state: PacksState, url: URL, signal: AbortSignal ) {
	try {
		await install( state, url, signal, { report: true } );
	} catch {}
}

/*
===========================================================================

packs.ts - verified reads from the published asset packs

Every asset the client loads is read here, in the asset worker: resolved
through the pack index, fetched whole or by range, decoded when its pack
stores it gzip-compressed (SROPACK2, native DecompressionStream), and
checked against the manifest's length and SHA-256 before anyone sees it.
Verified bytes are kept in the persistent store so a later session reads
them locally.

install() is the background half: it makes a file local without delivering
it, silently, so the installer never shows on a loading screen.

This file owns the reader's modules (the persistent store, the index
parser, the block reader and the cross-window block lock), builds the
reader's state from them (reader/state.ts) and is the reader's face for
the loader. Each concern has its owner under reader/:

- manifests.ts: the admitted pack index, its live compare and the world
  animation manifests it names;
- hd-set.ts and hd-install.ts: the HD texture set's index, served
  entries, download and live decision;
- whole-packs.ts: small packs read, checked and kept whole;
- pack-headers.ts, members.ts and member-bytes.ts: a large pack's header,
  its members read through their blocks, and a member's decoding;
- reads.ts: one verified read, and the silent install of one file.

===========================================================================
*/

import { createPackBlocks } from "./blocks";
import { createPackIndex, PACK_MAGIC } from "./index/index";
import type { PackDownload } from "./internal/pack-contract";
import { createPersistentAssets } from "./persistent";
import { kickHdInstall, setHdDecision } from "./reader/hd-install";
import { liveManifestChanged, worldAnimationManifests } from "./reader/manifests";
import { install, readVerified } from "./reader/reads";
import { createPacksState, type PacksState } from "./reader/state";
import { createSharedBlocks, sharedLocks } from "./shared-blocks";
import type { HdTextureVariant, TextureVariant } from "@/engine/foundation/assets/texture-variants";
export type { PackRange } from "./internal/pack-contract";
export { AssetAbsentError } from "./reader/reads";

/*
================
createPacks

The worker's pack reader: resolves a published path through the pack index
and serves verified bytes from the persistent store, a resident pack, a
pack member or a loose file.
================
*/
export function createPacks(
	download: PackDownload,
	activity: ( path: string, event: "start" | "ready" | "end" ) => void = () => {},
	hdAvailability: ( available: boolean ) => void = () => {},
	packGone: ( packPath: string ) => void = () => {},
	liveManifestValidator: ( url: string ) => Promise<string | null> = () => Promise.resolve( null )
) {
	const persistent = createPersistentAssets(), lifetime = new AbortController();
	const blocks = createPackBlocks( download, lifetime.signal );
	const state = createPacksState( {
		download,
		activity,
		hdAvailability,
		packGone,
		liveManifestValidator,
		persistent,
		parser: createPackIndex(),
		blocks,
		// The cross-window block sharing (shared-blocks.ts), one per window.
		shared: createSharedBlocks( lifetime.signal ),
		locks: sharedLocks,
		lifetime,
		packMagic: PACK_MAGIC
	} );
	state.originKnown = () => kickHdInstall( state );
	return {
		/*
		================
		textureVariant

		Sets the variant this device is served. Reads of native textures wait
		for it, so none resolves before the decision.
		================
		*/
		textureVariant( decision: Promise<TextureVariant | null> ) {
			state.variant = decision;
		},
		/*
		================
		hdTextures

		The HD row's live decision (#2061): the format this device is
		served, or null for the native textures. May change while the
		worker runs; nothing is fetched while it stays null.
		================
		*/
		hdTextures( format: HdTextureVariant | null ) {
			setHdDecision( state, format );
		},
		/*
		================
		stats
		================
		*/
		stats: () => ({ ...persistent.stats(), ...blocks.stats(), ...state.counters }),
		/*
		================
		flush
		================
		*/
		flush: () => persistent.flush(),
		/*
		================
		read
		================
		*/
		read: ( url: URL, limit: number, signal: AbortSignal, report = true ) =>
			readVerified( state, url, limit, signal, report ),
		/*
		================
		install
		================
		*/
		install: ( url: URL, signal: AbortSignal, options?: { report?: boolean; spare?: boolean; } ) =>
			install( state, url, signal, options ),
		/*
		================
		liveManifestChanged
		================
		*/
		liveManifestChanged: ( base: string ) => liveManifestChanged( state, base ),
		/*
		================
		worldAnimationManifests
		================
		*/
		worldAnimationManifests: ( base: string, sources: ReadonlySet<string | undefined> ) =>
			worldAnimationManifests( state, base, sources ),
		/*
		================
		dispose
		================
		*/
		dispose() {
			if ( state.disposed ) return;
			disposePacks( state );
			blocks.dispose();
		}
	};
}

/*
================
disposePacks

Ends the reader: the HD download stops, every in-flight read is
cancelled and every memory the reader holds is cleared.
================
*/
function disposePacks( state: PacksState ) {
	state.disposed = true;
	state.hd.install?.abort();
	state.hd.install = null;
	state.hd.decision = null;
	state.hd.index = null;
	state.lifetime.abort();
	state.index = null;
	state.resident.clear();
	state.headers.clear();
	state.loading.clear();
	state.unpacked.clear();
	state.residentBytes = 0;
}

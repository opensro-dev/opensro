/*
===========================================================================

pack-contract.ts - the types every owner of the pack reader shares

The published index's rows (PackEntry, PackDescriptor), the download the
asset worker hands the reader, and what the reader's own internals
(reader/) ask of the modules packs.ts owns: the index parser, the
persistent store, the block reader and the cross-window block lock.
packs.ts passes the real objects into the reader's state, so each shape
here is checked against its owner there.

===========================================================================
*/

export interface PackEntry {
	publicPath: string;
	path: string;
	packPath: string;
	offset: number;
	length: number;
	mime: string;
	sha256: string;
	animationSources?: string[];
	stored?: { length: number; encoding: "gzip"; };
	span: number;
}
export interface PackDescriptor {
	path: string;
	bytes: number;
	sha256: string;
	assetCount: number;
	entries: PackEntry[];
	load?: string;
}
export type PackRange = { start: number; end: number; total: number; };
export type PackDownload = (
	url: string,
	limit: number,
	signal: AbortSignal,
	range?: PackRange,
	// The response's HTTP validator (its ETag), reported on a whole-object
	// read so the packs manifest's admitted copy can later be compared
	// against the live one without downloading it again (#3104).
	observeValidator?: ( validator: string | null ) => void
) => Promise<Uint8Array<ArrayBuffer>>;

// Verified or stored bytes as the pack reader hands them on.
export type PackBytes = Uint8Array<ArrayBuffer>;

/*
================
PackIndex

One admitted pack index (index/index.ts manifest): its packs and assets
by path, the build's HD certification, and the world animation manifests
with the sources that name them.
================
*/
export interface PackIndex {
	packs: Map<string, PackDescriptor>;
	assets: Map<string, PackEntry>;
	hd: boolean;
	animations: Map<string, string[]> | null;
	animationManifests: string[];
	animationOrder: Map<string, number>;
}

/*
================
PackIndexParser

What the pack reader asks of the index owner (index/index.ts).
================
*/
export interface PackIndexParser {
	manifest( value: unknown, root?: string ): PackIndex;
	header( bytes: Uint8Array, pack: PackDescriptor, partial?: boolean ): number;
}

/*
================
PackStore

What the pack reader asks of the persistent store (persistent.ts).
================
*/
export interface PackStore {
	has( origin: string, digest: string, signal?: AbortSignal ): Promise<boolean | null>;
	read( origin: string, digest: string, length: number, signal?: AbortSignal ): Promise<PackBytes | null>;
	remove( origin: string, digest: string ): Promise<void>;
	enqueue( origin: string, digest: string, bytes: PackBytes ): Promise<void>;
	setStartup( origin: string, digests: Iterable<string> ): void;
	addSizes( origin: string, digests: Iterable<readonly [string, number]> ): void;
	hasSpareRoom( length: number ): boolean;
	flush(): Promise<void>;
}

/*
================
PackBlockReader

What the pack reader asks of the block reader (blocks.ts).
================
*/
export interface PackBlockReader {
	read( base: string, pack: PackDescriptor, dataStart: number, entry: PackEntry ): Promise<PackBytes>;
	neighbours(
		base: string,
		pack: PackDescriptor,
		dataStart: number,
		entry: PackEntry
	): { entry: PackEntry; stored: PackBytes; }[];
	blockName( base: string, pack: PackDescriptor, dataStart: number, entry: PackEntry ): string;
}

/*
================
SharedBlockReads

What the pack reader asks of the cross-window block lock
(shared-blocks.ts): one member of a block, read under its lock with the
owner's fetch, store read and neighbour writes.
================
*/
export interface SharedBlockReads {
	read(
		locks: LockManager,
		name: string,
		entry: PackEntry,
		reader: {
			fetched: ( entry: PackEntry ) => Promise<PackBytes>;
			stored: ( entry: PackEntry ) => Promise<PackBytes | null>;
			neighbours: ( entry: PackEntry ) => Promise<void>;
		}
	): Promise<PackBytes>;
}

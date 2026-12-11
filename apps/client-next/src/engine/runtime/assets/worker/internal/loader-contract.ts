/*
===========================================================================

loader-contract.ts - the ports the asset worker's load owners share

loader.ts composes the worker's owners: the reads (download.ts), the
progress beat (load-progress.ts) and the decodes of a world, a model and
an image (world-load.ts, model-load.ts, image-load.ts). They meet only
through these types, which the loader satisfies with the owners it
creates; none of them imports another.

===========================================================================
*/

import type { AssetRequest, AssetRequestTiming, AssetWorkerMessage } from "@/engine/contracts/assets";
import type { CharacterSource } from "@/engine/contracts/character";

/*
================
LoadRequest
================
*/
export type LoadRequest = Extract<AssetRequest, { kind: "load"; }>;

/*
================
Deliver

Hands a load's result to the page and ends its demand.
================
*/
export type Deliver = ( message: AssetWorkerMessage, transfer: Transferable[] ) => void;

/*
================
ByteRange

An inclusive byte range of an object of total bytes (packs.ts PackRange).
================
*/
export interface ByteRange {
	readonly start: number;
	readonly end: number;
	readonly total: number;
}

/*
================
DownloadMeter

What the progress beat hears of the reads (load-progress.ts): a
foreground read starting and settling, every body chunk (ranged reads
count their own bytes as received; a whole read's wire bytes come from
Resource Timing as transferred), and each network attempt's timing.
================
*/
export interface DownloadMeter {
	started(): void;
	ended(): void;
	read( size: number, ranged: boolean ): void;
	transferred( bytes: number ): void;
	timing( record: AssetRequestTiming ): void;
}

/*
================
StallWindows

The reads' stall windows, as a synchronous span restarts them
(download.ts syncWork, #2862).
================
*/
export interface StallWindows {
	syncWork<T>( run: () => T ): T;
	restartStallWindows(): void;
}

/*
================
PackReads

The verified reads a decode makes through the pack reader (packs.ts).
================
*/
export interface PackReads {
	read( url: URL, limit: number, signal: AbortSignal ): Promise<Uint8Array<ArrayBuffer>>;
	worldAnimationManifests( base: string, sources: ReadonlySet<string | undefined> ): Promise<string[]>;
}

/*
================
CharacterModels

A GLB's bytes as a character source (model.ts, character.ts).
================
*/
export type CharacterModels = ( bytes: Uint8Array ) => CharacterSource;

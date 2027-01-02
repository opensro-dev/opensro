/*
===========================================================================

portraitDrawLanes.mjs - how many viewer pages draw monster portraits at once

Each page is a Chrome process with its own scene and textures. Four were
always opened, and on a 16 GB machine with 6 GB free they took nearly all
of it, beside the build's other lanes: once the release build was stopped
for low memory (2027-01-02). The stills are the same bytes whatever the
number, so the free memory decides.

===========================================================================
*/
import { freemem } from "node:os";

// Four pages drew 3.2x one page's rate with identical bytes, eight no faster
// (#4337).
export const MAX_DRAW_LANES = 4;
// What a page holds while it draws: 1,430-1,600 MB private each on
// 2027-01-02, 537 stills on four pages.
export const PAGE_MEMORY_MB = 1600;
// Left for the build's own process, its other lanes and the machine.
export const KEPT_FREE_MB = 2048;
const BYTES_PER_MB = 1024 * 1024;

/*
================
portraitDrawLanes

Read once, before the first page opens: later the pages are in the reading.
================
*/
export function portraitDrawLanes( freeMB = freemem() / BYTES_PER_MB ) {
	return Math.max( 1, Math.min( MAX_DRAW_LANES, Math.floor( (freeMB - KEPT_FREE_MB) / PAGE_MEMORY_MB ) ) );
}

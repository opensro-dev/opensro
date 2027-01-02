/*
===========================================================================

page-lifetime.ts - the previous page's death certificate (#4545)

An interrupted tab cannot file a report (#4545). From its first UI frame
the reporter keeps a small sessionStorage marker with the last phase, GPU
totals and entity count. Mark more often during initial loading because a
failed startup may last only seconds. No extra timer. A rapid iOS restart can report a bounded summary through the incident queue.

A clean pagehide clears the marker. A surviving marker indicates an
unclean exit, not the reason for it. Backgrounded frames can beat late.
Only the next page's report includes the previous sample.

sessionStorage, not localStorage: the marker belongs to the tab, so a
fresh tab never inherits a stranger's death, while the tab's own
reload (a kill, a crash, the update prompt) keeps it.

Every storage access sits in a try/catch: a private window throws on
access, and a diagnostics marker must never take the page down.

===========================================================================
*/

import type { GpuAllocationTotals } from "@/engine/foundation/rendering/gpu-allocations";

// The tab's page-lifetime marker (sessionStorage).
const PAGE_LIFETIME_KEY = "sro:page-lifetime:1";
// The tab's restart that no signed-in page has filed yet (sessionStorage).
const UNFILED_RESTART_KEY = "sro:unfiled-restart:1";
// The only text mobileRestartSummary writes: storage is untrusted, and no
// other text may reach the report's message.
const RESTART_TEXT = /^iOS unclean restart phase=[a-z-]+(?: [A-Za-z]+=[a-z0-9]+)*$/;
const RESTART_TEXT_LIMIT = 500;

// How often the living page rewrites the marker.
export const PAGE_LIFETIME_BEAT_MS = 30_000;
// Bound extra writes even when a player leaves the login screen open.
export const STARTUP_BEAT_MS = 2_000;
const STARTUP_WINDOW_MS = 60_000;
// Capture short iOS sessions without keeping the startup write rate during play.
// An iPhone's page ended up to 10 s after its last beat (2027-01-02).
const EARLY_WORLD_BEAT_MS = 2_000;
const EARLY_WORLD_WINDOW_MS = 120_000;
// Every early sample, so a restart minutes later still shows where the world
// began, and then a five-minute hunt with two minutes idle.
const STEADY_SAMPLES = 16;
const HISTORY_LIMIT = EARLY_WORLD_WINDOW_MS / EARLY_WORLD_BEAT_MS + STEADY_SAMPLES;
const MAX_SAMPLE_GAP_S = 2 * PAGE_LIFETIME_BEAT_MS / 1000;
const RAPID_RESTART_SECONDS = 120;
const MIB = 1_048_576;
const MAX_COUNTER = 1_000_000;
const IOS_BROWSER = /iPhone|iPad|iPod/i;
const KNOWN_PHASES = [
	"startup",
	"signed-out",
	"authenticating",
	"listing-servers",
	"loading-roster",
	"failed",
	"disconnected",
	"character-select",
	"connecting",
	"loading",
	"world",
	"reconnecting",
	"entering-world"
];

interface AllocationSample {
	readonly world?: boolean;
	readonly hidden?: boolean;
	readonly particleBytes?: number;
	readonly actorBytes?: number;
	readonly macroHunt?: boolean;
	readonly elapsedS: number;
	readonly entities: number;
	readonly bufferBytes: number;
	readonly textureBytes: number;
}

/*
================
PageLifetimeSample

The living page at one heartbeat: how many entities it presents and
its session phase, as bug-report's state read names them.
================
*/
export interface PageLifetimeSample {
	readonly hidden?: boolean;
	readonly macroHunt?: boolean;
	readonly entities: number;
	readonly phase: string;
	/** The page's standing GPU allocation totals at this beat, or null. */
	readonly gpu?: GpuAllocationTotals | null;
}

/*
================
PreviousPage

The dead page as the next boot's environment.json carries it. died is
always true: a page that ended cleanly leaves no marker, so a marker's
existence is the death. Times are whole seconds.
================
*/
export interface PreviousPage {
	readonly died: true;
	readonly uptimeS: number;
	readonly lastEntities: number;
	readonly lastPhase: string;
	/** The dead page's standing GPU allocation totals at its last beat. */
	readonly lastGpu: GpuAllocationTotals | null;
	readonly secondsSinceLastBeat: number;
	readonly gpuHistory?: readonly AllocationSample[];
}

/*
================
PageLifetimeHooks

The marker's storage, clock and browser identity can be supplied for tests.
The storage is the DOM Storage the page already owns; every call on
it may throw (private mode), and every call site here wraps it.
================
*/
export interface PageLifetimeHooks {
	readonly agent?: string;
	readonly storage?: Storage | null;
	readonly now?: () => number;
}

// The one marker's living state: the sampler each beat reads, the
// storage and clock the start was given, the start stamp every
// beat keeps and the last beat's stamp the next interval measures from.
interface PageLifetimeState {
	sample: (() => PageLifetimeSample) | null;
	storage: Storage | null;
	now: () => number;
	startedAtMs: number;
	lastBeatMs: number;
	inWorld: boolean;
	ios: boolean;
	firstWorldMs: number | null;
	history: AllocationSample[];
}

const pageLifetime: PageLifetimeState = {
	sample: null,
	storage: null,
	now: () => Date.now(),
	startedAtMs: 0,
	lastBeatMs: 0,
	inWorld: false,
	ios: false,
	firstWorldMs: null,
	history: []
};

/*
================
sessionStorageOrNull

The page's session storage, or null where there is none (a test
process) or access itself throws (a private window).
================
*/
function sessionStorageOrNull(): Storage | null {
	try {
		return typeof sessionStorage === "undefined" ? null : sessionStorage;
	} catch {
		return null;
	}
}

/*
================
writePageLifetimeMarker

One beat's write: the original start stamp, this beat's time
and the sampler's current read. A storage that refuses (full,
blocked) loses the beat, never the page.
================
*/
function writePageLifetimeMarker( nowMs: number ): void {
	const sample = pageLifetime.sample, storage = pageLifetime.storage;
	if ( !sample || !storage ) return;
	pageLifetime.lastBeatMs = nowMs;
	try {
		const current = sample();
		pageLifetime.inWorld = current.phase === "world";
		if ( pageLifetime.inWorld ) pageLifetime.firstWorldMs ??= nowMs;
		const history = pageLifetime.history;
		if ( current.gpu ) {
			history.push( {
				elapsedS: Math.max( 0, Math.round( (nowMs - pageLifetime.startedAtMs) / 1000 ) ),
				entities: current.entities,
				bufferBytes: current.gpu.bufferBytes,
				textureBytes: current.gpu.textureBytes,
				particleBytes: current.gpu.particleBytes,
				actorBytes: current.gpu.actorBytes,
				world: pageLifetime.inWorld,
				hidden: current.hidden,
				macroHunt: current.macroHunt
			} );
			if ( history.length > HISTORY_LIMIT ) history.shift();
		}
		storage.setItem(
			PAGE_LIFETIME_KEY,
			JSON.stringify( {
				startedAtMs: pageLifetime.startedAtMs,
				lastBeatMs: nowMs,
				entities: Number.isFinite( current.entities ) ? current.entities : 0,
				phase: typeof current.phase === "string" ? current.phase : "unknown",
				gpu: current.gpu ?? null,
				...(history.length ? { history } : {})
			} )
		);
	} catch {
		// A diagnostics write must never surface as a page failure.
	}
}

/*
================
startPageLifetime

The first UI frame starts a new sample history. Relogging within a tab
keeps its history until a clean pagehide clears the marker.
================
*/
export function startPageLifetime( sample: () => PageLifetimeSample, hooks: PageLifetimeHooks = {} ): void {
	pageLifetime.sample = sample;
	pageLifetime.storage = hooks.storage !== undefined ? hooks.storage : sessionStorageOrNull();
	pageLifetime.now = hooks.now ?? (() => Date.now());
	pageLifetime.inWorld = false;
	pageLifetime.ios = IOS_BROWSER.test( hooks.agent ?? (typeof navigator === "undefined" ? "" : navigator.userAgent) );
	pageLifetime.firstWorldMs = null;
	pageLifetime.history.length = 0;
	pageLifetime.startedAtMs = pageLifetime.now();
	writePageLifetimeMarker( pageLifetime.startedAtMs );
}

/*
================
markerInterval

Start the short sampling window once, at the first world sample in this tab.
================
*/
function markerInterval( now: number ): number {
	const { inWorld, startedAtMs, firstWorldMs, ios } = pageLifetime;
	if ( !inWorld && now - startedAtMs < STARTUP_WINDOW_MS ) return STARTUP_BEAT_MS;
	if ( ios && inWorld && firstWorldMs !== null && now - firstWorldMs <= EARLY_WORLD_WINDOW_MS ) {
		return EARLY_WORLD_BEAT_MS;
	}
	return PAGE_LIFETIME_BEAT_MS;
}

/*
================
beatPageLifetime

The heartbeat, offered every frame by the reporter: it writes only
when the sampling interval has passed since the last beat, so the frame
rate never reaches storage. nowMs is the caller's wall clock; a test
passes its own.
================
*/
export function beatPageLifetime( nowMs?: number ): void {
	if ( !pageLifetime.sample ) return;
	const now = nowMs ?? pageLifetime.now();
	if ( now - pageLifetime.lastBeatMs < markerInterval( now ) ) return;
	writePageLifetimeMarker( now );
}

/*
================
endPageLifetime

A clean end (the pagehide the platform already listens for, through
the runtime's dispose): take the marker away, so the next boot
reports no death.
================
*/
export function endPageLifetime(): void {
	pageLifetime.sample = null;
	pageLifetime.history.length = 0;
	const storage = pageLifetime.storage ?? sessionStorageOrNull();
	pageLifetime.storage = null;
	if ( !storage ) return;
	try {
		storage.removeItem( PAGE_LIFETIME_KEY );
	} catch {
		// The next boot's read clears a marker it cannot use anyway.
	}
}

/*
================
PageLifetimeMarker

The marker as written, before validation: every field unknown-typed,
because storage holds whatever an older or corrupt page left there.
================
*/
interface PageLifetimeMarker {
	startedAtMs?: unknown;
	lastBeatMs?: unknown;
	entities?: unknown;
	phase?: unknown;
	gpu?: unknown;
	history?: unknown;
}

/*
================
takePreviousPage

Boot, read once: a surviving marker becomes the dead page's measure
and is cleared, so a second read (or a second report) never repeats
it. A marker that does not parse, or whose stamps are not finite
numbers, is cleared and reads as no death: yesterday's corrupt marker
must not accuse every future page.
================
*/
export function takePreviousPage( nowMs: number, hooks: PageLifetimeHooks = {} ): PreviousPage | null {
	const storage = hooks.storage !== undefined ? hooks.storage : sessionStorageOrNull();
	if ( !storage ) return null;
	let raw: string | null = null;
	try {
		raw = storage.getItem( PAGE_LIFETIME_KEY );
	} catch {
		return null;
	}
	if ( raw === null ) return null;
	try {
		storage.removeItem( PAGE_LIFETIME_KEY );
	} catch {
		// Read once in memory even when the clear is refused.
	}
	let marker: PageLifetimeMarker | null = null;
	try {
		marker = JSON.parse( raw ) as PageLifetimeMarker;
	} catch {
		return null;
	}
	const startedAtMs = marker?.startedAtMs, lastBeatMs = marker?.lastBeatMs;
	if (
		typeof startedAtMs !== "number" || !Number.isFinite( startedAtMs ) ||
		typeof lastBeatMs !== "number" || !Number.isFinite( lastBeatMs )
	) return null;
	const gpuHistory = allocationHistory( marker.history );
	return {
		...(gpuHistory.length ? { gpuHistory } : {}),
		died: true,
		uptimeS: Math.max( 0, Math.round( (lastBeatMs - startedAtMs) / 1000 ) ),
		lastEntities: typeof marker?.entities === "number" && Number.isFinite( marker.entities ) ? marker.entities : 0,
		lastPhase: typeof marker?.phase === "string" ? marker.phase : "unknown",
		lastGpu: gpuTotalsOrNull( marker?.gpu ),
		secondsSinceLastBeat: Math.max( 0, Math.round( (nowMs - lastBeatMs) / 1000 ) )
	};
}

/*
================
gpuTotalsOrNull

A marker's GPU totals, or null: an older marker has none, and a
corrupt one must not invent them. All four figures must be finite
numbers or the whole read is none - a half-total would mislead the
very question (did the dead page hold too much?) the field answers.
================
*/
export function gpuTotalsOrNull( value: unknown ): GpuAllocationTotals | null {
	if ( typeof value !== "object" || value === null ) return null;
	const totals = value as Partial<GpuAllocationTotals>;
	for ( const field of [ "buffers", "bufferBytes", "textures", "textureBytes" ] as const ) {
		const figure = totals[field];
		if ( typeof figure !== "number" || !Number.isFinite( figure ) || figure < 0 ) return null;
	}
	return {
		buffers: totals.buffers!,
		bufferBytes: totals.bufferBytes!,
		textures: totals.textures!,
		textureBytes: totals.textureBytes!,
		...bufferClasses( totals.particleBytes, totals.actorBytes, totals.bufferBytes! ),
		...bindGroupCount( totals.bindGroups )
	};
}

/*
================
bindGroupCount

The live bind groups, when the page could count them: many more than a
scene holds (about 3,000, #7196) means this page used the browser's
descriptors up.
================
*/
function bindGroupCount( bindGroups: unknown ) {
	return Number.isSafeInteger( bindGroups ) && bindGroups as number >= 0 ? { bindGroups: bindGroups as number } : {};
}

/*
================
bufferClasses

Keep the optional buffer breakdown only if both parts fit the total.
================
*/
function bufferClasses( particleBytes: unknown, actorBytes: unknown, total: number ) {
	if ( typeof particleBytes !== "number" || typeof actorBytes !== "number" ) return {};
	if ( !Number.isSafeInteger( particleBytes ) || !Number.isSafeInteger( actorBytes ) ) return {};
	if ( particleBytes < 0 || actorBytes < 0 || particleBytes + actorBytes > total ) return {};
	return { particleBytes, actorBytes };
}

/*
================
allocationHistory

Storage is untrusted. Read only bounded numeric counters and the optional hunt flag.
================
*/
export function allocationHistory( value: unknown ): AllocationSample[] {
	if ( !Array.isArray( value ) ) return [];
	const result: AllocationSample[] = [];
	for ( const row of value.slice( -HISTORY_LIMIT ) ) {
		if ( !row || typeof row !== "object" ) continue;
		const { elapsedS, entities, bufferBytes, textureBytes } = row;
		if ( ![ elapsedS, entities, bufferBytes, textureBytes ].every( n => Number.isSafeInteger( n ) && n >= 0 ) ) {
			continue;
		}
		const { particleBytes, actorBytes, macroHunt } = row;
		result.push( {
			elapsedS,
			entities,
			bufferBytes,
			textureBytes,
			...bufferClasses( particleBytes, actorBytes, bufferBytes ),
			...(typeof row.world === "boolean" ? { world: row.world } : {}),
			...(typeof row.hidden === "boolean" ? { hidden: row.hidden } : {}),
			...(typeof macroHunt === "boolean" ? { macroHunt } : {})
		} );
	}
	return result;
}

/*
================
mobileRestartSummary

An interrupted page is evidence of a restart, not a diagnosis of memory pressure.
Never pass storage text, a player name, URL or the user agent into the message.
================
*/
export function mobileRestartSummary( page: PreviousPage | null, agent: string ): string | undefined {
	if ( !page || !IOS_BROWSER.test( agent ) || page.secondsSinceLastBeat > RAPID_RESTART_SECONDS ) return;
	const phase = KNOWN_PHASES.includes( page.lastPhase ) ? page.lastPhase : "unknown";
	const gpu = page.lastGpu;
	const last = gpu ? boundedCounter( (gpu.bufferBytes + gpu.textureBytes) / MIB ) : "unknown";
	const samples = page.gpuHistory ?? [];
	let peak = 0;
	for ( const row of samples ) peak = Math.max( peak, row.bufferBytes + row.textureBytes );
	const high = samples.length ? boundedCounter( peak / MIB ) : last;
	return "iOS unclean restart phase=" + phase + " ageSec=" + boundedCounter( page.uptimeS ) + " gapSec=" +
		boundedCounter( page.secondsSinceLastBeat ) +
		" entities=" + boundedCounter( page.lastEntities ) + " gpuMiB=" + last + " recentPeakMiB=" + high +
		allocationSummary( page, samples );
}

/*
================
holdRestart

Boot: keep the dead page's summary in the tab until a signed-in page files
it. Safari can end the next page too, before its sign-in, and that page's
own marker then stood in for the crash that mattered (#4545). The first
unfiled restart is the one kept; the later ones are counted.
================
*/
export function holdRestart( page: PreviousPage | null, agent: string, hooks: PageLifetimeHooks = {} ): void {
	const summary = mobileRestartSummary( page, agent );
	const storage = hooks.storage !== undefined ? hooks.storage : sessionStorageOrNull();
	if ( !summary || !storage ) return;
	const held = heldRestart( storage );
	try {
		storage.setItem(
			UNFILED_RESTART_KEY,
			JSON.stringify( held ? { text: held.text, later: held.later + 1 } : { text: summary, later: 0 } )
		);
	} catch {
		// A diagnostics write must never surface as a page failure.
	}
}

/*
================
takeRestart

The held restart as its report's message, once.
================
*/
export function takeRestart( hooks: PageLifetimeHooks = {} ): string | undefined {
	const storage = hooks.storage !== undefined ? hooks.storage : sessionStorageOrNull();
	const held = storage && heldRestart( storage );
	if ( !held ) return undefined;
	try {
		storage.removeItem( UNFILED_RESTART_KEY );
	} catch {
		// A refused clear can only repeat the report on the next page.
	}
	return held.later ? held.text + " laterRestarts=" + boundedCounter( held.later ) : held.text;
}

/*
================
heldRestart

The stored restart, or null for none or for text this file did not write.
================
*/
function heldRestart( storage: Storage ): { text: string; later: number; } | null {
	try {
		const held = JSON.parse( storage.getItem( UNFILED_RESTART_KEY ) ?? "null" ) as {
			text?: unknown;
			later?: unknown;
		} | null;
		const text = held?.text, later = held?.later;
		if ( typeof text !== "string" || text.length > RESTART_TEXT_LIMIT || !RESTART_TEXT.test( text ) ) return null;
		return { text, later: typeof later === "number" ? boundedCounter( later ) : 0 };
	} catch {
		return null;
	}
}

/*
================
allocationSummary

Use only the last beat. An earlier GPU reading cannot describe a later exit.
================
*/
function allocationSummary( page: PreviousPage, samples: readonly AllocationSample[] ): string {
	const gpu = page.lastGpu;
	const last = samples.at( -1 );
	if (
		!gpu || !last || last.elapsedS !== page.uptimeS || last.textureBytes !== gpu.textureBytes ||
		last.bufferBytes !== gpu.bufferBytes || last.world !== (page.lastPhase === "world")
	) return "";
	const first = segmentStart( samples, last );
	const hunt = last.macroHunt === undefined ? "unknown" : last.macroHunt ? "on" : "off";
	const visible = last.hidden === undefined ? "unknown" : last.hidden ? "no" : "yes";
	const classes = last.actorBytes === undefined || last.particleBytes === undefined ?
		"" :
		" actorsMiB=" + boundedCounter( last.actorBytes / MIB ) + " particlesMiB=" +
		boundedCounter( last.particleBytes / MIB );
	return " texturesMiB=" + boundedCounter( last.textureBytes / MIB ) + " buffersMiB=" +
		boundedCounter( last.bufferBytes / MIB ) +
		classes + " hunt=" + hunt + " visible=" + visible + " spanSec=" +
		boundedCounter( last.elapsedS - first.elapsedS ) +
		" startMiB=" + boundedCounter( (first.bufferBytes + first.textureBytes) / MIB ) +
		" startBuffersMiB=" + boundedCounter( first.bufferBytes / MIB ) +
		" startTexturesMiB=" + boundedCounter( first.textureBytes / MIB );
}

/*
================
segmentStart

Compare consecutive beats with the same hunt and visibility state, excluding load.
================
*/
function segmentStart( samples: readonly AllocationSample[], last: AllocationSample ): AllocationSample {
	let first = last;
	if ( !last.world ) return first;
	for ( let index = samples.length - 2; index >= 0; index-- ) {
		const sample = samples[index];
		if ( !sample ) break;
		const gap = first.elapsedS - sample.elapsedS;
		if (
			!sample.world || sample.hidden !== last.hidden || sample.macroHunt !== last.macroHunt ||
			gap <= 0 || gap > MAX_SAMPLE_GAP_S
		) break;
		first = sample;
	}
	return first;
}

/*
================
boundedCounter
================
*/
function boundedCounter( value: number ) {
	return Number.isFinite( value ) ? Math.min( MAX_COUNTER, Math.max( 0, Math.round( value ) ) ) : 0;
}

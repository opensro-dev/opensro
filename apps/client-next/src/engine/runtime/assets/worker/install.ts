/*
===========================================================================

install.ts - background install of the interface and combat presentation

Retail reads interface art and plays every effect sound and effect on
demand: the sound cache (SoundResourceCache_Acquire, 8F7F90) loads a sound
synchronously on its first play, and a window's art loads as it opens, which
costs nothing because the archive is on the local disk. In the browser the
same first use is a network round trip, so the first shop of a session
opened seconds late (#3977) and its first hit, swing or skill was late.

The play paths stay exactly as retail has them. What changes is where the
bytes are: once the world is ready, this installer walks the build's ordered
list (/assets/delivery/background-install.json: interface art first, then
combat, then world sounds) and makes each file local in the persistent
store. Later opens and plays read local bytes, as retail does.

It never competes with the game: it lives in the asset worker, uses none of
the main thread's request slots, waits whenever a foreground load is active,
fetches one file at a time, and reports no loading activity. Files already
installed by an earlier session are skipped without being read.

Port-only, not native (#3926): the list's last tier ("rest") is every other
delivered file - the whole game. The essentials above install either way,
exactly as before; the rest installs only while the Experimental "Download
the whole game" row is on, and even then it waits out a data saver, a slow
connection, or too little room under the storage quota, resuming on its own
when the reason clears. Turning the row off stops the rest where it stands;
turning it back on resumes from the next file, and files an earlier session
installed are skipped by the store, never fetched again.

===========================================================================
*/

import type {
	BackgroundInstallPauseReason,
	BackgroundInstallPhase,
	BackgroundInstallStatus,
	BackgroundInstallStorage
} from "@/engine/contracts/assets";

export const BACKGROUND_INSTALL_FORMAT = "sro-background-install";
export const BACKGROUND_INSTALL_VERSION = 1;
// The two limits the client reads the list under. The build refuses to write
// a list over either (buildBackgroundInstallAsset.mjs): over one, the client
// drops the whole list and installs nothing. The live list of 2026-12-22 held
// 57,730 paths in 5,122,589 bytes; both limits leave it over twice the room.
export const INSTALL_LIST_BYTES = 16 << 20;
export const MAX_INSTALL_PATHS = 131072;
// The tier the Experimental row gates (#3926); every other tier is an
// essential and installs either way, as before.
const REST_TIER = "rest";
// While the whole-game pass waits out a pause reason it re-reads the
// environment this often, so a cleared reason resumes it on its own.
const PAUSE_RECHECK_MS = 15_000;
// The whole-game pass waits while free quota is under this: the store holds
// the game's own files, and one more download must not be what makes the
// browser evict them. A port choice (#3926), not a native figure.
const MIN_FREE_QUOTA_BYTES = 256 << 20;
// The quota estimate is refreshed this many rest files apart; the connection
// state is cheap and is read before every rest file.
const STORAGE_CHECK_EVERY_FILES = 256;
// Status is published on every phase or pause change and this many settled
// files apart: the Experimental row stays current without a message per file
// (the loader's throttled progress beat is the same trade).
const STATUS_EVERY_FILES = 64;
// Connection types the Network Information API calls slow; "3g" and up are
// slow too in absolute terms, but the pause is for connections a whole game
// would saturate for hours, and 3g is the weakest type that still moves.
const SLOW_EFFECTIVE_TYPES: readonly string[] = [ "slow-2g", "2g" ];

/*
================
StoreFullError

A spare install found no room: the store could take the file only in the
place of another this release serves, which would then be fetched again.
================
*/
export class StoreFullError extends Error {
	constructor( pathname: string ) {
		super( `No spare room in the asset store: ${pathname}` );
		this.name = "StoreFullError";
	}
}

/*
================
InstallSource
================
*/
export interface InstallSource {
	read( url: URL, limit: number, signal: AbortSignal, report?: boolean ): Promise<Uint8Array<ArrayBuffer>>;
	// spare: only into free room, never in another file's place (StoreFullError).
	install( url: URL, signal: AbortSignal, options?: { spare?: boolean; } ): Promise<boolean>;
}

/*
================
InstallEnvironment

The pause gate's view of the device (#3926), injectable so tests drive it.
connection() is null where the Network Information API is absent: unknown
is not a reason to wait. storage() is null where no estimate can be read.
================
*/
export interface InstallEnvironment {
	connection(): { readonly saveData: boolean; readonly slow: boolean; } | null;
	storage(): Promise<BackgroundInstallStorage | null>;
}

/*
================
BackgroundInstallerOptions
================
*/
export interface BackgroundInstallerOptions {
	readonly environment?: InstallEnvironment;
	readonly pauseRecheckMs?: number;
	readonly onStatus?: ( status: BackgroundInstallStatus ) => void;
}

/*
================
delay
================
*/
function delay( ms: number ): Promise<void> {
	return new Promise( resolve => setTimeout( resolve, ms ) );
}

/*
================
browserInstallEnvironment

The worker's own environment: the Network Information API where the browser
offers it, and the storage estimate. Every read that cannot be made answers
null (no pause, no storage line) rather than failing the install.
================
*/
export function browserInstallEnvironment(): InstallEnvironment {
	return {
		connection() {
			const connection = (navigator as {
				connection?: { readonly saveData?: boolean; readonly effectiveType?: string; };
			}).connection;
			if ( !connection ) return null;
			return {
				saveData: connection.saveData === true,
				slow: SLOW_EFFECTIVE_TYPES.includes( connection.effectiveType ?? "" )
			};
		},
		async storage() {
			try {
				const store = navigator.storage;
				if ( !store?.estimate ) return null;
				const estimate = await store.estimate();
				if ( typeof estimate.usage !== "number" || typeof estimate.quota !== "number" ) return null;
				return {
					usage: estimate.usage,
					quota: estimate.quota,
					persisted: store.persisted ? await store.persisted() : false
				};
			} catch {
				return null;
			}
		}
	};
}

/*
================
backgroundInstallTiers

The list's tiers as the build wrote them. Rejects a list that is not the
published format or names anything outside /assets/.
================
*/
export function backgroundInstallTiers( value: unknown ): { name: string; paths: string[]; }[] {
	const list = value as { format?: unknown; version?: unknown; tiers?: unknown; };
	if ( list?.format !== BACKGROUND_INSTALL_FORMAT || list.version !== BACKGROUND_INSTALL_VERSION ) {
		throw Error( "Invalid background install list" );
	}
	if ( !Array.isArray( list.tiers ) ) throw Error( "Invalid background install tiers" );
	const tiers: { name: string; paths: string[]; }[] = [];
	let total = 0;
	for ( const tier of list.tiers as { name?: unknown; paths?: unknown; }[] ) {
		if ( typeof tier?.name !== "string" || !Array.isArray( tier.paths ) ) {
			throw Error( "Invalid background install tier" );
		}
		const paths: string[] = [];
		for ( const path of tier.paths ) {
			if (
				typeof path !== "string" || !path.startsWith( "/assets/" ) || path.includes( ".." ) ||
				path.includes( "\\" )
			) {
				throw Error( "Invalid background install path" );
			}
			paths.push( path );
		}
		total += paths.length;
		tiers.push( { name: tier.name, paths } );
	}
	if ( total > MAX_INSTALL_PATHS ) throw Error( "Background install list exceeds budget" );
	return tiers;
}

/*
================
backgroundInstallPaths

The list's paths, tier by tier in the order the build wrote them.
================
*/
export function backgroundInstallPaths( value: unknown ): string[] {
	return backgroundInstallTiers( value ).flatMap( tier => tier.paths );
}

/*
================
createBackgroundInstaller

`foregroundIdle` resolves when no foreground load holds capacity (the loader
wakes it as its last load settles); the installer awaits it before each
file. start() runs once per worker; later calls are ignored. The essentials
walk first; the rest walks only while the whole-game row is on (setWholeGame)
and the environment gives no pause reason.
================
*/
export function createBackgroundInstaller(
	source: InstallSource,
	foregroundIdle: () => Promise<void>,
	options: BackgroundInstallerOptions = {}
) {
	const lifetime = new AbortController();
	const environment = options.environment ?? null;
	const pauseRecheckMs = options.pauseRecheckMs ?? PAUSE_RECHECK_MS;
	let started = false, done = false, fetched = 0, skipped = 0, failed = 0;
	let wholeGame = false, essentialsDone = false, restRunning = false;
	let phase: BackgroundInstallPhase = "waiting";
	let pauseReason: BackgroundInstallPauseReason | null = null;
	let essentialPaths: string[] = [], restPaths: string[] = [], restIndex = 0;
	let storage: BackgroundInstallStorage | null = null, lastReported = -1;
	let listUrl: URL | null = null;

	/*
================
status
================
	*/
	function status(): BackgroundInstallStatus {
		return {
			started,
			done,
			fetched,
			skipped,
			failed,
			wholeGame,
			phase,
			pauseReason,
			installed: fetched + skipped,
			total: essentialPaths.length + restPaths.length,
			essentialsTotal: essentialPaths.length,
			restTotal: restPaths.length,
			storage
		};
	}

	/*
================
report

Publish on demand (phase and pause changes) or every STATUS_EVERY_FILES
settled files, whichever comes first.
================
	*/
	function report( force = false ) {
		if ( !options.onStatus ) return;
		const settled = fetched + skipped + failed;
		if ( !force && settled - lastReported < STATUS_EVERY_FILES ) return;
		lastReported = settled;
		options.onStatus( status() );
	}

	/*
================
setPhase
================
	*/
	function setPhase( next: BackgroundInstallPhase, reason: BackgroundInstallPauseReason | null = null ) {
		phase = next;
		pauseReason = reason;
		report( true );
	}

	/*
================
installOne

One file, after the foreground is idle. Returns false when disposal or, for
a spare file, a full store stopped the walk; a failed file never stops it
(its first use fetches it on demand, exactly as before).
================
	*/
	async function installOne( path: string, spare = false ): Promise<boolean> {
		await foregroundIdle();
		if ( lifetime.signal.aborted ) return false;
		try {
			if ( await source.install( new URL( path, listUrl! ), lifetime.signal, { spare } ) ) fetched++;
			else skipped++;
		} catch ( error ) {
			if ( error instanceof StoreFullError ) return false;
			failed++;
		}
		report();
		return true;
	}

	/*
================
pauseReasonNow

The pause gate for the whole-game tier alone; the essentials never consult
it. Data saver first (the player's own setting), then a slow connection,
then the quota, whose estimate is read only when `checkStorage` says the
cadence is due. No environment, or an unreadable one, is no reason.
================
	*/
	async function pauseReasonNow( checkStorage: boolean ): Promise<BackgroundInstallPauseReason | null> {
		if ( !environment ) return null;
		const connection = environment.connection();
		if ( connection?.saveData ) return "data-saver";
		if ( connection?.slow ) return "slow-network";
		if ( !checkStorage ) return null;
		storage = await environment.storage() ?? storage;
		if ( storage && storage.quota - storage.usage < MIN_FREE_QUOTA_BYTES ) return "quota";
		return null;
	}

	/*
================
waitWhilePaused

Wait out a pause reason, re-reading the environment until it clears, the
row turns off, or the worker is disposed. A reason that changes while
waiting replaces the one reported; the walk resumes by itself.
================
	*/
	async function waitWhilePaused( reason: BackgroundInstallPauseReason ) {
		setPhase( "paused", reason );
		let current: BackgroundInstallPauseReason | null = reason;
		while ( current && wholeGame && !lifetime.signal.aborted ) {
			await delay( pauseRecheckMs );
			current = await pauseReasonNow( true );
			if ( current && current !== reason ) {
				reason = current;
				setPhase( "paused", current );
			}
		}
		if ( wholeGame && !lifetime.signal.aborted ) setPhase( "rest" );
	}

	/*
================
noteRestFailure

An unexpected rest failure ends the pass rather than spinning on it; the
next toggle-on resumes from the file it stopped at.
================
	*/
	function noteRestFailure() {
		failed++;
		done = true;
		setPhase( "complete" );
	}

	/*
================
runRest

The whole-game tier, in list order, behind the pause gate. restIndex is the
resume point: a pass stopped by the row turning off, or by disposal's next
session, continues where it stopped, and the store skips what it holds. A
full store ends the pass where it stands: going on would trade one part of
the game for another. The row says so; turning it on again tries once more.
================
	*/
	async function runRest() {
		if ( restRunning || !listUrl ) return;
		restRunning = true;
		done = false;
		try {
			setPhase( "rest" );
			let sinceStorageCheck = STORAGE_CHECK_EVERY_FILES;
			while ( restIndex < restPaths.length && wholeGame && !lifetime.signal.aborted ) {
				const reason = await pauseReasonNow( sinceStorageCheck >= STORAGE_CHECK_EVERY_FILES );
				if ( reason ) {
					await waitWhilePaused( reason );
					sinceStorageCheck = STORAGE_CHECK_EVERY_FILES;
					continue;
				}
				sinceStorageCheck++;
				const path = restPaths[restIndex];
				if ( path === undefined || !await installOne( path, true ) ) break;
				restIndex++;
			}
			if ( lifetime.signal.aborted ) return;
			if ( wholeGame && restIndex < restPaths.length ) {
				setPhase( "paused", "quota" );
				return;
			}
			if ( restIndex >= restPaths.length && environment ) {
				storage = await environment.storage() ?? storage;
			}
			done = true;
			setPhase( "complete" );
		} finally {
			restRunning = false;
		}
	}

	/*
================
run
================
	*/
	async function run( url: URL ) {
		listUrl = url;
		const bytes = await source.read( url, INSTALL_LIST_BYTES, lifetime.signal, false );
		const tiers = backgroundInstallTiers(
			JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( bytes ) )
		);
		for ( const tier of tiers ) {
			if ( tier.name === REST_TIER ) restPaths.push( ...tier.paths );
			else essentialPaths.push( ...tier.paths );
		}
		setPhase( "essential" );
		for ( const path of essentialPaths ) {
			if ( lifetime.signal.aborted ) return;
			if ( !await installOne( path ) ) return;
		}
		essentialsDone = true;
		if ( environment ) storage = await environment.storage();
		if ( lifetime.signal.aborted ) return;
		done = true;
		setPhase( "complete" );
		if ( wholeGame && restPaths.length > 0 ) void runRest().catch( noteRestFailure );
	}

	return {
		/*
================
start
================
		*/
		start( url: string ) {
			if ( started || lifetime.signal.aborted ) return;
			started = true;
			void run( new URL( url ) ).catch( () => {
				started = false;
				failed++;
			} );
		},
		/*
================
setWholeGame

The Experimental row's state (#3926). Turning it on after the essentials
starts the rest from its resume point; turning it off stops the rest after
the file in flight. Before start() it is only remembered.
================
		*/
		setWholeGame( enabled: boolean ) {
			wholeGame = enabled;
			if ( !enabled || !essentialsDone || restRunning || restIndex >= restPaths.length ) {
				report( true );
				return;
			}
			void runRest().catch( noteRestFailure );
		},
		stats: () => status(),
		/*
================
dispose
================
		*/
		dispose() {
			lifetime.abort();
		}
	};
}

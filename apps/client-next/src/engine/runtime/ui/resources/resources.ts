/*
===========================================================================

resources.ts - UI image demand, loading and residency

Loads the images the interface asks for, retries failures with backoff,
and keeps recent inactive images below 48 MiB / 480 entries (LRU). Runs
every frame while demand is unsettled, so it allocates nothing per entry.

An image the published manifest lacks is not a fault to retry. The native
slot icon setters (CIFSlotWithHelp 55B450, CIFSlotWithHelpForPackage
56E4A0) load icon\icon_default.ddj when the requested icon fails, so an
absent icon is served the default under its own path, and every window that
draws that icon shows it. Any other absent image draws nothing, as a native
static with no texture does.

===========================================================================
*/

import type { AssetOwner, AssetResult } from "@/engine/contracts/assets";
import type { UiTexture } from "@/engine/contracts/texture";
import { decodeNativeTexture } from "@/engine/foundation/assets/native-texture";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { GUILD_CREST_BYTES, isGuildCrestPath } from "@/engine/foundation/ui/guild-crest";

const DEFAULT_ICON = nativeImage( "Media/icon/icon_default.ddj" );
// The icon lane is the directory the default icon lives in.
const ICON_ROOT = DEFAULT_ICON.slice( 0, DEFAULT_ICON.lastIndexOf( "/" ) + 1 );
// Remembered absent paths beyond current demand are dropped past this count.
const MAX_REMEMBERED_ABSENT = 480;
const MAX_RESIDENT_BYTES = 48 * 1024 * 1024;
const MAX_RESIDENT_IMAGES = 480;
// A published native texture's file ending (the asset build's NTX container).
const NATIVE_TEXTURE_SUFFIX = ".texture";

/*
================
isNativeTexture
================
*/
function isNativeTexture( path: string ): boolean {
	return path.endsWith( NATIVE_TEXTURE_SUFFIX );
}

/*
================
decodedImage

One finished load as a UI image. A native texture the decoder refuses
comes back as corrupt, with its reason: it is handled like an absent
file (an icon falls back to icon_default), never thrown out of the
frame, so one bad file cannot stop the runtime (#5856).
================
*/
function decodedImage(
	path: string,
	result: AssetResult
): { readonly image: UiTexture | null; readonly corrupt: string; } {
	if ( result.kind === "image" ) return { image: result.image, corrupt: "" };
	if ( result.kind !== "bytes" || !isNativeTexture( path ) ) return { image: null, corrupt: "" };
	try {
		return { image: decodeNativeTexture( new Uint8Array( result.buffer ) ), corrupt: "" };
	} catch ( error ) {
		return { image: null, corrupt: error instanceof Error ? error.message : String( error ) };
	}
}

/*
================
absentError
================
*/
function absentError( result: AssetResult ): string {
	return result.kind === "error" ? result.error : "";
}

/*
================
createUiAssets

Retry history belongs to current demand and disappears when a screen releases it.
================
*/
export function createUiAssets(
	assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel">,
	publish: ( id: string, image: UiTexture | null ) => void,
	base: string,
	report: (
		event: { kind: "failed" | "recovered" | "released"; path: string; attempts: number; message: string; }
	) => void = event => {
		if ( event.kind === "failed" ) console.warn( "[ui-assets]", event );
		else console.info( "[ui-assets]", event );
	}
) {
	// Interface lane: a window's art is what a player waits on (#3977).
	const pending = new Map<string, number>();
	const loaded = new Map<string, readonly [number, number]>();
	// What each loaded image holds in memory: RGBA for a bitmap, the block
	// levels for a native texture (a .texture minimap tile).
	const residentOf = new Map<string, number>();
	const failures = new Map<string, { attempts: number; retryAt: number; message: string; }>();
	// Paths no load will deliver (absent images, unreadable crests) and absent
	// icons that ride icon_default. Both outlive demand up to a bound.
	const missing = new Set<string>(), fallback = new Set<string>();
	const crest = isGuildCrestPath;
	let disposed = false;
	let wanted = new Set<string>();
	let settled = false;
	// The last demand list handed in, copied in place: a copy, because the
	// caller may edit its array, and in place, because the HUD changes its
	// demand list on most layouts.
	const previousPaths: string[] = [];
	// sameWantedSet's stamps: the check that last met each wanted path.
	// Existing keys are overwritten in place, so a steady demand allocates
	// nothing.
	const seenStamp = new Map<string, number>();
	let stamp = 0;
	// The array the caller last handed in, if it was already frozen when it
	// was adopted: only then can it prove an unchanged demand without being
	// read (an array frozen later may have changed before it was frozen).
	let frozenArray: readonly string[] | null = null;
	// Counts removals from `loaded`. Between two removals the resident set only
	// grows, so a list found fully resident stays so until the count moves.
	let evictions = 0;
	let residentBytes = 0;
	const residentLists = new WeakMap<readonly string[], number>();

	/*
	================
	sameWantedSet

	Whether paths names exactly the wanted set, in any order and with any
	repeats. The HUD rebuilds its demand list on every layout, and its order
	(gauges, overhead rows, window art) moves while the set stays put: a
	party fight with drops measured 97 % of demand changes as reorderings
	of about 2,100 paths (1,120 distinct). Each one rebuilt the wanted set
	and refreshed the age of every wanted image, which allocated on every
	such frame.
	================
	*/
	function sameWantedSet( paths: readonly string[] ) {
		stamp++;
		let distinct = 0;
		for ( let i = 0; i < paths.length; i++ ) {
			const path = paths[i]!;
			if ( !wanted.has( path ) ) return false;
			if ( seenStamp.get( path ) === stamp ) continue;
			seenStamp.set( path, stamp );
			distinct++;
		}
		return distinct === wanted.size;
	}

	/*
	================
	adoptPaths

	Copies the demand list into previousPaths without a new array.
	================
	*/
	function adoptPaths( paths: readonly string[] ) {
		previousPaths.length = paths.length;
		for ( let i = 0; i < paths.length; i++ ) previousPaths[i] = paths[i]!;
	}

	/*
	================
	trim

	UI lifetime owns decoded readiness. Keep recent inactive images below
	48 MiB / 480 entries, evicting LRU
	inactive entries before publication. Paths are immutable for this owner;
	disposal releases everything and a new owner reconstructs from assets.
	Renderer derives GPU residency from committed quads; prewarming a hidden
	window must not allocate one GPU descriptor per downloaded sprite.
	================
	*/
	function trim( incomingBytes = 0, incomingCount = 0 ) {
		// Keys, not entries: when every resident image is wanted this walks the
		// whole map each frame, and entry pairs were a million objects a minute.
		for ( const path of loaded.keys() ) {
			if (
				residentBytes + incomingBytes <= MAX_RESIDENT_BYTES &&
				loaded.size + incomingCount <= MAX_RESIDENT_IMAGES
			) break;
			if ( wanted.has( path ) ) continue;
			publish( path, null );
			loaded.delete( path );
			evictions++;
			residentBytes -= residentOf.get( path ) ?? 0;
			residentOf.delete( path );
		}
	}

	/*
	================
	fail
	================
	*/
	function fail( path: string, message: string, now: number ) {
		const previous = failures.get( path );
		const attempts = Math.min( 6, (previous?.attempts ?? 0) + 1 );
		failures.set( path, { attempts, retryAt: now + Math.min( 30_000, 1000 * 2 ** (attempts - 1) ), message } );
		// Report each distinct failure, not every frame or repeated retry.
		if ( !previous || previous.message !== message ) report( { kind: "failed", path, attempts, message } );
	}

	/*
	================
	clearFailure
	================
	*/
	function clearFailure( path: string, kind: "recovered" | "released" ) {
		const failure = failures.get( path );
		if ( !failure ) return false;
		failures.delete( path );
		report( { kind, path, attempts: failure.attempts, message: failure.message } );
		return true;
	}

	/*
	================
	load

	Requests one demanded image on the interface lane unless it is resident,
	known absent, in flight or waiting out a retry. "full" when the lane has
	no slot left, so the caller stops walking its list.
	================
	*/
	function load( path: string, now: number ): "full" | "failed" | "skipped" | "requested" {
		if (
			missing.has( path ) || loaded.has( path ) || pending.has( path ) ||
			(failures.get( path )?.retryAt ?? -Infinity) > now
		) return "skipped";
		if ( assets.available( "interface" ) === 0 ) return "full";
		const request = fallback.has( path ) ? DEFAULT_ICON : path;
		try {
			pending.set(
				path,
				assets.request(
					new URL( request, base ).href,
					crest( request ) ? GUILD_CREST_BYTES : 4 * 1024 * 1024,
					// A native texture arrives as its container bytes.
					crest( request ) ? "crest" : isNativeTexture( request ) ? undefined : "png",
					{ lane: "interface" }
				)
			);
			return "requested";
		} catch ( error ) {
			fail( path, String( error ), now );
			return "failed";
		}
	}

	return {
		/*
		================
		step

		paths is the frame's whole demand. A caller may edit an array in place
		between steps; that is noticed. A caller that publishes a frozen array
		(the UI does, at the end of each layout) lets an unchanged frame skip
		the walk, because a frozen array cannot have changed.

		drawn names the demanded images an open window is waiting on. They are
		requested before the rest of the demand: native shows a window on the
		frame its answer arrives (client 75518D -> 69EA10), so the world-entry
		warm-up must not queue an open window's art behind it (#5595).
		================
		*/
		step( paths: readonly string[], now: number, drawn: readonly string[] = [] ) {
			if ( disposed ) return false;
			let demandChanged = paths.length !== previousPaths.length;
			// The same array, frozen since it was adopted, cannot have changed; any
			// other array, including one edited in place, is compared by content.
			if ( !demandChanged && paths !== frozenArray ) {
				for ( let i = 0; i < paths.length; i++ ) {
					if ( paths[i] !== previousPaths[i] ) {
						demandChanged = true;
						break;
					}
				}
			}
			frozenArray = Object.isFrozen( paths ) ? paths : null;
			// A settled owner has nothing to load, so a reordered demand changes
			// nothing it does. An unsettled one still adopts the new order: it
			// loads in demand order.
			if ( demandChanged && settled && sameWantedSet( paths ) ) {
				adoptPaths( paths );
				demandChanged = false;
			}
			if ( !demandChanged && settled ) return false;
			if ( demandChanged ) {
				adoptPaths( paths );
				wanted = new Set( paths );
				seenStamp.clear();
				settled = false;
			}
			for ( const [path, id] of pending ) {
				if ( !wanted.has( path ) ) {
					assets.cancel( id );
					pending.delete( path );
				}
			}
			let changed = false;
			if ( demandChanged ) {
				// All wanted images are protected from eviction. Their relative age
				// only needs refreshing when demand changes, not on every load poll.
				for ( const path of wanted ) {
					const size = loaded.get( path );
					if ( size ) {
						loaded.delete( path );
						loaded.set( path, size );
					}
				}
			}
			trim();
			for ( const remembered of [ missing, fallback ] ) {
				for ( const path of remembered ) {
					if ( !wanted.has( path ) && remembered.size > MAX_REMEMBERED_ABSENT ) {
						remembered.delete( path );
					}
				}
			}
			for ( const path of failures.keys() ) {
				if ( !wanted.has( path ) ) {
					clearFailure( path, "released" );
					changed = true;
				}
			}
			for ( const [path, id] of pending ) {
				const result = assets.take( id );
				if ( !result ) continue;
				pending.delete( path );
				const { image, corrupt } = decodedImage( path, result );
				if ( image ) {
					// Read the size before publish: the renderer owns the image after it.
					const size = [ image.width, image.height ] as const;
					const bytes = "kind" in image ?
						image.levels.reduce( ( sum, level ) => sum + level.byteLength, 0 ) :
						size[0] * size[1] * 4;
					trim( bytes, 1 );
					publish( path, image );
					loaded.set( path, size );
					residentOf.set( path, bytes );
					residentBytes += bytes;
					clearFailure( path, "recovered" );
					changed = true;
				} else if ( crest( path ) ) {
					missing.add( path );
					changed = true;
				} else if ( corrupt || (result.kind === "error" && result.absent) ) {
					// The next pass requests icon_default under this path; a default
					// that is itself absent, or any other image, stays blank.
					if ( path.startsWith( ICON_ROOT ) && path !== DEFAULT_ICON && !fallback.has( path ) ) {
						fallback.add( path );
					} else {
						missing.add( path );
						report( { kind: "failed", path, attempts: 1, message: corrupt || absentError( result ) } );
					}
					clearFailure( path, "released" );
					changed = true;
				} else {
					fail( path, result.kind === "error" ? result.error : "Expected UI image", now );
					changed = true;
				}
			}
			for ( const path of drawn ) {
				if ( !wanted.has( path ) ) continue;
				const outcome = load( path, now );
				if ( outcome === "full" ) break;
				if ( outcome === "failed" ) changed = true;
			}
			for ( const path of wanted ) {
				const outcome = load( path, now );
				if ( outcome === "full" ) break;
				if ( outcome === "failed" ) changed = true;
			}
			settled = pending.size === 0 && failures.size === 0;
			if ( settled ) {
				for ( const path of wanted ) {
					if ( !loaded.has( path ) && !missing.has( path ) ) {
						settled = false;
						break;
					}
				}
			}
			return changed;
		},
		/*
		================
		stats

		Counts in place: wanted holds every HUD image path, and copying it to
		count the pending ones allocated a large array on every report.
		================
		*/
		stats() {
			let pending = 0;
			for ( const path of wanted ) {
				if ( !loaded.has( path ) && !failures.has( path ) && !missing.has( path ) ) pending++;
			}
			return { pending, failed: [ ...failures.keys() ] };
		},
		has: ( path: string ) => loaded.has( path ),
		absent: ( path: string ) => missing.has( path ),
		/*
		================
		residentAll

		True when every path of an immutable list is resident or known absent.
		An absent image draws nothing and no load will ever deliver it, so it
		must not hold a baseline (world entry waits on one) open forever. A list
		found resident is remembered until the next eviction, so a baseline
		checked every frame is walked only while it loads.
		================
		*/
		residentAll( paths: readonly string[] ): boolean {
			if ( residentLists.get( paths ) === evictions ) return true;
			for ( const path of paths ) if ( !loaded.has( path ) && !missing.has( path ) ) return false;
			residentLists.set( paths, evictions );
			return true;
		},
		/*
		================
		demandResident

		True when every image of the current demand is resident or known
		absent: what a frontend loading screen waits on before it lifts, so
		the screen behind it shows with all of its art (#5597's drawn-first
		order still decides which loads go first).
		================
		*/
		demandResident(): boolean {
			for ( const path of wanted ) if ( !loaded.has( path ) && !missing.has( path ) ) return false;
			return true;
		},
		size: ( path: string ) => loaded.get( path ),
		error: () => {
			const failure = failures.entries().next().value;
			return failure ? `UI image unavailable; retrying: ${failure[0]}: ${failure[1].message}` : null;
		},
		/*
		================
		failure

		The first standing failure as facts for the incident report
		(#2559): the path that failed, how many attempts it has used
		and that the retry clock is still running - error() keeps the
		one-line text for the HUD and the loading screen.
		================
		*/
		failure: () => {
			const failure = failures.entries().next().value;
			return failure ?
				{
					path: failure[0],
					attempts: failure[1].attempts,
					transient: true,
					message: `UI image unavailable; retrying: ${failure[0]}: ${failure[1].message}`
				} :
				null;
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			if ( disposed ) return;
			disposed = true;
			previousPaths.length = 0;
			frozenArray = null;
			settled = false;
			const errors: unknown[] = [];
			for ( const id of pending.values() ) {
				try {
					assets.cancel( id );
				} catch ( error ) {
					errors.push( error );
				}
			}
			for ( const path of loaded.keys() ) {
				try {
					publish( path, null );
				} catch ( error ) {
					errors.push( error );
				}
			}
			pending.clear();
			loaded.clear();
			residentOf.clear();
			residentBytes = 0;
			evictions++;
			failures.clear();
			missing.clear();
			fallback.clear();
			wanted.clear();
			if ( errors.length ) throw new AggregateError( errors, "UI image cleanup failed" );
		}
	};
}

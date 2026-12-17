/*
===========================================================================

resources.ts - priority admission and lifetime of character asset requests

===========================================================================
*/
import {
	characterBytes,
	CHARACTER_MODELS,
	CHARACTER_RESIDENT_BYTES,
	CHARACTER_SOURCE_BYTES
} from "@/engine/foundation/animation/character-budget";
import { assetRequestBudget } from "@/engine/foundation/assets/asset-budget";
import { decodeNativeClip } from "@/engine/foundation/animation/native-clip";
import { withBearRoar, withWolfHowl, withWolfRend, withPenguinBlizzard } from "@/engine/foundation/animation/bear-roar";
import { createProceduralEffect } from "./procedural-effects";
import type { AssetOwner } from "@/engine/contracts/assets";
import type { Degradation } from "@/engine/contracts/network";
import type { CharacterModel } from "@/engine/contracts/character";
import type { Renderer } from "@/engine/contracts/runtime";
import type { NativeTexture } from "@/engine/contracts/texture";
import { recordDegradation, type DegradationRecord } from "@/engine/foundation/session/degradation-record";
import { isEffectProgramModel } from "@/engine/foundation/assets/effect-programs";
import { GUILD_CREST_BYTES, GUILD_CREST_SIZE, isGuildCrestPath } from "@/engine/foundation/ui/guild-crest";
// A failed resource has its own retry deadline. It never stops actor reconciliation.

// The degraded code a missing effect program reports (#4823): the same
// family as asset-packs-check-failed (assets.ts), filed per program.
const EFFECT_PROGRAM_MISSING = "effect-program-missing";
// The degraded code a missing character model reports (#5882): its actor
// is never published, so the model path is all an operator has to go on.
const CHARACTER_MODEL_MISSING = "character-model-missing";
// A guild crest admitted as a model: one 16x16 image, nothing drawn of its
// own (a fortress banner's skins attachment).
const GUILD_CREST_MODEL: CharacterModel = {
	nodes: [],
	primitives: [],
	clips: [],
	images: [ { width: GUILD_CREST_SIZE, height: GUILD_CREST_SIZE } ]
};

/*
================
effectPath

The EFP path an effect program's model address names (the catalogue's
own spelling of the program), or the address itself when it cannot be
decoded: the name a missing program's report carries (#4823).
================
*/
function effectPath( model: string ): string {
	const hash = model.indexOf( "#" );
	if ( hash < 0 ) return model;
	try {
		return decodeURIComponent( model.slice( hash + 1 ) );
	} catch {
		return model;
	}
}

/*
================
CHARACTER_RETRY_SECONDS

How long a failed source waits before its next request. A source the
asset owner answers absent (this release does not publish it) or stale
(the release this page loaded has been replaced) never gets a next
request: no retry in this page can succeed (#4114).
================
*/
const CHARACTER_RETRY_SECONDS = 2;

/*
================
CHARACTER_LOAD_SLOTS

Character sources in flight at once. One slot made a crowd's wearers
dress a part a fetch, one admission a frame: at world entry everyone was
drawn bare for seconds. The asset owner's request slots are shared with
the world, the interface and audio, so a second or third character load
starts only while another slot stays free for them (openSlots).
================
*/
const CHARACTER_LOAD_SLOTS = 3;
// A frame set's stamp book is pruned of paths no frame named once it holds
// this many (a long session walks past every model of the catalog).
const FRAME_SET_PRUNE = 4096;

/*
================
createFrameSet

A set of paths that is emptied every frame without allocating: membership
is a stamp per path in a persistent book, and the members in insertion
order (as a Set iterates) are a persistent array refilled each frame. A
new Set per frame, or Set.clear (V8 allocates a fresh table), cost the
frame its tables (#6049).
================
*/
type FrameSet = ReturnType<typeof createFrameSet>;

function createFrameSet() {
	const stamps = new Map<string, number>(), members: string[] = [];
	let stamp = 0;
	return {
		members: members as readonly string[],
		get size() {
			return members.length;
		},
		has( path: string ) {
			return stamps.get( path ) === stamp;
		},
		add( path: string ) {
			if ( stamps.get( path ) === stamp ) return;
			stamps.set( path, stamp );
			members.push( path );
		},
		clear() {
			stamp++;
			members.length = 0;
			if ( stamps.size < FRAME_SET_PRUNE ) return;
			for ( const path of stamps.keys() ) if ( stamps.get( path ) !== stamp ) stamps.delete( path );
		}
	};
}
/*
================
createCharacterResources

Own the decode reservations of the sources in flight and a bounded cache of
admitted character sources.
================
*/
export function createCharacterResources(
	assets: AssetOwner,
	renderer: Pick<Renderer, "setCharacterModel" | "setCharacterAnimation" | "retainCharacterModels">,
	origin: string
) {
	const durations = new Map<string, ReadonlyMap<string, number>>();
	// Decoded sources, each with the use stamp of its last admission: the
	// cache retires the least recently used first. A stamp, not a delete and
	// re-add per use: that churned a long-lived set every frame, and V8 puts
	// such a set's next table in the old generation, where only a full
	// collection frees it.
	const loaded = new Map<string, number>();
	let useStamp = 0;
	// The frame's admission intent. begin starts each frame with new sets
	// instead of clearing these: a long-lived set's next table is allocated
	// in the old generation, where only a full collection frees it.
	const wanted = createFrameSet(), planned = createFrameSet();
	// The local player's worn sources for this frame (prioritize). A free
	// load slot serves them before any other cold source starts: a newly
	// equipped part must not wait behind unrelated actors.
	const priority = new Set<string>();
	const costs = new Map<string, number>();
	const proceduralCache = new Map<string, { model: CharacterModel; images: NativeTexture[]; }>();
	let plannedBytes = 0;
	// Ordered requests are priority admission, not a list of everything nearby.
	// A decoded source is charged what it measured. A source that has never been
	// decoded reserves one source class, and only a load slot may hold that
	// reservation: an unstarted load must never be charged for residency a
	// resident actor still needs. Reservations are headroom, never a charge, so
	// speculation cannot displace an actor that is already decoded. This
	// frame's reservations, by path; emptied each frame (begin).
	const reservations = createFrameSet();
	// The model set retainWanted last handed the renderer (undefined before
	// the first), and the scratch it builds the next in. This owner is the
	// only caller of retainCharacterModels, which reads its list as a set
	// and holds the last one until dispose: an equal set is not handed
	// again.
	let handed: FrameSet | undefined, handing = createFrameSet();

	/*
	================
	openSlots

	Loads that may start now besides those in flight: this owner's slots
	less the ones in flight and the reservations still waiting to start
	(except `own`, the caller's), and the asset owner's free slots, of
	which any character load past the first leaves one to the world, the
	interface and audio.
	================
	*/
	function openSlots( own?: string ): number {
		if ( disposed ) return 0;
		let waiting = 0;
		for ( let pathIndex = 0, pathList = reservations.members; pathIndex < pathList.length; pathIndex++ ) {
			const path = pathList[pathIndex]!;
			if ( path !== own && !jobs.has( path ) ) waiting++;
		}
		const busy = jobs.size + waiting;
		return Math.max(
			0,
			Math.min( CHARACTER_LOAD_SLOTS - busy, assets.available() - waiting - (busy > 0 ? 1 : 0) )
		);
	}

	/*
	================
	reservable

	A cold source can reserve room only when a load slot can start it, or
	already holds one.
	================
	*/
	function reservable( path: string ): boolean {
		if ( jobs.has( path ) || reservations.has( path ) ) return true;
		if ( waiting( path ) ) return false;
		if ( !priority.has( path ) && priorityPending() ) return false;
		return openSlots() > 0;
	}

	/*
	================
	priorityPending

	A declared wearer source is still coming and waits for a slot now:
	not loaded, not in flight, and not waiting out a failure's retry (a
	part in retry must not hold the slots against everyone else).
	================
	*/
	function priorityPending(): boolean {
		for ( const path of priority ) {
			if (
				!loaded.has( path ) && !jobs.has( path ) && !waiting( path )
			) return true;
		}
		return false;
	}

	/*
	================
	heldClasses

	The source classes the frame already holds back: this frame's
	reservations, and every load in flight that has neither a cost nor a
	reservation yet (one started in an earlier frame whose group has not
	planned again). `own` are the caller's paths, charged by the caller.
	plan and retainWanted both count with this, so a load in flight is
	never charged in one and missed in the other (#3576).
	================
	*/
	function heldClasses( own: readonly string[] = [] ): number {
		let held = reservations.size;
		for ( const path of jobs.keys() ) {
			if ( !costs.has( path ) && !reservations.has( path ) && !own.includes( path ) ) held++;
		}
		return held;
	}

	/*
	================
	plan

	Charge shared sources once and reserve each undecoded source a slot
	holds or can start. Planning an undecoded source needs a source class
	of headroom for it and for every other held class (heldClasses); a
	decoded source is never held back by them.
	================
	*/
	function plan( paths: readonly string[] ): boolean {
		// Every worn part of every actor is planned on the frame's first
		// sight of it, so the common case, decoded sources only, is decided
		// here without arrays: the same sums over the same paths, in the same
		// order, as planCold.
		let extra = 0, bytes = 0;
		for ( let i = 0; i < paths.length; i++ ) {
			const path = paths[i]!;
			if ( planned.has( path ) || paths.indexOf( path ) !== i ) continue;
			if ( !costs.has( path ) ) return planCold( paths );
			extra++;
			bytes += costs.get( path )!;
		}
		// A path admitted this frame is already charged and wanted.
		if ( !extra ) return true;
		if ( planned.size + extra > CHARACTER_MODELS || plannedBytes + bytes > CHARACTER_RESIDENT_BYTES ) return false;
		for ( let i = 0; i < paths.length; i++ ) {
			planned.add( paths[i]! );
			wanted.add( paths[i]! );
		}
		plannedBytes += bytes;
		return true;
	}
	/*
	================
	planCold

	plan when a path to admit has no cost yet: an undecoded source needs a
	reservation and its headroom.
	================
	*/
	function planCold( paths: readonly string[] ): boolean {
		const extra = [ ...new Set( paths ) ].filter( path => !planned.has( path ) );
		// Equipped actors admit their parts one source at a time. A group
		// that needs two sources no slot holds yet cannot start both and
		// reserves neither.
		const cold = extra.filter( path => !costs.has( path ) );
		const unheld = cold.filter( path => !reservations.has( path ) );
		if (
			unheld.filter( path => !jobs.has( path ) ).length > 1 || cold.some( path => !reservable( path ) )
		) return false;
		const bytes = extra.reduce( ( sum, path ) => sum + (costs.get( path ) ?? 0), 0 );
		const headroom = cold.length ? (heldClasses( unheld ) + unheld.length) * CHARACTER_SOURCE_BYTES : 0;
		if (
			planned.size + extra.length > CHARACTER_MODELS ||
			plannedBytes + bytes + headroom > CHARACTER_RESIDENT_BYTES
		) return false;
		for ( let pathIndex2 = 0, pathList2 = paths; pathIndex2 < pathList2.length; pathIndex2++ ) {
			const path = pathList2[pathIndex2]!;
			planned.add( path );
			wanted.add( path );
		}
		plannedBytes += bytes;
		for ( let pathIndex3 = 0, pathList3 = cold; pathIndex3 < pathList3.length; pathIndex3++ ) {
			const path = pathList3[pathIndex3]!;
			reservations.add( path );
		}
		return true;
	}
	const failures = new Map<string, {
		retryAt: number;
		message: string;
		transient: boolean;
		attempts: number;
	}>();
	// The sources answered absent or stale, for the page's lifetime: never
	// requested again, so each files its incident once (#4114). Kept apart
	// from failures, which retainWanted clears when no actor wants the
	// source: a cleared 404 was fetched and filed again at every sighting,
	// 319 times from one tab left open on a replaced release. A new world
	// (reset) keeps them: the page's release has not changed.
	const gone = new Set<string>();
	// The missing effect programs and character models this page has
	// filed (#4823, #5882): recordDegradation keeps one report per path
	// for the owner's lifetime, bounded like every owner's record;
	// characters.ts drains it with the presentation degradations.
	const degradationRecord: DegradationRecord = { degradations: [], degradedKeys: new Set() };
	// The loads in flight, by path (at most CHARACTER_LOAD_SLOTS).
	const jobs = new Map<string, {
		id: number;
		path: string;
		model: boolean;
		animation?: { body: string; name: string; };
	}>();
	// Byte sources (manifests) completed in one poll beyond the one it
	// returns; later polls return them in completion order.
	const deliveries: { path: string; buffer: ArrayBuffer; }[] = [];
	let now = 0, disposed = false;

	/*
	================
	waiting

	Whether a source may not be requested now: it is gone for the page, or
	its last failure's retry deadline has not passed.
	================
	*/
	function waiting( path: string ): boolean {
		return gone.has( path ) || (failures.get( path )?.retryAt ?? -Infinity) > now;
	}

	/*
	================
	fail

	Record one source's failure. A permanent one (absent or stale) is gone
	for the page; any other waits out CHARACTER_RETRY_SECONDS.
	================
	*/
	function fail( path: string, error: unknown, permanent = false, transient = false ) {
		if ( permanent ) gone.add( path );
		failures.set( path, {
			retryAt: permanent ? Infinity : now + CHARACTER_RETRY_SECONDS,
			message: String( error ),
			transient,
			// Count resource failures, not the HTTP worker's internal retries.
			attempts: (failures.get( path )?.attempts ?? 0) + 1
		} );
	}

	/*
	================
	prioritize

	Declares the local player's worn sources for the frames ahead. The
	declaration survives frame begins; a part that is still coming owns
	the next free slot ahead of manifests, clips and other actors. A load
	already in flight is never cancelled - with every slot busy the
	wearer's part takes one when it lands, so the wait stays bounded by
	one fetch.
	Callers redeclare on every appearance change; passing an empty list
	releases the lane.
	================
	*/
	function prioritize( paths: readonly string[] ): void {
		priority.clear();
		for ( let pathIndex4 = 0, pathList4 = paths; pathIndex4 < pathList4.length; pathIndex4++ ) {
			const path = pathList4[pathIndex4]!;
			priority.add( path );
		}
	}

	/*
	================
	request

	Submit only published resources whose independent retry deadline has elapsed.
	================
	*/
	function request( path: string, model: boolean ) {
		if ( model && !plan( [ path ] ) ) return;
		wanted.add( path );
		if (
			disposed || jobs.has( path ) || loaded.has( path ) || waiting( path )
		) {
			return;
		}
		// Manifests and clips skip plan(); the wearer's declared part
		// still owns the free slot ahead of them.
		if ( !priority.has( path ) && priorityPending() ) return;
		// A model's own reservation is the slot it starts in.
		if ( openSlots( model ? path : undefined ) === 0 ) return;
		try {
			const crest = isGuildCrestPath( path );
			if ( !crest && (!path.startsWith( "/assets/" ) || path.includes( ".." ) || path.includes( "\\" )) ) {
				throw new Error( "Unpublished character resource" );
			}
			const decode = crest ?
				"crest" :
				model ?
				(isEffectProgramModel( path ) ? "effect" : "character") :
				undefined;
			jobs.set( path, {
				id: assets.request(
					new URL( path, origin ).href,
					crest ? GUILD_CREST_BYTES : assetRequestBudget( decode ),
					decode
				),
				path,
				model
			} );
		} catch ( error ) {
			fail( path, error );
		}
	}

	/*
	================
	complete

	Transfer one completed source to the renderer, releasing rejected image
	resources; a byte source is returned to the caller.
	================
	*/
	function complete(
		completed: { path: string; model: boolean; animation?: { body: string; name: string; }; },
		result: NonNullable<ReturnType<AssetOwner["take"]>>
	): { path: string; buffer: ArrayBuffer; } | null {
		try {
			if ( result.kind === "error" ) {
				// The asset owner's verdict decides whether a retry can help.
				const permanent = result.absent === true || result.stale === true;
				fail( completed.path, new Error( result.error ), permanent, !permanent && result.transient === true );
				// A program this release does not serve (its file answered
				// 404) skips its effect at every cast, so it says so once
				// per program (#4823); a failure that can still succeed
				// files nothing - it retries above.
				if ( permanent && completed.model && isEffectProgramModel( completed.path ) ) {
					recordDegradation(
						degradationRecord,
						EFFECT_PROGRAM_MISSING,
						`Missing effect program ${effectPath( completed.path )}`
					);
				}
				// A character model this release does not serve drops its
				// actor at publish with nothing drawn and nothing said
				// (#5882); file it once per model, as a program is filed.
				// A guild crest is not filed: a guild without one uploaded
				// is an ordinary state, not a mismatched build.
				if (
					permanent && completed.model && !isEffectProgramModel( completed.path ) &&
					!isGuildCrestPath( completed.path )
				) {
					recordDegradation(
						degradationRecord,
						CHARACTER_MODEL_MISSING,
						`Missing character model ${completed.path}`
					);
				}
				return null;
			}
			if ( completed.model && result.kind === "character" ) {
				const model = /\/npc\/cos\/p_bear0[12]\.glb$/i.test( completed.path ) ?
					withBearRoar( result.model ) :
					/\/npc\/cos\/p_wolf(_white)?_0[12]\.glb$/i.test( completed.path ) ?
					withWolfRend( withWolfHowl( result.model ) ) :
					/\/npc\/cos\/p_penguin0[12]\.glb$/i.test( completed.path ) ?
					withPenguinBlizzard( result.model ) :
					result.model;
				try {
					costs.set( completed.path, characterBytes( model, result.images ) );
				} catch ( error ) {
					for ( let imageIndex = 0, imageList = result.images; imageIndex < imageList.length; imageIndex++ ) {
						const image = imageList[imageIndex]!;
						if ( !("kind" in image) ) image.close();
					}
					throw error;
				}
				renderer.setCharacterModel( completed.path, model, result.images );
				durations.set(
					completed.path,
					new Map( model.clips.map( clip => [ clip.name, clip.duration ] ) )
				);
				loaded.set( completed.path, ++useStamp );
				failures.delete( completed.path );
			} else if ( completed.model && result.kind === "image" && isGuildCrestPath( completed.path ) ) {
				// A guild crest is a model of one image and no geometry: a
				// fortress banner's assembly draws its cloth with it (skins).
				const images = [ result.image ];
				costs.set( completed.path, characterBytes( GUILD_CREST_MODEL, images ) );
				renderer.setCharacterModel( completed.path, GUILD_CREST_MODEL, images );
				durations.set( completed.path, new Map() );
				loaded.set( completed.path, ++useStamp );
				failures.delete( completed.path );
			} else if ( completed.animation && result.kind === "bytes" ) {
				const { body, name } = completed.animation,
					source = decodeNativeClip( new Uint8Array( result.buffer ) );
				costs.set( body, renderer.setCharacterAnimation( body, name, source ) );
				durations.set( body, new Map( [ ...(durations.get( body ) ?? []), [ name, source.duration ] ] ) );
				failures.delete( completed.path );
			} else if ( !completed.model && result.kind === "bytes" ) {
				return { path: completed.path, buffer: result.buffer };
			} else {
				if ( result.kind === "image" ) {
					result.image.close();
				}
				if ( result.kind === "character" ) {
					for (
						let imageIndex2 = 0, imageList2 = result.images;
						imageIndex2 < imageList2.length;
						imageIndex2++
					) {
						const image = imageList2[imageIndex2]!;
						if ( !("kind" in image) ) image.close();
					}
				}
				throw new Error( "Character resource result mismatch" );
			}
		} catch ( error ) {
			fail( completed.path, error );
		}
		return null;
	}
	return {
		/*
		================
		duration

		Read a clip duration from the admitted model or native animation metadata.
		================
		*/
		duration( path: string, clip: string ) {
			return durations.get( path )?.get( clip ) ?? 0;
		},

		/*
		================
		begin

		Reset frame admission intent while preserving the inactive bounded cache.
		================
		*/
		begin( seconds: number ) {
			now = seconds;
			wanted.clear();
			planned.clear();
			plannedBytes = 0;
			reservations.clear();
		},

		/*
		================
		poll

		Admit every source completed since the last poll, so loads that land
		together are admitted together; return one completed byte source.
		================
		*/
		poll(): {
			path: string;
			buffer: ArrayBuffer;
		} | null {
			if ( disposed ) {
				return null;
			}
			for ( const [path, job] of jobs ) {
				const result = assets.take( job.id );
				if ( !result ) continue;
				jobs.delete( path );
				const delivered = complete( job, result );
				if ( delivered ) deliveries.push( delivered );
			}
			return deliveries.shift() ?? null;
		},

		/*
		================
		manifest

		Use the same request slot for metadata without a model residency reservation.
		================
		*/
		manifest( path: string ) {
			request( path, false );
		},

		/*
		================
		animation

		Load an authored clip only after its owning body has been admitted.
		================
		*/
		animation( body: string, name: string, path: string ) {
			if ( !loaded.has( body ) ) return false;
			if ( durations.get( body )?.has( name ) ) return true;
			if ( !path.startsWith( "/assets/anim/" ) || !path.endsWith( ".ban" ) ) {
				throw Error( "Unpublished native motion" );
			}
			const fresh = !jobs.has( path );
			request( path, false );
			const started = jobs.get( path );
			if ( fresh && started ) started.animation = { body, name };
			return false;
		},

		/*
		================
		accepted

		Clear the retry record after the consumer accepts the resource.
		================
		*/
		accepted( path: string ) {
			failures.delete( path );
		},

		/*
		================
		rejected

		Keep the failing source isolated behind its own retry deadline.
		================
		*/
		rejected( path: string, error: unknown ) {
			fail( path, error );
		},
		plan,

		/*
		================
		ready

		Prioritize wanted sources and move admitted entries to the recent end of the cache.
		================
		*/
		ready( path: string ) {
			if ( disposed ) return false;
			// A resident source decides the same below without the procedural
			// build (charged when it was admitted: loaded and costs are set and
			// retired together), the failure retry (loaded) and the request (it
			// returns for a loaded source): it is planned, then moved to the
			// recent end. The common call, every worn part of every actor.
			if ( loaded.has( path ) ) {
				// A path planned this frame plans again to true, changing nothing.
				if ( !planned.has( path ) && !plan( [ path ] ) ) return false;
				loaded.set( path, ++useStamp );
				return true;
			}
			let built = proceduralCache.get( path );
			if ( !built ) {
				built = createProceduralEffect( path ) ?? undefined;
				if ( built ) proceduralCache.set( path, built );
			}
			if ( built && !costs.has( path ) ) costs.set( path, characterBytes( built.model, built.images ) );
			// A failing source keeps its own retry deadline and stays wanted so
			// retainWanted does not drop the deadline and refetch every frame.
			if ( !loaded.has( path ) && waiting( path ) ) {
				wanted.add( path );
				return false;
			}
			if ( !plan( [ path ] ) ) return false;
			if ( built ) {
				if ( !loaded.has( path ) ) {
					renderer.setCharacterModel( path, built.model, built.images );
					durations.set(
						path,
						new Map( built.model.clips.map( clip => [ clip.name, clip.duration ] ) )
					);
					loaded.set( path, ++useStamp );
				}
			} else {
				request( path, true );
			}
			if ( !loaded.has( path ) ) return false;
			// Most recently used last: the cache retires the oldest inactive
			// source first when the frame takes its room back.
			loaded.set( path, ++useStamp );
			return true;
		},

		/*
		================
		retainWanted

		Preserve wanted sources first, then retain inactive sources within the
		remaining budget; hand the renderer the model set when it changed.
		================
		*/
		retainWanted( assemblies: readonly string[] ) {
			for ( const [path, job] of jobs ) {
				if ( !wanted.has( path ) ) {
					assets.cancel( job.id );
					jobs.delete( path );
				}
			}
			// A finished attack is not a resource invalidation. Keep decoded
			// models in the remaining bounded budget, most recently used first.
			// Each in-flight source class is held back, so inactive cache entries
			// retire before the next poll can admit its decode.
			let bytes = plannedBytes + heldClasses() * CHARACTER_SOURCE_BYTES,
				count = planned.size;
			// Most frames keep everything: every inactive source fits, so every
			// prefix of the recency order fits too and nothing is retired. Only
			// an overflowing cache pays for the sort.
			let inactive = 0, inactiveBytes = 0;
			for ( const path of loaded.keys() ) {
				if ( !planned.has( path ) ) {
					inactive++;
					inactiveBytes += costs.get( path )!;
				}
			}
			let retiredUnpublished = false;
			if ( count + inactive > CHARACTER_MODELS || bytes + inactiveBytes > CHARACTER_RESIDENT_BYTES ) {
				const keep = new Set( planned.members );
				const recentFirst = [ ...loaded.keys() ].sort( ( a, b ) => loaded.get( b )! - loaded.get( a )! );
				for ( let pathIndex5 = 0, pathList5 = recentFirst; pathIndex5 < pathList5.length; pathIndex5++ ) {
					const path = pathList5[pathIndex5]!;
					if ( !keep.has( path ) ) {
						const cost = costs.get( path )!;
						if ( count < CHARACTER_MODELS && bytes + cost <= CHARACTER_RESIDENT_BYTES ) {
							keep.add( path );
							count++;
							bytes += cost;
						}
					}
				}
				for ( const path of loaded.keys() ) {
					if ( !keep.has( path ) ) {
						// A new decode evicted before publication still has a temporary
						// renderer hold. Settle it even if the final set is unchanged.
						if ( !handed?.has( path ) ) retiredUnpublished = true;
						loaded.delete( path );
						durations.delete( path );
						costs.delete( path );
					}
				}
			}
			for ( const path of failures.keys() ) {
				if ( !wanted.has( path ) ) {
					failures.delete( path );
				}
			}
			handing.clear();
			for ( let pathIndex6 = 0, pathList6 = wanted.members; pathIndex6 < pathList6.length; pathIndex6++ ) {
				const path = pathList6[pathIndex6]!;
				handing.add( path );
			}
			for ( const path of loaded.keys() ) handing.add( path );
			for ( let pathIndex7 = 0, pathList7 = assemblies; pathIndex7 < pathList7.length; pathIndex7++ ) {
				const path = pathList7[pathIndex7]!;
				handing.add( path );
			}
			let same = handed?.size === handing.size;
			for ( let pathIndex8 = 0, pathList8 = handing.members; pathIndex8 < pathList8.length; pathIndex8++ ) {
				const path = pathList8[pathIndex8]!;
				if ( !same ) break;
				same = handed!.has( path );
			}
			if ( !same || retiredUnpublished ) {
				renderer.retainCharacterModels( [ ...handing.members ] );
				const previous = handed;
				handed = handing;
				handing = previous ?? createFrameSet();
			}
		},

		/*
		================
		failed

		Expose the per-source failure state without disturbing unrelated admission.
		================
		*/
		failed( path: string ) {
			return failures.has( path ) || gone.has( path );
		},

		/*
		================
		gone

		True once the source is gone for this page (absent or stale): it
		will never arrive, as failed() cannot tell from a retry wait. The
		outfit wait (actor-appearance.ts) holds a wearer only while every
		part can still arrive.
		================
		*/
		gone( path: string ) {
			return gone.has( path );
		},

		/*
		================
		error

		Report one retained failure for runtime diagnostics.
		================
		*/
		error() {
			return failures.values().next().value?.message ?? null;
		},

		/*
		================
		failure

		The first retained failure with the path that produced it: a
		diagnostic that only says "asset-load" cannot name its source.
		================
		*/
		failure() {
			const first = failures.entries().next().value;
			if ( !first ) return null;
			const [path, { message, transient, attempts }] = first;
			return { path, message, transient, attempts };
		},

		/*
		================
	takeDegradations

	The missing effect programs and character models since the last
	take (#4823, #5882), in the Degradation shape every owner hands
	its reporter; characters.ts drains them with the presentation
	degradations into the client's degraded reports.
	================
		*/
		takeDegradations(): Degradation[] {
			return degradationRecord.degradations.splice( 0 );
		},

		/*
		================
		reset

		Cancel pending work and release all renderer residency for a new world.
		================
		*/
		reset() {
			for ( const job of jobs.values() ) assets.cancel( job.id );
			jobs.clear();
			deliveries.length = 0;
			failures.clear();
			wanted.clear();
			loaded.clear();
			durations.clear();
			costs.clear();
			planned.clear();
			plannedBytes = 0;
			reservations.clear();
			priority.clear();
			renderer.retainCharacterModels( [] );
			handed = createFrameSet();
		},

		/*
		================
		dispose

		Cancel work and release local records after the renderer lifecycle has ended.
		================
		*/
		dispose() {
			disposed = true;
			for ( const job of jobs.values() ) assets.cancel( job.id );
			jobs.clear();
			deliveries.length = 0;
			failures.clear();
			gone.clear();
			wanted.clear();
			loaded.clear();
			durations.clear();
			costs.clear();
			planned.clear();
			plannedBytes = 0;
			reservations.clear();
			priority.clear();
		},
		prioritize
	};
}

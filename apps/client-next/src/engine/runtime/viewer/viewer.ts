/*
===========================================================================

viewer.ts - the 3D viewer: one model drawn alone, with no session

Port-only, not native (docs/guides/VIEWER.md). viewer-runtime.ts startViewerRuntime
creates the owners (assets, renderer, character presentation) and calls
frame() once per animation frame; this module decides what each frame
shows and reports the outcome. The model is one entity fed through the
game's own character owner, so it resolves and loads exactly as in the
world; the picture is the inventory doll's transparent target, framed by
viewer-camera.ts and read back: once for a still, or after every change
into the page's picture canvas for the interactive view (viewer-input.ts:
a left drag turns the model, a right drag moves the camera, the wheel
zooms). The interactive view draws only while something
changes: frame() answers "idle" and input wakes the runtime's loop.

The outcome goes to the embedding page: viewer-ready / viewer-still /
viewer-error messages to the parent or opener, and window.__viewerStill.
A batch still (batch=1, the catalogue's portraits) keeps the owners after
its picture and offers window.__viewerNext(refObjId): the next monster
replaces the drawn one in the same page, so assets, pipelines and shared
textures load once for the whole catalogue instead of once per monster.
A batch page also offers window.__viewerDescribe(refObjId): the monster
is stepped until its presentation is drawn, then described
(viewer-queries.ts StillDescription) without a picture, so the portrait
builder can draw one still per description instead of one per monster
(#5204 item 3 PR B).

===========================================================================
*/
import type { EntityEquipment, EntityState } from "@/engine/contracts/world";
import type { UiQuad, UiScene } from "@/engine/contracts/ui";
import type { WorldCamera } from "@/engine/contracts/scene";
import type { Renderer, ViewerLight, ViewerLoadReport, ViewerTimeline } from "@/engine/contracts/runtime";
import {
	parseViewerRequest,
	viewerError,
	viewerReason,
	type StillDescription,
	type ViewerLook,
	type ViewerReason,
	type ViewerRequest,
	type ViewerStage
} from "@/engine/foundation/ui/viewer-request";
import {
	dollBounds,
	nextFraming,
	pannedCamera,
	viewerCamera,
	type ViewerFitting,
	type ViewerBounds,
	type ViewerFill
} from "@/engine/foundation/rendering/viewer-camera";
import { particleGraphsSettled } from "@/engine/foundation/rendering/gpu-facts";
import { glowPixels, opaqueBox } from "@/engine/foundation/rendering/texel-readback";
import { attachViewerInput, type ViewerView } from "./viewer-input";
import type { AssetRequestTiming } from "@/engine/contracts/assets";

// The first entity's gid. A batch gives each next monster the following
// gid: the character owner keeps per-gid state, so a new monster under the
// old gid would show the old model.
const VIEWER_GID = 1;
// A model that has not drawn within this many milliseconds of drawing time
// fails "timeout". One frame counts at most MAX_FRAME_STEP_MS, so a page that
// sat hidden (no animation frames) does not time out the moment it shows.
const VIEWER_TIMEOUT_MS = 30000;
const MAX_FRAME_STEP_MS = 100;
// Frames drawn after the model is resident before the readback: the first
// frame admits the doll's draws, the next one has them in the target.
const SETTLE_FRAMES = 2;
// Drawing time a doll's effect particles (a SoX glow) run before the picture
// settles, so a still shows them emitted rather than at their first frame.
const GLOW_WARMUP_MS = 600;
// A still's presentation clock: one fixed step a drawn frame, never wall
// time. The pose and the particles a still shows are a function of the
// model alone, so a redraw of an unchanged model gives the same bytes and
// keeps its content-named publication (buildMonsterPortraitAssets.mjs,
// #3104). With wall time the pose followed how long the model took to
// load: 20 of 24 sampled portraits differed between two batches.
//
// The clock counts in seconds, and both steps are binary fractions
// (1/64 s a frame, 2 s between monsters), so every sum and difference is
// exact. The renderer samples a monster at its own time (actor-motion.ts:
// seconds minus its first step), and an exact clock gives that time the
// same bits wherever the monster falls in a batch. With 1000/60 ms steps
// the 3rd monster's time came out 6e-17 off the 1st's (viewer-batch test).
const STILL_FRAME_SECONDS = 1 / 64;
// How far a batch's clock jumps between two monsters: past the 1.5 s a
// despawned doll's fading copy lives (characters.ts retireDespawned), so
// the copy and its models retire before the next monster draws. The clock
// never runs backwards: a copy dated after a reset clock would never age
// out, and a long batch then failed "Character model residency exceeds
// budget" (MOB_EV_JINN, 23488).
const BATCH_GAP_SECONDS = 2;
// How long a framed doll waits for its effect programs before it settles
// without them (an effect that cannot load must not fail the picture).
const GLOW_WAIT_MS = 8000;
// The same wait while the particle passes still compile (5.4 s measured on a
// desktop, 2026-12-27), short of VIEWER_TIMEOUT_MS: a still read before they
// are built has no glow on it.
const GLOW_BUILD_WAIT_MS = 20000;
// How the drawn model fills the picture after the refit: a portrait view
// by its height (a long weapon may leave the sides), a still whole.
const VIEW_FILL: ViewerFill = { kind: "height", share: 0.88 };
const STILL_FILL: ViewerFill = { kind: "contain", share: 0.92 };
// The interactive picture's longer side, in device pixels, at most.
const MAX_PICTURE_SIDE = 1024;
// Models face -z at the doll's yaw 0 (portrait.ts), so that is their front.
const MODEL_FRONT: readonly [number, number] = [ 0, -1 ];
const WHITE: readonly [number, number, number, number] = [ 1, 1, 1, 1 ];
// The viewer's light: the game's own noon, as the inventory doll is lit at
// midday. Without a world the environment falls back to a white ambient of
// 1, which washes every model flat. The shipped environment tracks at noon
// give diffuse 0.6 x color0xf0 = 0.285 and ambient color0x124 = 0.78
// (world-environment.ts, renderer slots 8 and 12); native light never
// exceeds that 0.6 diffuse scale. An invented brighter key (1.15) doubled
// through the equipment env-map stage (AEE6D0, MODULATE2X) and turned pale
// armour white. Only the direction is the viewer's (port-only,
// docs/guides/VIEWER.md): from in front of the model and above, since the retail
// sun would light it from the side. Models face -z (MODEL_FRONT).
const VIEWER_LIGHT: ViewerLight = {
	diffuse: [ 0.285, 0.285, 0.285 ],
	ambient: [ 0.78, 0.78, 0.78 ],
	direction: [ 0, 0.67, -0.74 ]
};

declare global {
	interface Window {
		__viewerStill?: Promise<string>;
		__viewerTimeline?: ViewerLoadReport;
		__viewerNext?: ( refObjId: number ) => Promise<string>;
		__viewerDescribe?: ( refObjId: number ) => Promise<StillDescription>;
	}
}

/*
================
ViewerCharacters

The slice of the character presentation the viewer drives.
================
*/
export interface ViewerCharacters {
	receiveLifecycle( events: readonly import("@/engine/contracts/world").WorldEvent[] ): void;
	step( entities: readonly EntityState[], gameplay: null, seconds: number ): void;
	ready( gid: number ): boolean;
	knows( entity: EntityState ): boolean | undefined;
	itemType( refObjId: number ): number | undefined;
	dressed( gid: number ): boolean;
	glows( gid: number ): boolean;
	glowing( gid: number ): boolean;
	effects( entity: EntityState ): "none" | "loading" | "loaded";
	describe( entity: EntityState ): StillDescription | undefined;
	linkedRide( entity: EntityState ): number | null | undefined;
	error(): string | null | undefined;
	failure?(): { path: string | null; message: string; } | null;
}

/*
================
ViewerHost

What startViewerRuntime hands the viewer. The runtime owns their lifetime.
================
*/
export interface ViewerHost {
	readonly canvas: HTMLCanvasElement;
	// The visible 2D canvas the interactive view paints into.
	readonly picture: HTMLCanvasElement;
	readonly search: string;
	// Asks the runtime for frames again after frame() answered "idle".
	readonly wake: () => void;
	readonly renderer: Renderer;
	readonly characters: ViewerCharacters;
	// Where the load's time went (viewer-timeline.ts), and the worker's
	// download records it reads at the first picture.
	readonly timeline: ViewerTimeline;
	readonly downloads: () => readonly AssetRequestTiming[];
}

/*
================
post

A message to whoever embeds or opened the page; none when it stands alone.
================
*/
function post( message: Record<string, unknown> ) {
	const target = window.parent !== window ? window.parent : window.opener as Window | null;
	target?.postMessage( message, "*" );
}

/*
================
encodePng

The still as a PNG data URL, alpha kept.
================
*/
async function encodePng( still: { width: number; height: number; rgba: Uint8ClampedArray; } ): Promise<string> {
	const canvas = new OffscreenCanvas( still.width, still.height ), context = canvas.getContext( "2d" );
	if ( !context ) throw viewerError( "render" );
	context.putImageData( new ImageData( new Uint8ClampedArray( still.rgba ), still.width, still.height ), 0, 0 );
	const bytes = new Uint8Array( await (await canvas.convertToBlob( { type: "image/png" } )).arrayBuffer() );
	let binary = "";
	for ( let i = 0; i < bytes.length; i++ ) binary += String.fromCharCode( bytes[i]! );
	return "data:image/png;base64," + btoa( binary );
}

/*
================
viewerEntity

The request's model as a world entity at the origin, facing its native
front: the monster, or a look's body before it is dressed.
================
*/
function viewerEntity( request: ViewerRequest | null, gid = VIEWER_GID ): EntityState {
	const refObjId = request?.kind === "monster" ? request.refObjId : request?.look.bodyRefObjId ?? 0;
	const kind = request?.kind === "look" ? "player" : "monster";
	return { gid, refObjId, kind, regionId: 0, x: 0, y: 0, z: 0, heading: 0, name: "" };
}

/*
================
dressedEntity

The look's body wearing its items, each typed from the catalogue (the
weapon's type word picks the armed idle, actor-motion.ts). An item the
catalogue cannot type is left off, never a failed look: the game draws
such a wearer with the part refused (actor-appearance.ts falls back to
the body), and published looks name real items the catalogue lacks
(#2772).
================
*/
function dressedEntity(
	body: EntityState,
	look: ViewerLook,
	itemType: ( refObjId: number ) => number | undefined
): EntityState {
	const equipment: EntityEquipment[] = [], avatars: EntityEquipment[] = [];
	for ( const item of look.worn ) {
		const typeFlags = itemType( item.refItemId );
		if ( typeFlags === undefined ) continue;
		equipment.push( { slot: item.slot, refObjId: item.refItemId, typeFlags, plus: item.plus } );
	}
	for ( const item of look.avatar ) {
		const typeFlags = itemType( item.refItemId );
		if ( typeFlags === undefined ) continue;
		avatars.push( { slot: item.slot, refObjId: item.refItemId, typeFlags, plus: 0 } );
	}
	return { ...body, equipment, avatars };
}

/*
================
ViewerFrame

What frame() asks of the runtime: another frame, none until woken, or
none ever (the owners are disposed).
================
*/
export type ViewerFrame = "draw" | "idle" | "done";

/*
================
zoomed

The framed camera moved along its view line by zoom (1 is the framing).
================
*/
function zoomed( camera: WorldCamera, zoom: number ): WorldCamera {
	const eye = camera.eye.map( ( v, i ) => camera.target[i]! + (v - camera.target[i]!) * zoom );
	return {
		...camera,
		eye: [ eye[0]!, eye[1]!, eye[2]! ],
		near: camera.near! * zoom,
		far: camera.far! * zoom
	};
}

/*
================
mountedBounds

A first framing for a rider drawn with its ride: both boxes, with room for
the rider seated on top of the ride. It errs large; the readback refit
(refitCamera) then frames what was actually drawn.
================
*/
function mountedBounds(
	rider: readonly [number, number, number, number, number, number],
	mount: readonly [number, number, number, number, number, number]
): readonly [number, number, number, number, number, number] {
	return [
		Math.min( rider[0], mount[0] ),
		Math.min( rider[1], mount[1] ),
		Math.min( rider[2], mount[2] ),
		Math.max( rider[3], mount[3] ),
		Math.max( rider[4], mount[4] + rider[4] - rider[1] ),
		Math.max( rider[5], mount[5] )
	];
}

/*
================
dollScene

One full-size doll quad and nothing else.
================
*/
function dollScene( revision: number, width: number, height: number, doll: NonNullable<UiQuad["doll"]> ): UiScene {
	return {
		revision,
		width,
		height,
		quads: [ {
			doll,
			texture: "__doll",
			rect: [ 0, 0, width, height ],
			uv: [ 0, 0, 1, 1 ],
			color: WHITE,
			clip: [ 0, 0, width, height ]
		} ]
	};
}

/*
================
createViewer

Parses the request and returns the per-frame step. frame() answers
whether it wants another frame; once it says no the runtime disposes the
owners. A look whose body the catalogue lacks fails "bad-request"
("unknown-monster" names a monster request's id); items it cannot type
are left off (dressedEntity).
================
*/
export function createViewer( host: ViewerHost ) {
	// settle is the one way out of the still promise: a PNG or a reason.
	let settle: (
		outcome: { png: string; } | { reason: ViewerReason; stage: ViewerStage; detail?: string; }
	) => void = () => {};
	// A batch description in flight (__viewerDescribe): settleDescribe is
	// its one way out, a description or a reason, as settle is a still's.
	let settleDescribe: (
		outcome: StillDescription | { reason: ViewerReason; stage: ViewerStage; detail?: string; }
	) => void = () => {};
	let describeArmed = false;
	/*
	================
	armStill

	A new still promise for the model about to draw.
	================
	*/
	const armStill = () => {
		const still = new Promise<string>( ( resolve, reject ) => {
			settle = outcome =>
				"png" in outcome ?
					resolve( outcome.png ) :
					reject( Error(
						outcome.detail ? `${outcome.reason}: ${outcome.detail}` : outcome.reason,
						{ cause: { stage: outcome.stage } }
					) );
		} );
		// An unawaited rejection is still reported through the message.
		still.catch( () => {} );
		window.__viewerStill = still;
		return still;
	};
	armStill();
	let request: ViewerRequest | null = null, failure: ViewerReason | null = null;
	try {
		request = parseViewerRequest( host.search );
	} catch ( error ) {
		failure = viewerReason( error );
	}
	if ( !failure && !("gpu" in navigator) ) failure = "no-webgpu";
	// The picture's pixels: a still is size x size; the interactive view
	// takes its canvas box's aspect at device pixels, its longer side capped.
	const viewport = { width: request?.size ?? 1, height: request?.size ?? 1 };
	let box: ViewerBounds | null = null;
	// A look spawns its bare body (which starts the catalogue loading) and
	// dresses it once the catalogue can type the items.
	let entity = viewerEntity( request ), entities = [ entity ], dressed = request?.kind !== "look";
	let last = -1, elapsed = 0, revision = 0, settled = 0, reading = false, finished = false;
	// Why the doll readback refused, when it did: a "render" failure names
	// its cause instead of discarding it (#4015).
	let readbackError: string | null = null;
	// When the framed doll began waiting for its glows, and when they all drew.
	let glowWaitAt = -1, glowingAt = -1;
	// A still's presentation clock in seconds (STILL_FRAME_SECONDS): it stands still until
	// the doll is framed and its glows draw, then steps once a drawn frame.
	let pose = 0;
	let camera: WorldCamera | null = null;
	// The interactive view (viewer-input.ts), and whether it changed since
	// the last picture.
	const view: ViewerView = { yaw: 0, zoom: 1, pan: [ 0, 0 ] };
	let changed = false, shown = false;
	// Whether the camera is still being fitted to the drawn pictures, and how
	// far that fitting has gone (nextFraming).
	let framing = true, fitting: ViewerFitting = { widened: 0, refits: 0 };
	/*
	================
	fail
	================
	*/
	const fail = ( reason: ViewerReason ) => {
		if ( finished ) return;
		finished = true;
		const at = stage();
		// An asset failure names its source: the batch reading this
		// rejection cannot tell one monster's model from another's by
		// "asset-load" alone.
		const failure = reason === "asset-load" ? host.characters.failure?.() ?? null : null;
		let detail: string | undefined;
		if ( failure ) detail = failure.path ? `${failure.path}: ${failure.message}` : failure.message;
		// A renderer that failed says why (renderer.error: a device loss, a
		// validation error, a frame exception); a bare "render" left the
		// intermittent guild-flag portraits undiagnosable (#5658).
		else if ( reason === "render" ) detail = readbackError ?? host.renderer.error() ?? undefined;
		post( { type: "viewer-error", reason, stage: at, ...(detail ? { detail } : {}) } );
		settle( { reason, stage: at, detail } );
		if ( describeArmed ) {
			describeArmed = false;
			settleDescribe( { reason, stage: at, detail } );
		}
	};
	/*
	================
	noteResident

	Marks the dressed model's parts all resident, once (viewer-timeline.ts).
	================
	*/
	const noteResident = () => {
		if ( !dressed || host.timeline.has( "resident" ) ) return;
		if ( host.characters.ready( entity.gid ) && host.characters.dressed( entity.gid ) ) {
			host.timeline.mark( "resident" );
		}
	};
	/*
	================
	stage

	How far the draw got, for a failure report: the catalogue still loading,
	the model not yet displayed, the first framed frames, or the readback.
	================
	*/
	const stage = (): ViewerStage => {
		if ( failure ) return "request";
		if ( reading ) return "readback";
		if ( camera ) return "first-frame";
		return host.characters.knows( entity ) === undefined ? "catalogue" : "model";
	};
	/*
	================
	succeed
	================
	*/
	const succeed = ( png: string ) => {
		if ( finished ) return;
		finished = true;
		host.timeline.mark( "picture" );
		const timeline = host.timeline.report( host.downloads() );
		window.__viewerTimeline = timeline;
		post( { type: "viewer-ready", timeline } );
		if ( request?.still ) post( { type: "viewer-still", png } );
		settle( { png } );
	};
	/*
	================
	place

	The batch's next monster in the drawn one's place, as a page of its own
	would begin it: its waits and its framing start over, and so does the
	random table its particles draw from, or one monster's picture would
	depend on the ones drawn before it.
	================
	*/
	const place = ( refObjId: number ) => {
		const gid = entity.gid + 1;
		host.characters.receiveLifecycle( [ { kind: "despawn", gid: entity.gid } ] );
		// The gap passes before the next one is there: inside its first step it
		// would count as its animation's time and fire its effects early. From
		// a whole second on, every frame rounds to the same milliseconds.
		pose = Math.ceil( pose ) + BATCH_GAP_SECONDS;
		host.characters.step( [], null, pose );
		entity = viewerEntity( { kind: "monster", refObjId, still: true, size: viewport.width, batch: true }, gid );
		entities = [ entity ];
		last = -1;
		elapsed = 0;
		settled = 0;
		// The glow wait is the new monster's own (8EA960's glows are per doll).
		glowWaitAt = -1;
		glowingAt = -1;
		reading = false;
		finished = false;
		camera = null;
		box = null;
		framing = true;
		fitting = { widened: 0, refits: 0 };
		host.characters.receiveLifecycle( [ { kind: "spawn", entity } ] );
		host.wake();
		host.renderer.restartParticleRandom?.();
	};
	/*
	================
	next

	A batch still's next monster: the drawn one leaves, the next spawns in
	its place, and its own still promise is returned. The runtime's loop is
	idle between monsters; this wakes it.
	================
	*/
	const next = ( refObjId: number ): Promise<string> => {
		if (
			!finished || describeArmed ||
			!Number.isInteger( refObjId ) || refObjId < 1 || refObjId > 0xffffffff
		) {
			return Promise.reject( viewerError( "bad-request" ) );
		}
		const still = armStill();
		place( refObjId );
		return still;
	};
	if ( request?.batch ) window.__viewerNext = next;
	/*
	================
	describeNext

	A batch description's next monster: placed like next(), but its
	promise is settled by frame() from the stepped presentation - no
	still is read back (#5204 item 3 PR B, the portrait builder's
	grouping pass).
	================
	*/
	const describeNext = ( refObjId: number ): Promise<StillDescription> => {
		if (
			describeArmed ||
			!Number.isInteger( refObjId ) || refObjId < 1 || refObjId > 0xffffffff
		) {
			return Promise.reject( viewerError( "bad-request" ) );
		}
		const described = new Promise<StillDescription>( ( resolve, reject ) => {
			settleDescribe = outcome =>
				"reason" in outcome ?
					reject( Error(
						outcome.detail ? `${outcome.reason}: ${outcome.detail}` : outcome.reason,
						{ cause: { stage: outcome.stage } }
					) ) :
					resolve( outcome );
		} );
		describeArmed = true;
		// An unawaited rejection is still reported through fail().
		described.catch( () => {} );
		place( refObjId );
		return described;
	};
	if ( request?.batch ) window.__viewerDescribe = describeNext;
	/*
	================
	stopped

	What frame() answers once a draw has ended: "done" disposes the owners,
	except in a batch, which keeps them for the next monster.
	================
	*/
	const stopped = (): ViewerFrame => request?.batch ? "idle" : "done";
	/*
	================
	paint

	The interactive view's picture: the doll's pixels into the visible canvas,
	its light as bright beside the body as over it (glowPixels).
	================
	*/
	const paint = ( still: { width: number; height: number; rgba: Uint8ClampedArray; } ) => {
		const context = host.picture.getContext( "2d" );
		if ( !context ) return;
		if ( host.picture.width !== still.width ) host.picture.width = still.width;
		if ( host.picture.height !== still.height ) host.picture.height = still.height;
		const shown = glowPixels( new Uint8ClampedArray( still.rgba ) );
		context.putImageData( new ImageData( shown, still.width, still.height ), 0, 0 );
	};
	/*
	================
	change

	Input moved the view: draw again (the runtime's loop is idle).
	================
	*/
	const change = () => {
		changed = true;
		settled = SETTLE_FRAMES - 1;
		if ( !reading ) host.wake();
	};
	/*
	================
	measure

	Sizes the render canvas to the picture: the still's square, or the
	interactive canvas's box at device pixels with its longer side capped at
	the request's size limit. A new aspect re-frames the model.
	================
	*/
	function measure() {
		if ( !request?.still ) {
			const width = Math.max( 1, host.picture.clientWidth ) * devicePixelRatio,
				height = Math.max( 1, host.picture.clientHeight ) * devicePixelRatio;
			const scale = Math.min( 1, MAX_PICTURE_SIDE / Math.max( width, height ) );
			viewport.width = Math.max( 1, Math.round( width * scale ) );
			viewport.height = Math.max( 1, Math.round( height * scale ) );
		}
		host.canvas.width = viewport.width;
		host.canvas.height = viewport.height;
		if ( box ) {
			camera = viewerCamera( box, MODEL_FRONT, viewport.width / viewport.height );
			framing = true;
			fitting = { widened: 0, refits: 0 };
		}
	}
	if ( failure ) fail( failure );
	else if ( !request?.still ) {
		window.addEventListener( "resize", () => {
			measure();
			change();
		} );
		attachViewerInput( host.picture, view, { ready: () => camera !== null, change } );
	}
	if ( !failure ) {
		host.renderer.setViewerLight?.( VIEWER_LIGHT );
		measure();
		host.characters.receiveLifecycle( [ { kind: "spawn", entity } ] );
	}
	return {
		/*
		================
		frame

		Steps the presentation, frames the model once its bounds are known,
		draws, and reads the doll back after it settles.
		================
		*/
		frame( now: number ): ViewerFrame {
			// A batch keeps its owners for the next monster (window.__viewerNext).
			if ( finished && !shown ) return stopped();
			elapsed += last < 0 ? 0 : Math.min( Math.max( now - last, 0 ), MAX_FRAME_STEP_MS );
			last = now;
			// A latched presentation failure never fails the draw early:
			// the first failure is sticky across a batch and may belong
			// to an earlier monster, per-path loads keep retrying behind
			// it, and a refused part still draws the wearer without it
			// (actor-appearance.ts falls back). Only the timeout names a
			// failure asset-load (#2772).
			if ( !finished && elapsed > VIEWER_TIMEOUT_MS ) {
				fail( host.characters.error() ? "asset-load" : "timeout" );
				return stopped();
			}
			// A still keeps the loop until it is settled; the interactive view
			// waits for its readback, which wakes it on a change.
			if ( reading ) return request?.still ? "draw" : "idle";
			if ( host.renderer.phase() === "failed" ) {
				fail( "render" );
				return stopped();
			}
			const running = host.renderer.phase() === "running";
			if ( running ) host.timeline.mark( "renderer" );
			const known = host.characters.knows( entity );
			if ( known ) host.timeline.mark( "catalogue" );
			if ( known === false ) {
				fail( request?.kind === "look" ? "bad-request" : "unknown-monster" );
				return stopped();
			}
			if ( !dressed && known && request?.kind === "look" ) {
				entity = dressedEntity( entity, request.look, refObjId => host.characters.itemType( refObjId ) );
				entities = [ entity ];
				dressed = true;
				host.timeline.mark( "dressed" );
			}
			// The interactive view animates in real time; a still on its own
			// clock (STILL_FRAME_SECONDS).
			const seconds = request?.still ? pose : elapsed / 1000;
			// The model loads while the device warms up: the step resolves the
			// catalogue and asks for every part, as the game steps its
			// characters before its renderer runs (runtime-frame.ts).
			host.characters.step( entities, null, seconds );
			// The renderer draws nothing until its device is running: the
			// warm-up compiles the pipelines first, which a software adapter
			// (SwiftShader, the only WebGPU in a GPU-less VM) needs seconds
			// for. Counting those frames as settled would read the doll back
			// before its target exists (#4015). The timeout above still
			// bounds a renderer that never starts.
			if ( !running ) return "draw";
			// A riding unique waits for its ride, which the doll draws with it.
			const ride = host.characters.linkedRide( entity );
			if (
				!camera && dressed && ride !== null && host.characters.ready( entity.gid ) &&
				host.characters.dressed( entity.gid )
			) {
				const rider = host.renderer.characterBounds?.( entity.gid ),
					mount = ride === undefined ? null : host.renderer.characterBounds?.( ride ) ?? null;
				const bounds = rider && (ride === undefined ? rider : mount && mountedBounds( rider, mount ));
				if ( bounds ) {
					box = dollBounds( bounds );
					camera = viewerCamera( box, MODEL_FRONT, viewport.width / viewport.height );
				}
			}
			noteResident();
			if ( camera ) {
				host.timeline.mark( "framed" );
				host.renderer.setUi(
					dollScene( ++revision, viewport.width, viewport.height, {
						gid: entity.gid,
						yaw: view.yaw,
						camera: pannedCamera( zoomed( camera, view.zoom ), view.pan ),
						mount: true
					} )
				);
			}
			// A pending batch description settles from this stepped state;
			// its page draws nothing for it (no readback, no PNG), and a
			// linked ride that is not drawn yet keeps it waiting.
			if ( describeArmed ) {
				const described = host.characters.describe( entity );
				if ( described && host.characters.linkedRide( entity ) !== null ) {
					describeArmed = false;
					// The monster's turn is over, as a settled still's is:
					// a following __viewerNext may replace it.
					finished = true;
					settleDescribe( described );
					return stopped();
				}
				return "draw";
			}
			host.renderer.frame( viewport, seconds );
			if ( !camera ) return "draw";
			// A still of a doll with effect particles (a SoX glow, 8EA960)
			// settles once they draw and have run GLOW_WARMUP_MS, or after
			// GLOW_WAIT_MS (GLOW_BUILD_WAIT_MS) without them. A model whose
			// effects are no glow (its ambient set, its animation's) only waits
			// until their programs are in: how many frames they then run is the
			// same in every drawing.
			// The warm-up counts on the presentation clock, the give-up on wall
			// time (an effect still loading is not part of the picture).
			const glows = host.characters.glows( entity.gid ), clock = request?.still ? pose * 1000 : elapsed;
			const effects = request?.still ? host.characters.effects( entity ) : "none",
				carries = glows || effects !== "none";
			// Only a still that waits asks for the passes: the facts are gathered
			// anew on every read, too much for a live view's every frame.
			const built = !request?.still || !carries || glowingAt >= 0 ||
				particleGraphsSettled( host.renderer.adapterFacts() );
			if ( carries ) {
				if ( glowWaitAt < 0 ) glowWaitAt = elapsed;
				if (
					glowingAt < 0 && built && effects !== "loading" &&
					(!glows || host.characters.glowing( entity.gid ))
				) {
					glowingAt = clock;
					host.timeline.mark( "glowing" );
				}
			}
			// A still's clock runs only once its glows are drawn and its effects
			// are in: how many frames their programs took to load never reaches
			// the pose.
			if ( request?.still && (!carries || glowingAt >= 0) ) pose += STILL_FRAME_SECONDS;
			// Only a still waits for them: the interactive view keeps
			// drawing, so its glows show as they emit, and its first picture
			// never waits on effect programs and textures still loading.
			if ( carries && request?.still ) {
				const limit = built ? GLOW_WAIT_MS : GLOW_BUILD_WAIT_MS;
				const warmup = glows ? GLOW_WARMUP_MS : 0;
				const waits = glowingAt < 0 ? elapsed - glowWaitAt < limit : clock - glowingAt < warmup;
				if ( waits ) return "draw";
			}
			if ( ++settled < SETTLE_FRAMES ) return "draw";
			changed = false;
			reading = true;
			host.renderer.readDoll!().then( still => {
				// Until it is framed a picture only measures: nextFraming widens or
				// refits the camera and the model draws again.
				const drawn = framing ? opaqueBox( still.rgba, still.width, still.height ) : null;
				const next = drawn && camera &&
					nextFraming(
						camera,
						drawn,
						still.width,
						still.height,
						request?.still ? STILL_FILL : VIEW_FILL,
						fitting
					);
				if ( next ) {
					camera = next.camera;
					fitting = next.fitting;
					reading = false;
					settled = SETTLE_FRAMES - 1;
					host.wake();
					return;
				}
				framing = false;
				host.timeline.mark( "fitted" );
				// A still is read once: it stays reading until the PNG settles it.
				if ( request?.still ) return encodePng( still ).then( succeed );
				reading = false;
				paint( still );
				host.timeline.mark( "painted" );
				if ( !shown ) {
					// The first picture: viewer-ready, and __viewerStill holds it.
					shown = true;
					void encodePng( still ).then( succeed );
				}
				// A change while the readback ran draws again, and a doll with
				// effect particles keeps animating them.
				if ( changed || host.characters.glows( entity.gid ) ) host.wake();
			} ).catch( error => {
				readbackError = error instanceof Error ? error.message : String( error );
				fail( "render" );
			} );
			return request?.still ? "draw" : "idle";
		}
	};
}

/*
===========================================================================

runtime-world-entry.ts - when the world may be shown, and its release

The world is ready when every part a player sees on the first frame is:
the scene admitted and drawn (no pending group or texture), the local
character, the admitted navigation, the audio, and the baseline art (the
characters' and the interface's entry sets). Until then the loading
screen shows those five parts' share.

On the first ready frame of a world session the frontend learns it, the
worker sends game-ready (0x3012 waits on it) with the travel it answers,
and the background install of the combat presentation set starts: the
foreground loading is done, so combat sounds and effects become local
before their first play (assets/worker/install.ts, once per worker).

===========================================================================
*/

// The parts the loading screen's progress counts.
import type { AssetProgress } from "@/engine/contracts/assets";

const READINESS_PARTS = 5;
const ENTRY_SILENCE_MS = 20_000;

/*
================
EntryPorts

Each part's state this frame, read once per assess. progress is the world
stream's own share, read only while the world is not ready. inWorld is a
world session with a local character.
================
*/
export type EntryPorts = {
	streamReady(): boolean;
	worldStats(): { readonly visibleGroups: number; readonly pendingGroups: number; readonly pendingTextures: number; };
	localReady(): boolean;
	navReady(): boolean;
	audioReady(): boolean;
	baselineReady(): boolean;
	inWorld(): boolean;
	progress(): number;
	frontendReady(): void;
	gameReady(): void;
	install(): void;
};

/*
================
createWorldEntry
================
*/
export function createWorldEntry( ports: EntryPorts ) {
	let sent = false, ready = false, progress = 0;
	let pendingSince = -1, lastBytes = -1, lastFiles = -1, lastProgress = -1, reported = false;
	let localReady = false, navReady = false, audioReady = false, baselineReady = false;

	/*
	================
	sceneDrawn
	================
	*/
	function sceneDrawn(): boolean {
		const stats = ports.worldStats();
		return ports.streamReady() && stats.visibleGroups > 0 && stats.pendingGroups === 0 &&
			stats.pendingTextures === 0;
	}

	return {
		/*
		================
		assess

		This frame's readiness and loading progress.
		================
		*/
		assess() {
			localReady = ports.localReady();
			navReady = ports.navReady();
			baselineReady = ports.baselineReady();
			audioReady = ports.audioReady();
			ready = sceneDrawn() && localReady && navReady && audioReady && baselineReady;
			if ( !ports.inWorld() ) {
				progress = 0;
				return;
			}
			progress = ready ?
				1 :
				(Number( localReady ) + Number( navReady ) + ports.progress() + Number( audioReady ) +
					Number( baselineReady )) / READINESS_PARTS;
		},
		/*
		================
		stall

		Report a silent foreground entry once. Only counters leave the client.
		A slow or hidden load keeps its place and still needs every ready gate.
		================
		*/
		stall( now: number, foreground: boolean, assets: AssetProgress | null ): string | null {
			if ( sent || ready || reported ) return null;
			if ( !foreground || !ports.inWorld() ) {
				pendingSince = -1;
				return null;
			}
			const bytes = assets?.bytesRead ?? assets?.bytesReceived ?? 0;
			const files = assets?.filesReady ?? 0;
			if ( pendingSince < 0 || bytes !== lastBytes || files !== lastFiles || progress !== lastProgress ) {
				pendingSince = now;
				lastBytes = bytes;
				lastFiles = files;
				lastProgress = progress;
				return null;
			}
			if ( now - pendingSince < ENTRY_SILENCE_MS ) return null;
			reported = true;
			const stats = ports.worldStats();
			return "World entry quiet ms=" + Math.round( now - pendingSince ) + " bytes=" + bytes + " ready=" + files +
				" active=" + (assets?.filesActive ?? 0) + " cacheHits=" + (assets?.cacheHits ?? 0) +
				" stream=" + ports.streamReady() + " groups=" + stats.visibleGroups +
				" pending=" + stats.pendingGroups + " textures=" + stats.pendingTextures +
				" local=" + localReady + " nav=" + navReady + " audio=" + audioReady + " baseline=" + baselineReady;
		},
		ready: () => ready,
		progress: () => progress,
		localReady: () => localReady,
		baselineReady: () => baselineReady,
		audioReady: () => audioReady,
		/*
		================
		release

		The first ready frame of a world session releases the entry once.
		================
		*/
		release( sessionInWorld: boolean ) {
			if ( !ready || !sessionInWorld || sent ) return;
			ports.frontendReady();
			ports.gameReady();
			sent = true;
			ports.install();
		},
		sent: () => sent,
		/*
		================
		reset

		A world reset: the next entry releases again.
		================
		*/
		reset() {
			sent = false;
			reported = false;
			pendingSince = -1;
		}
	};
}

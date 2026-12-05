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
const READINESS_PARTS = 5;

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
		}
	};
}

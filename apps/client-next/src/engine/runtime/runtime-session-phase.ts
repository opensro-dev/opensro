/*
===========================================================================

runtime-session-phase.ts - what the session's phase asks of the page

- The server holds a world session only while it hears from this tab; a
  frozen background tab would let it expire, so the tab is kept awake
  while a session is live (keep-awake.ts).
- A page returning to view or back online retries the streams' transient
  failures.
- A newer client release is looked for when the title opens or the
  connection drops (the moments a refresh costs the player nothing), and
  when the tab comes back into view. A server's 426 is the same news,
  learned from a refused request; it says the server moved, not that the
  page has (release-watch.ts).

===========================================================================
*/

// The phases a live session holds the tab awake in.
const KEEP_AWAKE_PHASES: ReadonlySet<string> = new Set( [ "connecting", "entering-world", "world", "reconnecting" ] );
// The phases whose start triggers a release check.
const RELEASE_CHECK_PHASES: ReadonlySet<string> = new Set( [ "signed-out", "disconnected" ] );
// The phase of a page with no session yet.
const SIGNED_OUT = "signed-out";

/*
================
SessionPhasePorts

release steps the release watch: whether a check is triggered now, and
whether the server refused this release.
================
*/
export type SessionPhasePorts = {
	phase(): string | undefined;
	refused(): boolean;
	keepAwake( active: boolean ): void;
	retryTransient(): void;
	release( now: number, triggered: boolean, refused: boolean ): void;
};

/*
================
createSessionPhase
================
*/
export function createSessionPhase( ports: SessionPhasePorts ) {
	let releasePhase: string | undefined;

	return {
		/*
		================
		step
		================
		*/
		step( now: number, visibleAgain: boolean, onlineAgain: boolean ) {
			const phase = ports.phase() ?? SIGNED_OUT;
			const phaseTrigger = phase !== releasePhase && RELEASE_CHECK_PHASES.has( phase );
			releasePhase = phase;
			ports.keepAwake( KEEP_AWAKE_PHASES.has( phase ) );
			if ( visibleAgain || onlineAgain ) ports.retryTransient();
			ports.release( now, phaseTrigger || visibleAgain, ports.refused() );
		}
	};
}

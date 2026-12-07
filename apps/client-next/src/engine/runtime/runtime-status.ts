/*
===========================================================================

runtime-status.ts - the runtime's standing errors and its status readout

Four times a second the runtime polls each source's standing error into
the runtime error owner (runtime-errors.ts), which shows and reports a
new one. A presentation data gap skips one cosmetic step and is filed as
a degraded incident, not fatal (presentation-contract.ts), and a stream
that gave up retrying files its terminal asset failure. The same poll
writes the status readout every probe and bench reads (output element).

The Interface source's standing error is an image retry in progress,
whose backoff ladder tops out at 30 s (the image owner's own cap): its
report is held until one failure has stood that long without recovering,
so a retry the owner heals inside its ladder files nothing (#4508).

===========================================================================
*/
import type { FrontendSnapshot } from "@/engine/contracts/frontend";

// The poll's interval.
const STATUS_INTERVAL_MS = 250;
// How long an interface image failure must stand before it is reported.
const INTERFACE_FAILURE_STANDING_MS = 30_000;

type StandingError = string | null | undefined;

/*
================
StatusPorts

The error owner's two lanes; each source's standing error and facts; the
degradations and terminal failures to file; and the readout.
================
*/
export type StatusPorts = {
	update( source: string, error: StandingError ): void;
	updateHeld( source: string, error: StandingError, now: number, standingMs: number ): void;
	charactersError(): StandingError;
	navigationError(): StandingError;
	navigationReconnecting(): boolean;
	navigationPhase(): string;
	worldError(): StandingError;
	worldReconnecting(): boolean;
	audioError(): StandingError;
	interfaceError(): StandingError;
	assetsError(): StandingError;
	degradations(): readonly { readonly code: string; readonly message: string; }[];
	degraded( code: string, message: string ): void;
	terminalFailures(): void;
	rendererPhase(): string;
	tick(): number;
	acknowledged(): number;
	sessionPhase(): string | undefined;
	entities(): number;
	dockReady(): boolean;
	dockPick(): string;
	characterStats(): { readonly actors: number; readonly draws: number; };
	shownCharacters(): number;
	admittedRegion(): number | undefined;
	musicStatus(): string;
	uiStats(): { readonly pending: number; readonly failed: readonly unknown[]; readonly error?: string | null; };
	worldStats(): {
		readonly visibleGroups: number;
		readonly pendingTextures: number;
		readonly pendingGroups: number;
		readonly sceneId?: string | null;
	};
	report( text: string ): void;
};

/*
================
createStatus
================
*/
export function createStatus( ports: StatusPorts ) {
	let lastReport = 0;

	/*
	================
	pollErrors
	================
	*/
	function pollErrors( now: number, frontend: FrontendSnapshot ) {
		ports.update( "Characters", ports.charactersError() );
		for ( const degradation of ports.degradations() ) ports.degraded( degradation.code, degradation.message );
		ports.update( "Navigation", ports.navigationReconnecting() ? null : ports.navigationError() );
		ports.update( "World", ports.worldReconnecting() ? null : ports.worldError() );
		ports.update( "Audio", ports.audioError() );
		ports.updateHeld( "Interface", ports.interfaceError(), now, INTERFACE_FAILURE_STANDING_MS );
		ports.update( "Assets", ports.assetsError() );
		ports.update( "Frontend", frontend.error );
		ports.terminalFailures();
	}

	/*
	================
	readout
	================
	*/
	function readout( frontend: FrontendSnapshot ): string {
		const characters = ports.characterStats(), ui = ports.uiStats(), world = ports.worldStats();
		const worldLine = ports.worldError() ??
			`${world.visibleGroups} visible groups; ${world.pendingTextures} pending textures`;
		return `Replacement runtime: ${ports.rendererPhase()}
Simulation tick: ${ports.tick()}
Input acknowledged: ${ports.acknowledged()}
Session: ${ports.sessionPhase() ?? "signed-out"}; entities: ${ports.entities()}
Frontend: ${frontend.phase}
Frontend error: ${frontend.error ?? "none"}
Frontend loading: ${frontend.loadingStatus ?? "none"}; dock ready: ${ports.dockReady()}
Dock pick: ${ports.dockPick()}
Characters: ${characters.actors} actors (${ports.shownCharacters()} shown), ${characters.draws} draws; ${
			ports.charactersError() ?? "running"
		}
Navigation: ${ports.navigationError() ?? ports.navigationPhase()}; admitted ${ports.admittedRegion() ?? "none"}
Audio: ${ports.audioError() ?? "running"}; music: ${ports.musicStatus()}
UI: ${ui.pending} pending images; ${ui.failed.length} failed images; ${ui.error ?? "running"}
World: ${worldLine}
World admission: ${world.sceneId ?? "none"}; ${world.pendingGroups} pending groups`;
	}

	return {
		/*
		================
		step

		The poll and the readout, every STATUS_INTERVAL_MS.
		================
		*/
		step( now: number, frontend: FrontendSnapshot ) {
			if ( now - lastReport < STATUS_INTERVAL_MS ) return;
			lastReport = now;
			pollErrors( now, frontend );
			ports.report( readout( frontend ) );
		}
	};
}

/*
===========================================================================

replay.ts - the developer replay recorder: Record, Stop, a file

Port-only, custom (Experimental "Replay recorder", #6049; off). With the
row off nothing exists: no control, no listener, and the worker's tap
holds no buffer. With it on, a Record control sits beside the bug
reporter's. Record asks the worker (the session's replay-record), which
asks the server for its replay snapshot; when the snapshot lands the
recording starts, here and in the worker at once. Stop, a cap, or the
connection's end hands the worker's take over, and the file
(replay-file.ts) downloads as <time>-<character>.sroreplay.json.gz for
tools/perf/replay/player.mjs to play, headless or headed.

Every step is event-driven: the worker's replay events arrive through the
simulation host as they land (one a second while recording), so the
recorder runs no timer and takes no frame. Each progress event also
marks the camera, and Stop takes the census of the shown world, which
the player compares at the clip's end.

===========================================================================
*/
import type { ReplayEvent, ReplayTake } from "@/engine/contracts/replay";
import { REPLAY_MAX_MS } from "@/engine/contracts/replay";
import type { SessionCommand } from "@/engine/contracts/session";
import { createRecordControl, type RecordControl, type RecordPhase } from "@/engine/foundation/ui/record-control";
import { type CameraPort, createInputCapture } from "./input-capture";
import { replayFile, replayFileName } from "./replay-file";

const MS_PER_SECOND = 1000;
const MAX_SECONDS = REPLAY_MAX_MS / MS_PER_SECOND;
const VARIANT = "sro-replay-record";
// What the control says in each phase (title and accessible name).
const LABELS: Readonly<Record<RecordPhase, string>> = {
	idle: "Record a replay (developer)",
	starting: "Waiting for the server's replay snapshot (click to cancel)",
	recording: "Stop and save the replay",
	finishing: "Saving the replay"
};
const STATUS: Readonly<Record<RecordPhase, string>> = {
	idle: "",
	starting: "Replay…",
	recording: "",
	finishing: "Saving…"
};
const SAVE_FAILED = "The replay could not be saved";

/*
================
ReplayPorts
================
*/
export interface ReplayPorts {
	session( command: SessionCommand ): void;
	readonly camera: CameraPort;
	entities(): readonly { readonly gid: number; readonly kind: string; }[];
}

/*
================
censusOf

The shown world as [gid, kind], in gid order.
================
*/
function censusOf( ports: ReplayPorts ): [number, string][] {
	return ports.entities().map( entity => [ entity.gid, entity.kind ] as [number, string] ).sort( ( a, b ) =>
		a[0] - b[0]
	);
}

/*
================
createReplayRecorder
================
*/
export function createReplayRecorder( ports: ReplayPorts ) {
	let control: RecordControl | null = null, lifetime: AbortController | null = null;
	let capture: ReturnType<typeof createInputCapture> | null = null, download = "", active = false;

	/*
	================
	mount

	Beside the bug reporter's Record control, inside the FPS chip the
	platform moves beside the minimap (fixed top right without one).
	================
	*/
	function mount() {
		lifetime = new AbortController();
		control = createRecordControl( {
			record: () => press( "starting", { kind: "replay-record" } ),
			stop: () => press( "finishing", { kind: "replay-stop" } ),
			labels: LABELS,
			status: STATUS,
			variant: VARIANT
		}, lifetime.signal );
		const chip = document.getElementById( "fps-chip" );
		if ( chip ) chip.prepend( control.element );
		else document.body.append( control.element );
		control.element.hidden = false;
	}

	/*
	================
	unmount

	A recording in flight is stopped, and still saved: its take arrives
	after the control is gone.
	================
	*/
	function unmount() {
		if ( active ) ports.session( { kind: "replay-stop" } );
		lifetime?.abort();
		control?.element.remove();
		control = null;
		lifetime = null;
	}

	/*
	================
	press
	================
	*/
	function press( phase: RecordPhase, command: SessionCommand ) {
		active = phase === "starting" || active;
		control?.show( phase, 0, MAX_SECONDS );
		ports.session( command );
	}

	/*
	================
	save
	================
	*/
	async function save( take: ReplayTake ) {
		const captured = { ...capture?.stop() ?? { input: [], views: [], cameras: [] }, census: censusOf( ports ) };
		capture = null;
		control?.show( "finishing", 0, MAX_SECONDS );
		try {
			const blob = await replayFile( take, captured );
			if ( download ) URL.revokeObjectURL( download );
			download = URL.createObjectURL( blob );
			const link = document.createElement( "a" );
			link.href = download;
			link.download = replayFileName( take );
			link.click();
			control?.show( "idle", 0, MAX_SECONDS );
		} catch ( error ) {
			console.warn( "[replay]", error );
			control?.message( SAVE_FAILED );
		}
	}

	return {
		/*
		================
		enable

		The Experimental row, live.
		================
		*/
		enable( on: boolean ) {
			if ( on && !control ) mount();
			if ( !on && control ) unmount();
		},
		/*
		================
		receive

		One worker event (simulation host).
		================
		*/
		receive( event: ReplayEvent ) {
			active = event.kind === "started" || event.kind === "progress";
			if ( event.kind === "stopped" ) return void save( event.take );
			if ( event.kind === "failed" ) return control?.message( event.reason );
			capture?.checkpoint();
			if ( event.kind === "progress" ) return control?.show( "recording", event.seconds, MAX_SECONDS );
			capture = control ? createInputCapture( event.at, control.element, ports.camera ) : null;
			control?.show( "recording", 0, MAX_SECONDS );
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			capture?.stop();
			capture = null;
			unmount();
			if ( download ) URL.revokeObjectURL( download );
		}
	};
}

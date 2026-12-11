/*
===========================================================================

runtime-keys.ts - the arrow keys' walk and the free camera's keys

Game_OnKeyDown 0x680A30 / Game_OnKeyUp 0x688290: Up walks the facing, Left
and Right turn it; Down is not a movement key. The keys held now are kept
here (#1574): a press is sent once, a release only for a key whose press
was sent, and losing focus releases them all. The worker owns the walk and
the wire (arrow-keys.ts); the main-thread mover predicts the Up arrow's
start and stop and the turn.

While the interface's free-camera byte (+0x3CE) stands, the arrows fly the
camera instead, and the free-fly arm reads its keys from here
(free-camera.ts, #1787).

===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";
import type { RawInput } from "@/engine/contracts/input";
import { ARROW_TURN_WORDS_PER_MS } from "@/engine/foundation/gameplay/direction-movement";
import type { FreeCameraKeys } from "@/engine/foundation/rendering/free-camera";

type ArrowKey = "up" | "left" | "right";

// The movement keys by code; Down is not one.
const ARROW_KEYS: Readonly<Record<string, ArrowKey>> = {
	ArrowUp: "up",
	ArrowLeft: "left",
	ArrowRight: "right"
};
// The free-fly arm's keys (690146 reads them with CCursorManager_IsKeyDown).
const FREE_CAMERA_CODES: Readonly<Record<Exclude<keyof FreeCameraKeys, "rise" | "sink" | "boost">, string>> = {
	forward: "KeyW",
	back: "KeyS",
	strafeRight: "KeyD",
	strafeLeft: "KeyA",
	turnLeft: "ArrowLeft",
	turnRight: "ArrowRight",
	pitchUp: "ArrowUp",
	pitchDown: "ArrowDown",
	rollPositive: "KeyQ",
	rollNegative: "KeyE"
};
// Port-only, custom (server SRO_PVP_QUEUE; owner, 2026-12-12): a ranked
// duel's spectator flies with W/A/S/D, E up, Ctrl down (Q too: Ctrl+W is
// the browser's close-tab), Shift faster, and looks with the mouse.
const SPECTATOR_RISE_CODES = [ "KeyE" ];
const SPECTATOR_SINK_CODES = [ "ControlLeft", "ControlRight", "KeyQ" ];
const SPECTATOR_BOOST_CODES = [ "ShiftLeft", "ShiftRight" ];
// Every key a spectator flies with: while watching, none of them reaches
// the interface's own shortcuts (owner, 2026-12-12: "disable the original
// ASDE (it pops up some UI stuff)").
const SPECTATOR_FLIGHT_CODES = new Set( [
	FREE_CAMERA_CODES.forward,
	FREE_CAMERA_CODES.back,
	FREE_CAMERA_CODES.strafeLeft,
	FREE_CAMERA_CODES.strafeRight,
	...SPECTATOR_RISE_CODES,
	...SPECTATOR_SINK_CODES,
	...SPECTATOR_BOOST_CODES
] );

/*
================
KeyPorts

arrowKey sends a press or release to the worker and answers its input
sequence. walk and turn hand a sent key to the mover. ready says whether
the local player stands in the world with a pose.
================
*/
export type KeyPorts = {
	arrowKey( key: ArrowKey, down: boolean ): number | undefined;
	drawnLocal(): Pose | undefined;
	walk( seq: number, down: boolean, drawn: Pose, now: number ): void;
	turn( seq: number, rate: number, drawn: Pose, now: number ): void;
	ready(): boolean;
};

/*
================
textFocused

A press typed into a text field is the field's.
================
*/
function textFocused(): boolean {
	const focus = document.activeElement;
	return focus instanceof HTMLInputElement || focus instanceof HTMLTextAreaElement;
}

/*
================
createRuntimeKeys
================
*/
export function createRuntimeKeys( ports: KeyPorts ) {
	const arrowsHeld = new Set<ArrowKey>();
	let freeCameraOn = false;
	let spectatorOn = false;
	const freeCameraHeld = new Set<string>();

	/*
	================
	heldAny
	================
	*/
	function heldAny( codes: readonly string[] ): boolean {
		return codes.some( code => freeCameraHeld.has( code ) );
	}

	/*
	================
	spectatorKeys

	The spectator's flight (see SPECTATOR_RISE_CODES): no turn or roll
	key, the mouse looks.
	================
	*/
	function spectatorKeys(): FreeCameraKeys {
		return {
			forward: freeCameraHeld.has( FREE_CAMERA_CODES.forward ),
			back: freeCameraHeld.has( FREE_CAMERA_CODES.back ),
			strafeRight: freeCameraHeld.has( FREE_CAMERA_CODES.strafeRight ),
			strafeLeft: freeCameraHeld.has( FREE_CAMERA_CODES.strafeLeft ),
			turnLeft: false,
			turnRight: false,
			pitchUp: false,
			pitchDown: false,
			rollPositive: false,
			rollNegative: false,
			rise: heldAny( SPECTATOR_RISE_CODES ),
			sink: heldAny( SPECTATOR_SINK_CODES ),
			boost: heldAny( SPECTATOR_BOOST_CODES )
		};
	}

	/*
	================
	turnRate

	0x86D480: Left turns positive and wins over Right.
	================
	*/
	function turnRate(): number {
		if ( arrowsHeld.has( "left" ) ) return ARROW_TURN_WORDS_PER_MS;
		return arrowsHeld.has( "right" ) ? -ARROW_TURN_WORDS_PER_MS : 0;
	}

	/*
	================
	predict

	A sent key's walk or turn, from the body drawn this frame.
	================
	*/
	function predict( key: ArrowKey, down: boolean, seq: number | undefined ) {
		if ( seq === undefined ) return;
		const drawn = ports.drawnLocal();
		if ( !drawn ) return;
		if ( key === "up" ) ports.walk( seq, down, drawn, performance.now() );
		else ports.turn( seq, turnRate(), drawn, performance.now() );
	}

	/*
	================
	release
	================
	*/
	function release( key: ArrowKey ) {
		arrowsHeld.delete( key );
		predict( key, false, ports.arrowKey( key, false ) );
	}

	/*
	================
	press

	Game_OnKeyDown starts no arrow walk or turn while the free-camera byte
	stands: the arrows fly the camera instead. A walk already held still
	ends on its release.
	================
	*/
	function press( key: ArrowKey ) {
		if ( freeCameraOn || spectatorOn || arrowsHeld.has( key ) || !ports.ready() || textFocused() ) return;
		arrowsHeld.add( key );
		predict( key, true, ports.arrowKey( key, true ) );
	}

	/*
	================
	arrowInput
	================
	*/
	function arrowInput( event: RawInput ) {
		if ( event.kind === "release" ) {
			for ( const key of [ ...arrowsHeld ] ) release( key );
			return;
		}
		if ( event.kind !== "key" ) return;
		const key = ARROW_KEYS[event.code];
		if ( !key ) return;
		if ( event.down ) press( key );
		else if ( arrowsHeld.has( key ) ) release( key );
	}

	/*
	================
	freeCameraInput

	Tracks the held keys by code; a focus release lets every key go.
	================
	*/
	function freeCameraInput( event: RawInput ) {
		if ( event.kind === "release" ) {
			freeCameraHeld.clear();
			return;
		}
		if ( event.kind !== "key" ) return;
		if ( event.down ) freeCameraHeld.add( event.code );
		else freeCameraHeld.delete( event.code );
	}

	return {
		/*
		================
		input

		One browser input: the arrows' walk, then the free camera's keys.
		================
		*/
		input( event: RawInput ) {
			arrowInput( event );
			freeCameraInput( event );
		},
		/*
		================
		setFreeCamera

		The interface's free-camera byte as the console last wrote it.
		================
		*/
		setFreeCamera( on: boolean ) {
			freeCameraOn = on;
		},
		/*
		================
		setSpectator

		Port-only, custom: a ranked duel's spectator flies (spectatorKeys).
		================
		*/
		setSpectator( on: boolean ) {
			spectatorOn = on;
		},
		spectating: () => spectatorOn,
		/*
		================
		spectatorFlies

		Whether a key belongs to the spectator's flight now: the interface
		leaves it alone (runtime-ui-events.ts).
		================
		*/
		spectatorFlies( code: string ): boolean {
			return spectatorOn && SPECTATOR_FLIGHT_CODES.has( code );
		},
		/*
		================
		freeCameraKeys

		The free-fly arm's keys for this frame, or null while a text field has
		focus: native returns before the keys when the chat edit holds focus.
		The arm only runs while the byte stands, so nothing is read otherwise.
		================
		*/
		freeCameraKeys(): FreeCameraKeys | null {
			if ( !freeCameraOn && !spectatorOn || textFocused() ) return null;
			if ( spectatorOn ) return spectatorKeys();
			return {
				forward: freeCameraHeld.has( FREE_CAMERA_CODES.forward ),
				back: freeCameraHeld.has( FREE_CAMERA_CODES.back ),
				strafeRight: freeCameraHeld.has( FREE_CAMERA_CODES.strafeRight ),
				strafeLeft: freeCameraHeld.has( FREE_CAMERA_CODES.strafeLeft ),
				turnLeft: freeCameraHeld.has( FREE_CAMERA_CODES.turnLeft ),
				turnRight: freeCameraHeld.has( FREE_CAMERA_CODES.turnRight ),
				pitchUp: freeCameraHeld.has( FREE_CAMERA_CODES.pitchUp ),
				pitchDown: freeCameraHeld.has( FREE_CAMERA_CODES.pitchDown ),
				rollPositive: freeCameraHeld.has( FREE_CAMERA_CODES.rollPositive ),
				rollNegative: freeCameraHeld.has( FREE_CAMERA_CODES.rollNegative )
			};
		}
	};
}

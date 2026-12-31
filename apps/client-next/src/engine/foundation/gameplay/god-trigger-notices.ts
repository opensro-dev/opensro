/*
===========================================================================

god-trigger-notices.ts - the Forgotten World trigger notices and gate state

The v1.188 trigger actions send two frames (forgotten-world-triggers-v1188.md
claims 5 and 6):

	0x300C {u16 0x0C1C, u8 window, string UIIT key}
	    window 1 is the notify window (the centre notice); window 2 is a
	    system line in the chat log.
	0x300C {u16 0x0C1A, u8 minutes}
	    the layer-close alert: the minutes left before an instanced
	    layer ends and its residents return (#5284). The native line's
	    key has no row in the v1.150 copy this client ships, so the
	    line is the port's own copy (runtime/ui) under a UIIT_PORT_ key.
	0x351E {u32 gid, u8 kind, u8 flag}
	    kind 0x10 is an OBJECT event zone; flag 1 opens it and 0 closes it.

The browser client is the only client this server ships to, so it decodes
the later envelope directly instead of folding it onto v1.150's 0x3058.

===========================================================================
*/
import type { SystemNotice } from "./system-notices";
import { GOD_TRIGGER_NOTICE_OPCODE, EVENT_ZONE_STATE_OPCODE } from "@/engine/contracts/opcodes";
import { viewOf } from "@/engine/foundation/binary/byte-view";

const GOD_TRIGGER_SUBCODE = 0x0c1c;
const INSTANCE_CLOSE_SUBCODE = 0x0c1a;
// The port's own copy key for the layer-close alert (#5284): the native
// key (UIIT_MSG_INSTANCEDUNGEON_ALERT_MSG_01) has no row in the shipped
// v1.150 copy.
const INSTANCE_CLOSE_KEY = "UIIT_PORT_INSTANCE_CLOSE_ALERT";
const WINDOW_NOTIFY = 1;
const WINDOW_SYSTEM = 2;
const EVENT_ZONE_KIND_OBJECT = 0x10;
const ZONE_ENABLED = 1;
export const GOD_GATE_OPEN = 2;

/*
================
gateZoneChange

The renderer reads the zone flag and world picking reads the state word.
Apply one change to both, preserving the unrelated structure bits.
================
*/
export function gateZoneChange( state: number = 0, flag: number ) {
	const zoneEnabled = flag === ZONE_ENABLED;
	return { zoneEnabled, structureState: zoneEnabled ? state | GOD_GATE_OPEN : state & ~GOD_GATE_OPEN };
}

/*
================
eventZoneState

One 0x351E payload, or null for another kind. The caller still owns the
object lookup: a zone gid this client never received does nothing.
================
*/
export interface EventZoneState {
	readonly gid: number;
	readonly kind: number;
	readonly flag: number;
}

export function eventZoneState( payload: Uint8Array ): EventZoneState | null {
	if ( payload.length < 5 ) throw Error( "Truncated event zone state" );
	const view = viewOf( payload ), kind = payload[4]!;
	if ( kind !== EVENT_ZONE_KIND_OBJECT ) return null;
	if ( payload.length !== 6 ) throw Error( "Invalid event zone state" );
	return { gid: view.getUint32( 0, true ), kind, flag: payload[5]! };
}

/*
================
godTriggerNotice

One 0x300C 0x0C1C notice. Window 1 prints on the centre banner, window 2
as a system chat line; any other window shows nothing. A key the copy table
lacks renders empty and prints nothing.
================
*/
export function godTriggerNotice( opcode: number, payload: Uint8Array ): SystemNotice | null {
	if ( opcode !== GOD_TRIGGER_NOTICE_OPCODE ) return null;
	if ( payload.length < 2 ) return null;
	const subcode = viewOf( payload ).getUint16( 0, true );
	if ( subcode === INSTANCE_CLOSE_SUBCODE ) return instanceCloseNotice( payload );
	// Another 0x300C sub-code is a notice family this port does not decode.
	// Only the trigger's own sub-code is ours to judge.
	if ( subcode !== GOD_TRIGGER_SUBCODE ) return null;
	if ( payload.length < 5 ) throw Error( "Truncated trigger notice" );
	const view = viewOf( payload );
	const window = payload[2]!, length = view.getUint16( 3, true );
	if ( payload.length !== 5 + length ) throw Error( "Invalid trigger notice length" );
	const key = new TextDecoder( "utf-8", { fatal: true } ).decode( payload.subarray( 5 ) );
	if ( window === WINDOW_NOTIFY ) return { key, value: 0, nativeType: 0, banner: true, bannerOnly: true };
	if ( window === WINDOW_SYSTEM ) return { key, value: 0, nativeType: 5 };
	return null;
}

/*
================
instanceCloseNotice

One 0x300C 0x0C1A layer-close alert: the minutes left before the layer
ends, on the centre banner, as the Roc countdowns show theirs (#5284).
================
*/
function instanceCloseNotice( payload: Uint8Array ): SystemNotice {
	if ( payload.length !== 3 ) throw Error( "Invalid instance close alert" );
	return { key: INSTANCE_CLOSE_KEY, value: payload[2]!, nativeType: 0, banner: true };
}

export { EVENT_ZONE_STATE_OPCODE };

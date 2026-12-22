/*
===========================================================================

server-mission.ts - the Server Mission Engine's state the sync frame sets

Port-only, custom (server SRO_SERVER_MISSIONS). The server sends 0x3FE3
(wire/server_mission.go) with a UTF-8 JSON body whose "kind" says:

  state     the whole view (game/servermission view.go): at every login
            and at once after a phase change;
  progress  the active mission's count alone, at most once a second.

The state arrives at login only, so a teleport's continued bootstrap
keeps it, as it keeps the Christmas gauge (gameplay.ts). Its presence is
the shard's word that the engine runs (owner F46): a shard with the
switch off sends nothing, and the UI shows nothing.

Ordering: the worker keeps the highest (generation, revision) it has
applied and drops an older or equal frame, so a late count can never
overwrite a newer phase or mission. A count for another mission
instance than the held one is dropped too.

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import type {
	ServerMissionBadgeTone,
	ServerMissionZoneMarker,
	ServerMissionZoneTone,
	ServerMissionBuff,
	ServerMissionCycle,
	ServerMissionDetail,
	ServerMissionDetailTone,
	ServerMissionEvent,
	ServerMissionEventStatus,
	ServerMissionState,
	ServerMissionStatus,
	ServerMissionZone
} from "@/engine/contracts/server-mission";

import { REGION_SIZE } from "@/engine/foundation/world/world-space";
import { planeKindOf } from "@/engine/foundation/world/plane";

export const OP_SERVER_MISSION = 0x3fe3;
// A region id is a u16 on the wire.
const REGION_ID_MAX = 0xffff;

// A body past this is refused before it is parsed (the server cuts its
// text to 64 + 512 bytes and keeps at most 8 ended events).
const SYNC_BYTES_MAX = 32 * 1024;
// The server's text budgets (view.go viewNameBytesMax,
// viewDescriptionBytesMax), as UTF-16 code units at most.
const NAME_CHARS_MAX = 64;
const DESCRIPTION_CHARS_MAX = 512;
// How many event instances a state may carry: the live ones plus the
// kept ended ones (engine.go keptTerminalEvents 8), with room to spare.
const EVENTS_MAX = 64;
// An event's detail rows and their text (handler.go DetailRowsMax,
// view.go viewDetailBytesMax).
const DETAILS_MAX = 16;
const DETAIL_CHARS_MAX = 64;
// The server's MapZonesMax and its zone radius bound (servermission
// view.go); a zone's region and point are checked against world-space.ts.
const ZONES_MAX = 16;
const ZONE_RADIUS_MAX = 20000;
// A zone's hunting-ground codename (server viewGuideBytesMax).
const GUIDE_CHARS_MAX = 64;
// A zone's markers (server MarkerUnique): the closed set.
const ZONE_MARKERS: readonly ServerMissionZoneMarker[] = [ "", "unique", "treasure" ];
const DETAIL_TONES: readonly ServerMissionDetailTone[] = [ "", "good", "bad", "muted" ];
const BADGE_TONES: readonly ServerMissionBadgeTone[] = [ ...DETAIL_TONES, "info" ];
// A zone's tones: the badge tones and the zone-only "gold".
const ZONE_TONES: readonly ServerMissionZoneTone[] = [ ...BADGE_TONES, "gold" ];
// A counter's unit, a folded event's summary and a row's badge (view.go
// viewUnitBytesMax, viewSummaryBytesMax, viewBadgeBytesMax); a row's
// zone link is 1..ZONES_MAX, 0 for none.
const UNIT_CHARS_MAX = 16;
const SUMMARY_CHARS_MAX = 64;
const BADGE_CHARS_MAX = 8;
// An event buff's bounds (view.go viewBuffKeyBytesMax,
// viewBuffIconBytesMax, viewBuffTextBytesMax; the title is a name), and
// the icon's shape: a lower-case image path below the published image
// root, never climbing out of it.
const BUFF_KEY_CHARS_MAX = 32;
const BUFF_ICON_CHARS_MAX = 128;
const BUFF_TEXT_CHARS_MAX = 256;
const BUFF_ICON_PATTERN = /^[a-z0-9_-]+(\/[a-z0-9_-]+)*\.ddj$/;
const KIND_STATE = "state", KIND_PROGRESS = "progress";
const MISSION_STATUSES: readonly ServerMissionStatus[] = [ "active", "succeeded", "failed", "replaced" ];
const EVENT_STATUSES: readonly ServerMissionEventStatus[] = [ "scheduled", "running", "finished", "cancelled" ];

type Row = Readonly<Record<string, unknown>>;

/*
================
count

A whole number in [0, 2^53): instants, counts, ids.
================
*/
function count( value: unknown ): value is number {
	return typeof value === "number" && Number.isSafeInteger( value ) && value >= 0;
}

/*
================
text
================
*/
function text( value: unknown, max: number ): value is string {
	return typeof value === "string" && value.length <= max;
}

/*
================
optionalText

An optional text field: "" when absent, else bounded; null when bad.
================
*/
function optionalText( value: unknown, max: number ): string | null {
	if ( value === undefined ) return "";
	return text( value, max ) ? value : null;
}

/*
================
row
================
*/
function row( value: unknown ): value is Row {
	return !!value && typeof value === "object" && !Array.isArray( value );
}

/*
================
cycleOf

A mission cycle, or null when absent; throws on a malformed one.
================
*/
function cycleOf( value: unknown ): ServerMissionCycle | null {
	if ( value === undefined || value === null ) return null;
	if (
		!row( value ) || !count( value.instance ) || !text( value.name, NAME_CHARS_MAX ) ||
		!text( value.description, DESCRIPTION_CHARS_MAX ) ||
		!MISSION_STATUSES.includes( value.status as ServerMissionStatus ) || !count( value.progress ) ||
		!count( value.target ) || !count( value.startedAtMs ) || !count( value.expiresAtMs ) ||
		!count( value.endedAtMs ) || !count( value.cooldownUntilMs )
	) throw new Error( "Invalid Server Mission cycle" );
	const unit = optionalText( value.unit, UNIT_CHARS_MAX );
	if ( unit === null ) throw new Error( "Invalid Server Mission cycle" );
	return { ...value, unit } as unknown as ServerMissionCycle;
}

/*
================
detailOf

One detail row, its badge and zone link defaulted when absent (a server
that predates them sends none). Throws on a malformed one.
================
*/
function detailOf( detail: unknown ): ServerMissionDetail {
	if (
		!row( detail ) || !text( detail.label, DETAIL_CHARS_MAX ) || !text( detail.value, DETAIL_CHARS_MAX ) ||
		!DETAIL_TONES.includes( detail.tone as ServerMissionDetailTone ) || !count( detail.untilMs )
	) throw new Error( "Invalid Server Mission detail" );
	const badge = optionalText( detail.badge, BADGE_CHARS_MAX );
	const badgeTone = detail.badgeTone ?? "";
	const zone = detail.zone ?? 0;
	if (
		badge === null || !BADGE_TONES.includes( badgeTone as ServerMissionBadgeTone ) || !count( zone ) ||
		zone > ZONES_MAX
	) throw new Error( "Invalid Server Mission detail" );
	return { ...detail, badge, badgeTone, zone } as unknown as ServerMissionDetail;
}

/*
================
detailsOf

An event's detail rows; none when absent (the server omits an empty
list). Throws on a malformed one.
================
*/
function detailsOf( value: unknown ): readonly ServerMissionDetail[] {
	if ( value === undefined ) return [];
	if ( !Array.isArray( value ) || value.length > DETAILS_MAX ) throw new Error( "Invalid Server Mission details" );
	return value.map( detailOf );
}

/*
================
zonesOf

An event's map zones; none when absent (the server omits an empty list,
and a server that predates them never sends one). Throws on a malformed
one.
================
*/
function zonesOf( value: unknown ): readonly ServerMissionZone[] {
	if ( value === undefined ) return [];
	if ( !Array.isArray( value ) || value.length > ZONES_MAX ) throw new Error( "Invalid Server Mission zones" );
	return (value as unknown[]).map( zoneOf );
}

/*
================
zoneOf

One map zone, its hunting ground "" when the server names none. Throws
on a malformed one.
================
*/
function zoneOf( zone: unknown ): ServerMissionZone {
	if (
		!row( zone ) || !count( zone.regionId ) || zone.regionId > REGION_ID_MAX ||
		planeKindOf( zone.regionId ) !== "outdoor" ||
		!count( zone.x ) || zone.x > REGION_SIZE || !count( zone.z ) || zone.z > REGION_SIZE ||
		!count( zone.radius ) ||
		zone.radius === 0 || zone.radius > ZONE_RADIUS_MAX
	) throw new Error( "Invalid Server Mission zone" );
	const guide = optionalText( zone.guide, GUIDE_CHARS_MAX );
	const tone = zone.tone ?? "", marker = zone.marker ?? "";
	if ( guide === null || typeof tone !== "string" || typeof marker !== "string" ) {
		throw new Error( "Invalid Server Mission zone" );
	}
	// An unknown colour or marker (a later server's) is cosmetic: the zone
	// is drawn plain rather than the session ended on it.
	return {
		regionId: zone.regionId,
		x: zone.x,
		z: zone.z,
		radius: zone.radius,
		guide,
		tone: ZONE_TONES.includes( tone as ServerMissionZoneTone ) ? tone as ServerMissionZoneTone : "",
		marker: ZONE_MARKERS.includes( marker as ServerMissionZoneMarker ) ? marker as ServerMissionZoneMarker : ""
	};
}

/*
================
buffOf

An event's buff, or undefined when absent. Throws on a malformed one.
================
*/
function buffOf( value: unknown ): ServerMissionBuff | undefined {
	if ( value === undefined ) return undefined;
	if (
		!row( value ) || !text( value.key, BUFF_KEY_CHARS_MAX ) || value.key === "" ||
		!text( value.icon, BUFF_ICON_CHARS_MAX ) || !BUFF_ICON_PATTERN.test( value.icon ) ||
		!text( value.title, NAME_CHARS_MAX ) || !text( value.text, BUFF_TEXT_CHARS_MAX ) || !count( value.level ) ||
		!count( value.untilMs )
	) throw new Error( "Invalid Server Mission buff" );
	return value as unknown as ServerMissionBuff;
}

/*
================
eventOf
================
*/
function eventOf( value: unknown ): ServerMissionEvent {
	if (
		!row( value ) || !count( value.instance ) || !count( value.mission ) || !text( value.name, NAME_CHARS_MAX ) ||
		!text( value.description, DESCRIPTION_CHARS_MAX ) ||
		!EVENT_STATUSES.includes( value.status as ServerMissionEventStatus ) || !count( value.scheduledAtMs ) ||
		!count( value.startAtMs ) || !count( value.startedAtMs ) || !count( value.endedAtMs ) ||
		!count( value.done ) || !count( value.total ) || !count( value.endsAtMs )
	) throw new Error( "Invalid Server Mission event" );
	const buff = buffOf( value.buff );
	const unit = optionalText( value.unit, UNIT_CHARS_MAX ), summary = optionalText( value.summary, SUMMARY_CHARS_MAX );
	if ( unit === null || summary === null ) throw new Error( "Invalid Server Mission event" );
	return {
		...value,
		unit,
		summary,
		details: detailsOf( value.details ),
		zones: zonesOf( value.zones ),
		...(buff ? { buff } : {})
	} as unknown as ServerMissionEvent;
}

/*
================
ServerMissionSync

One decoded frame: a whole state, or a mission instance's count.
================
*/
export type ServerMissionSync =
	| { readonly kind: "state"; readonly state: ServerMissionState; }
	| {
		readonly kind: "progress";
		readonly generation: number;
		readonly revision: number;
		readonly serverNowMs: number;
		readonly instance: number;
		readonly progress: number;
	};

/*
================
decodeServerMission

Throws on a body that is not a well-formed sync.
================
*/
export function decodeServerMission( payload: Uint8Array ): ServerMissionSync {
	if ( payload.length > SYNC_BYTES_MAX ) throw new Error( "Server Mission sync exceeds limit" );
	const body: unknown = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( payload ) );
	if ( !row( body ) || !count( body.generation ) || !count( body.revision ) || !count( body.serverNowMs ) ) {
		throw new Error( "Invalid Server Mission sync" );
	}
	if ( body.kind === KIND_PROGRESS ) {
		if ( !count( body.instance ) || !count( body.progress ) ) throw new Error( "Invalid Server Mission progress" );
		return {
			kind: "progress",
			generation: body.generation,
			revision: body.revision,
			serverNowMs: body.serverNowMs,
			instance: body.instance,
			progress: body.progress
		};
	}
	if ( body.kind !== KIND_STATE || !Array.isArray( body.events ) || body.events.length > EVENTS_MAX ) {
		throw new Error( "Invalid Server Mission state" );
	}
	return {
		kind: "state",
		state: {
			generation: body.generation,
			revision: body.revision,
			serverNowMs: body.serverNowMs,
			mission: cycleOf( body.mission ),
			previous: cycleOf( body.previous ),
			events: body.events.map( eventOf )
		}
	};
}

/*
================
newer

Whether (generation, revision) comes after the held state's.
================
*/
function newer( held: ServerMissionState, generation: number, revision: number ): boolean {
	return generation > held.generation || generation === held.generation && revision > held.revision;
}

/*
================
applyServerMission

The state after one sync: a newer whole state replaces it; a newer
count moves the held active mission of the same instance; anything else
leaves it as it was.
================
*/
export function applyServerMission(
	held: ServerMissionState | null,
	sync: ServerMissionSync
): ServerMissionState | null {
	if ( sync.kind === "state" ) {
		return !held || newer( held, sync.state.generation, sync.state.revision ) ? sync.state : held;
	}
	const mission = held?.mission;
	if (
		!held || !mission || mission.instance !== sync.instance || mission.status !== "active" ||
		!newer( held, sync.generation, sync.revision )
	) return held;
	return {
		...held,
		revision: sync.revision,
		serverNowMs: sync.serverNowMs,
		mission: { ...mission, progress: sync.progress }
	};
}

/*
================
createServerMission
================
*/
export function createServerMission() {
	let state: ServerMissionState | null = null;
	return {
		/*
		================
		receive

		Consumes a sync frame; false for any other opcode. A malformed body
		is a protocol error and leaves the state as it was. A frame that
		moves the state stamps it with now, the frame clock the buff board
		reads (as Most Wanted's receipt).
		================
		*/
		receive( frame: WireFrame, now: number ): boolean {
			if ( frame.opcode !== OP_SERVER_MISSION ) return false;
			const next = applyServerMission( state, decodeServerMission( frame.payload ) );
			if ( next !== state && next ) state = { ...next, receivedAtMs: now };
			return true;
		},
		state: () => state,
		/*
		================
		clear
		================
		*/
		clear() {
			state = null;
		}
	};
}

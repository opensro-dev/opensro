/*
===========================================================================

experimental-storage.ts - where the Experimental preferences are kept

The saved preferences under the current key, or a record found only under
an older key, migrated: the rows whose default flipped since that key are
read without their stored value, so the new default reaches every saved
profile. The platform owns saving them; an owner that must act before
the platform starts (the asset worker's texture variant) reads them here.

===========================================================================
*/
import { type ExperimentalOptions, experimentalOptions } from "./experimental-options";

// Where the preferences are kept (the platform saves them). The key's
// version bumped with the WebTransport default flip (#1451 step 3): a
// record saved under the previous key carries the old explicit default
// for that row, so it migrates on read without its webTransport value
// and the new default reaches every saved profile. It bumped again with
// the SRO Macro default flip (owner, 2026-11-21): a record saved under
// the :2 key migrates without its sroMacro value, and one under the
// oldest (:1) key without its webTransport and sroMacro values. It
// bumped again with the Attendance Calendar default flip (owner,
// 2026-12-05, #3255): every older key also drops its attendanceCalendar
// value. It bumped again with the Features menu (owner, 2026-12-06,
// #5856): every older key also drops the six rows that list its windows,
// so they come up on for every saved profile. A choice stored under the
// current key is kept as written.
export const EXPERIMENTAL_STORAGE_KEY = "sro:v1150:experimental-options:5";
export const FOURTH_EXPERIMENTAL_STORAGE_KEY = "sro:v1150:experimental-options:4";
// The rows the Features menu's windows list from (#5856).
const FEATURES_MENU_ROWS = [
	"eventCalendar",
	"uniqueStatus",
	"uniqueHistory",
	"dynamicRanking",
	"jobHonor",
	"mainMenu"
] as const;
export const PREVIOUS_EXPERIMENTAL_STORAGE_KEY = "sro:v1150:experimental-options:3";
export const SECOND_EXPERIMENTAL_STORAGE_KEY = "sro:v1150:experimental-options:2";
export const FIRST_EXPERIMENTAL_STORAGE_KEY = "sro:v1150:experimental-options:1";
// The rows each older key drops on read: every later flip's rows too.
const ATTENDANCE_ROWS = [
	"attendanceCalendar",
	"eventCalendar",
	"uniqueStatus",
	"uniqueHistory",
	"dynamicRanking",
	"jobHonor",
	"mainMenu"
] as const;
const SRO_MACRO_ROWS = [
	"sroMacro",
	"attendanceCalendar",
	"eventCalendar",
	"uniqueStatus",
	"uniqueHistory",
	"dynamicRanking",
	"jobHonor",
	"mainMenu"
] as const;
const WEB_TRANSPORT_ROWS = [
	"webTransport",
	"sroMacro",
	"attendanceCalendar",
	"eventCalendar",
	"uniqueStatus",
	"uniqueHistory",
	"dynamicRanking",
	"jobHonor",
	"mainMenu"
] as const;

/*
================
migratedExperimentalOptions

A record saved under an older key, read with the flipped rows' stored
values dropped (see the keys above), or undefined when that key holds
nothing. A stored value that is not a JSON object loads as itself, so
every row falls back to its rule for an invalid record.
================
*/
function migratedExperimentalOptions(
	storage: Pick<Storage, "getItem"> | undefined,
	key: string,
	flippedRows: readonly string[]
): { readonly options: ExperimentalOptions; readonly raw: unknown; } | undefined {
	const stored = storage?.getItem( key ) ?? null;
	if ( stored === null ) {
		return undefined;
	}
	const parsed: unknown = JSON.parse( stored );
	if ( typeof parsed !== "object" || parsed === null || Array.isArray( parsed ) ) {
		return { options: experimentalOptions( parsed ), raw: parsed };
	}
	const raw: Record<string, unknown> = { ...(parsed as Record<string, unknown>) };
	for ( const row of flippedRows ) {
		delete raw[row];
	}
	return { options: experimentalOptions( raw ), raw };
}

/*
================
storedExperimentalOptions

The saved preferences from storage, or the defaults when there are none or
they cannot be read. A record found only under an older key migrates
without the flipped rows' values (see the keys above); the platform's next
save writes the current key and retires the old ones. The platform owns
saving them; an owner that must act before the platform starts (the asset
worker's texture variant) reads them here. Throws only for a stored value
that is not JSON, which the platform reports.
================
*/
export function storedExperimentalOptions( storage: Pick<Storage, "getItem"> | undefined ): {
	readonly options: ExperimentalOptions;
	readonly raw: unknown;
} {
	const stored = storage?.getItem( EXPERIMENTAL_STORAGE_KEY ) ?? null;
	if ( stored !== null ) {
		const raw: unknown = JSON.parse( stored );
		return { options: experimentalOptions( raw ), raw };
	}
	const fourth = migratedExperimentalOptions( storage, FOURTH_EXPERIMENTAL_STORAGE_KEY, FEATURES_MENU_ROWS );
	if ( fourth !== undefined ) {
		return fourth;
	}
	const previous = migratedExperimentalOptions( storage, PREVIOUS_EXPERIMENTAL_STORAGE_KEY, ATTENDANCE_ROWS );
	if ( previous !== undefined ) {
		return previous;
	}
	const second = migratedExperimentalOptions( storage, SECOND_EXPERIMENTAL_STORAGE_KEY, SRO_MACRO_ROWS );
	if ( second !== undefined ) {
		return second;
	}
	const first = migratedExperimentalOptions( storage, FIRST_EXPERIMENTAL_STORAGE_KEY, WEB_TRANSPORT_ROWS );
	if ( first !== undefined ) {
		return first;
	}
	return { options: experimentalOptions(), raw: null };
}

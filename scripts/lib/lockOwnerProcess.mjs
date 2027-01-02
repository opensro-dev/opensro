/*
===========================================================================

lockOwnerProcess.mjs - whether the process a lock record names still runs

A record names its owner by process id, and Windows hands the id of an ended
process to a new one within minutes. A killed release build left its writer
record behind, the build started after it got the same id, and it waited for
itself until someone looked (2027-01-02). So a live id alone does not prove a
live owner: a process that started after the record was written is another
one. Only Windows is asked, and only for a record whose heartbeat stopped,
because the answer costs a PowerShell start. rebuild_lock.py has the same rule.

===========================================================================
*/

import { spawnSync } from "node:child_process";

// An owner writes its heartbeat every ten seconds; one this quiet is asked
// for its start time.
export const QUIET_HEARTBEAT_MS = 60000;
// The system's start time and the record's clock differ by less than this.
const START_TIME_SLACK_MS = 2000;
const START_TIME_TIMEOUT_MS = 10000;

/*
================
ownerProcessGone

Whether the process that wrote this record has ended, even when another one
runs under its id now. heartbeatAgeMs is the age of the record's heartbeat.
================
*/
export function ownerProcessGone( record, heartbeatAgeMs ) {
	const pid = Number( record.pid );
	if ( !Number.isInteger( pid ) || pid <= 0 ) return false;
	if ( !isProcessAlive( pid ) ) return true;
	if ( heartbeatAgeMs < QUIET_HEARTBEAT_MS ) return false;
	const startedMs = processStartedMs( pid ), recordedMs = Date.parse( record.startedAt ?? "" );
	return startedMs !== null && Number.isFinite( recordedMs ) && startedMs > recordedMs + START_TIME_SLACK_MS;
}

/*
================
isProcessAlive
================
*/
function isProcessAlive( pid ) {
	if ( pid === process.pid ) return true;
	try {
		process.kill( pid, 0 );
		return true;
	} catch ( error ) {
		return error?.code === "EPERM";
	}
}

/*
================
processStartedMs

When the process started, in Unix milliseconds, or null when the system does
not say.
================
*/
export function processStartedMs( pid, platform = process.platform ) {
	if ( platform !== "win32" ) return null;
	const query = `([DateTimeOffset](Get-Process -Id ${pid}).StartTime).ToUnixTimeMilliseconds()`;
	const answer = spawnSync( "powershell.exe", [ "-NoProfile", "-NonInteractive", "-Command", query ], {
		encoding: "utf8",
		timeout: START_TIME_TIMEOUT_MS,
		windowsHide: true
	} );
	const startedMs = Number.parseInt( answer.stdout ?? "", 10 );
	return answer.status === 0 && Number.isFinite( startedMs ) ? startedMs : null;
}

/*
===========================================================================

heardSettings.mjs - where a build setting read is heard

A setting read (buildSettings.mjs) keys what read it: the action or lane
whose read scope is open (reads.mjs, as "setting:<read>", digested by
its answer in readDigests.mjs), and, in a child process of a hearing
step, the step itself through the sink file its parent named in
HEARD_ENV (build_env.py hears the same way, and reads the sink back).

A Python child this process starts reports its reads back the same way:
childHearing gives it a sink and notes the child's reads here when it
ends. Kept apart from buildSettings.mjs, which spawns the resolver
through pythonRun.mjs, so the read scope can hear without importing it.

===========================================================================
*/
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { noteSettingRead } from "../build/graph/reads.mjs";

// The file a hearing parent's children append their reads to, and one
// line of it: "<kind> <name>" TAB "<reader>" (build_env.HEARD_ENV,
// HEARD_SEPARATOR).
export const HEARD_ENV = "SRO_SETTINGS_HEARD";
const HEARD_SEPARATOR = "\t";
const HEARD_FILE = "heard.txt";
const SINK_PREFIX = "sro-heard-";
// Who a sink line names as the reader of a Node child's read.
const NODE_READER = "node";

/*
================
hearSetting

One read ("flag NAME", "deployed NAME") noted in the reading scope, and
in the sink of a hearing parent when this process is its child.
================
*/
export function hearSetting( read ) {
	noteSettingRead( read );
	const sink = process.env[HEARD_ENV];
	if ( sink ) appendFileSync( sink, `${read}${HEARD_SEPARATOR}${NODE_READER}\n` );
}

/*
================
childHearing

A sink for one child process: env names it (merge it into the child's
environment), and collect(), once the child ended, hears each read the
child made here, then removes the sink.
================
*/
export function childHearing() {
	const folder = mkdtempSync( path.join( os.tmpdir(), SINK_PREFIX ) );
	const sink = path.join( folder, HEARD_FILE );
	return {
		env: { [HEARD_ENV]: sink },
		collect() {
			const reads = sinkReads( sink );
			rmSync( folder, { recursive: true, force: true } );
			for ( const read of reads ) hearSetting( read );
		}
	};
}

/*
================
sinkReads

The reads a sink holds, in the order they were made; none for a sink
the child never wrote.
================
*/
function sinkReads( sink ) {
	let text = "";
	try {
		text = readFileSync( sink, "utf8" );
	} catch ( error ) {
		if ( error.code !== "ENOENT" ) throw error;
	}
	return text.split( "\n" ).filter( line => line.includes( HEARD_SEPARATOR ) ).map( line =>
		line.split( HEARD_SEPARATOR )[0]
	);
}

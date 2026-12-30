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
ends. hearBuild does it for a whole build: every child it starts inherits
one sink, and the build's record keys the settings it heard (#5659). Kept apart from buildSettings.mjs, which spawns the resolver
through pythonRun.mjs, so the read scope can hear without importing it.

===========================================================================
*/
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import {
	closeHearingSink,
	HEARD_ENV,
	hearSettings,
	noteSettingRead,
	openHearingSink,
	untracked
} from "../build/graph/reads.mjs";
import { appendScratchLine, runScratchFolder } from "./runTemp.mjs";

// One line of the file a hearing parent's children append their reads to
// (reads.mjs HEARD_ENV): "<kind> <name>" TAB "<reader>" (build_env.py
// HEARD_SEPARATOR).
export { HEARD_ENV };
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
	if ( sink ) appendScratchLine( sink, `${read}${HEARD_SEPARATOR}${NODE_READER}` );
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
	const folder = runScratchFolder( SINK_PREFIX );
	const sink = path.join( folder, HEARD_FILE );
	openHearingSink( sink );
	return {
		env: { [HEARD_ENV]: sink },
		collect() {
			closeHearingSink( sink );
			const reads = sinkReads( sink );
			// Untracked, as sinkReads is: Node 22 lists a folder through the hooked
			// fs functions to remove it, which counts as reading it.
			untracked( () => rmSync( folder, { recursive: true, force: true } ) );
			for ( const read of reads ) hearSetting( read );
		}
	};
}

/*
================
hearBuild

Runs step() as one build whose every setting read is heard, and returns
{ result, settings, unheard } (reads.mjs hearSettings): this process's
reads, and its children's through one sink every child inherits (the
sink stands in this process's environment while the step runs). The
sink of an enclosing hearing parent is restored after, and hears the
child's reads in turn.
================
*/
export async function hearBuild( step ) {
	const hearing = childHearing();
	const outer = process.env[HEARD_ENV];
	process.env[HEARD_ENV] = hearing.env[HEARD_ENV];
	try {
		return await hearSettings( async () => {
			try {
				return await step();
			} finally {
				restoreSink( outer );
				hearing.collect();
			}
		} );
	} finally {
		restoreSink( outer );
	}
}

/*
================
restoreSink
================
*/
function restoreSink( outer ) {
	if ( outer === undefined ) delete process.env[HEARD_ENV];
	else process.env[HEARD_ENV] = outer;
}

/*
================
isHearingSink

Whether a file is a hearing sink (childHearing's sro-heard-XXXXXX
folder and heard.txt): a record written before sinkReads read untracked
may list one as a read, and it never was an input.
================
*/
export function isHearingSink( file ) {
	return path.basename( file ) === HEARD_FILE && path.basename( path.dirname( file ) ).startsWith( SINK_PREFIX );
}

/*
================
sinkReads

The reads a sink holds, in the order they were made; none for a sink
the child never wrote. Read outside every read scope: the sink is this
run's bookkeeping, not an input, and recorded as a read its absolute
path keyed the outdoor stores, which the key refusal (#5569) stopped
the release build on (#5958).
================
*/
function sinkReads( sink ) {
	let text = "";
	try {
		text = untracked( () => readFileSync( sink, "utf8" ) );
	} catch ( error ) {
		if ( error.code !== "ENOENT" ) throw error;
	}
	return text.split( "\n" ).filter( line => line.includes( HEARD_SEPARATOR ) ).map( line =>
		line.split( HEARD_SEPARATOR )[0]
	);
}

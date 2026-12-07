/*
===========================================================================

memoryBudget.mjs - the memory a check may plan against, and weighted admission

A capped machine (a cgroup limit under the host's RAM) kills whatever
a scheduler over-admits, and a killed gate reads as a failure that
moves from run to run (#4998). The schedulers that fan work out
therefore plan against one budget: the cgroup limit when one is set,
else the machine's memory, with SRO_CHECK_MEMORY_MB as the explicit
override. Known-heavy work carries a weight in MB; scheduleWeighted
admits work only while the running weights fit the budget (a single
item heavier than the budget still runs, alone), so the same set of
gates gives the same verdict capped as uncapped.

buildParallelism.mjs owns the asset build's own version of this
question (jobs that fit the free memory); this module owns the check
side, where the budget is a cap to respect, not a share to spend.

===========================================================================
*/
import { readFileSync } from "node:fs";
import { totalmem } from "node:os";

const BYTES_PER_MB = 1024 * 1024;
const CGROUP_V2_LIMIT = "/sys/fs/cgroup/memory.max";
const CGROUP_V1_LIMIT = "/sys/fs/cgroup/memory/memory.limit_in_bytes";
// The v1 limit when nothing caps the group: the kernel's rounded
// LONG_MAX, far above any machine's memory.
const CGROUP_UNLIMITED_BYTES = 1n << 62n;

/*
================
cgroupMemoryLimitMB

The cgroup memory cap in MB, or null when no cap is set (or the
platform has no cgroups). readText is injectable for tests.
================
*/
export function cgroupMemoryLimitMB( readText = path => readFileSync( path, "utf8" ) ) {
	for ( const path of [ CGROUP_V2_LIMIT, CGROUP_V1_LIMIT ] ) {
		let text;
		try {
			text = readText( path ).trim();
		} catch {
			continue;
		}
		if ( text === "max" || text === "" ) {
			return null;
		}
		try {
			const bytes = BigInt( text );
			return bytes >= CGROUP_UNLIMITED_BYTES ? null : Number( bytes ) / BYTES_PER_MB;
		} catch {
			return null;
		}
	}
	return null;
}

/*
================
positiveIntegerMB

An environment value as a positive integer, or null when unset.
================
*/
function positiveIntegerMB( env, name ) {
	const raw = env[name];
	if ( raw === undefined || raw === "" ) {
		return null;
	}
	const value = Number( raw );
	if ( !Number.isInteger( value ) || value < 1 ) {
		throw new Error( `${name} must be a positive integer; got ${JSON.stringify( raw )}` );
	}
	return value;
}

/*
================
currentMachine

The machine's memory for the budget: total RAM and the cgroup cap.
================
*/
function currentMachine() {
	return {
		totalMB: Math.floor( totalmem() / BYTES_PER_MB ),
		cgroupMB: process.platform === "linux" ? cgroupMemoryLimitMB() : null
	};
}

/*
================
memoryBudgetMB

The budget in MB: SRO_CHECK_MEMORY_MB when set, else the cgroup cap
when one holds the process under the machine's memory, else the
machine's memory. machine is injectable for tests.
================
*/
export function memoryBudgetMB( env = process.env, machine = currentMachine() ) {
	const override = positiveIntegerMB( env, "SRO_CHECK_MEMORY_MB" );
	if ( override !== null ) {
		return override;
	}
	if ( machine.cgroupMB !== null && machine.cgroupMB < machine.totalMB ) {
		return Math.floor( machine.cgroupMB );
	}
	return machine.totalMB;
}

/*
================
checkJobLimit

How many jobs a check scheduler may run at once: SRO_CHECK_JOBS
when set, else budgetJobs (the caller's budget-derived count), and
never more than the machine's cores - cores stay the upper bound.
================
*/
export function checkJobLimit( env = process.env, cores, budgetJobs ) {
	const fromEnv = positiveIntegerMB( env, "SRO_CHECK_JOBS" );
	return Math.max( 1, Math.min( cores, fromEnv ?? budgetJobs ) );
}

/*
================
scheduleWeighted

Run every item's start() with at most maxConcurrent in flight and
the sum of running weights within budgetMB. An item heavier than the
budget runs once nothing else is in flight, so it can never deadlock
the schedule. Results come back in input order. weightOf reads an
item's weight in MB (defaultWeightMB when it names none).
================
*/
export async function scheduleWeighted( items, { budgetMB, maxConcurrent, weightOf, defaultWeightMB = 512 } ) {
	const results = new Array( items.length );
	const running = new Set();
	let runningWeight = 0;
	let nextIndex = 0;

	async function launch( index ) {
		const item = items[index];
		const weight = weightOf ? weightOf( item ) : item.weightMB ?? defaultWeightMB;
		runningWeight += weight;
		const promise = (async () => {
			try {
				results[index] = await item.start();
			} finally {
				runningWeight -= weight;
				running.delete( promise );
			}
		})();
		// A rejection still reaches the scheduler through Promise.race;
		// this branch keeps a loser of that race from surfacing as an
		// unhandled rejection after the schedule has already thrown.
		promise.catch( () => {} );
		running.add( promise );
	}

	while ( nextIndex < items.length || running.size > 0 ) {
		while ( nextIndex < items.length && running.size < maxConcurrent ) {
			const item = items[nextIndex];
			const weight = weightOf ? weightOf( item ) : item.weightMB ?? defaultWeightMB;
			if ( running.size > 0 && runningWeight + weight > budgetMB ) {
				break;
			}
			await launch( nextIndex );
			nextIndex += 1;
		}
		if ( running.size === 0 ) {
			// Nothing admitted and nothing running: the next item is
			// heavier than the budget (or maxConcurrent is 0, which the
			// callers never pass); run it alone rather than stall.
			await launch( nextIndex );
			nextIndex += 1;
		}
		if ( running.size > 0 ) {
			await Promise.race( running );
		}
	}
	return results;
}

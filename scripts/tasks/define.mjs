/*
===========================================================================

define.mjs - build a task definition, frozen, with its required fields

Every task the runner knows is one of these: a plain object with its name,
description, kind, CI flag, prerequisites, timeout class and run, frozen so
nothing edits a task after it is declared.

===========================================================================
*/

// Every task carries all seven of these; a missing one fails the run at load.
const REQUIRED_FIELDS = [ "name", "description", "kind", "ci", "requires", "timeoutClass", "run" ];

/**
 * @typedef {{ type: "command", command: string, args: string[] }
 *   | { type: "series", tasks: string[] }
 *   | { type: "suite", suite: string }
 *   | { type: "pipeline", pipeline: string }} TaskRun
 * @typedef {object} Task
 * @property {string} name
 * @property {string} description
 * @property {string} kind
 * @property {boolean} ci
 * @property {string[]} requires
 * @property {string} timeoutClass
 * @property {TaskRun} run
 */

/*
================
defineTask

Freezes a task once every required field is there; a task without one is a
broken definition, never a run that fails later.
================
*/
/** @param {Task} task @returns {Readonly<Task>} */
export function defineTask( task ) {
	for ( const field of REQUIRED_FIELDS ) {
		if ( task[/** @type {keyof Task} */ (field)] === undefined ) {
			throw new Error( `Task definition is missing ${field}: ${task.name ?? "<unnamed>"}` );
		}
	}
	return Object.freeze( task );
}

/*
================
commandTask

A task that runs one command with its arguments.
================
*/
/**
 * @param {Omit<Task, "run"> & { command: string, args?: string[] }} definition
 * @returns {Readonly<Task>}
 */
export function commandTask( { command, args = [], ...metadata } ) {
	return defineTask( { ...metadata, run: { type: "command", command, args } } );
}

/*
================
seriesTask

A task that runs other tasks in order.
================
*/
/**
 * @param {Omit<Task, "run"> & { tasks: string[] }} definition
 * @returns {Readonly<Task>}
 */
export function seriesTask( { tasks, ...metadata } ) {
	return defineTask( { ...metadata, run: { type: "series", tasks } } );
}

/*
================
suiteTask

A task that runs one test suite by name.
================
*/
/**
 * @param {Omit<Task, "run"> & { suite: string }} definition
 * @returns {Readonly<Task>}
 */
export function suiteTask( { suite, ...metadata } ) {
	return defineTask( { ...metadata, run: { type: "suite", suite } } );
}

/*
================
pipelineTask

A task that runs one pipeline by name.
================
*/
/**
 * @param {Omit<Task, "run"> & { pipeline: string }} definition
 * @returns {Readonly<Task>}
 */
export function pipelineTask( { pipeline, ...metadata } ) {
	return defineTask( { ...metadata, run: { type: "pipeline", pipeline } } );
}

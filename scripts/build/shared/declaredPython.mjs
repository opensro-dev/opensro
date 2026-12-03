/*
===========================================================================

declaredPython.mjs - a Python child whose reads its caller declares

runPython (pythonRun.mjs) starts a child the build's read tracking cannot
see into, which turns the enclosing lane opaque. runDeclaredPython names
what the child reads instead: the script's code closure and what the
caller declares, so the lane stays keyed on its reads (#5204 item 11).

It lives apart from pythonRun.mjs because the code closure needs
codeStamp.mjs, which loads the TypeScript compiler, while pythonRun.mjs
is loaded by the task runner (scripts/tasks/runner.mjs) in CI jobs that
install no packages: the server-policy job's checks failed with
ERR_MODULE_NOT_FOUND for typescript while this sat in pythonRun.mjs.

===========================================================================
*/
import { runDeclared } from "../graph/reads.mjs";
import { codeClosure } from "./codeStamp.mjs";
import { runPython } from "./pythonRun.mjs";

/*
================
runDeclaredPython

runPython for a script whose reads its caller can name: the script's own
code closure and declared.reads (files) and declared.listings
(directories) are reads of the enclosing build scopes, and the child
leaves them complete (graph/reads.mjs runDeclared). pythonArgs[0] is the
script.
================
*/
/**
 * @param {string[]} pythonArgs
 * @param {{ task: string, context?: string[], cwd?: string, input?: Buffer }} options
 * @param {{ reads?: string[], listings?: string[] }} [declared]
 */
export async function runDeclaredPython( pythonArgs, options, declared = {} ) {
	const code = await codeClosure( pythonArgs[0] );
	return runDeclared( () => runPython( pythonArgs, options ), {
		reads: [ ...code, ...(declared.reads ?? []) ],
		listings: declared.listings ?? []
	} );
}

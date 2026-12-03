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
import { noteToolchainRead, runDeclared } from "../graph/reads.mjs";
import { TOOLCHAIN_SEPARATOR } from "../graph/readDigests.mjs";
import { codeClosure } from "./codeStamp.mjs";
import { BUILD_MODULES, runPython } from "./pythonRun.mjs";

/*
================
runDeclaredPython

runPython for a script whose reads its caller can name: the script's own
code closure and declared.reads (files) and declared.listings
(directories) are reads of the enclosing build scopes, and the child
leaves them complete (graph/reads.mjs runDeclared). pythonArgs[0] is the
script.

The toolchain the child runs under is a read too: the interpreter and
declared.modules (the build's modules by default), keyed by their
versions, so a Pillow upgrade reruns the lane though no file moved
(#5431).
================
*/
/**
 * @param {string[]} pythonArgs
 * @param {{ task: string, context?: string[], cwd?: string, input?: Buffer }} options
 * @param {{ reads?: string[], listings?: string[], modules?: string[] }} [declared]
 */
export async function runDeclaredPython( pythonArgs, options, declared = {} ) {
	const code = await codeClosure( pythonArgs[0] );
	noteToolchainRead( (declared.modules ?? BUILD_MODULES).join( TOOLCHAIN_SEPARATOR ) );
	return runDeclared( () => runPython( pythonArgs, options ), {
		reads: [ ...code, ...(declared.reads ?? []) ],
		listings: declared.listings ?? []
	} );
}

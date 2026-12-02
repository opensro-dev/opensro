// Python subprocess runner for the resource pipeline (py -3 first, plain
// python second), with evidence-based failure attribution.
//
// Born from a real incident (2026-07-29): the Windows Font Cache Service held
// sro-default.ttf open, so `py -3` failed deep inside a WORKING fontTools with
// PermissionError at the final save. The old two-attempt loop then ran plain
// `python`, which failed for an unrelated reason (no fontTools in that
// interpreter), concatenated both errors with the last one visually dominant,
// and prefixed a fixed "Install Python fontTools" hint that the first attempt
// had already disproven. The file lock - the real cause - was buried.
//
// The rules this module enforces:
//   1. Fall back to the next interpreter ONLY for environment-class failures
//      (no interpreter launched, or a Python module failed to import). Once an
//      interpreter has executed the payload past its imports, its failure is
//      the authoritative one: throw it immediately, so a later attempt failing
//      for an unrelated environmental reason can never bury it.
//   2. Never emit a remediation hint the evidence contradicts. The hint is
//      selected from the CLASS of what actually failed: missing interpreter,
//      missing module, or the operation itself (which is not an environment
//      problem and is never reported as one).
//   3. Permission/lock failures name the exact path that could not be written
//      and the likely holder (the Windows Font Cache Service for font files).

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runDeclared } from "../graph/reads.mjs";
import { PYTHON_BUILD_MODULES } from "./clientInputs.mjs";
import { codeClosure } from "./codeStamp.mjs";

// scripts/, the root the scripts tree's Python imports from (#5038): a root
// module by name, a subfolder one by package (from build import x).
const SCRIPTS_ROOT = fileURLToPath( new URL( "../../", import.meta.url ) );

/*
================
pythonEnvironment

The environment every Python the build starts runs in: the caller's, with
scripts/ first on PYTHONPATH, so a script in any folder imports the tree
by package (its own folder is all Python adds by itself).
A launcher that spawns Python without runPython passes this as its env.
================
*/
export function pythonEnvironment( env = process.env ) {
	const rest = env.PYTHONPATH ? [ env.PYTHONPATH ] : [];
	return { ...env, PYTHONPATH: [ SCRIPTS_ROOT, ...rest ].join( path.delimiter ) };
}

// The one runner of scripts/ Python programs (core/run.py): the modules
// carry no __main__ block; it imports one by package and calls its main().
const SCRIPT_RUNNER = path.join( SCRIPTS_ROOT, "core", "run.py" );
// Prints "python <version>" and "<module> <version>" for each named module,
// one per line; a module without __version__ prints its absence as "-".
const TOOLCHAIN_PROBE = [
	"import importlib, sys",
	"print('python', sys.version.split()[0])",
	"for name in sys.argv[1:]:",
	"    module = importlib.import_module(name)",
	"    print(name, getattr(module, '__version__', getattr(module, 'version', '-')))"
].join( "\n" );
// The modules the resource build imports (clientInputs.mjs).
// The repository root, where the probe runs (core/ is importable from scripts/).
const REPOSITORY_ROOT = path.join( SCRIPTS_ROOT, ".." );
const BUILD_MODULES = PYTHON_BUILD_MODULES.filter( entry => entry.build ).map( entry => entry.module );
// Interpreter options that take the next argument as their value.
const OPTIONS_WITH_VALUE = new Set( [ "-X", "-W", "-Q" ] );
// Interpreter options after which the rest is code or a module, not a script.
const OPTIONS_ENDING_SCRIPT = new Set( [ "-c", "-m", "-" ] );
// scripts/ folders that hold no programs (unittest runs the Python tests).
const NOT_PROGRAMS = [ path.join( SCRIPTS_ROOT, "test" ) + path.sep ];

/*
================
scriptsProgram

Whether a script argument names a module under scripts/: an absolute
path inside it, or a repository-relative "scripts/..." path (the form the
launchers and tasks write, run from the repository root).
================
*/
function scriptsProgram( script ) {
	if ( !script.endsWith( ".py" ) ) return false;
	let absolute = null;
	if ( path.isAbsolute( script ) ) absolute = path.resolve( script );
	else if ( /^scripts[\\/]/.test( script ) ) absolute = path.join( SCRIPTS_ROOT, script.slice( "scripts/".length ) );
	if ( absolute === null || !absolute.startsWith( SCRIPTS_ROOT ) ) return false;
	if ( absolute === SCRIPT_RUNNER ) return false;
	return !NOT_PROGRAMS.some( folder => absolute.startsWith( folder ) );
}

/*
================
pythonScriptArgs

The interpreter arguments with core/run.py in front of a scripts/ module
named as the script: every launcher keeps naming the script by its path
(the code keys read those literals), and the runner calls its main().
Interpreter options before the script stay before the runner; -c and -m
payloads and scripts outside scripts/ pass unchanged.
================
*/
export function pythonScriptArgs( pythonArgs ) {
	for ( let index = 0; index < pythonArgs.length; index++ ) {
		const argument = String( pythonArgs[index] );
		if ( OPTIONS_ENDING_SCRIPT.has( argument ) ) return [ ...pythonArgs ];
		if ( OPTIONS_WITH_VALUE.has( argument ) ) {
			index++;
			continue;
		}
		if ( argument.startsWith( "-" ) ) continue;
		if ( !scriptsProgram( argument ) ) return [ ...pythonArgs ];
		return [ ...pythonArgs.slice( 0, index ), SCRIPT_RUNNER, ...pythonArgs.slice( index ) ];
	}
	return [ ...pythonArgs ];
}

/**
 * One finished interpreter attempt, successful or not. Never rejects; the
 * caller classifies.
 * @typedef {object} PythonAttemptResult
 * @property {string} command executable name given to spawn
 * @property {string[]} args full argument vector
 * @property {Error | null} spawnError set when the process never launched
 * @property {number | null} exitCode null when killed by a signal or never launched
 * @property {string} stdout
 * @property {string} stderr
 */

/**
 * What an attempt's failure actually proves.
 *   - "no-interpreter": nothing ran Python at all (spawn failure, or the
 *     launcher/Store alias printed its "no Python here" text).
 *   - "missing-module": an interpreter ran but the payload died importing a
 *     module - a different interpreter may well have it, so falling back is
 *     legitimate.
 *   - "operation": the interpreter and its imports worked and the OPERATION
 *     failed. Deterministic w.r.t. the input and filesystem; retrying on a
 *     different interpreter is noise, so the caller must not fall back.
 * @typedef {object} PythonFailureClassification
 * @property {"no-interpreter" | "missing-module" | "operation"} kind
 * @property {string} summary one-line attribution for this attempt
 * @property {{ path: string | null, line: string } | null} permission set when
 *   the operation failure is a permission/lock error
 */

const PYTHON_TRACEBACK_PATTERN = /^Traceback \(most recent call last\)/m;
const PYTHON_STRING_FRAME_PATTERN = /^\s*File "<(?:string|stdin)>"/m;
const PYTHON_EXCEPTION_LINE_PATTERN = /^[A-Za-z_][\w.]*(?:Error|Exception|Interrupt|Warning)\b\s*(?::|$)/;
const MODULE_MISSING_PATTERN = /^(?:ModuleNotFoundError|ImportError)\b/;
// An exception line that is not an import failure: the payload got past its
// imports and the operation itself failed (see classifyPythonFailure).
const OTHER_EXCEPTION_PATTERN = /^[A-Za-z_][\w.]*?(?:Error|Exception|Interrupt)\b\s*:/;
const PERMISSION_LINE_PATTERN = /PermissionError|\[WinError 5\]|\[Errno 1[36]\]|EACCES|EPERM|EBUSY/;
// Ways Windows says "that command exists but there is no Python behind it":
// the Store alias stub, the py launcher's version miss, and cmd's not-found.
const NO_INTERPRETER_PATTERNS = [
	/Python was not found/i,
	/No suitable Python/i,
	/Requested Python version .* not (?:found|installed)/i,
	/Can't find a (?:usable|default) (?:init\.tcl|Python)/i,
	/Unable to create process using/i,
	/is not recognized as an internal or external command/i
];
const STDERR_TAIL_LIMIT = 6000;

/**
 * Holder attribution for a file a write could not touch. Shared wording with
 * resourceIo's publishFileFromTemp so Python-side and Node-side permission
 * failures diagnose identically.
 * @param {string} filePath
 * @returns {string}
 */
export function describeHeldFile( filePath ) {
	const fontLike = /\.(ttf|ttc|otf)(\.tmp)?$/i.test( filePath );
	return (
		"another process may be holding it open (" +
		(fontLike ? "on Windows the Font Cache Service is a known culprit for .ttf files; " : "") +
		"antivirus scanners and dev servers also pin freshly written files)"
	);
}

/**
 * Classify what a failed attempt proves about the environment vs the
 * operation. Exported for direct inspection/testing.
 * @param {PythonAttemptResult} attempt
 * @returns {PythonFailureClassification}
 */
export function classifyPythonFailure( attempt ) {
	if ( attempt.spawnError !== null ) {
		return {
			kind: "no-interpreter",
			summary: `interpreter did not run (spawn: ${attempt.spawnError.message})`,
			permission: null
		};
	}

	const stderr = attempt.stderr.trim();
	const stdout = attempt.stdout.trim();
	const diagnostic = [ stderr, stdout ].filter( ( stream ) => stream.length > 0 ).join( "\n" );
	const lines = diagnostic.split( /\r?\n/ ).map( ( line ) => line.trim() ).filter( ( line ) => line.length > 0 );
	const lastLine = lines.length > 0 ? lines[lines.length - 1] : "";
	const firstLine = lines.length > 0 ? lines[0] : "";

	// Missing-module is a property of the whole run, not its last line: a
	// suite that fails to import (unittest discovery, #2711) prints one
	// import traceback per module and ends with its own summary ("FAILED
	// (errors=23)"), so the missing module is never the last line. The run
	// is environmental only when every exception line it printed is an
	// import failure; any other exception means the payload ran and its
	// failure is authoritative (the precedence pin in the tests).
	// The summary names the ModuleNotFoundError when there is one (it names
	// the missing module); a bare loader ImportError is the fallback.
	const importLine = lines.find( ( line ) => line.startsWith( "ModuleNotFoundError" ) ) ??
		lines.find( ( line ) => MODULE_MISSING_PATTERN.test( line ) );
	if (
		importLine !== undefined &&
		!lines.some( ( line ) => OTHER_EXCEPTION_PATTERN.test( line ) && !MODULE_MISSING_PATTERN.test( line ) )
	) {
		return {
			kind: "missing-module",
			summary: `interpreter ran but a required module is missing (${importLine})`,
			permission: null
		};
	}

	const pythonRanThePayload = PYTHON_TRACEBACK_PATTERN.test( diagnostic ) ||
		PYTHON_STRING_FRAME_PATTERN.test( diagnostic ) ||
		PYTHON_EXCEPTION_LINE_PATTERN.test( lastLine );
	if ( pythonRanThePayload ) {
		const permissionLine = [ ...lines ].reverse().find( ( line ) => PERMISSION_LINE_PATTERN.test( line ) ) ?? null;
		const pathMatch = permissionLine !== null ?
			permissionLine.match( /'([^']+)'\s*$/ ) ?? permissionLine.match( /'([^']+)'/ ) :
			null;
		// The quoted path is a Python repr: undo its backslash escaping.
		const heldPath = pathMatch !== null ? pathMatch[1].replace( /\\\\/g, "\\" ) : null;
		return {
			kind: "operation",
			summary: `the operation failed (${lastLine})`,
			permission: permissionLine !== null ? { path: heldPath, line: permissionLine } : null
		};
	}

	if ( NO_INTERPRETER_PATTERNS.some( ( pattern ) => pattern.test( diagnostic ) ) ) {
		return {
			kind: "no-interpreter",
			summary: `interpreter did not run (${firstLine})`,
			permission: null
		};
	}

	// A non-zero payload that emitted stdout got far enough to run its
	// operation.  Audit/check commands commonly reserve stderr for crashes and
	// print their expected failure report to stdout before exiting 1.  Treating
	// that shape as an unknown environment failure retries another interpreter
	// and, worse, drops the only diagnostic (the WIP proof gate is one concrete
	// example).  Non-empty stdout is therefore positive execution evidence,
	// not a reason to fall back.
	if ( attempt.stdout.trim().length > 0 ) {
		const firstOutputLine = attempt.stdout
			.split( /\r?\n/ )
			.map( ( line ) => line.trim() )
			.find( ( line ) => line.length > 0 ) ?? "non-empty stdout";
		return {
			kind: "operation",
			summary: `the operation reported failure (${firstOutputLine})`,
			permission: null
		};
	}

	return {
		kind: "operation",
		summary: attempt.exitCode === null ?
			`the launched payload died from a signal (${lastLine || "no diagnostic output"})` :
			`the launched payload exited ${attempt.exitCode} (${lastLine || "no diagnostic output"})`,
		permission: null
	};
}

/**
 * The one interpreter every synchronous caller spawns: the first candidate
 * of pythonAttempts(), as a spawn-ready command plus its leading arguments
 * (`py -3` on Windows, SRO_PYTHON wherever it points). There is no second
 * rule: a caller picking anything else can land on an interpreter without
 * the build's packages while runPython's candidates succeed (#3955).
 * @returns {{ command: string, args: string[] }}
 */
export function pythonExecutable() {
	const first = pythonAttempts( [] )[0];
	return { command: first.command, args: first.args };
}

/*
================
spawnPythonScript

Starts one scripts/ program with the first interpreter, its output on this
process's console, and resolves { status } (null when it could not start).
The program runs through core/run.py (pythonAttempts), which imports the
scripts/ tree by package, so the environment always carries scripts/ on
PYTHONPATH (pythonEnvironment) over whatever env the caller passes: a
caller's own env once dropped it and failed the image conversion with
"No module named 'core'".
================
*/
export function spawnPythonScript( script, args = [], env = process.env ) {
	return new Promise( ( resolve ) => {
		const [{ command, args: pythonArgs }] = pythonAttempts( [ script, ...args ] );
		const child = spawn( command, pythonArgs, {
			stdio: "inherit",
			windowsHide: true,
			env: pythonEnvironment( env )
		} );
		let settled = false;
		const settle = ( status ) => {
			if ( settled ) return;
			settled = true;
			resolve( { status } );
		};
		child.on( "error", () => settle( null ) );
		child.on( "close", ( code ) => settle( code ) );
	} );
}

/**
 * Interpreter candidates in order: SRO_PYTHON when set, then `py -3` and
 * `python` on Windows, or `python3` and `python` elsewhere (macOS and Linux
 * ship no `py` launcher).
 * @param {string[]} requestedArgs the interpreter arguments; a scripts/ program in them runs through core/run.py (pythonScriptArgs)
 * @returns {{ label: string, command: string, args: string[] }[]}
 */
export function pythonAttempts( requestedArgs ) {
	const pythonArgs = pythonScriptArgs( requestedArgs );
	const attempts = [];
	if ( process.env.SRO_PYTHON ) {
		attempts.push( { label: "SRO_PYTHON", command: process.env.SRO_PYTHON, args: [ ...pythonArgs ] } );
	}
	if ( process.platform === "win32" ) {
		attempts.push( { label: "py -3", command: "py", args: [ "-3", ...pythonArgs ] } );
	} else {
		attempts.push( { label: "python3", command: "python3", args: [ ...pythonArgs ] } );
	}
	attempts.push( { label: "python", command: "python", args: [ ...pythonArgs ] } );
	return attempts;
}

/**
 * Run a Python payload, the first candidate of pythonAttempts() first and the rest as fallbacks -
 * but ONLY for environment-class failures. An operation failure (interpreter
 * and imports fine, the work itself died) throws immediately with that
 * attempt's evidence front and center.
 * @param {string[]} pythonArgs arguments for the interpreter (e.g. ["-c", code, ...] or [scriptPath, ...])
 * @param {{ task: string, context?: string[], cwd?: string }} options `task`
 *   names the operation for messages; `context` lines carry caller-specific
 *   stakes; `cwd` defaults to the current working directory
 * @returns {Promise<{ command: string, stdout: string, stderr: string }>} the
 *   winning attempt's label (see pythonAttempts) and captured output
 */
export async function runPython( pythonArgs, options ) {
	const context = options.context ?? [];
	const cwd = options.cwd ?? process.cwd();
	const attempts = pythonAttempts( pythonArgs );

	/** @type {{ label: string, classification: PythonFailureClassification, stdout: string, stderr: string }[]} */
	const environmentFailures = [];
	for ( const attempt of attempts ) {
		const result = await runPythonAttempt( attempt.command, attempt.args, cwd );
		if ( result.spawnError === null && result.exitCode === 0 ) {
			return { command: attempt.label, stdout: result.stdout, stderr: result.stderr };
		}

		const classification = classifyPythonFailure( result );
		if ( classification.kind === "operation" ) {
			throw new Error( formatOperationFailure( options.task, context, attempt.label, result, classification ) );
		}
		environmentFailures.push( {
			label: attempt.label,
			classification,
			stdout: result.stdout,
			stderr: result.stderr
		} );
	}

	throw new Error( formatEnvironmentFailure( options.task, context, environmentFailures ) );
}

/**
 * Spawn one interpreter attempt and collect everything; never rejects.
 * @param {string} command
 * @param {string[]} args
 * @param {string} cwd
 * @returns {Promise<PythonAttemptResult>}
 */
function runPythonAttempt( command, args, cwd ) {
	return new Promise( ( resolve ) => {
		const child = spawn( command, args, { cwd, windowsHide: true, env: pythonEnvironment() } );
		let stdout = "";
		let stderr = "";
		let settled = false;

		child.stdout.on( "data", ( chunk ) => {
			stdout += chunk;
		} );
		child.stderr.on( "data", ( chunk ) => {
			stderr += chunk;
		} );
		child.on( "error", ( error ) => {
			if ( settled ) return;
			settled = true;
			resolve( { command, args, spawnError: error, exitCode: null, stdout, stderr } );
		} );
		child.on( "close", ( code ) => {
			if ( settled ) return;
			settled = true;
			resolve( { command, args, spawnError: null, exitCode: code, stdout, stderr } );
		} );
	} );
}

/**
 * The authoritative message for an operation failure: names what worked (the
 * environment), what failed (the operation), the held path when it is a
 * permission/lock death, and the full stderr last so the traceback stays
 * available without dominating the diagnosis.
 * @param {string} task
 * @param {string[]} context
 * @param {string} label
 * @param {PythonAttemptResult} result
 * @param {PythonFailureClassification} classification
 * @returns {string}
 */
function formatOperationFailure( task, context, label, result, classification ) {
	const lines = [
		`${task} failed.`,
		...context,
		`\`${label}\` ran Python and the operation itself failed - the interpreter and its imports are fine, ` +
		`so this is NOT a missing-Python or missing-module problem; do not reinstall anything over it.`
	];
	if ( classification.permission !== null ) {
		lines.push(
			classification.permission.path !== null ?
				`Permission/lock failure: could not write '${classification.permission.path}' - ` +
				`${describeHeldFile( classification.permission.path )}.` :
				`Permission/lock failure (${classification.permission.line}) - another process may be holding the target open.`
		);
	}
	if ( result.stdout.trim().length > 0 ) {
		lines.push( `--- stdout (${label}) ---`, trimOutputTail( result.stdout ) );
	}
	if ( result.stderr.trim().length > 0 ) {
		lines.push( `--- stderr (${label}) ---`, trimOutputTail( result.stderr ) );
	}
	if ( result.stdout.trim().length === 0 && result.stderr.trim().length === 0 ) {
		lines.push( `--- output (${label}) ---`, "(empty)" );
	}
	return lines.join( "\n" );
}

/**
 * The message when no attempt got past the environment: one attribution line
 * per attempt in the order tried, then a hint selected from what the failures
 * collectively prove - never a hint any attempt's evidence contradicts.
 * @param {string} task
 * @param {string[]} context
 * @param {{ label: string, classification: PythonFailureClassification, stdout: string, stderr: string }[]} failures
 * @returns {string}
 */
function formatEnvironmentFailure( task, context, failures ) {
	const lines = [
		`${task} failed: every Python attempt failed before the operation could run.`,
		...context,
		...failures.map( ( failure ) => `  ${failure.label.padEnd( 6 )} -> ${failure.classification.summary}` )
	];

	const kinds = new Set( failures.map( ( failure ) => failure.classification.kind ) );
	if ( kinds.has( "missing-module" ) ) {
		lines.push(
			"A Python 3 interpreter is present but a required module is not importable from it - " +
				"do NOT reinstall Python; install the build dependencies instead:",
			"  py -3 -m pip install -r scripts/config/requirements.txt"
		);
	} else {
		lines.push(
			"No usable Python interpreter was found: install Python 3 and make sure the `py` launcher is on PATH."
		);
	}

	for ( const failure of failures ) {
		if ( failure.stdout.trim().length > 0 ) {
			lines.push( `--- stdout (${failure.label}) ---`, trimOutputTail( failure.stdout ) );
		}
		if ( failure.stderr.trim().length > 0 ) {
			lines.push( `--- stderr (${failure.label}) ---`, trimOutputTail( failure.stderr ) );
		}
	}
	return lines.join( "\n" );
}

/**
 * Keep the tail of a long stream - the final exception lines are the
 * diagnosis; the head of a huge traceback is not worth the noise.
 * @param {string} output
 * @returns {string}
 */
function trimOutputTail( output ) {
	const trimmed = output.trim();
	if ( trimmed.length <= STDERR_TAIL_LIMIT ) {
		return trimmed;
	}
	return `[... ${trimmed.length - STDERR_TAIL_LIMIT} chars trimmed ...]\n${trimmed.slice( -STDERR_TAIL_LIMIT )}`;
}

/*
================
runDeclaredPython

runPython for a script whose reads its caller can name: the script's own
code closure and declared.reads (files) and declared.listings
(directories) are reads of the enclosing build scopes, and the child
leaves them complete (graph/reads.mjs runDeclared). A lane that starts it
stays keyed on what it read instead of the whole data root (#5204 item
11). pythonArgs[0] is the script.
================
*/
/**
 * @param {string[]} pythonArgs
 * @param {{ task: string, context?: string[], cwd?: string }} options
 * @param {{ reads?: string[], listings?: string[] }} [declared]
 */
export async function runDeclaredPython( pythonArgs, options, declared = {} ) {
	const code = await codeClosure( pythonArgs[0] );
	return runDeclared( () => runPython( pythonArgs, options ), {
		reads: [ ...code, ...(declared.reads ?? []) ],
		listings: declared.listings ?? []
	} );
}

/*
================
pythonToolchain

The interpreter and the named modules' versions as one string
("python 3.12.10; PIL 12.3.0"), probed once per process for each module
list; modules defaults to every module the resource build imports
(clientInputs.mjs PYTHON_BUILD_MODULES). The one owner of the probe: the
graph store mixes the default into the code hash of every Python
closure, and the font and cursor actions carry their own list as a key
param. A Python step's output can move with Pillow or fontTools while
no file moves, and the build checks only that they import, not their
versions. The probe reads nothing a build scope tracks, so it runs
declared with no reads and leaves the enclosing lane complete
(graph/reads.mjs).
================
*/
const toolchains = new Map();
export function pythonToolchain( modules = BUILD_MODULES ) {
	const key = modules.join( "," );
	if ( !toolchains.has( key ) ) {
		const probe = runDeclared( () =>
			runPython( [ "-c", TOOLCHAIN_PROBE, ...modules ], {
				task: `Read the ${[ "python", ...modules ].join( ", " )} versions for the build's action keys`,
				cwd: REPOSITORY_ROOT
			} )
		);
		toolchains.set( key, probe.then( ( { stdout } ) => stdout.trim().split( /\r?\n/ ).join( "; " ) ) );
	}
	return toolchains.get( key );
}

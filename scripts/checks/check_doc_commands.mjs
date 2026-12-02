/*
===========================================================================

check_doc_commands.mjs - every pnpm command the docs name exists

A command in a doc is a link into the task registry: a reader runs it. When
the command is retired and the doc is not, the doc goes on telling people
(and agents) to run it. docs/operations/RELEASE.md said to run
`pnpm assets compact` for seven weeks after e4c11c187 (#408) removed it, and
nobody noticed that the release profile's other job, dropping the loose
duplicates of the packs, had left with it (#5005).

So every `pnpm ...` in a tracked Markdown file must resolve:

  pnpm <script> <words>        a script of the doc's package (the root, or
                               the workspace package whose folder holds
                               the doc); when the script is the task runner
                               (node scripts/tasks/task.mjs [prefix]), prefix +
                               words must name a task
  pnpm task <words>            words name a task (list, explain, run and
                               help are the runner's own)
  pnpm --filter <pkg> <script> <pkg>'s package.json has that script
  pnpm run <script>            a script, as above
  pnpm -w <script> <words>     a root script, from any folder

Words end at the first option, path or quoted argument; words followed by a
placeholder (`pnpm assets refresh <family>`) must begin some task's name.
pnpm's own commands (install, exec, dlx, add, ...) are not checked. Only
code counts - inline code spans and fenced blocks, what a reader copies -
so prose that happens to say "pnpm writes ..." does not. docs/RETIRED.md is
exempt; it names retired commands on purpose.

===========================================================================
*/
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getTask, listTasks } from "../tasks/registry.mjs";

const REPO_ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "../.." );
const EXEMPT = new Set( [ "docs/RETIRED.md" ] );
// pnpm's own commands: what follows is not ours to check.
const PNPM_BUILTINS = new Set( [
	"install",
	"i",
	"add",
	"remove",
	"update",
	"exec",
	"dlx",
	"store",
	"why",
	"list",
	"ls",
	"outdated",
	"audit",
	"config",
	"env",
	"setup",
	"version",
	"-v",
	"--version",
	"-r",
	"--recursive"
] );
// `pnpm -w <script>` runs the root's script from any folder.
const WORKSPACE_ROOT = new Set( [ "-w", "--workspace-root" ] );
const TASK_RUNNER = /^node scripts\/tasks\/task\.mjs(?:\s+(\S+))?$/;
// A word of a task selector: lowercase name characters only.
const WORD = /^[a-z][a-z0-9:-]*$/;
const PNPM = /\bpnpm\s+([^`\n|;&)]+)/g;
const RUNNER_COMMANDS = new Set( [ "list", "explain", "run", "help" ] );
const INLINE_CODE = /`([^`\n]+)`/g;
const FENCE = /^\s*(```|~~~)/;

/*
================
readPackages

Every workspace package.json, by package name, and the root's scripts.
================
*/
function readPackages() {
	const files = execFileSync( "git", [ "ls-files", "-z", "--", "package.json", "**/package.json" ], {
		cwd: REPO_ROOT,
		encoding: "utf8"
	} ).split( "\0" ).filter( file => file && !file.includes( "node_modules/" ) );
	const byName = new Map();
	const byFolder = new Map();
	for ( const file of files ) {
		const json = JSON.parse( readFileSync( path.join( REPO_ROOT, file ), "utf8" ) );
		const folder = path.posix.dirname( file );
		byFolder.set( folder === "." ? "" : folder, json.scripts ?? {} );
		if ( json.name ) byName.set( json.name, json.scripts ?? {} );
	}
	return { byName, byFolder };
}

/*
================
scriptsFor

The scripts a bare `pnpm <script>` in this doc runs: the nearest package
folder holding the doc, else the root.
================
*/
export function scriptsFor( file, packages ) {
	let folder = path.posix.dirname( file );
	while ( folder !== "." && folder !== "" ) {
		if ( packages.byFolder.has( folder ) ) return packages.byFolder.get( folder );
		folder = path.posix.dirname( folder );
	}
	return packages.byFolder.get( "" ) ?? {};
}

/*
================
taskExists

A task by its whole name, or (open) any task beginning with name + ":".
================
*/
function taskExists( name, open ) {
	if ( getTask( name ) ) return true;
	return open && listTasks( { includeInternal: true } ).some( task => task.name.startsWith( name + ":" ) );
}

/*
================
selectorWords

The leading plain words of an argument list, which stop at an option, a
path or anything quoted, and whether a placeholder (<name>) ended them.
================
*/
function selectorWords( args ) {
	const words = [];
	for ( const arg of args ) {
		if ( !WORD.test( arg ) ) return { words, open: arg.startsWith( "<" ) || arg.startsWith( "[<" ) };
		words.push( arg );
	}
	return { words, open: false };
}

/*
================
checkTaskWords

Why words (after an optional runner prefix) do not name a task, or "".
================
*/
function checkTaskWords( prefix, { words, open }, lookup ) {
	const selector = [ ...(prefix ? [ prefix ] : []), ...words ];
	if ( selector.length === 0 ) return "";
	const name = selector.join( ":" );
	return lookup( name, open ) ? "" : `no task "${name}"${open ? ":..." : ""} (pnpm task list)`;
}

/*
================
checkCommand

Why one `pnpm ...` argument string does not resolve, or "" when it does.
================
*/
export function checkCommand( text, packages, scripts = packages.byFolder.get( "" ) ?? {}, lookup = taskExists ) {
	const args = text.trim().split( /\s+/ );
	if ( args.length === 0 || args[0] === "" ) return "";
	if ( WORKSPACE_ROOT.has( args[0] ) ) {
		return checkCommand( args.slice( 1 ).join( " " ), packages, packages.byFolder.get( "" ) ?? {}, lookup );
	}
	if ( PNPM_BUILTINS.has( args[0] ) ) return "";
	if ( args[0] === "--filter" || args[0] === "-F" ) {
		const scripts = packages.byName.get( args[1] );
		if ( !scripts ) return args[1]?.startsWith( "<" ) ? "" : `no workspace package "${args[1]}"`;
		const script = args[2] === "run" ? args[3] : args[2];
		if ( !script || !WORD.test( script ) || PNPM_BUILTINS.has( script ) ) return "";
		return script in scripts ? "" : `${args[1]} has no script "${script}"`;
	}
	if ( args[0].startsWith( "-" ) || args[0].startsWith( "<" ) ) return "";
	const scriptName = args[0] === "run" ? args[1] : args[0];
	const rest = args[0] === "run" ? args.slice( 2 ) : args.slice( 1 );
	if ( !scriptName || !WORD.test( scriptName ) ) return "";
	if ( scriptName === "task" ) {
		return RUNNER_COMMANDS.has( rest[0] ) ? "" : checkTaskWords( "", selectorWords( rest ), lookup );
	}
	const script = scripts[scriptName];
	if ( script === undefined ) {
		const owners = [ ...packages.byName ].filter( ( [, s] ) => scriptName in s ).map( ( [name] ) => name );
		const hint = owners.length ? `; it is ${owners[0]}'s: pnpm --filter ${owners[0]} ${scriptName}` : "";
		return `no script "${scriptName}" where this doc runs it${hint}`;
	}
	const runner = TASK_RUNNER.exec( script.trim() );
	if ( !runner ) return "";
	return checkTaskWords( runner[1] ?? "", selectorWords( rest ), lookup );
}

/*
================
findCommands

Every `pnpm ...` argument string in one Markdown text, with its line.
================
*/
export function findCommands( text ) {
	const found = [];
	const lines = text.split( "\n" );
	let fenced = false;
	for ( let i = 0; i < lines.length; i++ ) {
		if ( FENCE.test( lines[i] ) ) {
			fenced = !fenced;
			continue;
		}
		const code = fenced ? [ lines[i] ] : [ ...lines[i].matchAll( INLINE_CODE ) ].map( match => match[1] );
		for ( const span of code ) {
			for ( const match of span.matchAll( PNPM ) ) found.push( { line: i + 1, args: match[1] } );
		}
	}
	return found;
}

/*
================
main
================
*/
function main() {
	const packages = readPackages();
	const files = execFileSync( "git", [ "ls-files", "-z", "--", "*.md" ], { cwd: REPO_ROOT, encoding: "utf8" } )
		.split( "\0" )
		.filter( file => file && !EXEMPT.has( file ) && !file.includes( "node_modules/" ) );
	const failures = [];
	let checked = 0;
	for ( const file of files ) {
		const text = readFileSync( path.join( REPO_ROOT, file ), "utf8" );
		for ( const { line, args } of findCommands( text ) ) {
			checked++;
			const why = checkCommand( args, packages, scriptsFor( file, packages ) );
			if ( why ) failures.push( `${file}:${line}: pnpm ${args.trim()}  -> ${why}` );
		}
	}
	if ( failures.length ) {
		console.error( `doc-commands: ${failures.length} documented command(s) do not exist:` );
		for ( const failure of failures ) console.error( "  " + failure );
		console.error( "Fix the doc to name the command that exists now, or the task the command lost." );
		process.exit( 1 );
	}
	console.log( `doc-commands: ${checked} documented pnpm commands all resolve` );
}

if ( process.argv[1] && path.resolve( process.argv[1] ) === fileURLToPath( import.meta.url ) ) main();

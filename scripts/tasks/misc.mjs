import { commandTask } from "./define.mjs";

export const MISC_TASKS = [
	commandTask( {
		name: "hooks:install",
		description: "Install the repository-owned Git hooks",
		kind: "dev",
		ci: false,
		requires: [ "git-worktree" ],
		timeoutClass: "short",
		command: "node",
		args: [ "scripts/tools/setup_git_hooks.mjs" ]
	} ),
	// A scripts Python file run by hand (#5038): the tree imports by package
	// from scripts/, which Python never puts on the path for a script in a
	// folder, so it runs through the build's own launcher (pythonRun.mjs).
	commandTask( {
		name: "python",
		description: "Run a scripts Python file by hand, e.g. python scripts/build/generate_loot_catalog.py --check",
		kind: "dev",
		ci: false,
		requires: [],
		timeoutClass: "long",
		command: "python",
		args: [ "-B" ]
	} )
];

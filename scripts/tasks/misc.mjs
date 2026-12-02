import { commandTask } from "./define.mjs";

export const MISC_TASKS = [
  commandTask({
    name: "hooks:install",
    description: "Install the repository-owned Git hooks",
    kind: "dev",
    ci: false,
    requires: ["git-worktree"],
    timeoutClass: "short",
    command: "node",
    args: ["scripts/setup_git_hooks.mjs"]
  }),
  // A scripts Python file run by hand (#5038): the tree imports from
  // scripts/, which Python puts on the path only for a root script, so a
  // subfolder one runs through the build's own launcher (pythonRun.mjs).
  commandTask({
    name: "python",
    description: "Run a scripts Python file by hand, e.g. python scripts/build/generate_loot_catalog.py --check",
    kind: "dev",
    ci: false,
    requires: [],
    timeoutClass: "long",
    command: "python",
    args: ["-B"]
  })
];

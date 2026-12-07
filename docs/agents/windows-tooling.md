# Windows tooling

- **gate** Never write source through Windows PowerShell 5.1: it emits the wrong encoding and CRLF.
- **review** Read a gate's own exit code. Piping it through `tail` or `grep` hides a failure.
- **review** Run one heavy gate at a time on a machine. The full check, type checks and full tests together can exhaust
  memory.
- **review** Do not run the whole browser test suite unattended; it launches many browsers at once.
- **review** In Git Bash, `go test -race` needs the MSYS2 compiler directory first on `PATH`.
- **review** Run `go env -w GOFLAGS=-trimpath` once per workstation. Without it every git worktree compiles the server
  again into the one build cache (535 MB a tree, and Go keeps an unused entry for five days); the gates set the flag
  themselves, hand-typed commands do not.
- **review** Pin `GOCACHE`, `GOTMPDIR` and `GOMODCACHE` in the same file, once per workstation, on a drive with room
  (`go env -w GOCACHE=<path> GOTMPDIR=<path> GOMODCACHE=<path>`). The file is the one layer every Go process reads;
  a session variable overrides it, so never set one to a retired or small drive, and never just unset one in a shell
  whose parent is old - set it to the pinned paths or restart the parent. The gates drop inherited location
  variables, so a stale parent cannot redirect them; hand-typed commands rely on the pin.
- **review** In PowerShell, `\"` is not an escape inside a double-quoted string. Use single quotes or a here-string.
- **review** Scripted merge-conflict resolution anchors markers to line starts, because banners contain `=====`.

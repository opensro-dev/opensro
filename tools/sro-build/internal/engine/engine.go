/*
===========================================================================

engine.go - one build: check each action against what it depended on

For each action, in order:

	check	its last record against now. Repository deps are rechecked
		only for paths Git says may have changed (the diff from the
		revision the action was verified at, plus dirty paths now and
		then); asset deps by the pinned archive's sha256 (an unchanged
		archive is a stat, never a hash); env deps by value; the
		toolchain by the interpreter's identity. No process starts.
	run	when something changed: the worker runs under a hard deadline
		into a fresh staging folder. A failure or a kill discards the
		staging folder; the committed state is untouched.
	commit	the outputs go into the content store, and the action's deps
		and outputs into SQLite in one transaction.
	lay	only the outputs whose content differs from what the output
		folder holds are copied there, each verified against its sha256.

A build stopped at any point resumes at the first action not committed:
every committed action is checked, not rerun.

===========================================================================
*/
package engine

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"

	"opensro.online/sro-build/internal/cas"
	"opensro.online/sro-build/internal/source"
	"opensro.online/sro-build/internal/store"
	"opensro.online/sro-build/internal/supervise"
)

// Dependency kinds.
const (
	DepGit   = "git"   // repository path -> blob id
	DepDir   = "dir"   // repository folder -> hash of its names
	DepAsset = "asset" // pinned asset -> sha256
	DepEnv   = "env"   // variable -> value ("" + unsetMark when unset)
	DepTool  = "tool"  // interpreter executable -> size/mtime/version
	DepFile  = "file"  // any other file -> sha256 ("absent" when missing)
)

const unsetMark = "\x00unset"

// Config is the build description (tools/sro-build/slice.json).
type Config struct {
	Assets  map[string]Asset `json:"assets"`
	Actions []Spec           `json:"actions"`
}

// Asset is one pinned external archive.
type Asset struct {
	Archive string   `json:"archive"` // relative to Options.Home
	Sha256  string   `json:"sha256"`
	Extract *Extract `json:"extract,omitempty"`
}

// Extract names the part of an archive the build reads as files.
type Extract struct {
	Prefix string `json:"prefix"`
	Folder string `json:"folder"`
}

// Spec is one action: a Python function and its arguments.
type Spec struct {
	Name     string `json:"name"`
	Module   string `json:"module"`
	Function string `json:"function"`
	Args     []Arg  `json:"args"`
}

// Arg is one argument: the folder holding an asset's archive, an asset's
// extraction, the action's output folder, or a literal.
type Arg struct {
	AssetDir  string `json:"assetDir,omitempty"`
	Extracted string `json:"extracted,omitempty"`
	Output    bool   `json:"output,omitempty"`
	Value     any    `json:"value,omitempty"`
}

// Options are one build's settings.
type Options struct {
	Repo, Home, State, Out string
	Python                 []string // the interpreter command
	Deadline               time.Duration
	ExtractDeadline        time.Duration
	Release                bool // refuse a dirty tree
}

// Report is what one build did.
type Report struct {
	Head        string
	Dirty       int
	Actions     []ActionReport
	GitCalls    int
	Workers     int
	HashedBytes int64
	Laid        int
	Took        time.Duration
}

// ActionReport is one action's outcome.
type ActionReport struct {
	Name, Outcome, Why string
	Took               time.Duration
}

// Engine is one build's state.
type Engine struct {
	cfg     Config
	opt     Options
	db      *store.Store
	blobs   *cas.Store
	repo    *source.Repo
	status  source.Status
	assets  map[string]string // name -> verified sha256
	changed map[string]map[string]bool
	report  Report
}

/*
================
Build
================
*/
func Build(cfg Config, opt Options) (*Report, error) {
	start := time.Now()
	for _, dir := range []string{opt.State, opt.Out} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, err
		}
	}
	db, err := store.Open(filepath.Join(opt.State, "sro-build.db"))
	if err != nil {
		return nil, err
	}
	defer db.Close()
	e := &Engine{cfg: cfg, opt: opt, db: db, blobs: &cas.Store{Root: filepath.Join(opt.State, "cas")},
		repo: &source.Repo{Root: opt.Repo}, assets: map[string]string{}, changed: map[string]map[string]bool{}}
	if e.status, err = e.repo.Status(); err != nil {
		return nil, err
	}
	e.report.Head, e.report.Dirty = e.status.Head, len(e.status.Dirty)
	if opt.Release && !e.status.Clean() {
		return nil, fmt.Errorf("release build: %s has %d uncommitted paths", opt.Repo, len(e.status.Dirty))
	}
	if err := e.verifyAssets(); err != nil {
		return nil, err
	}
	var failed error
	for _, spec := range cfg.Actions {
		if failed != nil {
			e.report.Actions = append(e.report.Actions, ActionReport{Name: spec.Name, Outcome: "skipped"})
			continue
		}
		ar, err := e.action(spec)
		e.report.Actions = append(e.report.Actions, ar)
		failed = err
	}
	e.report.GitCalls = e.repo.Calls
	e.report.HashedBytes += e.blobs.HashedBytes
	e.report.Laid = int(e.blobs.Laid)
	e.report.Took = time.Since(start)
	return &e.report, failed
}

/*
================
verifyAssets

Each pinned archive: an unchanged size and mtime trusts the sha256
recorded when it was last hashed; anything else hashes it once. A missing
extraction is made once per sha256.
================
*/
func (e *Engine) verifyAssets() error {
	names := make([]string, 0, len(e.cfg.Assets))
	for name := range e.cfg.Assets {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		asset := e.cfg.Assets[name]
		file := filepath.Join(e.opt.Home, filepath.FromSlash(asset.Archive))
		sha, err := e.fileSha(file)
		if err != nil {
			return fmt.Errorf("asset %s: %w", name, err)
		}
		if sha != asset.Sha256 {
			return fmt.Errorf("asset %s: %s is sha256 %s, pinned %s", name, file, sha, asset.Sha256)
		}
		e.assets[name] = sha
		if asset.Extract != nil {
			if err := e.extract(asset, file); err != nil {
				return fmt.Errorf("asset %s: %w", name, err)
			}
		}
	}
	return nil
}

func (e *Engine) extractDir(sha string) string {
	return filepath.Join(e.opt.State, "extract", sha)
}

/*
================
extract

Extract once per content version. The extractor renames its staging
folder into place only when complete, so an existing folder is whole.
================
*/
func (e *Engine) extract(asset Asset, file string) error {
	dir := e.extractDir(asset.Sha256)
	if _, err := os.Stat(dir); err == nil {
		return nil
	}
	args := append(append([]string{}, e.opt.Python[1:]...), filepath.Join(toolRoot(e.opt.Repo), "python", "sro_extract.py"),
		file, asset.Sha256, asset.Extract.Prefix, asset.Extract.Folder, dir)
	cmd := exec.Command(e.opt.Python[0], args...)
	cmd.Dir = filepath.Join(e.opt.Repo, "scripts")
	cmd.Env = append(os.Environ(), "PYTHONPATH="+filepath.Join(e.opt.Repo, "scripts"))
	cmd.Stdout, cmd.Stderr = os.Stderr, os.Stderr
	e.report.Workers++
	result := supervise.Run(cmd, e.opt.ExtractDeadline)
	if result.Err != nil {
		return fmt.Errorf("extract: %w", result.Err)
	}
	e.report.Actions = append(e.report.Actions, ActionReport{Name: "extract " + asset.Sha256[:12], Outcome: "ran", Took: result.Took})
	return nil
}

func toolRoot(repo string) string { return filepath.Join(repo, "tools", "sro-build") }

/*
================
action
================
*/
func (e *Engine) action(spec Spec) (ActionReport, error) {
	start := time.Now()
	ar := ActionReport{Name: spec.Name}
	rec, err := e.db.Load(spec.Name)
	if err != nil {
		return ar, err
	}
	why := "never built"
	if rec != nil {
		if why, err = e.check(rec); err != nil {
			return ar, err
		}
	}
	if why == "" {
		if err := e.db.Reverify(spec.Name, e.status.Head, e.dirtyDeps(rec.Deps)); err != nil {
			return ar, err
		}
		if !rec.Laid {
			if err := e.lay(spec.Name, nil); err != nil {
				return e.recover(spec, ar, err, start)
			}
		}
		ar.Outcome, ar.Took = "hit", time.Since(start)
		return ar, nil
	}
	ar.Why = why
	return e.runAndCommit(spec, ar, start)
}

/*
================
recover

A hit whose content store lost or corrupted a blob reruns the action, so
the output is rebuilt from its sources instead of laid from bad bytes.
================
*/
func (e *Engine) recover(spec Spec, ar ActionReport, err error, start time.Time) (ActionReport, error) {
	if !errors.Is(err, cas.ErrCorrupt) && !errors.Is(err, os.ErrNotExist) {
		return ar, err
	}
	ar.Why = "content store: " + err.Error()
	if err := e.db.Forget(spec.Name); err != nil {
		return ar, err
	}
	return e.runAndCommit(spec, ar, start)
}

/*
================
check

Why an action must run, or "" when every dep still has its value.
================
*/
func (e *Engine) check(rec *store.Action) (string, error) {
	changed, err := e.changedSince(rec.Head)
	if err != nil {
		return "", err
	}
	maybe := map[string]bool{}
	for p := range changed {
		maybe[p] = true
	}
	for p := range e.status.Dirty {
		maybe[p] = true
	}
	for _, p := range rec.Dirty {
		maybe[p] = true
	}
	var recheck []string
	for _, d := range rec.Deps {
		if d.Kind == DepGit && maybe[d.Target] {
			recheck = append(recheck, d.Target)
		}
	}
	var blobs map[string]string
	if len(recheck) > 0 {
		if blobs, err = e.repo.Blobs(recheck, e.status); err != nil {
			return "", err
		}
	}
	for _, d := range rec.Deps {
		switch d.Kind {
		case DepGit:
			if id, ok := blobs[d.Target]; ok && id != d.Value {
				return "source " + d.Target, nil
			}
		case DepDir:
			if !e.listingMayChange(d.Target, maybe) {
				continue
			}
			if v, err := listing(filepath.Join(e.opt.Repo, filepath.FromSlash(d.Target))); err != nil || v != d.Value {
				return "listing " + d.Target, nil
			}
		case DepAsset:
			if e.assets[d.Target] != d.Value {
				return "asset " + d.Target, nil
			}
		case DepEnv:
			if envValue(d.Target) != d.Value {
				return "env " + d.Target, nil
			}
		case DepTool:
			if toolIdentity(d.Target, d.Value) != d.Value {
				return "toolchain " + d.Target, nil
			}
		case DepFile:
			sha, err := e.fileSha(d.Target)
			if err != nil {
				sha = source.Absent
			}
			if sha != d.Value {
				return "file " + d.Target, nil
			}
		default:
			return "unknown dep kind " + d.Kind, nil
		}
	}
	return "", nil
}

func (e *Engine) changedSince(head string) (map[string]bool, error) {
	if c, ok := e.changed[head]; ok {
		return c, nil
	}
	c, err := e.repo.Changed(head, e.status.Head)
	if err != nil {
		return nil, err
	}
	e.changed[head] = c
	return c, nil
}

// listingMayChange: a folder's names change only when a path directly in
// it was added, removed or renamed, and every such path is in maybe.
func (e *Engine) listingMayChange(dir string, maybe map[string]bool) bool {
	for p := range maybe {
		if parent := path.Dir(p); parent == dir || (dir == "" && parent == ".") {
			return true
		}
	}
	return false
}

func (e *Engine) dirtyDeps(deps []store.Dep) []string {
	var dirty []string
	for _, d := range deps {
		if d.Kind == DepGit && e.status.Dirty[d.Target] {
			dirty = append(dirty, d.Target)
		}
	}
	sort.Strings(dirty)
	return dirty
}

/*
================
runAndCommit
================
*/
func (e *Engine) runAndCommit(spec Spec, ar ActionReport, start time.Time) (ActionReport, error) {
	staging := filepath.Join(e.opt.State, "stage", fmt.Sprintf("%s-%d", spec.Name, time.Now().UnixNano()))
	defer os.RemoveAll(staging)
	reply, err := e.runWorker(spec, staging)
	if err != nil {
		ar.Outcome, ar.Took = "failed", time.Since(start)
		return ar, fmt.Errorf("action %s: %w", spec.Name, err)
	}
	rec, err := e.classify(spec, reply, staging)
	if err != nil {
		return ar, err
	}
	outs, err := e.adopt(filepath.Join(staging, "out"))
	if err != nil {
		return ar, err
	}
	old, err := e.db.Outputs(spec.Name)
	if err != nil {
		return ar, err
	}
	if err := e.db.Commit(rec, outs); err != nil {
		return ar, err
	}
	if err := e.lay(spec.Name, old); err != nil {
		return ar, err
	}
	ar.Outcome, ar.Took = "ran", time.Since(start)
	return ar, nil
}

// workerReply is sro_action.py's reply.
type workerReply struct {
	OK    bool   `json:"ok"`
	Error string `json:"error"`
	Deps  struct {
		Files []string           `json:"files"`
		Dirs  []string           `json:"dirs"`
		Env   map[string]*string `json:"env"`
	} `json:"deps"`
	Modules []string `json:"modules"`
	Tool    struct {
		Executable string   `json:"executable"`
		Version    string   `json:"version"`
		Prefixes   []string `json:"prefixes"`
	} `json:"tool"`
}

/*
================
runWorker
================
*/
func (e *Engine) runWorker(spec Spec, staging string) (*workerReply, error) {
	out := filepath.Join(staging, "out")
	if err := os.MkdirAll(out, 0o755); err != nil {
		return nil, err
	}
	var args []any
	for _, a := range spec.Args {
		switch {
		case a.AssetDir != "":
			asset := e.cfg.Assets[a.AssetDir]
			args = append(args, map[string]string{"path": filepath.Dir(filepath.Join(e.opt.Home, filepath.FromSlash(asset.Archive)))})
		case a.Extracted != "":
			args = append(args, map[string]string{"path": e.extractDir(e.cfg.Assets[a.Extracted].Sha256)})
		case a.Output:
			args = append(args, map[string]string{"path": out})
		default:
			args = append(args, a.Value)
		}
	}
	request := map[string]any{"paths": []string{filepath.Join(e.opt.Repo, "scripts")}, "module": spec.Module,
		"function": spec.Function, "args": args}
	raw, _ := json.Marshal(request)
	requestFile, replyFile := filepath.Join(staging, "request.json"), filepath.Join(staging, "reply.json")
	if err := os.WriteFile(requestFile, raw, 0o644); err != nil {
		return nil, err
	}
	argv := append(append([]string{}, e.opt.Python[1:]...), filepath.Join(toolRoot(e.opt.Repo), "python", "sro_action.py"), requestFile, replyFile)
	cmd := exec.Command(e.opt.Python[0], argv...)
	cmd.Dir = filepath.Join(e.opt.Repo, "scripts")
	cmd.Stdout, cmd.Stderr = os.Stderr, os.Stderr
	e.report.Workers++
	result := supervise.Run(cmd, e.opt.Deadline)
	if errors.Is(result.Err, supervise.ErrDeadline) {
		return nil, fmt.Errorf("killed at the %v deadline", e.opt.Deadline)
	}
	body, err := os.ReadFile(replyFile)
	if err != nil {
		return nil, fmt.Errorf("worker ended (%v) without a reply", result.Err)
	}
	var reply workerReply
	if err := json.Unmarshal(body, &reply); err != nil {
		return nil, err
	}
	if !reply.OK {
		return nil, errors.New(reply.Error)
	}
	return &reply, nil
}

/*
================
classify

Turn what the worker read into deps: repository paths by blob id,
pinned archives and their extractions by sha256, the interpreter's own
files by its identity, anything else by content.
================
*/
func (e *Engine) classify(spec Spec, reply *workerReply, staging string) (*store.Action, error) {
	rec := &store.Action{Name: spec.Name, Head: e.status.Head}
	seen := map[string]bool{}
	add := func(d store.Dep) {
		key := d.Kind + "\x00" + d.Target
		if !seen[key] {
			seen[key] = true
			rec.Deps = append(rec.Deps, d)
		}
	}
	repo := normal(e.opt.Repo)
	under := func(p, root string) bool { return p == root || strings.HasPrefix(p, root+string(filepath.Separator)) }
	assetRoots := map[string]string{} // normalised path -> asset name
	for name, asset := range e.cfg.Assets {
		assetRoots[normal(filepath.Join(e.opt.Home, filepath.FromSlash(asset.Archive)))] = name
		if asset.Extract != nil {
			assetRoots[normal(e.extractDir(asset.Sha256))] = name
		}
	}
	assetOf := func(p string) string {
		for root, name := range assetRoots {
			if under(p, root) {
				return name
			}
		}
		return ""
	}
	toolchain := func(p string) bool {
		for _, prefix := range reply.Tool.Prefixes {
			if under(p, normal(prefix)) {
				return true
			}
		}
		return false
	}
	stage := normal(staging)
	var gitPaths []string
	for _, f := range append(append([]string{}, reply.Deps.Files...), reply.Modules...) {
		p := normal(f)
		switch {
		case under(p, stage):
		case strings.HasSuffix(p, ".pyc") && strings.Contains(p, "__pycache__"):
			// The cache of a module whose source is the dep.
		case under(p, repo):
			rel := filepath.ToSlash(p[len(repo)+1:])
			if !seen[DepGit+"\x00"+rel] {
				seen[DepGit+"\x00"+rel] = true
				gitPaths = append(gitPaths, rel)
			}
		case assetOf(p) != "":
			name := assetOf(p)
			add(store.Dep{Kind: DepAsset, Target: name, Value: e.assets[name]})
		case toolchain(p):
		default:
			sha, err := e.fileSha(f)
			if err != nil {
				sha = source.Absent
			}
			add(store.Dep{Kind: DepFile, Target: f, Value: sha})
		}
	}
	// The repository paths keep the case Git stores; the worker reports
	// the case the importer spelled, which on a case-insensitive volume
	// can differ, so each is matched against the index once here.
	gitPaths, err := e.gitCase(gitPaths)
	if err != nil {
		return nil, err
	}
	blobs, err := e.repo.Blobs(gitPaths, e.status)
	if err != nil {
		return nil, err
	}
	for _, rel := range gitPaths {
		rec.Deps = append(rec.Deps, store.Dep{Kind: DepGit, Target: rel, Value: blobs[rel]})
	}
	for _, d := range reply.Deps.Dirs {
		p := normal(d)
		switch {
		case under(p, stage), assetOf(p) != "", toolchain(p):
		case under(p, repo):
			rel := ""
			if p != repo {
				rel = filepath.ToSlash(p[len(repo)+1:])
			}
			v, err := listing(d)
			if err != nil {
				return nil, err
			}
			add(store.Dep{Kind: DepDir, Target: rel, Value: v})
		default:
			return nil, fmt.Errorf("action %s listed %s, which is neither the repository nor a pinned asset", spec.Name, d)
		}
	}
	for name, value := range reply.Deps.Env {
		v := unsetMark
		if value != nil {
			v = *value
		}
		add(store.Dep{Kind: DepEnv, Target: name, Value: v})
	}
	exe := reply.Tool.Executable
	add(store.Dep{Kind: DepTool, Target: exe, Value: toolIdentity(exe, reply.Tool.Version)})
	rec.Dirty = e.dirtyDeps(rec.Deps)
	sort.Slice(rec.Deps, func(i, j int) bool {
		if rec.Deps[i].Kind != rec.Deps[j].Kind {
			return rec.Deps[i].Kind < rec.Deps[j].Kind
		}
		return rec.Deps[i].Target < rec.Deps[j].Target
	})
	return rec, nil
}

/*
================
gitCase

Map each path to the spelling Git tracks it under (by case-folded match
against the dirty set and HEAD), so blob lookups and diffs meet it.
================
*/
func (e *Engine) gitCase(paths []string) ([]string, error) {
	if len(paths) == 0 {
		return nil, nil
	}
	out, err := exec.Command("git", "-C", e.opt.Repo, "ls-files", "-z", "--cached", "--others", "--exclude-standard").Output()
	e.repo.Calls++
	if err != nil {
		return nil, err
	}
	known := map[string]string{}
	for _, p := range strings.Split(string(out), "\x00") {
		known[strings.ToLower(p)] = p
	}
	mapped := make([]string, 0, len(paths))
	for _, p := range paths {
		if k, ok := known[strings.ToLower(p)]; ok {
			p = k
		}
		mapped = append(mapped, p)
	}
	sort.Strings(mapped)
	return mapped, nil
}

/*
================
adopt

Every staged output into the content store; its manifest, sorted.
================
*/
func (e *Engine) adopt(out string) ([]store.Output, error) {
	var outs []store.Output
	err := filepath.WalkDir(out, func(p string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		sha, err := e.blobs.Adopt(p)
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(out, p)
		outs = append(outs, store.Output{Path: filepath.ToSlash(rel), Sha: sha})
		return nil
	})
	return outs, err
}

/*
================
lay

Bring the output folder to an action's committed outputs: lay each output
whose published content differs, remove what the action no longer makes
(old is its previous outputs, nil on a hit), then mark it laid.
================
*/
func (e *Engine) lay(name string, old []store.Output) error {
	outs, err := e.db.Outputs(name)
	if err != nil {
		return err
	}
	paths := make([]string, 0, len(outs)+len(old))
	now := map[string]bool{}
	for _, o := range outs {
		paths = append(paths, o.Path)
		now[o.Path] = true
	}
	for _, o := range old {
		if !now[o.Path] {
			paths = append(paths, o.Path)
		}
	}
	published, err := e.db.Published(paths)
	if err != nil {
		return err
	}
	changes := map[string]string{}
	for _, o := range outs {
		if published[o.Path] == o.Sha {
			continue
		}
		if err := e.blobs.Lay(o.Sha, filepath.Join(e.opt.Out, filepath.FromSlash(o.Path))); err != nil {
			return err
		}
		changes[o.Path] = o.Sha
	}
	for _, o := range old {
		if !now[o.Path] && published[o.Path] != "" {
			os.Remove(filepath.Join(e.opt.Out, filepath.FromSlash(o.Path)))
			changes[o.Path] = ""
		}
	}
	if err := e.db.SetPublished(changes); err != nil {
		return err
	}
	return e.db.SetLaid(name)
}

/*
================
fileSha

A file's sha256, trusted from the last hash while its size and mtime
hold.
================
*/
func (e *Engine) fileSha(file string) (string, error) {
	info, err := os.Stat(file)
	if err != nil {
		return "", err
	}
	if sha, err := e.db.Verified(file, info.Size(), info.ModTime().UnixNano()); err != nil || sha != "" {
		return sha, err
	}
	f, err := os.Open(file)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return "", err
	}
	e.report.HashedBytes += n
	sha := hex.EncodeToString(h.Sum(nil))
	return sha, e.db.SetVerified(file, info.Size(), info.ModTime().UnixNano(), sha)
}

func envValue(name string) string {
	if v, ok := os.LookupEnv(name); ok {
		return v
	}
	return unsetMark
}

// toolIdentity is the interpreter's size, mtime and the version it
// reported; version is reused from the recorded value when checking.
func toolIdentity(exe, recorded string) string {
	info, err := os.Stat(exe)
	if err != nil {
		return "missing"
	}
	version := recorded
	if i := strings.LastIndex(recorded, "|"); i >= 0 {
		version = recorded[i+1:]
	}
	return fmt.Sprintf("%d|%d|%s", info.Size(), info.ModTime().UnixNano(), version)
}

// listing hashes a folder's sorted names.
func listing(dir string) (string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", err
	}
	h := sha256.New()
	for _, entry := range entries {
		io.WriteString(h, entry.Name()+"\x00")
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func normal(p string) string {
	abs, err := filepath.Abs(p)
	if err != nil {
		abs = p
	}
	abs = filepath.Clean(abs)
	// Windows and macOS volumes compare names without case; Linux does not.
	if runtime.GOOS == "windows" || runtime.GOOS == "darwin" {
		abs = strings.ToLower(abs)
	}
	return abs
}

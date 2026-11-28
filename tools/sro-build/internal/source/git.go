/*
===========================================================================

git.go - the repository's identity, from Git itself

Git already knows the content of every tracked file (its blob id) and
what changed between two revisions. The engine asks it, instead of
watching or hashing the tree:

	Status		HEAD and the dirty paths (modified, staged, untracked),
			one "git status" call
	Changed		the paths that differ between two revisions, one
			"git diff --name-only" call
	Blobs		the blob id of each named path: from the index for a clean
			path, "git hash-object" for a dirty one; only the paths an
			action depends on and that may have changed are asked about

A release build refuses a dirty tree (Status.Clean); a development build
keys dirty files by their working-copy content.

===========================================================================
*/
package source

import (
	"bytes"
	"fmt"
	"os/exec"
	"strings"
)

// Absent is the blob id of a path that does not exist.
const Absent = "absent"

// Repo is a Git working tree.
type Repo struct {
	Root string
	// Calls counts the git processes started, for the build report.
	Calls int
}

// Status is HEAD and the paths that differ from it.
type Status struct {
	Head  string
	Dirty map[string]bool
}

func (s Status) Clean() bool { return len(s.Dirty) == 0 }

func (r *Repo) git(stdin []byte, args ...string) ([]byte, error) {
	r.Calls++
	cmd := exec.Command("git", append([]string{"-C", r.Root}, args...)...)
	if stdin != nil {
		cmd.Stdin = bytes.NewReader(stdin)
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("git %s: %v: %s", strings.Join(args, " "), err, strings.TrimSpace(stderr.String()))
	}
	return out, nil
}

/*
================
Status

One "git status --porcelain=v2 --branch -z": the branch header carries
HEAD, each entry a dirty path (renames name both sides).
================
*/
func (r *Repo) Status() (Status, error) {
	out, err := r.git(nil, "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all")
	if err != nil {
		return Status{}, err
	}
	st := Status{Dirty: map[string]bool{}}
	fields := strings.Split(string(out), "\x00")
	for i := 0; i < len(fields); i++ {
		f := fields[i]
		switch {
		case strings.HasPrefix(f, "# branch.oid "):
			st.Head = strings.TrimPrefix(f, "# branch.oid ")
		case strings.HasPrefix(f, "1 "):
			// 1 XY sub mH mI mW hH hI path
			parts := strings.SplitN(f, " ", 9)
			st.Dirty[parts[8]] = true
		case strings.HasPrefix(f, "2 "):
			// 2 XY sub mH mI mW hH hI Xscore path, then the original path
			parts := strings.SplitN(f, " ", 10)
			st.Dirty[parts[9]] = true
			if i+1 < len(fields) {
				st.Dirty[fields[i+1]] = true
				i++
			}
		case strings.HasPrefix(f, "u "):
			parts := strings.SplitN(f, " ", 11)
			st.Dirty[parts[10]] = true
		case strings.HasPrefix(f, "? "):
			st.Dirty[strings.TrimPrefix(f, "? ")] = true
		}
	}
	if st.Head == "" || st.Head == "(initial)" {
		return st, fmt.Errorf("git status: %s has no commit", r.Root)
	}
	return st, nil
}

/*
================
Changed

The paths that differ between two revisions (both sides of a rename).
================
*/
func (r *Repo) Changed(from, to string) (map[string]bool, error) {
	changed := map[string]bool{}
	if from == to {
		return changed, nil
	}
	out, err := r.git(nil, "diff", "--name-only", "--no-renames", "-z", from, to)
	if err != nil {
		return nil, err
	}
	for _, p := range strings.Split(string(out), "\x00") {
		if p != "" {
			changed[p] = true
		}
	}
	return changed, nil
}

/*
================
Blobs

The blob id of each path now: a dirty path by its working-copy content
("git hash-object"), a clean one from HEAD ("git ls-tree"). A path that
does not exist is Absent.
================
*/
func (r *Repo) Blobs(paths []string, st Status) (map[string]string, error) {
	ids := make(map[string]string, len(paths))
	var clean, dirty []string
	for _, p := range paths {
		ids[p] = Absent
		if st.Dirty[p] {
			dirty = append(dirty, p)
		} else {
			clean = append(clean, p)
		}
	}
	if len(clean) > 0 {
		out, err := r.git(nil, append([]string{"ls-tree", "-z", "--full-tree", st.Head, "--"}, clean...)...)
		if err != nil {
			return nil, err
		}
		// mode SP type SP oid TAB path
		for _, entry := range strings.Split(string(out), "\x00") {
			tab := strings.IndexByte(entry, '\t')
			if tab < 0 {
				continue
			}
			meta := strings.Fields(entry[:tab])
			if len(meta) == 3 && meta[1] == "blob" {
				ids[entry[tab+1:]] = meta[2]
			}
		}
	}
	if len(dirty) > 0 {
		var present []string
		for _, p := range dirty {
			if exists(r.Root, p) {
				present = append(present, p)
			}
		}
		if len(present) > 0 {
			out, err := r.git([]byte(strings.Join(present, "\n")+"\n"), "hash-object", "--stdin-paths")
			if err != nil {
				return nil, err
			}
			for i, line := range strings.Fields(string(out)) {
				ids[present[i]] = line
			}
		}
	}
	return ids, nil
}

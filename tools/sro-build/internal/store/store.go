/*
===========================================================================

store.go - the engine's durable state, in one SQLite database

What the committed tree holds, what each action depended on, what the
published folder holds and where the change journal was last read. Every
commit is one transaction, so a build killed at any point leaves the
database at the last committed action.

The tree is layers, never a copy: layer 0 is the base, layer k is action
k's effect (a sha per path, "" for a removal). A lookup at action k is the
newest row below k for that path, one indexed read, so an action that
reruns sees exactly the tree the actions before it left, and a build
never loads the manifest whole.

===========================================================================
*/
package store

import (
	"database/sql"
	"errors"
	"fmt"
	"path"
	"strings"

	_ "modernc.org/sqlite"
)

const schema = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
CREATE TABLE IF NOT EXISTS layers (
	folded TEXT NOT NULL, layer INTEGER NOT NULL, path TEXT NOT NULL, sha TEXT NOT NULL,
	PRIMARY KEY (folded, layer)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS entries (
	parent TEXT NOT NULL, folded TEXT NOT NULL, layer INTEGER NOT NULL, name TEXT NOT NULL, dir INTEGER NOT NULL,
	PRIMARY KEY (parent, folded, layer)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS actions (
	name TEXT PRIMARY KEY, layer INTEGER NOT NULL, key TEXT NOT NULL, result TEXT NOT NULL, ran INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS deps (
	action TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, value TEXT NOT NULL,
	PRIMARY KEY (action, kind, target)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS deps_by_target ON deps (kind, target);
CREATE TABLE IF NOT EXISTS files (
	path TEXT PRIMARY KEY, frn INTEGER NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL, sha TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS files_by_frn ON files (frn);
CREATE TABLE IF NOT EXISTS folders (path TEXT PRIMARY KEY, frn INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS folders_by_frn ON folders (frn);
CREATE TABLE IF NOT EXISTS cursors (volume TEXT PRIMARY KEY, journal INTEGER NOT NULL, next INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS published (folded TEXT PRIMARY KEY, path TEXT NOT NULL, sha TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS pending (folded TEXT PRIMARY KEY, path TEXT NOT NULL) WITHOUT ROWID;
`

// Store is the open database. Its statements are prepared once.
type Store struct {
	DB *sql.DB
	// Counts of what a build asked of the database, for the smoke lines.
	Lookups, Listings int
	lookup, listing   *sql.Stmt
}

// Row is one path of an effect: Sha "" removes the path.
type Row struct {
	Path string
	Sha  string
}

// Dep is one thing an action depended on and the value it had.
type Dep struct {
	Kind, Target, Value string
}

/*
================
Open
================
*/
func Open(file string) (*Store, error) {
	db, err := sql.Open("sqlite", file)
	if err != nil {
		return nil, err
	}
	// One connection: the engine is one writer, and WAL readers would
	// only add contention for a single-process daemon.
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("store schema: %w", err)
	}
	s := &Store{DB: db}
	if s.lookup, err = db.Prepare(`SELECT path, sha FROM layers WHERE folded = ? AND layer < ? ORDER BY layer DESC LIMIT 1`); err != nil {
		return nil, err
	}
	if s.listing, err = db.Prepare(`SELECT folded, name, dir, layer FROM entries WHERE parent = ? AND layer < ? ORDER BY folded, layer DESC`); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Store) Close() error { return s.DB.Close() }

// Fold is the key a path is stored under: Windows paths compare without case.
func Fold(p string) string { return strings.ToLower(p) }

/*
================
Lookup

The sha a path holds below layer (the tree the actions before it left),
"" when it is absent or removed.
================
*/
func (s *Store) Lookup(p string, layer int) (string, error) {
	s.Lookups++
	var written, sha string
	err := s.lookup.QueryRow(Fold(p), layer).Scan(&written, &sha)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return sha, err
}

// Entry is one name in a folder listing.
type Entry struct {
	Name string
	Dir  bool
}

/*
================
List

A folder's names below layer, each as its newest row says; a file whose
newest row is a removal is not listed. ok is false for a folder no layer
below holds.
================
*/
func (s *Store) List(folder string, layer int) (entries []Entry, ok bool, err error) {
	s.Listings++
	rows, err := s.listing.Query(Fold(folder), layer)
	if err != nil {
		return nil, false, err
	}
	// The rows are read to the end before any lookup: the store holds one
	// connection, and a lookup while the listing is open would wait on it.
	var candidates []Entry
	seen := map[string]bool{}
	for rows.Next() {
		var folded, name string
		var dir, at int
		if err := rows.Scan(&folded, &name, &dir, &at); err != nil {
			rows.Close()
			return nil, false, err
		}
		ok = true
		if seen[folded] {
			continue
		}
		seen[folded] = true
		candidates = append(candidates, Entry{Name: name, Dir: dir == 1})
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, false, err
	}
	for _, entry := range candidates {
		if entry.Dir {
			entries = append(entries, entry)
			continue
		}
		child := entry.Name
		if folder != "" {
			child = folder + "/" + entry.Name
		}
		sha, err := s.Lookup(child, layer)
		if err != nil {
			return nil, false, err
		}
		if sha != "" {
			entries = append(entries, entry)
		}
	}
	return entries, ok || folder == "", nil
}

/*
================
WriteLayer

Replace one layer's rows with an effect, inside tx: the paths, and each
folder above them as a listing entry of its parent.
================
*/
func WriteLayer(tx *sql.Tx, layer int, effect []Row) error {
	if _, err := tx.Exec(`DELETE FROM layers WHERE layer = ?`, layer); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM entries WHERE layer = ?`, layer); err != nil {
		return err
	}
	putRow, err := tx.Prepare(`INSERT INTO layers (folded, layer, path, sha) VALUES (?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer putRow.Close()
	putEntry, err := tx.Prepare(`INSERT OR IGNORE INTO entries (parent, folded, layer, name, dir) VALUES (?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer putEntry.Close()
	for _, row := range effect {
		if _, err := putRow.Exec(Fold(row.Path), layer, row.Path, row.Sha); err != nil {
			return err
		}
		child, dir := row.Path, 0
		for {
			parent, name := path.Dir(child), path.Base(child)
			if parent == "." {
				parent = ""
			}
			if _, err := putEntry.Exec(Fold(parent), Fold(name), layer, name, dir); err != nil {
				return err
			}
			if parent == "" {
				break
			}
			child, dir = parent, 1
		}
	}
	return nil
}

/*
================
LayerPaths

The paths one layer names (what it changed), for materialisation.
================
*/
func LayerPaths(q interface {
	Query(string, ...any) (*sql.Rows, error)
}, layer int) ([]string, error) {
	rows, err := q.Query(`SELECT path FROM layers WHERE layer = ?`, layer)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var paths []string
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			return nil, err
		}
		paths = append(paths, p)
	}
	return paths, rows.Err()
}

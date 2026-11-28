/*
===========================================================================

store.go - the engine's durable state, in one SQLite database

	actions		one row per action that last succeeded: the Git revision
			its repository dependencies were verified at, and the
			repository paths that were dirty then
	deps		what each action depended on and the value each had
	outputs		the files each action produced, by content (sha256)
	published	what the output folder holds now, by content
	verified	pinned archives whose sha256 was checked, by size and
			mtime, so an unchanged archive is never hashed again

An action's rows change in one transaction (Commit), so a build killed at
any point leaves every action either as it last succeeded or absent.

===========================================================================
*/
package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"

	_ "modernc.org/sqlite"
)

const schema = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
CREATE TABLE IF NOT EXISTS actions (
	name TEXT PRIMARY KEY, head TEXT NOT NULL, dirty TEXT NOT NULL, laid INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS deps (
	action TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, value TEXT NOT NULL,
	PRIMARY KEY (action, kind, target)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS outputs (
	action TEXT NOT NULL, path TEXT NOT NULL, sha TEXT NOT NULL,
	PRIMARY KEY (action, path)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS outputs_by_path ON outputs (path);
CREATE TABLE IF NOT EXISTS published (path TEXT PRIMARY KEY, sha TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS verified (
	path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime INTEGER NOT NULL, sha TEXT NOT NULL);
`

// Store is the open database.
type Store struct{ DB *sql.DB }

// Dep is one thing an action depended on and the value it had.
type Dep struct{ Kind, Target, Value string }

// Output is one file an action produced.
type Output struct{ Path, Sha string }

// Action is one action's last successful record.
type Action struct {
	Name  string
	Head  string   // the revision its repository deps were verified at
	Dirty []string // the repository paths that were dirty then
	Deps  []Dep
	Laid  bool // its outputs reached the output folder after its commit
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
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("store schema: %w", err)
	}
	return &Store{DB: db}, nil
}

func (s *Store) Close() error { return s.DB.Close() }

/*
================
Load

An action's last successful record, or nil when it never succeeded.
================
*/
func (s *Store) Load(name string) (*Action, error) {
	var head, dirty string
	var laid int
	err := s.DB.QueryRow(`SELECT head, dirty, laid FROM actions WHERE name = ?`, name).Scan(&head, &dirty, &laid)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	a := &Action{Name: name, Head: head, Laid: laid == 1}
	if dirty != "" {
		a.Dirty = strings.Split(dirty, "\n")
	}
	rows, err := s.DB.Query(`SELECT kind, target, value FROM deps WHERE action = ?`, name)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var d Dep
		if err := rows.Scan(&d.Kind, &d.Target, &d.Value); err != nil {
			return nil, err
		}
		a.Deps = append(a.Deps, d)
	}
	return a, rows.Err()
}

/*
================
Outputs
================
*/
func (s *Store) Outputs(name string) ([]Output, error) {
	rows, err := s.DB.Query(`SELECT path, sha FROM outputs WHERE action = ? ORDER BY path`, name)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var outs []Output
	for rows.Next() {
		var o Output
		if err := rows.Scan(&o.Path, &o.Sha); err != nil {
			return nil, err
		}
		outs = append(outs, o)
	}
	return outs, rows.Err()
}

/*
================
Commit

Replace one action's record, deps and outputs in one transaction.
================
*/
func (s *Store) Commit(a *Action, outs []Output) error {
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, q := range []string{`DELETE FROM actions WHERE name = ?`, `DELETE FROM deps WHERE action = ?`, `DELETE FROM outputs WHERE action = ?`} {
		if _, err := tx.Exec(q, a.Name); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(`INSERT INTO actions (name, head, dirty) VALUES (?, ?, ?)`, a.Name, a.Head, strings.Join(a.Dirty, "\n")); err != nil {
		return err
	}
	dep, err := tx.Prepare(`INSERT INTO deps (action, kind, target, value) VALUES (?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer dep.Close()
	for _, d := range a.Deps {
		if _, err := dep.Exec(a.Name, d.Kind, d.Target, d.Value); err != nil {
			return err
		}
	}
	out, err := tx.Prepare(`INSERT INTO outputs (action, path, sha) VALUES (?, ?, ?)`)
	if err != nil {
		return err
	}
	defer out.Close()
	for _, o := range outs {
		if _, err := out.Exec(a.Name, o.Path, o.Sha); err != nil {
			return err
		}
	}
	return tx.Commit()
}

/*
================
Reverify

A hit moves the action's baseline to the current revision, so the next
build diffs from here. Its deps did not change, so they are kept.
================
*/
func (s *Store) Reverify(name, head string, dirty []string) error {
	_, err := s.DB.Exec(`UPDATE actions SET head = ?, dirty = ? WHERE name = ?`, head, strings.Join(dirty, "\n"), name)
	return err
}

/*
================
SetLaid
================
*/
func (s *Store) SetLaid(name string) error {
	_, err := s.DB.Exec(`UPDATE actions SET laid = 1 WHERE name = ?`, name)
	return err
}

/*
================
Forget

Drop an action's record (its outputs stay published until it reruns).
================
*/
func (s *Store) Forget(name string) error {
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, q := range []string{`DELETE FROM actions WHERE name = ?`, `DELETE FROM deps WHERE action = ?`, `DELETE FROM outputs WHERE action = ?`} {
		if _, err := tx.Exec(q, name); err != nil {
			return err
		}
	}
	return tx.Commit()
}

/*
================
Published

The sha the output folder holds at each path asked about ("" for none).
One indexed read per path: the published manifest is never loaded whole.
================
*/
func (s *Store) Published(paths []string) (map[string]string, error) {
	stmt, err := s.DB.Prepare(`SELECT sha FROM published WHERE path = ?`)
	if err != nil {
		return nil, err
	}
	defer stmt.Close()
	got := make(map[string]string, len(paths))
	for _, p := range paths {
		var sha string
		err := stmt.QueryRow(p).Scan(&sha)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		got[p] = sha
	}
	return got, nil
}

/*
================
SetPublished

Record what was laid ("" removes the path).
================
*/
func (s *Store) SetPublished(changes map[string]string) error {
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for p, sha := range changes {
		if sha == "" {
			_, err = tx.Exec(`DELETE FROM published WHERE path = ?`, p)
		} else {
			_, err = tx.Exec(`INSERT INTO published (path, sha) VALUES (?, ?) ON CONFLICT (path) DO UPDATE SET sha = excluded.sha`, p, sha)
		}
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}

/*
================
Verified / SetVerified

The sha256 recorded for a file at this size and mtime ("" when the file
moved since, or was never hashed).
================
*/
func (s *Store) Verified(path string, size, mtime int64) (string, error) {
	var sha string
	err := s.DB.QueryRow(`SELECT sha FROM verified WHERE path = ? AND size = ? AND mtime = ?`, path, size, mtime).Scan(&sha)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return sha, err
}

func (s *Store) SetVerified(path string, size, mtime int64, sha string) error {
	_, err := s.DB.Exec(`INSERT INTO verified (path, size, mtime, sha) VALUES (?, ?, ?, ?)
		ON CONFLICT (path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, sha = excluded.sha`, path, size, mtime, sha)
	return err
}

/*
===========================================================================

db.go - the SQLite authority store: open, layout version, quarantine

===========================================================================
*/

package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	_ "modernc.org/sqlite"
	"opensro.online/server/internal/domain"
)

// The persistence engine uses SQLite in WAL mode, one row per entity,
// and one transaction per committed operation. The store contract is unchanged:
// one commit door, an operation is on disk wholly applied or wholly
// absent, boot fails closed, runtime write failures fail open and loud -
// only the mechanism moved from "marshal the whole world + atomic rename"
// (O(world) CPU and I/O plus an fsync per gameplay op) to "upsert the
// touched rows in a transaction" (O(delta)).
//
// Durability posture: synchronous=NORMAL under WAL makes every commit
// durable against process death (process killers, crashes, supervisor
// restarts); power-loss durability is bounded
// by WAL checkpoints (the background checkpoint in wal_checkpoint.go,
// boot, clean shutdown).
// SRO_AUTHORITY_SYNC_FULL=1 opts into synchronous=FULL for full
// power-loss durability at ~1 fsync per commit.
//
// Engine choice rationale: single-writer WAL SQLite
// sustains 10k-50k write tx/s on NVMe - orders of magnitude above a
// single-shard gateway's op rate; the store's commit door is already the
// single writer, so SQLite's one-writer constraint costs nothing. The
// reference emulators (TrinityCore/MaNGOS) persist to MySQL every 90s-15m
// per character, i.e. WEAKER durability than this door; retail vSRO needs
// networked MSSQL because its topology is many PROCESSES sharing one DB,
// which this single-process gateway does not have. MongoDB was
// disqualified: multi-document transactions (the drop/pickup atomicity
// contract) require a replica set - a standalone mongod refuses them.
// If the deployment later needs multiple gateway processes sharing one
// authority, the plain SQL schema can move to a network database without
// changing domain ownership.
const (
	// DBFileName is the authority database.
	DBFileName = "state.db"
	// DBBakFileName is the previous-generation copy (copyDatabase after boot,
	// once per successful main-file load, following one-generation retention).
	DBBakFileName = DBFileName + ".bak"

	// EnvSyncFull opts into PRAGMA synchronous=FULL (power-loss-durable
	// commits at ~1 fsync each).
	EnvSyncFull = "SRO_AUTHORITY_SYNC_FULL"
)

// dbSchema creates a fresh current-layout database. An existing database must
// already hold a layout inside the read window (CurrentLayoutVersion through
// StoreReadHeadroom more); the only change boot makes is adding the empty
// tables of additive layout steps inside that window (layout_steps.go).
const mallAccountsSchema = `
CREATE TABLE IF NOT EXISTS mall_accounts (
  account_id TEXT PRIMARY KEY,
  silk INTEGER NOT NULL CHECK (silk BETWEEN 0 AND 4294967295),
  gift_silk INTEGER NOT NULL CHECK (gift_silk BETWEEN 0 AND 4294967295),
  points INTEGER NOT NULL CHECK (points BETWEEN 0 AND 4294967295)
) WITHOUT ROWID;
`

// mallEarnedSilkSchema is layout 15's wallet half (port-only, #4133):
// the earned balance beside mall_accounts, whose silk column is granted
// silk from this layout on. A wallet without a row here holds no earned
// silk, so every balance that predates the split reads as granted, as
// the migration rule requires - no existing row is rewritten.
const mallEarnedSilkSchema = `
CREATE TABLE IF NOT EXISTS mall_earned_silk (
  account_id TEXT PRIMARY KEY,
  earned_silk INTEGER NOT NULL CHECK (earned_silk BETWEEN 0 AND 4294967295)
) WITHOUT ROWID;
`

// silkHistoryEarnedSchema is layout 15's history half: the earned part
// of one silk_history row's silk charge, keyed by that row's seq. A use
// or credit without a row here spent or granted no earned silk, so rows
// recorded before the split read as all granted.
const silkHistoryEarnedSchema = `
CREATE TABLE IF NOT EXISTS silk_history_earned (
  seq INTEGER PRIMARY KEY,
  earned_silk INTEGER NOT NULL CHECK (earned_silk BETWEEN 0 AND 4294967295)
);
`

// betaSilkProgressSchema is layout 16 (port-only, #4429): the hourly
// beta silk clock's uncredited in-world time per account, so a GameWorld
// restart resumes an unfinished hour instead of dropping it. An account
// without a row has earned nothing toward its next credit.
const betaSilkProgressSchema = `
CREATE TABLE IF NOT EXISTS beta_silk_progress (
  account_id TEXT PRIMARY KEY,
  earned_ms INTEGER NOT NULL CHECK (earned_ms >= 0)
) WITHOUT ROWID;
`

const dbSchema = mallAccountsSchema + mallEarnedSilkSchema + silkHistoryEarnedSchema + betaSilkProgressSchema + marketSchema + accountStorageSchema + fortressSchema + fortressSiegeObjectSchema + allianceSchema + guildWarSchema + fortressItemForgeSchema + uniqueKillsSchema + economyLedgerSchema + economyBucketSchema + itemLedgerSchema + grantDaySchema + referralSchema + nameReservationsSchema + silkHistorySchema + tradeHistorySchema + caravanAgentSchema + caravanEscortDaySchema + activityHonorSchema + guildGPHistorySchema + `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS characters (
  division   TEXT    NOT NULL,
  id         INTEGER NOT NULL,
  name_lower TEXT    NOT NULL,
  record     TEXT    NOT NULL,
  PRIMARY KEY (division, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_characters_name
  ON characters (division, name_lower);
CREATE TABLE IF NOT EXISTS deleted_characters (
  division TEXT    NOT NULL,
  seq      INTEGER NOT NULL,
  record   TEXT    NOT NULL,
  PRIMARY KEY (division, seq)
);
CREATE TABLE IF NOT EXISTS ground_items (
  division TEXT    NOT NULL,
  gid      INTEGER NOT NULL,
  record   TEXT    NOT NULL,
  PRIMARY KEY (division, gid)
);
CREATE TABLE IF NOT EXISTS next_char_id (
  division TEXT PRIMARY KEY,
  next_id  INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS next_guild_id (
  division TEXT PRIMARY KEY,
  next_id  INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS memos (
  division TEXT    NOT NULL,
  char_id  INTEGER NOT NULL,
  seq      INTEGER NOT NULL,
  record   TEXT    NOT NULL,
  PRIMARY KEY (division, char_id, seq)
);
CREATE TABLE IF NOT EXISTS guilds (
  division TEXT    NOT NULL,
  guild_id INTEGER NOT NULL,
  record   TEXT    NOT NULL,
  PRIMARY KEY (division, guild_id)
);
CREATE TABLE IF NOT EXISTS guild_members (
  division TEXT    NOT NULL,
  guild_id INTEGER NOT NULL,
  char_id  INTEGER NOT NULL,
  record   TEXT    NOT NULL,
  seq      INTEGER NOT NULL,
  PRIMARY KEY (division, guild_id, char_id)
);
CREATE TABLE IF NOT EXISTS training_camps (
  division TEXT    NOT NULL,
  camp_id  INTEGER NOT NULL,
  record   TEXT    NOT NULL,
  PRIMARY KEY (division, camp_id)
);
CREATE TABLE IF NOT EXISTS training_camp_members (
  division TEXT    NOT NULL,
  camp_id  INTEGER NOT NULL,
  char_id  INTEGER NOT NULL,
  record   TEXT    NOT NULL,
  seq      INTEGER NOT NULL,
  PRIMARY KEY (division, camp_id, char_id)
);
`

// metaKey* are the meta table's fixed keys.
const (
	metaKeySchemaVersion = "schemaVersion"
	metaKeyLayoutVersion = "layoutVersion"
	metaKeyGidCounter    = "gidCounter"
	metaKeyUpdatedAtMs   = "updatedAtMs"
)

// CurrentLayoutVersion identifies the physical table layout this binary
// writes; it opens that layout and the StoreReadHeadroom newer ones, whose
// extra tables it never reads or writes. It is independent from
// CurrentVersion, which identifies the JSON character-record schema. Adding
// a table bumps this value and adds a classified step to layoutSteps
// (layout_steps.go): an additive one is created at boot inside the read
// window, anything else needs the reviewed offline upgrade before
// deployment. sro-authority-upgrade preserves
// layout-4 records while adding the empty mall currency and warehouse tables
// for layout 5, the empty fortress and union tables for layout 6, the
// guild-war tables for layout 7 and the fortress production table for
// layout 8, the unique-kill record for layout 9, the economy ledger for
// layout 10, the name-reservation table for layout 11, the silk-history
// table for layout 12, the trade-history table for layout 13, the AI
// caravan memory and route-heat tables for layout 14, the earned-silk
// wallet and silk-history split tables for layout 15, the beta silk
// hour-progress table for layout 16, the AI caravan escort-day
// ledger for layout 17, the Activity Honor tables for layout 18 and
// the fortress siege-object table for layout 19 and the guild GP
// history table for layout 20 (authority_upgrade.go).
// The release receiver runs it.
const CurrentLayoutVersion = 20

// writerLockOption makes a handle's transactions begin with the write lock.
const writerLockOption = "?_txlock=immediate"

/*
==================
connectDB

connectDB opens a single-connection handle without changing durable
database settings. Startup uses it to validate an existing database before
adopting or configuring it.
==================
*/
func connectDB(path string) (*sql.DB, error) {
	return connect(path)
}

/*
==================
connectWriterDB

connectDB for the store's own handle, whose transactions are saves. Each
takes the write lock when it begins. A save that read a row first held a
reader's lock, and SQLite refuses to raise that beside another writer (the
WAL reset, a backup) at once, without the busy wait: the save was lost.
==================
*/
func connectWriterDB(path string) (*sql.DB, error) {
	return connect(path + writerLockOption)
}

/*
==================
connect
==================
*/
func connect(source string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", source)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec("PRAGMA busy_timeout=5000"); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("PRAGMA busy_timeout=5000: %w", err)
	}
	return db, nil
}

// configureDB applies the runtime durability settings after a database has
// proven current and internally coherent.
/*
================
configureDB
================
*/
func configureDB(db *sql.DB) error {
	pragmas := []string{"PRAGMA journal_mode=WAL", "PRAGMA synchronous=" + sqliteSynchronous(),
		// #2142 slice 0: the checkpoint leaves the commit. The writer
		// never auto-checkpoints inside a transaction; wal_checkpoint.go
		// copies the frames on its own handle between commits, and the
		// size limit bounds the WAL a finished checkpoint leaves behind
		// for reuse.
		"PRAGMA wal_autocheckpoint=0",
		fmt.Sprintf("PRAGMA journal_size_limit=%d", walJournalSizeLimitBytes)}
	if !flushToMedia() {
		// Without media flushes the journal switch must not run under the
		// connection's default FULL level, which syncs the rollback journal.
		pragmas[0], pragmas[1] = pragmas[1], pragmas[0]
	}
	for _, pragma := range pragmas {
		if _, err := db.Exec(pragma); err != nil {
			return fmt.Errorf("%s: %w", pragma, err)
		}
	}
	return nil
}

// openDB creates a runtime-configured handle for a new database or an
// already-validated one.
/*
================
openDB
================
*/
func openDB(path string) (*sql.DB, error) {
	db, err := connectWriterDB(path)
	if err != nil {
		return nil, err
	}
	if err := configureDB(db); err != nil {
		_ = db.Close()
		return nil, err
	}
	return db, nil
}

// ensureSchema applies the idempotent schema.
/*
================
ensureSchema
================
*/
func ensureSchema(db *sql.DB) error {
	_, err := db.Exec(dbSchema)
	return err
}

// quickCheck runs SQLite's integrity probe; any answer but "ok" is
// corruption. The context bounds it (#3186): this is the one boot step
// that scales with the database's history, and an interrupt must end
// it, not wait for it.
/*
================
quickCheck
================
*/
func quickCheck(ctx context.Context, db *sql.DB) error {
	var verdict string
	if err := db.QueryRowContext(ctx, "PRAGMA quick_check(1)").Scan(&verdict); err != nil {
		return err
	}
	if verdict != "ok" {
		return fmt.Errorf("quick_check: %s", verdict)
	}
	return nil
}

/*
==================
dbSidecars

dbSidecars are the WAL-mode companion files that must move with the
database on quarantine: leaving a stale -wal beside a restored main
file would replay old frames into the wrong generation.
==================
*/
func dbSidecars(path string) []string {
	return []string{path + dbSidecarWAL, path + dbSidecarSHM}
}

// dbSidecarWAL and dbSidecarSHM are SQLite's companion suffixes: it pairs
// <main>-wal and <main>-shm with <main> and nothing else.
const (
	dbSidecarWAL = "-wal"
	dbSidecarSHM = "-shm"
)

/*
================
quarantineDB

Renames the database AND its sidecars aside. Each sidecar keeps SQLite's
own suffix on the quarantined name (<dest>-wal), so opening the
quarantined copy for triage replays its WAL frames like the original.
================
*/
func quarantineDB(path string, now time.Time) (string, error) {
	dest, err := quarantine(path, now)
	if err != nil {
		return "", err
	}
	for _, sidecar := range dbSidecars(path) {
		if _, statErr := os.Stat(sidecar); statErr == nil {
			if err := os.Rename(sidecar, dest+strings.TrimPrefix(sidecar, path)); err != nil {
				return "", fmt.Errorf("quarantining database sidecar %s: %w", sidecar, err)
			}
		}
	}
	return dest, nil
}

// removeDBSidecars deletes stale sidecars (used before restoring a bak
// copy into place: the bak is a compact checkpointed image with no WAL).
/*
================
removeDBSidecars
================
*/
func removeDBSidecars(path string) {
	for _, sidecar := range dbSidecars(path) {
		os.Remove(sidecar)
	}
}

// loadedDB is the in-memory result of a validated current-schema read.
/*
================
loadedDB

Validated database records adopted together during startup.
================
*/
type loadedDB struct {
	characters   map[string][]*domain.Character
	deleted      map[string][]json.RawMessage
	ground       map[string][]domain.GroundItemRecord
	mailboxes    map[string]map[int64][]domain.LetterRecord
	guilds       map[string]map[int64]domain.GuildRecord
	guildMembers map[string]map[int64][]domain.GuildMemberRecord
	// guildGPHistory is layout 20's plane (#3917): a store loaded
	// below it keeps the map empty.
	guildGPHistory map[guildKey][]domain.GuildGPHistoryEntry
	camps          map[string]map[int64]domain.TrainingCampRecord
	campMembers    map[string]map[int64][]domain.TrainingCampMemberRecord
	// nameReservations is layout 11's plane (name_reservation.go):
	// division -> lower-cased name -> the reservation row.
	nameReservations map[string]map[string]NameReservation
	meta             Meta
	// version and layout are the meta stamps as stored: at least the
	// binary's, newer inside the read window (StoreReadHeadroom).
	version int
	layout  int
	// halloweenSeeded reports the meta plane was derived at this load
	// (no halloweenBoxes row: seedHalloweenBoxes over the legacy
	// counts), so its bytes are not the disk's until a commit writes
	// the row; adoptDB flags the plane for the first commit.
	halloweenSeeded bool
	// sookArenaSeeded is the same report for the survival arena's
	// account plane (seedSookArenaAccounts, #3322).
	sookArenaSeeded bool
	// residues are the unknown fields of the rows the commit rewrites
	// from the store's own state (json.go, #3090).
	residues recordResidues
}

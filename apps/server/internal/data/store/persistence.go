/*
===========================================================================

persistence.go - durable authority commits, write health and backups

===========================================================================
*/
package store

import (
	"crypto/sha256"
	"database/sql"
	"fmt"
	"os"
	"sort"
	"strings"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/platform/jsonscratch"
)

// Persistence is the store's single SQLite commit boundary. Domain mutation
// files only mark dirty state and enter this door while holding Store.mu.
/*
================
commitLocked
================
*/
func (s *Store) commitLocked(label string) {
	_ = s.commitCheckedLocked(label)
}

/*
================
commitCheckedLocked

commitLocked for a caller that acts on the outcome.
================
*/
func (s *Store) commitCheckedLocked(label string) error {
	s.mu.name(label)
	// Every door noted its rows when it finished (finishDoorLocked); a
	// door still open here is a writer that never finished one.
	s.closeUnclosedDoorLocked()
	// Every record this commit carries moves its write epoch, so a
	// writer outside the door lifecycle (the ownership transfer marks
	// the change set directly) retires exactly its own
	// records' cached copies; the scoped doors also count at mutation
	// time, which is what retires a deferred write before its flush.
	if s.changes.all {
		s.noteRosterWriteLocked()
	} else {
		for c := range s.changes.characters {
			s.noteCharacterWriteLocked(c)
		}
	}
	if err := s.prepareDurableLocked(); err != nil {
		s.recordWriteFailureLocked(label, err)
		return err
	}
	err := s.commitOnceLocked(label)
	s.applyNow = false
	if err != nil {
		s.recordWriteFailureLocked(label, err)
		return err
	}
	s.changes = newChangeSet()
	// The asynchronous writer retries a failing batch in place; its
	// failure reaches Health here, at the next commit, because the writer
	// never takes the store lock (commit_writer.go). The door itself
	// succeeded: its batch is queued and will be written.
	if s.writer != nil {
		if failure := s.writer.lastFailure(); failure.attempts > 0 {
			s.recordWriteFailureLocked(label, failure.err)
			return nil
		}
	}
	s.recordWriteSuccessLocked()
	return nil
}

// commitOnceLocked performs one transactional commit attempt.
/*
================
commitOnceLocked

One timed attempt: the phases commitTxLocked measures and the total are
recorded under label (lock_timing.go), success or not.
================
*/
func (s *Store) commitOnceLocked(label string) error {
	var phases commitPhaseDurations
	var rows commitRowCounts
	start := s.mu.now()
	err := s.commitTxLocked(&phases, &rows)
	phases[commitPhaseTotal] = s.mu.now().Sub(start)
	s.commits.record(label, phases, rows)
	return err
}

/*
================
committedCharacterKey

One character row's identity for the committed-record digests: stable
across the record replacement an offline door performs, unlike the
record pointer.
================
*/
type committedCharacterKey struct {
	division string
	id       int64
}

/*
================
commitRowCounts

The character rows one commit attempt wrote, and the dirty rows it
skipped because their bytes still matched the last committed digest.
================
*/
type commitRowCounts struct {
	written     int64
	skipped     int64
	metaWritten int64
	metaSkipped int64
}

/*
================
commitTxLocked
================
*/
func (s *Store) commitTxLocked(phases *commitPhaseDurations, rows *commitRowCounts) error {
	if s.commitFail != nil {
		return s.commitFail
	}
	if s.db == nil {
		return fmt.Errorf("authority database is not open")
	}

	// The ground plane re-persists only when its revision advanced, and
	// then only the rows that changed (ground_changes.go).
	ground := s.takeGroundChangesLocked()

	// The build half (#2802): everything below up to the apply reads the
	// planes and records statements into the batch; nothing touches the
	// database until apply (commit_batch.go).
	begun := s.mu.now()
	tx := &commitBatch{}
	// The meta planes marshal whole, but only when a door touched the
	// plane since the last commit (#3164): an untouched plane's bytes
	// are its retained digest's by construction, and re-deriving them
	// on every commit - marshal, string copy, hash, discard - was the
	// commit path's largest flat allocation (the halloween plane keeps
	// an entry per account forever). A touched plane still takes the
	// digest skip: bytes matching the last committed digest are not
	// rewritten (#1943 W2). Digests stage here and are retained only
	// once the transaction commits (below). The updated-at stamp is
	// the commit's own time and is written every time; the schema and
	// layout stamps are build constants and take the same skip.
	stagedMeta := map[string][32]byte{}
	if err := s.commitMetaPlaneTx(tx, stagedMeta, rows, metaKeyTradeRewards, s.changes.tradeRewards,
		len(s.meta.TradeRewards) > 0, func() (string, error) {
			return tradeRewardsRecord(s.meta.TradeRewards, s.residues.planes[metaKeyTradeRewards])
		}); err != nil {
		return err
	}
	if err := s.commitMetaPlaneTx(tx, stagedMeta, rows, metaKeyJobRankings, s.changes.jobRankings,
		len(s.meta.JobRankings) > 0, func() (string, error) {
			return jobRankingsRecord(s.meta.JobRankings, s.residues.planes[metaKeyJobRankings])
		}); err != nil {
		return err
	}
	if err := s.commitMetaPlaneTx(tx, stagedMeta, rows, metaKeyWinterMissions, s.changes.winterMissions,
		len(s.meta.WinterMissions) > 0, func() (string, error) {
			return winterMissionsRecord(s.meta.WinterMissions, s.residues.planes[metaKeyWinterMissions])
		}); err != nil {
		return err
	}
	if err := s.commitMetaPlaneTx(tx, stagedMeta, rows, metaKeyServerMissions, s.changes.serverMissions,
		len(s.meta.ServerMissions) > 0, func() (string, error) {
			return serverMissionsRecord(s.meta.ServerMissions, s.residues.planes[metaKeyServerMissions])
		}); err != nil {
		return err
	}
	if err := s.commitMetaPlaneTx(tx, stagedMeta, rows, metaKeyTempleReputation, s.changes.templeReputation,
		len(s.meta.TempleReputation) > 0, func() (string, error) {
			return templeReputationRecord(s.meta.TempleReputation, s.residues.planes[metaKeyTempleReputation])
		}); err != nil {
		return err
	}
	if err := s.commitMetaPlaneTx(tx, stagedMeta, rows, metaKeyItemRecords, s.changes.itemRecords,
		s.meta.ItemRecords.Next != 0, func() (string, error) {
			return itemRecordsRecord(s.meta.ItemRecords)
		}); err != nil {
		return err
	}
	if err := s.commitMetaPlaneTx(tx, stagedMeta, rows, metaKeyHalloweenBoxes, s.changes.halloweenBoxes,
		len(s.meta.HalloweenBoxes) > 0, func() (string, error) {
			return halloweenBoxesRecord(s.meta.HalloweenBoxes, s.residues.planes[metaKeyHalloweenBoxes])
		}); err != nil {
		return err
	}
	if err := s.commitMetaPlaneTx(tx, stagedMeta, rows, metaKeySookArenaAccounts, s.changes.sookArenaAccounts,
		len(s.meta.SookArenaAccounts) > 0, func() (string, error) {
			return sookArenaAccountsRecord(s.meta.SookArenaAccounts, s.residues.planes[metaKeySookArenaAccounts])
		}); err != nil {
		return err
	}

	if err := s.upsertMetaRowTx(tx, stagedMeta, rows, metaKeySchemaVersion, fmt.Sprintf("%d", s.schemaStamp)); err != nil {
		return err
	}
	// The layout stamp rides every commit like the schema stamp above.
	if err := s.upsertMetaRowTx(tx, stagedMeta, rows, metaKeyLayoutVersion, fmt.Sprintf("%d", s.layoutStamp)); err != nil {
		return err
	}
	if err := upsertMetaTx(tx, metaKeyUpdatedAtMs, fmt.Sprintf("%d", s.now().UnixMilli())); err != nil {
		return err
	}

	// Digests of the character rows this attempt writes, staged here
	// and retained only once the transaction commits (below).
	stagedDigests := map[committedCharacterKey][32]byte{}
	stagedRows := map[committedCharacterKey]*domain.Character{}
	rowCommit := characterRowCommit{tx: tx, scratch: &s.encodeScratch, committed: s.committedDigests,
		staged: stagedDigests, rows: rows, now: s.mu.now, encode: &phases[commitPhaseEncode],
		committedRows: s.committedRows, stagedRows: stagedRows, residues: s.residues.characters, bags: &s.bags}
	// The attempt's prepared character upsert (#1943 W3) goes back
	// with the attempt, committed or rolled back.
	defer rowCommit.close()
	if s.changes.all {
		for divisionID, records := range s.characters {
			for _, c := range records {
				if err := upsertTimedTx(&rowCommit, divisionID, c); err != nil {
					return err
				}
			}
		}
		for divisionID := range s.meta.NextCharID {
			s.changes.nextCharID[divisionID] = true
		}
		for divisionID := range s.meta.NextGuildID {
			s.changes.nextGuildID[divisionID] = true
		}
	} else {
		for c := range s.changes.characters {
			divisionID, known := s.charDivision[c]
			if !known {
				return fmt.Errorf("dirty character %q has no division binding", c.Name)
			}
			if err := upsertTimedTx(&rowCommit, divisionID, c); err != nil {
				return err
			}
		}
	}

	for divisionID := range s.changes.nextCharID {
		if _, err := tx.Exec("INSERT INTO next_char_id (division, next_id) VALUES (?, ?) ON CONFLICT(division) DO UPDATE SET next_id = excluded.next_id", divisionID, s.meta.NextCharID[divisionID]); err != nil {
			return err
		}
	}

	for divisionID := range s.changes.nextGuildID {
		if _, err := tx.Exec("INSERT INTO next_guild_id (division, next_id) VALUES (?, ?) ON CONFLICT(division) DO UPDATE SET next_id = excluded.next_id", divisionID, s.meta.NextGuildID[divisionID]); err != nil {
			return err
		}
	}

	if s.changes.all {
		// The unscoped door does not know whether fn touched a mailbox;
		// rewriting them all is the same lossless answer the character
		// rows take (mailboxes are capped at 20 rows each).
		for divisionID, boxes := range s.mailboxes {
			for charID, mailbox := range boxes {
				if err := replaceMailboxTx(tx, divisionID, charID, mailbox); err != nil {
					return err
				}
			}
		}
	} else {
		for key := range s.changes.mailboxes {
			if err := replaceMailboxTx(tx, key.division, key.charID, s.mailboxes[key.division][key.charID]); err != nil {
				return err
			}
		}
	}

	if s.changes.all {
		// Same lossless answer as the mailbox plane above: the unscoped
		// door does not know whether fn touched a guild, and a guild's
		// member set is bounded by the client's u8 member count.
		for divisionID, guilds := range s.guilds {
			for guildID, guild := range guilds {
				if err := replaceGuildTx(tx, divisionID, guildID, guild, s.guildMembers[divisionID][guildID], &s.residues); err != nil {
					return err
				}
			}
		}
	} else {
		for key := range s.changes.guilds {
			guild, ok := s.guilds[key.division][key.guildID]
			if !ok {
				return fmt.Errorf("dirty guild %s/%d has no live row", key.division, key.guildID)
			}
			if err := replaceGuildTx(tx, key.division, key.guildID, guild, s.guildMembers[key.division][key.guildID], &s.residues); err != nil {
				return err
			}
		}
	}

	// Dissolved guilds are DELETE-only and run on BOTH paths: the
	// dirtyAll sweep above iterates the live maps, which a dissolved
	// guild has already left, so nothing else would ever remove its
	// rows. The set is retained on a failed commit like every other
	// dirty flag (D5) and cleared only on success.
	for key := range s.changes.dissolvedGuild {
		if err := deleteGuildTx(tx, key.division, key.guildID, &s.residues); err != nil {
			return err
		}
	}

	// Guild GP history (#3917): whole-list replace per dirty key,
	// beside the guild rows it belongs to (deleteGuildTx above takes
	// a dissolved guild's history with it).
	if err := s.flushGuildGPHistoryTx(tx); err != nil {
		return err
	}

	// Training camps: the guild plane's commit shape exactly (whole-camp
	// replace per dirty key; the unscoped dirtyAll sweep rewrites every
	// live camp - the same lossless answer as the mailbox plane).
	if s.changes.all {
		for divisionID, camps := range s.camps {
			for campID, camp := range camps {
				if err := replaceCampTx(tx, divisionID, campID, camp, s.campMembers[divisionID][campID], &s.residues); err != nil {
					return err
				}
			}
		}
	} else {
		for key := range s.changes.camps {
			camp, ok := s.camps[key.division][key.campID]
			if !ok {
				return fmt.Errorf("dirty training camp %s/%d has no live row", key.division, key.campID)
			}
			if err := replaceCampTx(tx, key.division, key.campID, camp, s.campMembers[key.division][key.campID], &s.residues); err != nil {
				return err
			}
		}
	}

	for key := range s.changes.dissolvedCamp {
		if err := deleteCampTx(tx, key.division, key.campID, &s.residues); err != nil {
			return err
		}
	}

	if ground != nil {
		if err := writeGroundChangesTx(tx, &s.encodeScratch, s.ground.loadedRecords, ground, s.residues.ground); err != nil {
			return err
		}
	}

	// The commit check: every staged character's change must be what its
	// noted rows say (ledger_door.go); what they do not explain is written
	// as undeclared beside them.
	s.reconcileStagedLocked(stagedRows)
	if err := flushLedgerTx(tx, s.ledger.pending); err != nil {
		return err
	}
	if err := flushLedgerItemsTx(tx, s.ledger.items); err != nil {
		return err
	}
	if err := flushGachaEventsTx(tx, s.items.cards); err != nil {
		return err
	}
	if err := flushAlchemyTx(tx, s.items.alchemy); err != nil {
		return err
	}
	if err := flushItemLedgerTx(tx, s.items.pending); err != nil {
		return err
	}
	// The trade rows noted by this attempt's doors ride the same
	// transaction (trade_history.go); a failed commit keeps them pending.
	trades := s.snapshotPendingTrades()
	if err := flushTradeHistoryTx(tx, trades); err != nil {
		return err
	}
	if err := pruneTradeHistoryTx(tx, s.now()); err != nil {
		return err
	}
	// The Activity Honor ledger rows and the balances they record ride
	// the same transaction (activity_honor.go).
	honorRows := s.snapshotPendingHonor()
	if err := flushHonorLedgerTx(tx, honorRows); err != nil {
		return err
	}
	honorBalances := s.snapshotDirtyHonor()
	if err := flushHonorBalancesTx(tx, honorBalances); err != nil {
		return err
	}
	built := s.mu.now().Sub(begun) - phases[commitPhaseEncode]
	if s.writer != nil && !s.applyNow {
		// Asynchronous (commit_writer.go): the batch is the disk's next
		// write once queued, so everything below retains it as committed.
		// The sqlite phase is the wait for a queue slot, the only disk
		// time the lock still sees.
		waited := s.mu.now()
		s.queuedSeq = s.writer.enqueue(tx, s.beforeSQLiteCommit)
		phases[commitPhaseStatements] = built
		phases[commitPhaseSQLite] = s.mu.now().Sub(waited)
	} else {
		statements, committed, err := tx.apply(batchApply{db: s.db, statements: &s.commitStatements, now: s.mu.now, beforeCommit: s.beforeSQLiteCommit})
		// The statements phase keeps its meaning: everything but encoding
		// before the SQLite commit, now the recording plus the apply's run.
		phases[commitPhaseStatements] = built + statements
		phases[commitPhaseSQLite] = committed
		if err != nil {
			return err
		}
	}
	// The whole dirty set is written: rows a deferred door left are on disk.
	s.batch.pending = false
	s.countLedgerRows(s.ledger.pending)
	s.countUndeclaredItemRows(s.items.pending)
	s.ledger.pending = nil
	s.ledger.items = nil
	s.items.pending = nil
	s.items.cards = nil
	s.items.alchemy = nil
	s.forgetPendingTrades(len(trades))
	s.forgetPendingHonor(len(honorRows))
	s.forgetDirtyHonor(honorBalances)

	if ground != nil {
		s.retainGroundChangesLocked(ground)
	}
	for key, digest := range stagedDigests {
		s.committedDigests[key] = digest
	}
	for key, row := range stagedRows {
		s.committedRows[key] = row
	}
	for key, digest := range stagedMeta {
		s.committedMetaDigests[key] = digest
	}
	return nil
}

/*
================
upsertMetaRowTx

One meta row of a plane the commit rewrites whole: written only when
its bytes differ from the key's last committed digest, and then staged
so the digest is retained only if the transaction commits - the
character rows' discipline (commitRowCommit), so a rolled-back commit
leaves no digest describing bytes the disk does not hold.
================
*/
func (s *Store) upsertMetaRowTx(tx sqlExecer, staged map[string][32]byte, rows *commitRowCounts, key, value string) error {
	digest := sha256.Sum256([]byte(value))
	if committed, ok := s.committedMetaDigests[key]; ok && committed == digest {
		rows.metaSkipped++
		return nil
	}
	if err := upsertMetaTx(tx, key, value); err != nil {
		return err
	}
	rows.metaWritten++
	staged[key] = digest
	return nil
}

/*
================
Store::commitMetaPlaneTx

One whole-plane meta row for the commit. The plane is marshaled only
when a door touched it since the last commit (the change set's plane
flags, set where the plane is written: UpdateTrade, CloseJobWeek,
HalloweenAccount, SookArenaAccount). An untouched populated plane counts as skipped
without deriving its bytes (an unpopulated one has no row to skip,
exactly as its empty record counted before); a touched one marshals
(an empty plane still writes no row) and takes upsertMetaRowTx's
digest skip, so a touch that changed nothing writes nothing.
================
*/
func (s *Store) commitMetaPlaneTx(tx sqlExecer, staged map[string][32]byte, rows *commitRowCounts, key string, touched, populated bool, recordOf func() (string, error)) error {
	if !touched {
		if populated {
			rows.metaSkipped++
		}
		return nil
	}
	record, err := recordOf()
	if err != nil {
		return err
	}
	if record == "" {
		return nil
	}
	return s.upsertMetaRowTx(tx, staged, rows, key, record)
}

// recordWriteFailureLocked implements D5's fail-open-loud: first failure
// logs at Error, repeats rate-limit, Health carries the degradation.
/*
================
recordWriteFailureLocked
================
*/
func (s *Store) recordWriteFailureLocked(label string, err error) {
	if s.health.FailedWrites == 0 {
		s.health.FailingSince = s.now()
	}
	s.health.FailedWrites++
	s.health.LastError = fmt.Sprintf("%s: %v", label, err)
	s.publishHealthLocked()
	if s.health.FailedWrites == 1 || s.now().Sub(s.lastFailLogAt) >= failureLogInterval {
		s.lastFailLogAt = s.now()
		log.Errorf("store: PERSIST FAILING (%d failure(s) since %s) - op %q failed to commit; earlier failed mutations may remain in memory: %v",
			s.health.FailedWrites, s.health.FailingSince.Format(time.RFC3339), label, err)
	}
}

// recordWriteSuccessLocked heals the Health record after an outage.
/*
================
recordWriteSuccessLocked
================
*/
func (s *Store) recordWriteSuccessLocked() {
	if s.health.FailedWrites > 0 {
		log.Infof("store: persist recovered after %d failed write(s); the on-disk state is current again", s.health.FailedWrites)
	}
	s.health.FailedWrites = 0
	s.health.LastError = ""
	s.health.FailingSince = time.Time{}
	s.health.LastCommitAt = s.now()
	s.health.Commits++
	s.publishHealthLocked()
}

// BackupTo writes a transactionally consistent snapshot of the LAST
// COMMITTED generation to path (VACUUM INTO: compact, checkpointed, no
// sidecars). Operator backups and the acceptance suite's generation
// witnesses both ride this. Never call from inside a Mutate closure.
/*
================
BackupTo
================
*/
func (s *Store) BackupTo(path string) error {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.db == nil {
		return fmt.Errorf("no database open (nothing committed yet)")
	}
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	_, err := s.syncDBLocked().Exec("VACUUM INTO ?", path)
	return err
}

// FailCommits injects a commit failpoint (nil clears): every commit fails
// with err while set, exercising the D5 fail-open path. TEST SEAM for the
// cross-package acceptance suite; production never calls it.
/*
================
FailCommits
================
*/
func (s *Store) FailCommits(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.commitFail = err
}

// Close checkpoints and releases the database handle, then drops this
// instance's single-writer claim (the OS lock on authority.lock falls
// with the last in-process holder). Idempotent. Production calls Close only
// after the ticker, transport, and HTTP API have stopped, so no writer can
// race the final checkpoint. Tests and migration tools also use it to release
// Windows file handles. Close is terminal for this Store instance.
/*
================
Close
================
*/
func (s *Store) Close() {
	// The economy fold lane (#3187) stops before the lock is taken:
	// its write batches hold the lock briefly, so it is joined while
	// the lock is still free.
	if s.economyFold != nil {
		s.economyFold.stop()
		s.economyFold = nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	// The background checkpointer stops first (#2142 slice 0): its
	// last cycle must not race the TRUNCATE below, and it closes its
	// own handle between cycles, so this wait is the only join. It
	// takes no store door, so holding mu here cannot deadlock it.
	if s.checkpoints != nil {
		s.checkpoints.stop()
		s.checkpoints = nil
	}
	// The boot verifier is interrupted next: it reads through its own
	// connection and takes no store door either, and a stop must not
	// wait for a whole-file check or copy to finish.
	if s.verifier != nil {
		s.verifier.stop()
		s.verifier = nil
	}
	if s.db != nil {
		// A graceful stop never drops a tick: rows a deferred door left
		// (tickbatch.go) are written before the final checkpoint.
		_ = s.flushDeferredLocked()
		// Every queued batch is written before the final checkpoint.
		if s.writer != nil {
			s.writer.stop()
			s.writer = nil
		}
		if _, err := s.db.Exec("PRAGMA wal_checkpoint(TRUNCATE)"); err != nil {
			log.Warnf("store: wal_checkpoint at close failed: %v", err)
		}
		if err := s.db.Close(); err != nil {
			log.Warnf("store: closing the database failed: %v", err)
		}
		s.db = nil
	}
	if s.releaseClaim != nil {
		s.releaseClaim()
		s.releaseClaim = nil
	}
}

// DivisionIDs lists divisions with live characters, sorted (boot logs).
/*
================
DivisionIDs
================
*/
func (s *Store) DivisionIDs() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]string, 0, len(s.characters))
	for divisionID := range s.characters {
		out = append(out, divisionID)
	}
	sort.Strings(out)
	return out
}

/*
================
characterRowCommit

The character-row half of one commit attempt: the transaction, the
encoder scratch, the committed and staged digests, the row counts and
the encode clock every upsertTimedTx call of the attempt shares. It
also owns the attempt's one prepared character upsert (#1943 W3),
written through writeRow and released by close.
================
*/
type characterRowCommit struct {
	tx        sqlExecer
	upsert    *sql.Stmt
	scratch   *jsonscratch.Scratch
	committed map[committedCharacterKey][32]byte
	staged    map[committedCharacterKey][32]byte
	rows      *commitRowCounts
	now       func() time.Time
	encode    *time.Duration
	// committedRows and stagedRows are the staged digests' twin for
	// the section comparison (character_sections.go): the committed
	// copies a skip reads, and the fresh copies this attempt stages.
	committedRows map[committedCharacterKey]*domain.Character
	stagedRows    map[committedCharacterKey]*domain.Character
	// residues are the characters' stored unknown fields (json.go).
	residues map[committedCharacterKey]unknownFields
	// bags holds the bags' saved texts (character_bag.go).
	bags *bagTexts
}

/*
================
characterRowCommit::writeRow

One character row through the attempt's prepared upsert, prepared on
the first row written: a commit that writes no character row prepares
nothing (a skipped row never reaches here). Before W3 every row paid
tx.Exec's prepare again; on the real driver prepare-once took a
16-row write from 625us to 235us (opensro3's probe, #1943).
================
*/
func (w *characterRowCommit) writeRow(division string, c *domain.Character, record []byte) error {
	// string(record) is load-bearing: a []byte argument binds as a
	// blob and the row reads back wrong (the same binding
	// writeCharacterTx makes for the one-row doors). It also copies the
	// borrowed encode buffer, so a recorded statement keeps its bytes.
	args := []any{division, c.ID, strings.ToLower(c.Name), string(record)}
	preparer, ok := w.tx.(sqlPreparer)
	if !ok {
		// Into a commitBatch: recorded, and the apply prepares it once.
		_, err := w.tx.Exec(upsertCharacterSQL, args...)
		return err
	}
	if w.upsert == nil {
		stmt, err := preparer.Prepare(upsertCharacterSQL)
		if err != nil {
			return err
		}
		w.upsert = stmt
	}
	_, err := w.upsert.Exec(args...)
	return err
}

/*
================
characterRowCommit::close

Releases the prepared upsert; commitTxLocked defers it for every
attempt, written rows or none.
================
*/
func (w *characterRowCommit) close() {
	if w.upsert != nil {
		_ = w.upsert.Close()
		w.upsert = nil
	}
}

/*
================
upsertTimedTx

The commit's character-row write (a door's own transaction writes
through characterRowTx, db_write.go): the encoding's time is added to
encode. A dirty character whose encoded bytes still hash to the last
committed digest is not rewritten: doors mark characters dirty with
no change signal (mutateCharacterLocked), so the commit is the first
place that can see a touch changed nothing, and the write it skips
was a full record string copy into the statement plus the statement
itself (live hour-12: writeCharacterTx 279 MB flat). The digest is
staged, never retained here: the caller keeps it only once the
transaction commits, so a rolled-back attempt cannot make a later
commit skip a row the disk does not hold.
================
*/
func upsertTimedTx(w *characterRowCommit, division string, c *domain.Character) error {
	key := committedCharacterKey{division: division, id: c.ID}
	// The section skip (#2141): a dirty character whose sections all
	// still equal its committed copy would encode to the row the disk
	// already holds, so it costs no encode and no hash. The digest
	// below remains the write gate for characters that did move - and
	// the debug check that the comparison told the truth.
	if committed, known := w.committedRows[key]; known && !characterChanged(c, committed) {
		w.rows.skipped++
		return nil
	}
	staged := domain.CloneCharacterStaged(c, w.committedRows[key])
	start := w.now()
	record, err := w.encodeRecord(key, c, staged.MissionInventory)
	*w.encode += w.now().Sub(start)
	if err != nil {
		return err
	}
	digest := sha256.Sum256(record)
	if last, known := w.committed[key]; known && last == digest {
		// Sections moved but the bytes did not (a nil slice became an
		// empty one): refresh the staged copy so the next commit's
		// comparison starts clean instead of re-encoding forever.
		w.stagedRows[key] = staged
		w.rows.skipped++
		return nil
	}
	if err := w.writeRow(division, c, record); err != nil {
		return err
	}
	w.staged[key] = digest
	w.stagedRows[key] = staged
	w.rows.written++
	return nil
}

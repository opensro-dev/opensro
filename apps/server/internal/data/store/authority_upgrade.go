/*
===========================================================================

authority_upgrade.go - the offline, preserving authority upgrade

Brings every schema from UpgradeFromVersion up to CurrentVersion and
CurrentLayoutVersion. Takes the same exclusive authority lock as the game
server, validates every existing record and keeps an independent backup.
Two tables drive it: storeSteps (schema.go) says which layouts a store
at each schema may hold, and layoutSteps (layout_steps.go) which tables
each later layout added. Existing tables and their records survive unchanged; the new record
fields are optional. The role repair makes each guild master the sole
commander (guild_leader_role.go); it also runs on a current store that
needs it. The premium scroll repair turns held Premium Mall pet scrolls
into their plain twins (premium_scroll_repair.go, #4800) under the same
terms.
This operation is never called by server startup or a network request.

===========================================================================
*/
package store

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"time"
)

// upgradeBackupPattern names the full copy each committed upgrade keeps.
const upgradeBackupPattern = "state.before-upgrade-*.db"

// upgradeBackupsKept is how many of those copies survive a successful
// upgrade, the new one included. Without a bound every release added one:
// the owner's shard held 22 (172 MB, the oldest from October) when #5038
// found them, and the owner kept the newest three.
const upgradeBackupsKept = 3

// UpgradeFromVersion is the oldest schema the offline upgrade converts.
// Release admission treats it as an inclusive lower bound, not one version.
const UpgradeFromVersion = 13

const preMallLayoutVersion = 4
const preFortressLayoutVersion = 5
const preGuildWarLayoutVersion = 6
const preItemForgeLayoutVersion = 7
const preCompanionVersion = 14
const preWorldPointVersion = 15
const preTradeRewardVersion = 16
const preEndedQuestVersion = 17
const preJobRewardVersion = 18
const preStallDecorationVersion = 19
const preItemForgeVersion = 20
const preCommunityVersion = 21
const preUniqueKillLayoutVersion = 8
const preGearPrivacyVersion = 22
const prePetTrainingVersion = 23
const preSequentialPetTreeVersion = 24
const preMostWantedVersion = 23
const preLedgerVersion = 24
const preLedgerLayoutVersion = 9
const preGuildFoundedVersion = 25
const preAcademyHonorVersion = 26
const preMergedPetVersion = 27
const preInstanceReturnVersion = 28
const preStoredPetCastsVersion = 30
const preBreakNoticeVersion = 31
const preRenameVersion = 32
const preHalloweenVersion = 33
const preMostWantedExpiryVersion = 34
const preHalloweenAccountVersion = 35
const preOnlineRecordVersion = 36
const preAcademyBuffVersion = 37
const preSilkHistoryVersion = 38
const preWantedDecayVersion = 39
const preSookArenaAccountVersion = 42
const preRavenRefugeVersion = 43
const preNameReservationLayoutVersion = 10
const preSilkHistoryLayoutVersion = 11
const preTradeHistoryVersion = 44
const preTradeHistoryLayoutVersion = 12
const preNasrunTokensVersion = 45
const preCaravanAgentsVersion = 46
const preCaravanAgentsLayoutVersion = 13
const preSroMacroVersion = 47
const preTitleVersion = 48
const prePlusFailOptOutVersion = 50
const preRentalVersion = 51
const preUserReversePointVersion = 54
const preInstanceGroupCooldownVersion = 61
const preCollectionBookVersion = 62
const preJobWarVersion = 63
const preOwnedTitlesVersion = 68
const preAchievementsVersion = 69

/*
================
upgradeSourceLayout

The layout the source store is validated at: its own, once its schema is
one the upgrade converts and the layout lies inside that schema's window.
================
*/
func upgradeSourceLayout(schema, layout int) (int, error) {
	step, ok := storeSteps[schema]
	if !ok {
		return 0, fmt.Errorf("authority upgrade: unsupported source schema %d", schema)
	}
	if layout < step.minLayout || layout > step.maxLayout {
		return 0, fmt.Errorf("authority upgrade: unsupported layout %d for schema %d", layout, schema)
	}
	return layout, nil
}

// ErrAuthorityCurrent reports an authority already in the current format: a
// release retried after a committed upgrade has nothing left to do.
var ErrAuthorityCurrent = errors.New("authority upgrade: already in the current format")

/*
================
UpgradeAuthority

Without commit this validates the source and its exclusive ownership only.
With commit it returns the retained backup path, including on a later failure;
a validated commit keeps only the newest upgradeBackupsKept such copies.
Account currencies start absent (zero); no character or inventory is
rewritten, except a held Premium Mall pet scroll becoming its plain
twin (premium_scroll_repair.go).
An authority already in the current format answers ErrAuthorityCurrent after
the same validation, never a second upgrade.
================
*/
func UpgradeAuthority(dir string, commit bool) (string, error) {
	dir, err := filepath.Abs(dir)
	if err != nil {
		return "", err
	}
	path := filepath.Join(dir, DBFileName)
	info, err := os.Lstat(path)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", fmt.Errorf("authority upgrade: source is not a regular database")
	}
	release, _, err := claimAuthority(dir, time.Now())
	if err != nil {
		return "", err
	}
	defer release()
	db, err := connectDB(path)
	if err != nil {
		return "", err
	}
	defer db.Close()
	if err := quickCheck(context.Background(), db); err != nil {
		return "", err
	}
	schema, err := readMetaInt(db, metaKeySchemaVersion, 0)
	if err != nil {
		return "", err
	}
	layout, err := readMetaInt(db, metaKeyLayoutVersion, 0)
	if err != nil {
		return "", err
	}
	repairs, err := leaderRoleRepairs(db)
	if err != nil {
		return "", fmt.Errorf("authority upgrade: master roles: %w", err)
	}
	premiumRepairs, err := premiumScrollRepairs(db)
	if err != nil {
		return "", fmt.Errorf("authority upgrade: premium scrolls: %w", err)
	}
	if schema == CurrentVersion && layout == CurrentLayoutVersion && len(repairs) == 0 && len(premiumRepairs) == 0 {
		if _, err := loadDB(db, CurrentVersion, CurrentLayoutVersion, 0); err != nil {
			return "", fmt.Errorf("authority upgrade: current authority validation: %w", err)
		}
		return "", ErrAuthorityCurrent
	}
	sourceLayout, err := upgradeSourceLayout(schema, layout)
	if err != nil {
		return "", err
	}
	if _, err := loadDB(db, schema, sourceLayout, 0); err != nil {
		return "", fmt.Errorf("authority upgrade: source validation: %w", err)
	}
	pending, err := pendingLayoutSteps(db, layoutSteps, sourceLayout)
	if err != nil {
		return "", fmt.Errorf("authority upgrade: %w", err)
	}
	if !commit {
		return "", nil
	}
	// A unique, restrictive file prevents replacing any prior recovery copy.
	backup, err := os.CreateTemp(dir, upgradeBackupPattern)
	if err != nil {
		return "", err
	}
	backupPath := backup.Name()
	if err := backup.Close(); err != nil {
		return backupPath, err
	}
	if _, err := db.Exec("VACUUM INTO ?", backupPath); err != nil {
		return backupPath, fmt.Errorf("authority upgrade: backup: %w", err)
	}
	file, err := os.OpenFile(backupPath, os.O_RDWR, 0)
	if err != nil {
		return backupPath, err
	}
	syncErr := file.Sync()
	closeErr := file.Close()
	if syncErr != nil {
		return backupPath, syncErr
	}
	if closeErr != nil {
		return backupPath, closeErr
	}
	if err := syncDir(dir); err != nil {
		return backupPath, err
	}
	if _, err := db.Exec("PRAGMA synchronous=FULL"); err != nil {
		return backupPath, err
	}
	tx, err := db.Begin()
	if err != nil {
		return backupPath, err
	}
	defer func() { _ = tx.Rollback() }()
	for _, step := range pending {
		if _, err := tx.Exec(step.schema); err != nil {
			return backupPath, err
		}
	}
	if err := applyLeaderRoleRepairs(tx, repairs); err != nil {
		return backupPath, err
	}
	if err := applyPremiumScrollRepairs(tx, premiumRepairs); err != nil {
		return backupPath, err
	}
	if err := stampVersionTx(tx, metaKeyLayoutVersion, CurrentLayoutVersion); err != nil {
		return backupPath, err
	}
	// Schemas 44 to 48 add only an optional deadline, tables and optional
	// character fields: preserve every existing record.
	if err := stampVersionTx(tx, metaKeySchemaVersion, CurrentVersion); err != nil {
		return backupPath, err
	}
	if err := tx.Commit(); err != nil {
		return backupPath, err
	}
	if _, err := loadDB(db, CurrentVersion, CurrentLayoutVersion, 0); err != nil {
		return backupPath, fmt.Errorf("authority upgrade committed, validation failed; retain backup %s: %w", backupPath, err)
	}
	pruneUpgradeBackups(dir, backupPath)
	return backupPath, nil
}

/*
================
pruneUpgradeBackups

Keeps the newest upgradeBackupsKept pre-upgrade copies, the one just made
always among them, and removes the older ones. It runs only after a
validated commit, so a failed upgrade never loses a recovery copy. A copy
that cannot be removed now is removed by the next upgrade: the cleanup
never fails a committed upgrade.
================
*/
func pruneUpgradeBackups(dir, current string) {
	paths, err := filepath.Glob(filepath.Join(dir, upgradeBackupPattern))
	if err != nil {
		return
	}
	type backupFile struct {
		path     string
		modified time.Time
	}
	older := make([]backupFile, 0, len(paths))
	for _, path := range paths {
		if path == current {
			continue
		}
		info, err := os.Stat(path)
		if err != nil {
			continue
		}
		older = append(older, backupFile{path, info.ModTime()})
	}
	sort.Slice(older, func(i, j int) bool { return older[i].modified.After(older[j].modified) })
	for i, file := range older {
		if i < upgradeBackupsKept-1 {
			continue
		}
		_ = os.Remove(file.path)
	}
}

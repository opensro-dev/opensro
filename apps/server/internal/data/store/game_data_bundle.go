/*
===========================================================================

game_data_bundle.go - the game-data bundle this authority was written with

The authority's rows are projections of one game-data bundle: a
fortress row means nothing against another bundle's catalogue. The
first GameWorld to open an authority therefore records the identity
of the bundle it loaded (the manifest's dataVersion, imports and
contentDigest, domain.GameDataBundleIdentity) in the meta table, and every later
boot binds against that record: the same data opens, anything else
is refused with both bundles named, before a single stored row is
read against the wrong catalogues.

The record is one meta key (gameDataBundle) holding a JSON document:
{"dataVersion","imports","contentDigest","bundleRoot"}. bundleRoot
is the tree the recording boot loaded, kept as a hint for whoever
resolves the world's data next - `pnpm local` reads the same key
through state.db and resolves its GameWorld's data root from it
(scripts/local/preboot.mjs). A world whose recorded bundle is gone
is moved deliberately: start it with its recorded bundle, or clear
the record (delete the meta row) to adopt the loaded one; the
refusal names both so the choice is never a guess. A release is the
other deliberate move: its deployment pins the exact data manifest it
ships (SRO_SERVER_GAME_DATA_MANIFEST_DIGEST, verified when the bundle
opens), so a pinned bundle replaces the record and the boot logs both
(#5939). Without that, every data release moved the content digest
and the live world refused its own new data.

No layout bump: the meta table and its upserts predate this record;
an older binary simply never reads the key, and the store's read
window keeps keys it does not own.

===========================================================================
*/
package store

import (
	"encoding/json"
	"fmt"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
)

// metaKeyGameDataBundle is the meta key the world's data record
// lives under (see the file banner for its JSON shape).
const metaKeyGameDataBundle = "gameDataBundle"

/*
================
GameDataBundleRecord

The persisted naming of the bundle an authority was written with:
the loaded bundle's identity plus the root that boot read it from.
================
*/
type GameDataBundleRecord struct {
	DataVersion   string   `json:"dataVersion"`
	Imports       []string `json:"imports,omitempty"`
	ContentDigest string   `json:"contentDigest"`
	BundleRoot    string   `json:"bundleRoot,omitempty"`
}

/*
================
Identity

The record as a bundle identity, for comparison with a loaded one.
================
*/
func (r GameDataBundleRecord) Identity() domain.GameDataBundleIdentity {
	return domain.GameDataBundleIdentity{
		DataVersion:   r.DataVersion,
		Imports:       r.Imports,
		ContentDigest: r.ContentDigest,
	}
}

/*
================
GameDataBundle

The bundle this authority records, and whether it records one.
Worlds written before the record existed answer false: their first
bind (BindGameDataBundle) adopts the loaded bundle without refusing,
because nothing yet says which data wrote them.
================
*/
func (s *Store) GameDataBundle() (GameDataBundleRecord, bool, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.gameDataBundleLocked()
}

/*
================
BindGameDataBundle

Binds this authority to the bundle the caller loaded, and returns
the record in force. No record yet: the loaded bundle becomes the
record (a first boot, or a world that predates records). A record
for the same data: it stands, with its root hint refreshed when the
bundle moved. A record for other data: refused, both bundles named -
the caller turns that into its startup refusal, so a stored row is
never read against a foreign catalogue (the fortress a bundle does
not serve is the symptom this replaces). A pinned bundle (the
release's own data, see the file banner) replaces a record for
other data instead, and the boot log names the record it replaced.
================
*/
func (s *Store) BindGameDataBundle(loaded domain.GameDataBundleIdentity, bundleRoot string, pinned bool) (GameDataBundleRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	record, present, err := s.gameDataBundleLocked()
	if err != nil {
		return GameDataBundleRecord{}, err
	}
	fresh := GameDataBundleRecord{
		DataVersion:   loaded.DataVersion,
		Imports:       loaded.Imports,
		ContentDigest: loaded.ContentDigest,
		BundleRoot:    bundleRoot,
	}
	if !present {
		if err := s.writeGameDataBundleLocked(fresh); err != nil {
			return GameDataBundleRecord{}, err
		}
		return fresh, nil
	}
	if !loaded.SameData(record.Identity()) && pinned {
		if err := s.writeGameDataBundleLocked(fresh); err != nil {
			return GameDataBundleRecord{}, err
		}
		log.Warnf("store: the release's pinned game data replaces the world's bundle record: was %s (#5939)",
			record.Identity().Describe())
		return fresh, nil
	}
	if !loaded.SameData(record.Identity()) {
		return record, fmt.Errorf(
			"this authority was written with game-data bundle %s, but the loaded bundle is %s: "+
				"open the world with its recorded bundle, or deliberately retire the record "+
				"(meta key %q in state.db) to adopt the loaded one",
			record.Identity().Describe(), loaded.Describe(), metaKeyGameDataBundle)
	}
	if record.BundleRoot != bundleRoot {
		record.BundleRoot = bundleRoot
		if err := s.writeGameDataBundleLocked(record); err != nil {
			return GameDataBundleRecord{}, err
		}
	}
	return record, nil
}

/*
================
gameDataBundleLocked

The stored record read under the store lock; false when the world
records none (or records bytes this build cannot read: a corrupt
record refuses the bind rather than guessing its bundle).
================
*/
func (s *Store) gameDataBundleLocked() (GameDataBundleRecord, bool, error) {
	text, present, err := readMeta(s.syncDBLocked(), metaKeyGameDataBundle)
	if err != nil || !present {
		return GameDataBundleRecord{}, false, err
	}
	var record GameDataBundleRecord
	if err := json.Unmarshal([]byte(text), &record); err != nil {
		return GameDataBundleRecord{}, false, fmt.Errorf("game-data bundle record is unreadable: %w", err)
	}
	return record, true, nil
}

/*
================
writeGameDataBundleLocked

Writes the record under the store lock, through the meta table's
standing upsert (db_write.go).
================
*/
func (s *Store) writeGameDataBundleLocked(record GameDataBundleRecord) error {
	encoded, err := json.Marshal(record)
	if err != nil {
		return fmt.Errorf("encode game-data bundle record: %w", err)
	}
	_, err = s.syncDBLocked().Exec(
		"INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
		metaKeyGameDataBundle, string(encoded))
	if err != nil {
		return fmt.Errorf("write game-data bundle record: %w", err)
	}
	return nil
}

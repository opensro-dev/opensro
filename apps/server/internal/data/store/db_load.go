/*
===========================================================================

db_load.go - validate the complete durable authority graph before adoption

===========================================================================
*/
package store

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"opensro.online/server/internal/domain"
)

/*
================
StoreReadHeadroom

How many store versions past its own this binary opens (#3091, part 2
of #3082), turned on at 2 by part 4 (#3093): a release window may hold
two additive steps, so a misclassified step reaches at most two
releases back. A store inside the window may only carry
additive steps (#3092); its newer top-level record fields survive this
binary's writes (json.go, #3090), its meta stamps never go down
(Store.schemaStamp, stampVersionTx), and the tables its newer layout
added are neither read nor written here, so the newer binary boots on
it again after a revert.

The layout window is as wide as the schema window: every layout bump
so far rode on a schema step (layouts 8 through 12 came with schemas
21, 22, 25, 33 and 39), so K schema steps hold at most K layout bumps.
================
*/
const StoreReadHeadroom = 2

// StoreReadMaxVersion is the newest schema this binary opens: the top of
// the read window, as the release contract publishes it.
const StoreReadMaxVersion = CurrentVersion + StoreReadHeadroom

/*
================
loadDB

Validates the complete authority graph before Store adopts it, without
rewriting the database: invalid ownership or social/group references
fail boot closed. Every plane map of the result is allocated here, so
adoptDB installs them as they are. Accepts a schema version in [current, current+headroom] and a layout in
[currentLayout, currentLayout+headroom]; the boot passes the store's read
headroom, every offline caller 0 (the exact version it just wrote or
validates). Everything below current is the offline upgrader's.
================
*/
func loadDB(db *sql.DB, current int, currentLayout int, headroom int) (*loadedDB, error) {
	version, err := readMetaInt(db, metaKeySchemaVersion, 0)
	if err != nil {
		return nil, err
	}
	if version < current || version > current+headroom {
		return nil, fmt.Errorf("database character schema version %d, binary requires %s: %w; preserve the authority; schemas %d through the previous version are validated and upgraded offline with sro-authority-upgrade", version, versionWindow(current, headroom), errIncompatibleSchema, UpgradeFromVersion)
	}
	layout, fence, err := readLayout(db)
	if err != nil {
		return nil, err
	}
	if layout < currentLayout || layout > currentLayout+headroom {
		return nil, fmt.Errorf("database layout version %d, binary requires %s: %w; preserve the authority; supported schemas starting at %d are validated and upgraded offline with sro-authority-upgrade", layout, versionWindow(currentLayout, headroom), errIncompatibleSchema, UpgradeFromVersion)
	}

	// Only the offline upgrader requests layout 4. Runtime callers require
	// CurrentLayoutVersion; the boot's only write before this load is the
	// empty tables of additive layout steps (createBootLayoutTables).
	if currentLayout >= 5 {
		if err := validateAccountStorages(db); err != nil {
			return nil, err
		}
		if err := validateMallAccounts(db); err != nil {
			return nil, fmt.Errorf("validating mall accounts: %w", err)
		}
	}
	if currentLayout >= 6 {
		if err := validateFortresses(db); err != nil {
			return nil, fmt.Errorf("validating fortresses: %w", err)
		}
		if err := validateAlliances(db); err != nil {
			return nil, fmt.Errorf("validating alliances: %w", err)
		}
	}

	if currentLayout >= 7 {
		if err := validateGuildWars(db); err != nil {
			return nil, fmt.Errorf("validating guild wars: %w", err)
		}
	}
	if currentLayout >= 8 {
		if err := validateFortressItemForges(db); err != nil {
			return nil, fmt.Errorf("validating fortress production: %w", err)
		}
	}
	if currentLayout >= 9 {
		if err := validateUniqueKills(db); err != nil {
			return nil, fmt.Errorf("validating unique kills: %w", err)
		}
	}
	if currentLayout >= 10 {
		if err := validateEconomyLedger(db); err != nil {
			return nil, fmt.Errorf("validating economy ledger: %w", err)
		}
		if err := validateItemLedger(db); err != nil {
			return nil, fmt.Errorf("validating item ledger: %w", err)
		}
	}
	if currentLayout >= 11 {
		if err := validateNameReservations(db); err != nil {
			return nil, fmt.Errorf("validating name reservations: %w", err)
		}
	}
	if currentLayout >= 12 {
		if err := validateSilkHistory(db); err != nil {
			return nil, fmt.Errorf("validating silk history: %w", err)
		}
	}
	if currentLayout >= 13 {
		if err := validateTradeHistory(db); err != nil {
			return nil, fmt.Errorf("validating trade history: %w", err)
		}
	}
	// Each validator runs from the layout that creates its tables: the
	// offline upgrader loads an older source at its own layout.
	if currentLayout >= 15 {
		if err := validateEarnedSilk(db); err != nil {
			return nil, fmt.Errorf("validating earned silk: %w", err)
		}
		if err := validateSilkHistoryEarned(db); err != nil {
			return nil, fmt.Errorf("validating silk history: %w", err)
		}
	}
	out := &loadedDB{
		characters:   map[string][]*domain.Character{},
		deleted:      map[string][]json.RawMessage{},
		ground:       map[string][]domain.GroundItemRecord{},
		mailboxes:    map[string]map[int64][]domain.LetterRecord{},
		guilds:       map[string]map[int64]domain.GuildRecord{},
		guildMembers: map[string]map[int64][]domain.GuildMemberRecord{},
		// Filled from layout 20 on; an older offline load keeps it empty.
		guildGPHistory: map[guildKey][]domain.GuildGPHistoryEntry{},
		camps:          map[string]map[int64]domain.TrainingCampRecord{},
		campMembers:    map[string]map[int64][]domain.TrainingCampMemberRecord{},
		// Filled from layout 11 on; an older offline load keeps it empty.
		nameReservations: map[string]map[string]NameReservation{},
		meta:             Meta{NextCharID: map[string]int64{}, NextGuildID: map[string]int64{}},
		residues:         recordResidues{planes: map[string]map[string]unknownFields{}},
	}

	// The stamps as stored: inside the window they may be newer than
	// this binary's, and the store writes them back unchanged.
	out.version = version
	out.layout, out.layoutFence = layout, fence
	out.meta.TradeRewards, out.residues.planes[metaKeyTradeRewards], err = loadTradeRewards(db)
	if err != nil {
		return nil, err
	}
	out.meta.JobRankings, out.residues.planes[metaKeyJobRankings], err = loadJobRankings(db)
	if err != nil {
		return nil, err
	}
	halloweenBoxesPresent := false
	out.meta.HalloweenBoxes, out.residues.planes[metaKeyHalloweenBoxes], halloweenBoxesPresent, err = loadHalloweenBoxes(db)
	if err != nil {
		return nil, err
	}
	sookArenaAccountsPresent := false
	out.meta.SookArenaAccounts, out.residues.planes[metaKeySookArenaAccounts], sookArenaAccountsPresent, err = loadSookArenaAccounts(db)
	if err != nil {
		return nil, err
	}
	out.meta.WinterMissions, out.residues.planes[metaKeyWinterMissions], err = loadWinterMissions(db)
	if err != nil {
		return nil, err
	}
	out.meta.ServerMissions, out.residues.planes[metaKeyServerMissions], err = loadServerMissions(db)
	if err != nil {
		return nil, err
	}
	out.meta.TempleReputation, out.residues.planes[metaKeyTempleReputation], err = loadTempleReputation(db)
	if err != nil {
		return nil, err
	}
	out.meta.ItemRecords, err = loadItemRecords(db)
	if err != nil {
		return nil, err
	}
	if currentLayout >= 11 {
		out.nameReservations, err = loadNameReservations(db)
		if err != nil {
			return nil, err
		}
	}

	rows, err := db.Query("SELECT division, id, name_lower, record FROM characters ORDER BY division, id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var division, nameLower, record string
		var id int64
		if err := rows.Scan(&division, &id, &nameLower, &record); err != nil {
			return nil, err
		}
		c, unknown, err := decodeCharacterStrict(json.RawMessage(record))
		if err != nil {
			return nil, fmt.Errorf("division %s character %d record: %w", division, id, err)
		}
		if c.ID != id {
			return nil, fmt.Errorf("division %s character table id %d disagrees with record id %d", division, id, c.ID)
		}
		if strings.ToLower(c.Name) != nameLower {
			return nil, fmt.Errorf("division %s character %d name index %q disagrees with record name %q", division, id, nameLower, c.Name)
		}
		keepResidue(&out.residues.characters, committedCharacterKey{division: division, id: id}, unknown)
		out.characters[division] = append(out.characters[division], c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// An authority that predates the account count has no halloweenBoxes
	// row: seed the plane from the legacy per-character counts the
	// characters just loaded with (#2547). Once any commit writes the
	// row, this derivation never runs again, so a non-empty seed joins
	// the first commit (adoptDB flags it): left unwritten, the next
	// boot would re-derive it from the surviving characters, and a
	// character deleted in between would shrink the account's boxes.
	if !halloweenBoxesPresent {
		out.meta.HalloweenBoxes = seedHalloweenBoxes(out.characters)
		out.halloweenSeeded = len(out.meta.HalloweenBoxes) > 0
	}
	// The survival arena counted per character until schema 43 (#3322):
	// the same first-load seed, for the same reason.
	if !sookArenaAccountsPresent {
		out.meta.SookArenaAccounts = seedSookArenaAccounts(out.characters)
		out.sookArenaSeeded = len(out.meta.SookArenaAccounts) > 0
	}

	delRows, err := db.Query("SELECT division, record FROM deleted_characters ORDER BY division, seq")
	if err != nil {
		return nil, err
	}
	defer delRows.Close()
	for delRows.Next() {
		var division, record string
		if err := delRows.Scan(&division, &record); err != nil {
			return nil, err
		}
		out.deleted[division] = append(out.deleted[division], json.RawMessage(record))
	}
	if err := delRows.Err(); err != nil {
		return nil, err
	}

	groundRows, err := db.Query("SELECT division, record FROM ground_items ORDER BY division, gid")
	if err != nil {
		return nil, err
	}
	defer groundRows.Close()
	for groundRows.Next() {
		var division, record string
		if err := groundRows.Scan(&division, &record); err != nil {
			return nil, err
		}
		item := domain.GroundItemRecord{}
		unknown, err := decodeRecordFields([]byte(record), &item)
		if err != nil {
			return nil, fmt.Errorf("division %s ground record: %w", division, err)
		}
		keepResidue(&out.residues.ground, groundResidueKey{division: division, gid: item.Gid}, unknown)
		out.ground[division] = append(out.ground[division], item)
	}
	if err := groundRows.Err(); err != nil {
		return nil, err
	}

	// Mailboxes are owned by the memos side table and loaded in wire order.
	memoRows, err := db.Query("SELECT division, char_id, record FROM memos ORDER BY division, char_id, seq")
	if err != nil {
		return nil, err
	}
	defer memoRows.Close()
	for memoRows.Next() {
		var division, record string
		var charID int64
		if err := memoRows.Scan(&division, &charID, &record); err != nil {
			return nil, err
		}
		letter := domain.LetterRecord{}
		unknown, err := decodeRecordFields([]byte(record), &letter)
		if err != nil {
			return nil, fmt.Errorf("division %s char %d memo record: %w", division, charID, err)
		}
		// A letter has no identity but its place in the mailbox, so the
		// letter itself carries its unknown fields (json.go).
		letter.UnknownFields = string(unknown)
		if out.mailboxes[division] == nil {
			out.mailboxes[division] = map[int64][]domain.LetterRecord{}
		}
		out.mailboxes[division][charID] = append(out.mailboxes[division][charID], letter)
	}
	if err := memoRows.Err(); err != nil {
		return nil, err
	}

	// Guild rows and ordered membership rows are separate persistence
	// aggregates joined by division and guild id.
	guildRows, err := db.Query("SELECT division, guild_id, record FROM guilds ORDER BY division, guild_id")
	if err != nil {
		return nil, err
	}
	defer guildRows.Close()
	for guildRows.Next() {
		var division, record string
		var guildID int64
		if err := guildRows.Scan(&division, &guildID, &record); err != nil {
			return nil, err
		}
		stored := guildRecordStored{}
		unknown, err := decodeRecordFields([]byte(record), &stored)
		if err != nil {
			return nil, fmt.Errorf("division %s guild %d record: %w", division, guildID, err)
		}
		guild := unpackGuildRecord(stored)
		keepResidue(&out.residues.guilds, groupResidueKey{division: division, id: guildID}, unknown)
		if guild.ID != guildID {
			return nil, fmt.Errorf("division %s guild table id %d disagrees with record id %d", division, guildID, guild.ID)
		}
		if out.guilds[division] == nil {
			out.guilds[division] = map[int64]domain.GuildRecord{}
		}
		out.guilds[division][guildID] = guild
	}
	if err := guildRows.Err(); err != nil {
		return nil, err
	}

	memberRows, err := db.Query("SELECT division, guild_id, char_id, record FROM guild_members ORDER BY division, guild_id, seq")
	if err != nil {
		return nil, err
	}
	defer memberRows.Close()
	for memberRows.Next() {
		var division, record string
		var guildID, charID int64
		if err := memberRows.Scan(&division, &guildID, &charID, &record); err != nil {
			return nil, err
		}
		member := domain.GuildMemberRecord{}
		unknown, err := decodeRecordFields([]byte(record), &member)
		if err != nil {
			return nil, fmt.Errorf("division %s guild %d member record: %w", division, guildID, err)
		}
		keepResidue(&out.residues.guildMembers, memberResidueKey{division: division, group: guildID, charID: charID}, unknown)
		if member.CharID != charID {
			return nil, fmt.Errorf("division %s guild %d member table character id %d disagrees with record id %d", division, guildID, charID, member.CharID)
		}
		if out.guildMembers[division] == nil {
			out.guildMembers[division] = map[int64][]domain.GuildMemberRecord{}
		}
		out.guildMembers[division][guildID] = append(out.guildMembers[division][guildID], member)
	}
	if err := memberRows.Err(); err != nil {
		return nil, err
	}

	// Guild GP history (the guild_gp_history table, layout 20): one
	// row per guild holding its spends as one JSON list, newest first.
	// Below the layout the plane stays empty, as the offline upgrade
	// leaves it for the boot's additive step to create.
	if currentLayout >= 20 {
		historyRows, err := db.Query("SELECT division, guild_id, record FROM guild_gp_history ORDER BY division, guild_id")
		if err != nil {
			return nil, err
		}
		defer historyRows.Close()
		for historyRows.Next() {
			var division, record string
			var guildID int64
			if err := historyRows.Scan(&division, &guildID, &record); err != nil {
				return nil, err
			}
			entries := []domain.GuildGPHistoryEntry{}
			if err := json.Unmarshal([]byte(record), &entries); err != nil {
				return nil, fmt.Errorf("division %s guild %d gp history record: %w", division, guildID, err)
			}
			out.guildGPHistory[guildKey{division: division, guildID: guildID}] = entries
		}
		if err := historyRows.Err(); err != nil {
			return nil, err
		}
	}

	// Training camps (the training_camps + training_camp_members tables).
	// Same side-table posture as guilds: covered by the LAYOUT version
	// (layoutVersionTrainingCamps) - a pre-camp database gains the empty
	// tables on its first open here and is stamped forward, and an older
	// binary opening a store that carries camps refuses via the layout
	// check instead of silently serving a campless world. No character
	// schema key is involved (camps carry no Character FK - the
	// internal/game/social/mentor DECISION).
	campRows, err := db.Query("SELECT division, camp_id, record FROM training_camps ORDER BY division, camp_id")
	if err != nil {
		return nil, err
	}
	defer campRows.Close()
	for campRows.Next() {
		var division, record string
		var campID int64
		if err := campRows.Scan(&division, &campID, &record); err != nil {
			return nil, err
		}
		camp := domain.TrainingCampRecord{}
		unknown, err := decodeRecordFields([]byte(record), &camp)
		if err != nil {
			return nil, fmt.Errorf("division %s training camp %d record: %w", division, campID, err)
		}
		keepResidue(&out.residues.camps, groupResidueKey{division: division, id: campID}, unknown)
		if camp.ID != campID {
			return nil, fmt.Errorf("division %s training camp table id %d disagrees with record id %d", division, campID, camp.ID)
		}
		if out.camps[division] == nil {
			out.camps[division] = map[int64]domain.TrainingCampRecord{}
		}
		out.camps[division][campID] = camp
	}
	if err := campRows.Err(); err != nil {
		return nil, err
	}

	campMemberRows, err := db.Query("SELECT division, camp_id, char_id, record FROM training_camp_members ORDER BY division, camp_id, seq")
	if err != nil {
		return nil, err
	}
	defer campMemberRows.Close()
	for campMemberRows.Next() {
		var division, record string
		var campID, charID int64
		if err := campMemberRows.Scan(&division, &campID, &charID, &record); err != nil {
			return nil, err
		}
		member := domain.TrainingCampMemberRecord{}
		unknown, err := decodeRecordFields([]byte(record), &member)
		if err != nil {
			return nil, fmt.Errorf("division %s training camp %d member record: %w", division, campID, err)
		}
		keepResidue(&out.residues.campMembers, memberResidueKey{division: division, group: campID, charID: charID}, unknown)
		if member.CharID != charID {
			return nil, fmt.Errorf("division %s training camp %d member table character id %d disagrees with record id %d", division, campID, charID, member.CharID)
		}
		if out.campMembers[division] == nil {
			out.campMembers[division] = map[int64][]domain.TrainingCampMemberRecord{}
		}
		out.campMembers[division][campID] = append(out.campMembers[division][campID], member)
	}
	if err := campMemberRows.Err(); err != nil {
		return nil, err
	}

	idRows, err := db.Query("SELECT division, next_id FROM next_char_id")
	if err != nil {
		return nil, err
	}
	defer idRows.Close()
	for idRows.Next() {
		var division string
		var next int64
		if err := idRows.Scan(&division, &next); err != nil {
			return nil, err
		}
		if next < 1 || next > domain.MaxCharacterID+1 {
			return nil, fmt.Errorf("division %s next character id %d is outside 1..%d", division, next, domain.MaxCharacterID+1)
		}
		out.meta.NextCharID[division] = next
	}
	if err := idRows.Err(); err != nil {
		return nil, err
	}

	// The guild-id watermark (next_char_id's twin). Same side-table
	// posture as the guilds tables themselves: covered by the LAYOUT
	// version (layoutVersionGuilds) - a pre-guild database gains the
	// empty table on its first open (ensureSchema above), and an absent
	// row means "unseeded" exactly like an absent next_char_id row.
	guildIDRows, err := db.Query("SELECT division, next_id FROM next_guild_id")
	if err != nil {
		return nil, err
	}
	defer guildIDRows.Close()
	for guildIDRows.Next() {
		var division string
		var next int64
		if err := guildIDRows.Scan(&division, &next); err != nil {
			return nil, err
		}
		if next < 1 || next > domain.MaxGuildID+1 {
			return nil, fmt.Errorf("division %s next guild id %d is outside 1..%d", division, next, domain.MaxGuildID+1)
		}
		out.meta.NextGuildID[division] = next
	}
	if err := guildIDRows.Err(); err != nil {
		return nil, err
	}

	gid, err := readMetaInt64(db, metaKeyGidCounter, 0)
	if err != nil {
		return nil, err
	}
	if gid < 0 || gid > int64(domain.MaxGroundItemGIDCounter) {
		return nil, fmt.Errorf(
			"ground gid counter %d is outside the allocatable range 0..%d",
			gid,
			domain.MaxGroundItemGIDCounter,
		)
	}
	out.meta.GidCounter = uint32(gid)
	if err := validateLoadedAuthorityGraph(out); err != nil {
		return nil, err
	}
	return out, nil
}

// validateLoadedAuthorityGraph proves that independently stored rows form one
// authority graph before any of it becomes visible. Current-schema data has no
// permissive interpretation: a dangling FK, orphan row, duplicate
// membership, missing leader/master, or delete-pending group member is
// corruption and must take the normal quarantine/bak/refusal ladder.
/*
================
validateLoadedAuthorityGraph
================
*/
func validateLoadedAuthorityGraph(loaded *loadedDB) error {
	for divisionID, rows := range loaded.ground {
		for index, row := range rows {
			if err := validateGroundItemRecord(row); err != nil {
				return fmt.Errorf("division %s ground item %d: %w", divisionID, index, err)
			}
		}
	}

	characters := make(map[string]map[int64]*domain.Character, len(loaded.characters))
	for divisionID, records := range loaded.characters {
		byID := make(map[int64]*domain.Character, len(records))
		for _, character := range records {
			if err := validateCharacterIdentity(character); err != nil {
				return fmt.Errorf("division %s: %w", divisionID, err)
			}
			if len(character.Masteries) == 0 {
				return fmt.Errorf("division %s character %d has no masteries", divisionID, character.ID)
			}
			if len(character.Skills) == 0 {
				return fmt.Errorf("division %s character %d has no racial base skills", divisionID, character.ID)
			}
			if _, duplicate := byID[character.ID]; duplicate {
				return fmt.Errorf("division %s repeats character id %d", divisionID, character.ID)
			}
			byID[character.ID] = character
		}
		if next, persisted := loaded.meta.NextCharID[divisionID]; persisted {
			var highest int64
			for id := range byID {
				if id > highest {
					highest = id
				}
			}
			if next <= highest {
				return fmt.Errorf("division %s next character id %d does not exceed highest live id %d", divisionID, next, highest)
			}
		}
		characters[divisionID] = byID
	}
	for divisionID, byID := range characters {
		for characterID, character := range byID {
			if len(character.Friends) > domain.FriendMaxCount {
				return fmt.Errorf("division %s character %d has %d friends, client maximum is %d", divisionID, characterID, len(character.Friends), domain.FriendMaxCount)
			}
			seen := make(map[int64]bool, len(character.Friends))
			for _, edge := range character.Friends {
				if edge.ID == characterID {
					return fmt.Errorf("division %s character %d has a self friend edge", divisionID, characterID)
				}
				if seen[edge.ID] {
					return fmt.Errorf("division %s character %d repeats friend %d", divisionID, characterID, edge.ID)
				}
				seen[edge.ID] = true
				target := byID[edge.ID]
				if target == nil {
					return fmt.Errorf("division %s character %d references unknown friend %d", divisionID, characterID, edge.ID)
				}
				if edge.Name != target.Name {
					return fmt.Errorf("division %s character %d friend %d name %q disagrees with character name %q", divisionID, characterID, edge.ID, edge.Name, target.Name)
				}
				reciprocal := false
				for _, reverse := range target.Friends {
					if reverse.ID == characterID && reverse.Name == character.Name {
						reciprocal = true
						break
					}
				}
				if !reciprocal {
					return fmt.Errorf("division %s character %d friend %d has no reciprocal edge", divisionID, characterID, edge.ID)
				}
			}
		}
	}
	for divisionID, mailboxes := range loaded.mailboxes {
		for characterID, mailbox := range mailboxes {
			if characters[divisionID][characterID] == nil {
				return fmt.Errorf("division %s has a mailbox for unknown character %d", divisionID, characterID)
			}
			if len(mailbox) > domain.LetterMailboxMaxCount {
				return fmt.Errorf("division %s character %d has %d letters, client maximum is %d", divisionID, characterID, len(mailbox), domain.LetterMailboxMaxCount)
			}
			for index, letter := range mailbox {
				if err := validateLetterRecord(letter); err != nil {
					return fmt.Errorf("division %s character %d letter %d: %w", divisionID, characterID, index, err)
				}
			}
		}
	}

	for divisionID, guildRows := range loaded.guilds {
		var seenNames []domain.GuildRecord
		seenMembers := map[int64]int64{}
		for guildID, guild := range guildRows {
			if err := validateGuildRecord(guild); err != nil {
				return fmt.Errorf("division %s: %w", divisionID, err)
			}
			for _, other := range seenNames {
				if strings.EqualFold(other.Name, guild.Name) {
					return fmt.Errorf("division %s guilds %d and %d share name %q", divisionID, other.ID, guildID, guild.Name)
				}
			}
			seenNames = append(seenNames, guild)
			members := loaded.guildMembers[divisionID][guildID]
			if len(members) == 0 {
				return fmt.Errorf("division %s guild %d has no members", divisionID, guildID)
			}
			if len(members) > domain.GuildMemberMaxCount {
				return fmt.Errorf("division %s guild %d has %d members, u8 wire maximum is 255", divisionID, guildID, len(members))
			}
			leaders := 0
			seenJIDs := make(map[uint32]bool, len(members))
			for _, member := range members {
				if otherGuild, duplicate := seenMembers[member.CharID]; duplicate {
					return fmt.Errorf("division %s character %d belongs to guilds %d and %d", divisionID, member.CharID, otherGuild, guildID)
				}
				seenMembers[member.CharID] = guildID
				character := characters[divisionID][member.CharID]
				if character == nil {
					return fmt.Errorf("division %s guild %d references unknown character %d", divisionID, guildID, member.CharID)
				}
				if character.DeletePending {
					return fmt.Errorf("division %s guild %d contains delete-pending character %d", divisionID, guildID, member.CharID)
				}
				if member.Name != character.Name {
					return fmt.Errorf("division %s guild %d member %d name %q disagrees with character name %q", divisionID, guildID, member.CharID, member.Name, character.Name)
				}
				if len(member.GrantName) > domain.GuildGrantNameMaxBytes {
					return fmt.Errorf("division %s guild %d member %d grant name exceeds %d bytes", divisionID, guildID, member.CharID, domain.GuildGrantNameMaxBytes)
				}
				if seenJIDs[member.JID] {
					return fmt.Errorf("division %s guild %d repeats member jid %d", divisionID, guildID, member.JID)
				}
				seenJIDs[member.JID] = true
				if character.GuildID == nil || *character.GuildID != guildID {
					return fmt.Errorf("division %s guild %d member %d has character FK %v", divisionID, guildID, member.CharID, character.GuildID)
				}
				if member.Grade == 0 {
					leaders++
				}
			}
			if leaders != 1 {
				return fmt.Errorf("division %s guild %d has %d grade-0 leaders, want exactly one", divisionID, guildID, leaders)
			}
		}
		if next, persisted := loaded.meta.NextGuildID[divisionID]; persisted {
			var highest int64
			for id := range guildRows {
				if id > highest {
					highest = id
				}
			}
			if next <= highest {
				return fmt.Errorf("division %s next guild id %d does not exceed highest live id %d", divisionID, next, highest)
			}
		}
		for guildID := range loaded.guildMembers[divisionID] {
			if _, ok := guildRows[guildID]; !ok {
				return fmt.Errorf("division %s has member rows for unknown guild %d", divisionID, guildID)
			}
		}
		for _, character := range characters[divisionID] {
			if character.GuildID == nil {
				continue
			}
			if seenMembers[character.ID] != *character.GuildID {
				return fmt.Errorf("division %s character %d points to guild %d without a matching member row", divisionID, character.ID, *character.GuildID)
			}
		}
	}
	for divisionID, membersByGuild := range loaded.guildMembers {
		if len(membersByGuild) > 0 && len(loaded.guilds[divisionID]) == 0 {
			return fmt.Errorf("division %s has guild member rows without guild rows", divisionID)
		}
	}
	for divisionID, byID := range characters {
		if len(loaded.guilds[divisionID]) != 0 {
			continue
		}
		for _, character := range byID {
			if character.GuildID != nil {
				return fmt.Errorf("division %s character %d points to unknown guild %d", divisionID, character.ID, *character.GuildID)
			}
		}
	}

	for divisionID, campRows := range loaded.camps {
		seenMembers := map[int64]int64{}
		for campID, camp := range campRows {
			if camp.ID != camp.MasterCharID {
				return fmt.Errorf("division %s training camp %d has master id %d", divisionID, campID, camp.MasterCharID)
			}
			members := loaded.campMembers[divisionID][campID]
			if len(members) == 0 {
				return fmt.Errorf("division %s training camp %d has no members", divisionID, campID)
			}
			if len(members) > 8 {
				return fmt.Errorf("division %s training camp %d has %d members, client maximum is 8", divisionID, campID, len(members))
			}
			masters := 0
			for _, member := range members {
				if member.Kind > 2 {
					return fmt.Errorf("division %s training camp %d member %d has invalid kind %d", divisionID, campID, member.CharID, member.Kind)
				}
				if otherCamp, duplicate := seenMembers[member.CharID]; duplicate {
					return fmt.Errorf("division %s character %d belongs to training camps %d and %d", divisionID, member.CharID, otherCamp, campID)
				}
				seenMembers[member.CharID] = campID
				character := characters[divisionID][member.CharID]
				if character == nil {
					return fmt.Errorf("division %s training camp %d references unknown character %d", divisionID, campID, member.CharID)
				}
				if character.DeletePending {
					return fmt.Errorf("division %s training camp %d contains delete-pending character %d", divisionID, campID, member.CharID)
				}
				if member.Kind == 0 {
					if member.CharID != camp.MasterCharID {
						return fmt.Errorf("division %s training camp %d master row names character %d", divisionID, campID, member.CharID)
					}
					masters++
				}
			}
			if masters != 1 {
				return fmt.Errorf("division %s training camp %d has %d master rows, want exactly one", divisionID, campID, masters)
			}
		}
		for campID := range loaded.campMembers[divisionID] {
			if _, ok := campRows[campID]; !ok {
				return fmt.Errorf("division %s has member rows for unknown training camp %d", divisionID, campID)
			}
		}
	}
	for divisionID, membersByCamp := range loaded.campMembers {
		if len(membersByCamp) > 0 && len(loaded.camps[divisionID]) == 0 {
			return fmt.Errorf("division %s has training-camp member rows without camp rows", divisionID)
		}
	}
	return nil
}

// readMeta reads one meta value; ok=false when the key is absent.
/*
================
readMeta
================
*/
func readMeta(db *sql.DB, key string) (string, bool, error) {
	var value string
	err := db.QueryRow("SELECT value FROM meta WHERE key = ?", key).Scan(&value)
	if err == sql.ErrNoRows {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return value, true, nil
}

// readMetaInt reads an integer meta value with a caller-selected default.
/*
================
readMetaInt
================
*/
func readMetaInt(db *sql.DB, key string, absent int) (int, error) {
	value, ok, err := readMeta(db, key)
	if err != nil || !ok {
		return absent, err
	}
	parsed, err := strconv.Atoi(value)
	if err != nil {
		return 0, fmt.Errorf("meta %s = %q: %w", key, value, err)
	}
	return parsed, nil
}

// readMetaInt64 keeps persisted counters independent of the host's int
// width. Schema/layout versions use readMetaInt because they are tiny.
/*
================
readMetaInt64
================
*/
func readMetaInt64(db *sql.DB, key string, absent int64) (int64, error) {
	value, ok, err := readMeta(db, key)
	if err != nil || !ok {
		return absent, err
	}
	parsed, err := strconv.ParseInt(value, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("meta %s = %q: %w", key, value, err)
	}
	return parsed, nil
}

/*
================
versionWindow

The refusal's wording for the versions a load accepts.
================
*/
func versionWindow(lowest, headroom int) string {
	if headroom == 0 {
		return fmt.Sprintf("exactly %d", lowest)
	}
	return fmt.Sprintf("%d through %d", lowest, lowest+headroom)
}

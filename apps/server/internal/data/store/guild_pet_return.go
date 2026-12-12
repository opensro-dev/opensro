/*
===========================================================================

guild_pet_return.go - Offline return of a legacy guild pet with its cargo (#6316).

===========================================================================
*/
package store

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"opensro.online/server/internal/domain"
)

// GuildPetReturn identifies a reviewed deposit. A ledger entry alone
// cannot identify a guild slot or distinguish two copies of a scroll.
type GuildPetReturn struct {
	Division, Name, Scroll                 string
	GuildID, CharacterID, Slot, DepositSeq int64
}

// GuildPetPreview pins both endpoints and the complete row, including cargo.
type GuildPetPreview struct {
	Confirmation string
	Destination  int64
	Cargo        int
}

/*
================
ReturnGuildPetOffline
================
*/
func (s *Store) ReturnGuildPetOffline(q GuildPetReturn, confirmation string) (GuildPetPreview, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var preview GuildPetPreview
	if s.ground.source != nil || !s.changes.empty() || s.db == nil || s.commitFail != nil {
		return preview, fmt.Errorf("requires a clean, healthy offline authority")
	}
	id, guild, members, _, actor, refusal := (storeGuildDoor{s}).authorizedGuildActorLocked(q.Division, q.CharacterID, domain.GuildAuthorization{})
	if refusal.Refused() || id != q.GuildID || actor == nil || actor.Name != q.Name || actor.DeletePending || guild.Storage == nil {
		return preview, fmt.Errorf("recipient or guild membership changed")
	}
	row, index, err := legacyPetRow(guild.Storage, q)
	if err != nil {
		return preview, err
	}
	if err = s.checkPetDeposit(q); err != nil {
		return preview, err
	}
	slot, err := petReturnSlot(actor, row)
	if err != nil {
		return preview, err
	}
	preview, err = previewPetReturn(q, row, slot)
	if err != nil || confirmation == "" {
		return preview, err
	}
	if confirmation != preview.Confirmation {
		return GuildPetPreview{}, fmt.Errorf("reviewed transfer changed, preview again")
	}

	// Stage both records without touching the live slices or pet pointer.
	room := *guild.Storage
	room.Rows = slices.Delete(slices.Clone(room.Rows), index, index+1)
	guild.Storage = &room
	row.Summon = domain.CloneCOS(row.Summon)
	row.Slot, row.Summon.InventorySlot = slot, uint8(slot)
	next := actor.Snapshot()
	next.MissionInventory = append(next.MissionInventory, row)
	if err = s.commitPetReturn(q, guild, members, next); err != nil {
		return GuildPetPreview{}, err
	}
	actor.MissionInventory = append(actor.MissionInventory, row)
	s.guilds[q.Division][id] = guild
	s.bumpCharacterRevisionLocked(actor)
	s.bumpGuildRevisionLocked(guildKey{division: q.Division, guildID: id})
	s.recordWriteSuccessLocked()
	return preview, nil
}

/*
================
legacyPetRow
================
*/
func legacyPetRow(room *domain.AccountStorage, q GuildPetReturn) (domain.InventoryRow, int, error) {
	var empty domain.InventoryRow
	if err := validateAccountStorage(*room); err != nil {
		return empty, 0, err
	}
	for i, row := range room.Rows {
		if row.Slot != q.Slot {
			continue
		}
		pet := row.Summon
		if !strings.HasPrefix(q.Scroll, "ITEM_COS_P_") || row.Codename != q.Scroll || row.StackCount != 1 || row.CharacterBound || row.ForgeBound || row.EarnedBought || row.WarehouseOwner != "" ||
			pet == nil || pet.Summoned || pet.Fellow != nil || int64(pet.InventorySlot) != q.Slot ||
			!strings.HasPrefix(pet.Codename, "COS_P_") || pet.Container == nil || len(pet.Container.Rows) == 0 {
			return empty, 0, fmt.Errorf("expected a dormant loaded pet in the reviewed slot")
		}
		return row, i, nil
	}
	return empty, 0, fmt.Errorf("empty guild slot")
}

/*
================
checkPetDeposit
================
*/
func (s *Store) checkPetDeposit(q GuildPetReturn) error {
	var seq, count int64
	err := s.db.QueryRow("SELECT seq,count FROM item_ledger WHERE division=? AND char_id=? AND door='guild-storage' AND item=? ORDER BY seq DESC LIMIT 1", q.Division, q.CharacterID, q.Scroll).Scan(&seq, &count)
	if err != nil {
		return fmt.Errorf("read latest guild movement: %w", err)
	}
	if seq != q.DepositSeq || count != -1 {
		return fmt.Errorf("latest guild movement is not the reviewed deposit")
	}
	return nil
}

/*
================
petReturnSlot
================
*/
func petReturnSlot(c *domain.Character, pet domain.InventoryRow) (int64, error) {
	if !c.InventoryCapacityValid() {
		return 0, fmt.Errorf("invalid inventory capacity")
	}
	used := make([]bool, c.InventoryCapacity())
	for _, row := range c.MissionInventory {
		if row.Codename == pet.Codename || pet.RecordID != 0 && row.RecordID == pet.RecordID {
			return 0, fmt.Errorf("recipient already holds a matching scroll")
		}
		if row.Slot < 0 || row.Slot >= int64(len(used)) || used[row.Slot] {
			return 0, fmt.Errorf("invalid destination inventory")
		}
		used[row.Slot] = true
	}
	for slot := domain.EquipmentSlotEnd; slot < len(used); slot++ {
		if !used[slot] {
			return int64(slot), nil
		}
	}
	return 0, fmt.Errorf("no free bag slot")
}

/*
================
previewPetReturn
================
*/
func previewPetReturn(q GuildPetReturn, row domain.InventoryRow, slot int64) (GuildPetPreview, error) {
	data, err := json.Marshal(struct {
		Request     GuildPetReturn
		Row         domain.InventoryRow
		Destination int64
	}{q, row, slot})
	if err != nil {
		return GuildPetPreview{}, err
	}
	return GuildPetPreview{Confirmation: fmt.Sprintf("%x", sha256.Sum256(data)), Destination: slot, Cargo: len(row.Summon.Container.Rows)}, nil
}

// Use the ordinary guild ledger label so a second return against the
// same deposit is refused even if the chest slot is later repopulated.
/*
================
commitPetReturn
================
*/
func (s *Store) commitPetReturn(q GuildPetReturn, guild domain.GuildRecord, members []domain.GuildMemberRecord, next *domain.Character) error {
	tx, err := s.beginCharacterTxLocked(fmt.Sprintf("guild-storage %s/%d", q.Division, q.GuildID))
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err = tx.upsertCharacter(q.Division, next); err != nil {
		return err
	}
	if err = replaceGuildTx(tx.Tx, q.Division, q.GuildID, guild, members, &s.residues); err != nil {
		return err
	}
	if err = upsertMetaTx(tx.Tx, metaKeyUpdatedAtMs, fmt.Sprint(s.now().UnixMilli())); err != nil {
		return err
	}
	return tx.Commit()
}

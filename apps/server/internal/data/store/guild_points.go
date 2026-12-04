/*
===========================================================================

guild_points.go - the guild's GP economy door

The one place guild points move: the manual SP donation and the
passive accrual credit share moveGuildPoints, so guild GP and the
member row DonatedGP always rise together under one lock hold and
one commit (guilds.go owns the records and membership around it).

===========================================================================
*/
package store

import (
	"fmt"

	"opensro.online/server/internal/domain"
)

// DonateGuildPoints is the ATOMIC guild-point donation door (the 0x740F
// GP-donate job): debit the donating character's SP, credit the guild
// row's GP and the donor's member-row DonatedGP - all under ONE lock
// hold and ONE commit (the CreateGuild rationale: two sequential doors
// would tear SP-vs-GP state on a crash between commits, minting or
// destroying points). The character resolves by id INSIDE the door and
// every precondition re-validates under the lock (the AddGuildMemberAs
// posture - the caller's pre-checks ran without it): guild stored,
// donor's member row present, character record known, amount >= 1,
// amount <= the character's SP (nil or negative SP reads as 0), and
// neither the guild GP nor the member DonatedGP u32 may wrap. Returns
// the new guild GP and the donor's new DonatedGP; a non-zero refusal
// means no mutation and no commit.
/*
================
DonateGuildPoints
================
*/
func (door storeGuildDoor) DonateGuildPoints(
	divisionID string,
	characterID int64,
	amount uint32,
) (domain.GuildDonationResult, domain.GuildRefusal) {
	return door.moveGuildPoints(divisionID, characterID, amount, true)
}

// CreditGuildPoints is the passive-accrual credit (issue #4051): the
// hunted-SP flush lands here. Same door, same lock, same commit shape
// as DonateGuildPoints, but nothing is debited - the SP were earned
// and spent into SP by the progression mint already.
/*
================
CreditGuildPoints
================
*/
func (door storeGuildDoor) CreditGuildPoints(
	divisionID string,
	characterID int64,
	amount uint32,
) (domain.GuildDonationResult, domain.GuildRefusal) {
	return door.moveGuildPoints(divisionID, characterID, amount, false)
}

/*
================
moveGuildPoints

The one GP-credit body both doors share: guild GP and the member row's
DonatedGP rise together under one lock hold and one commit. debitSP
(the manual 0x740F donation) also takes the amount from the character's
SP in the same commit; the accrual credit (debitSP=false) never
touches SP. Every precondition re-validates under the lock; a refusal
means no mutation and no commit.
================
*/
func (door storeGuildDoor) moveGuildPoints(
	divisionID string,
	characterID int64,
	amount uint32,
	debitSP bool,
) (domain.GuildDonationResult, domain.GuildRefusal) {
	var refused domain.GuildDonationResult
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()

	guildID, guild, members, memberIndex, donor, refusal :=
		door.authorizedGuildActorLocked(
			divisionID,
			characterID,
			domain.GuildAuthorization{},
		)
	if refusal.Refused() {
		return refused, refusal
	}
	sp := int64(0)
	if donor.SkillPoints != nil && *donor.SkillPoints > 0 {
		sp = *donor.SkillPoints
	}
	if amount < 1 {
		return refused, domain.GuildRefusalInvalidAmount
	}
	if debitSP && int64(amount) > sp {
		return refused, domain.GuildRefusalInsufficientPoints
	}
	if guild.GP > 0xffffffff-amount || members[memberIndex].DonatedGP > 0xffffffff-amount {
		return refused, domain.GuildRefusalNumericOverflow
	}
	// Copy-then-swap on the member slice (the RemoveGuildMember rule:
	// a list a concurrent Guild() call copied keeps its view).
	next := make([]domain.GuildMemberRecord, len(members))
	copy(next, members)
	next[memberIndex].DonatedGP += amount
	guild.GP += amount
	s.guilds[divisionID][guildID] = guild
	storedMembers := guildMembersForStorage(next)
	s.guildMembers[divisionID][guildID] = storedMembers
	s.markGuildLocked(guildKey{division: divisionID, guildID: guildID})
	label := "guild-gp-accrual"
	var donors []*domain.Character
	if debitSP {
		s.beginDoorLocked(donor)
		remaining := sp - int64(amount)
		donor.SkillPoints = &remaining
		donors = append(donors, donor)
		label = "guild-gp-donate"
	}
	s.finishDoorLocked(fmt.Sprintf("%s %s/%d", label, divisionID, guildID), false, donors)

	committedMembers, coherent := door.guildMemberViewsLocked(divisionID, guildID, storedMembers)
	if !coherent {
		return refused, domain.GuildRefusalInconsistentMembership
	}
	return domain.GuildDonationResult{
		Snapshot: domain.GuildSnapshot{
			Guild:   guild,
			Members: committedMembers,
		},
		Donor: committedMembers[memberIndex],
	}, domain.GuildRefusalNone
}

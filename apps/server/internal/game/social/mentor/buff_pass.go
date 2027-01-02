/*
===========================================================================

buff_pass.go - passing the Academy's cumulated buff to the Guardian

A student's pass (0x700C) does not give the points away: natively the
camp manager splits them, 20% to the Guardian and 80% back to the
student, each as a received row in the other's name. Both then earn up
to 10% more EXP a kill until their row is used up (CampKillGrant). The
game's own guide says the same (SRO_GGW_TC_REWARD in gameguidedata).

A row belongs to its donor: a second pass from the same donor replaces
the first, and a donor who leaves the Academy takes theirs along.

===========================================================================
*/
package mentor

import (
	"slices"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/transport"

	log "github.com/sirupsen/logrus"
)

const (
	// buffPassGuardianPercent and buffPassStudentPercent are the native
	// shares of a passed buff, each truncated.
	buffPassGuardianPercent = 20
	buffPassStudentPercent  = 80
	buffPercentBase         = 100
)

/*
================
handlePassBuff

The 0x700C pass: the requester's saved buff ends (state 5) and its points
come back as two received rows, the Guardian's share and the student's.
Any refusal is the byte-only list mode 2, which the client prints as
"Transfer can only proceed when Guardian is online":

  - not in a camp, or the camp has no Guardian but the requester;
  - the Guardian is offline (the native camp manager's own refusal);
  - no saved buff, no points on it, or its window has run out;
  - an hour or less accumulated (the client's confirm gate, asked here
    too because a crafted request skips it).

================
*/
func (r *InviteRuntime) handlePassBuff(s *transport.Session, opcode uint16, payload []byte) {
	actor, divisionID, bound := enterworld.SessionCharacter(r.deps, s)
	if !bound || len(payload) != 0 {
		return
	}
	actor = characterSnapshot(r.deps, divisionID, actor)
	if actor == nil || actor.DeletePending || r.deps.TrainingCampAuthority() == nil {
		return
	}
	campID, guardianID, found := r.passGuardian(divisionID, actor.ID)
	if !found {
		_ = s.Send(OpTCBuffList, EncodeBuffListB00C(BuffListPassError, nil))
		return
	}
	nowMs := r.Now().UnixMilli()
	student := buffLedgerKey{divisionID: divisionID, campID: campID, charID: actor.ID}
	guardian := buffLedgerKey{divisionID: divisionID, campID: campID, charID: guardianID}
	kept, given, passed := r.splitSavedBuff(student, guardian, nowMs)
	if !passed {
		_ = s.Send(OpTCBuffList, EncodeBuffListB00C(BuffListPassError, nil))
		return
	}

	r.flushBuffCamp(divisionID, campID)
	r.sendReceivedBuff(guardian, actor.ID, given)
	_ = s.Send(OpTCBuffState, EncodeBuffStateClear3CC1(BuffStateRemoval))
	r.sendReceivedBuff(student, guardianID, kept)
	log.Debugf("mentor: %s passed an academy buff: %d points to guardian %d, %d kept (camp %d)",
		actor.Name, given, guardianID, kept, campID)
}

/*
================
passGuardian

The camp of a member and its Guardian, when the member may pass to them:
the Guardian is somebody else and in the world. The ledger is filled from
the same camp read.
================
*/
func (r *InviteRuntime) passGuardian(divisionID string, charID int64) (campID, guardianID int64, ok bool) {
	campID, joined := r.deps.TrainingCampAuthority().CampOfCharacter(divisionID, charID)
	if !joined {
		return 0, 0, false
	}
	_, members, exists := r.deps.TrainingCampAuthority().Camp(divisionID, campID)
	if !exists {
		return 0, 0, false
	}
	r.hydrateBuffCamp(divisionID, campID, members)
	index := slices.IndexFunc(members, func(member domain.TrainingCampMemberRecord) bool {
		return member.Kind == MemberKindMaster
	})
	if index < 0 || members[index].CharID == charID {
		return 0, 0, false
	}
	guardian := r.findDivisionCharacterByID(divisionID, members[index].CharID)
	if guardian == nil {
		return 0, 0, false
	}
	_, online := r.presence.SessionByName(divisionID, guardian.Name)
	return campID, guardian.ID, online
}

/*
================
splitSavedBuff

Ends the student's saved buff in the ledger and writes both received
rows, stamped now. Changes nothing and returns false when the saved buff
cannot be passed yet.
================
*/
func (r *InviteRuntime) splitSavedBuff(student, guardian buffLedgerKey, nowMs int64) (kept, given uint32, ok bool) {
	r.buffMu.Lock()
	defer r.buffMu.Unlock()
	from, to := r.buffLedger[student], r.buffLedger[guardian]
	if from == nil || to == nil || !from.state.Live || from.state.Value == 0 {
		return 0, 0, false
	}
	remaining := buffRemainingMinutes(from.state.WindowStartMs, nowMs)
	if remaining == 0 || int64(buffWindowMinutes)-remaining <= buffPassMinAccumulatedMinutes {
		return 0, 0, false
	}
	points := uint64(from.state.Value)
	given = uint32(points * buffPassGuardianPercent / buffPercentBase)
	kept = uint32(points * buffPassStudentPercent / buffPercentBase)
	from.state.Value, from.state.Live, from.state.WindowStartMs = 0, false, 0
	from.expiredReported = false
	to.setReceived(student.charID, given, nowMs)
	from.setReceived(guardian.charID, kept, nowMs)
	from.dirty, to.dirty = true, true
	return kept, given, true
}

/*
================
setReceived

Writes a donor's row: a held row of the same donor is replaced in its
place (natively one slot a donor), and no points leave no row.
================
*/
func (e *buffLedgerEntry) setReceived(donorID int64, points uint32, nowMs int64) {
	row := domain.TrainingCampReservedBuff{DonorCharID: donorID, Points: points, WindowStartMs: nowMs}
	held := slices.IndexFunc(e.state.Reserved, func(r domain.TrainingCampReservedBuff) bool { return r.DonorCharID == donorID })
	switch {
	case points == 0:
	case held >= 0:
		e.state.Reserved[held] = row
	default:
		e.state.Reserved = append(e.state.Reserved, row)
	}
}

/*
================
sendReceivedBuff

Shows a new received row to its holder (list mode 0, whose notice names
the donor). No points, no row.
================
*/
func (r *InviteRuntime) sendReceivedBuff(holder buffLedgerKey, donorID int64, points uint32) {
	if points == 0 {
		return
	}
	r.sendBuffToMember(holder.divisionID, holder.charID, OpTCBuffList,
		EncodeBuffListB00C(BuffListAdd, []BuffListRow{{Minutes: buffWindowMinutes, MemberID: buffMemberID(donorID), Value: points}}))
}

/*
================
endBuffsFromDonor

Removes the rows a departed member gave: natively the Guardian loses a
student's buff when the student leaves, is banned or graduates.
================
*/
func (r *InviteRuntime) endBuffsFromDonor(divisionID string, campID, donorID int64) {
	given := func(row domain.TrainingCampReservedBuff) bool { return row.DonorCharID == donorID }
	var holders []int64
	r.buffMu.Lock()
	for key, entry := range r.buffLedger {
		if key.divisionID != divisionID || key.campID != campID || !slices.ContainsFunc(entry.state.Reserved, given) {
			continue
		}
		entry.state.Reserved = slices.DeleteFunc(entry.state.Reserved, given)
		entry.dirty = true
		holders = append(holders, key.charID)
	}
	r.buffMu.Unlock()
	if len(holders) == 0 {
		return
	}
	r.flushBuffCamp(divisionID, campID)
	removal := EncodeBuffListB00C(BuffListRemove, []BuffListRow{{MemberID: buffMemberID(donorID)}})
	for _, holder := range holders {
		r.sendBuffToMember(divisionID, holder, OpTCBuffList, removal)
	}
}

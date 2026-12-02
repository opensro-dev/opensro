/*
===========================================================================

jobwar.go - the Job War's hooks into the action layer, and its payment

Port-only, not native (SRO_JOB_WAR, off by default; docs/features/
JOB_WAR.md). The event's rules live in game/jobwar and its persistent
ledger in platform/jobwar; this file is the seam the action layer
offers them. Runtime.JobWar nil is the event off: every seam is a
no-op and native behaviour is byte-identical.

The seams: the marked goods (jobwar_goods.go: drop, sale, loss), the
job kill (jobWarKillInDoor, posted after the kill's commit), the world
entry (jobWarEntryFrames, the pending payouts), the participation
sample (JobWarSample) and the map teleport (jobwar_teleport.go).

Payment is idempotent (owner, 2026-11-24: never lose a reward, never
pay twice): PayJobWar writes the credit and the payout's key into the
character's record inside one door, so both persist or neither does;
the ledger row is marked paid after the door, and a retry that finds
the key credits nothing and only marks the row. The honor part goes to
the Activity Honor engine (Runtime.HonorAwards, SRO_ACTIVITY_HONOR),
whose duplicate guard on the payout's key makes it as idempotent.

===========================================================================
*/

package action

import (
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// jobWarPaidKeyDays is how long a paid key is kept after its credit:
	// the retry it guards (a Paid that failed after the credit) runs at
	// the next settlement or world entry, long before.
	jobWarPaidKeyDays = 30
	// jobWarCreditDateLayout is the credit day an entry carries
	// (YYYYMMDD, shard-local).
	jobWarCreditDateLayout = "20060102"
	// jobWarKeySeparator joins a payout key's fields.
	jobWarKeySeparator = "|"
	// jobWarCreditSeparator joins a paid entry's key and its credit day:
	// "<key>@<YYYYMMDD>".
	jobWarCreditSeparator = "@"
	// jobWarNoGoldCap is GoldLeft's answer when no daily cap applies.
	jobWarNoGoldCap int64 = -1
	// The private line a payment shows: its prefix, then only the parts
	// the payment actually credited (a thief's sale row pays no job EXP,
	// a kill only gold).
	jobWarRewardNotice      = "Caravan reward: "
	jobWarRewardGoldNotice  = "%d gold"
	jobWarRewardExpNotice   = "%d job EXP"
	jobWarRewardHonorNotice = "%d honor"
	// jobWarHonorSource names the Job War's awards in the Activity Honor
	// ledger; with the payout's key it is the award's duplicate guard.
	jobWarHonorSource = "jobwar"
)

/*
================
JobWarHooks

The event's side of the seams, implemented by the composition root
(cmd/services/sro-gameworld) over game/jobwar and platform/jobwar.

Lock order: a method may be called with the division lock held (the
payment, the logout drop, the dismiss) or from inside a store door, so
an implementation must never take the division lock or any character
or store door itself: its own ledger mutex only. Paid and GoldLeft may
do SQLite IO (the ledger's write-through); the others stay in memory.
================
*/
type JobWarHooks interface {
	// GoodsSold: one committed Thief Town sale of a marked stack of runID,
	// worth micro micro-stars (jobWarSaleMicroStars: the sold goods over
	// the native reference load). Returns frames for the seller (notices).
	GoodsSold(c *enterworld.Character, runID string, micro int64, now time.Time) []wire.Frame
	// JobKill: a committed job kill; victimAt is the victim's position at the kill.
	JobKill(killer, victim *enterworld.Character, victimAt simulation.Spawn, now time.Time) []RecipientFrames
	// Pending: unpaid payouts of this character (world entry).
	Pending(c *enterworld.Character) []jobwar.Payout
	// Paid: record a payout paid after its credit (idempotent, write-through),
	// with the gold actually credited.
	Paid(p jobwar.Payout, goldCredited int64, at time.Time) error
	// GoldLeft: gold the account may still receive today under dailyGoldCap;
	// -1 when no cap.
	GoldLeft(account string, at time.Time) int64
}

/*
================
jobWarRole

The event's role of a character: the job suit it wears. A trader and
an undressed character are RoleNone (D8: traders never take part).
================
*/
func jobWarRole(c *enterworld.Character) jobwar.Role {
	switch enterworld.DressedJob(c) {
	case domain.JobHunter:
		return jobwar.RoleHunter
	case domain.JobThief:
		return jobwar.RoleThief
	}
	return jobwar.RoleNone
}

/*
================
jobWarPayoutKey

The key a payout is paid under in the character's record:
"<runID>|<charID>|<kind>|<seq>", unique within a run.
================
*/
func jobWarPayoutKey(p jobwar.Payout) string {
	return strings.Join([]string{p.RunID, fmt.Sprint(p.CharID), string(p.Kind), fmt.Sprint(p.Seq)}, jobWarKeySeparator)
}

/*
================
splitJobWarPaid

A paid entry's key and credit day ("<key>@<YYYYMMDD>"); day is "" for
an entry that carries none.
================
*/
func splitJobWarPaid(entry string) (key, day string) {
	at := strings.LastIndex(entry, jobWarCreditSeparator)
	if at < 0 {
		return entry, ""
	}
	return entry[:at], entry[at+len(jobWarCreditSeparator):]
}

/*
================
jobWarPaidHolds

Whether the paid entries hold key, whatever its credit day.
================
*/
func jobWarPaidHolds(entries []string, key string) bool {
	for _, entry := range entries {
		if held, _ := splitJobWarPaid(entry); held == key {
			return true
		}
	}
	return false
}

/*
================
appendJobWarPaid

entries with key appended under its credit day at, less every entry
credited more than jobWarPaidKeyDays before at. The age is the credit's,
never the run's: a row of an old run paid today (its owner was away)
keeps its guard as long as a fresh one. An entry whose day does not
parse is kept: dropping it could let its payout pay twice.
================
*/
func appendJobWarPaid(entries []string, key string, at time.Time) []string {
	cutoff := at.AddDate(0, 0, -jobWarPaidKeyDays).Format(jobWarCreditDateLayout)
	kept := make([]string, 0, len(entries)+1)
	for _, entry := range entries {
		if _, day := splitJobWarPaid(entry); day != "" {
			if _, err := time.Parse(jobWarCreditDateLayout, day); err == nil && day < cutoff {
				continue
			}
		}
		kept = append(kept, entry)
	}
	return append(kept, key+jobWarCreditSeparator+at.Format(jobWarCreditDateLayout))
}

/*
================
jobWarGoldCredit

The gold a payout may credit: its reward, cut to what the account's
daily cap leaves (left; jobWarNoGoldCap for none) and to the room under
the character's gold ceiling (setGold's int64 balance, the native
ceiling the trade sale also guards).
================
*/
func jobWarGoldCredit(reward, left int64, balance uint64) int64 {
	gold := max(reward, 0)
	if left != jobWarNoGoldCap {
		gold = min(gold, max(left, 0))
	}
	room := uint64(math.MaxInt64) - min(balance, uint64(math.MaxInt64))
	return int64(min(uint64(gold), room))
}

/*
================
PayJobWar

Pays one payout to its character c (live or a detached copy: the live
record is found by name). Inside the character's door: a key already
in JobWarPaid credits nothing; otherwise the job EXP (addJobExperience),
the gold (capped by jobWarGoldCredit) and the key are written together.
A refused job EXP aborts the door whole (the job record restored, no
gold, no key) and the row stays unpaid for a later retry. After the
door: the honor points through Activity Honor (payJobWarHonor), then
hooks.Paid marks the ledger row - unless the honor award must be
retried, when the row stays unpaid and the retry finds the key, credits
nothing and awards the honor again (the engine refuses a duplicate). An all-zero reward is never paid. Takes the division lock:
never call it with the lock held. Returns the character's frames.
================
*/
func (rt *Runtime) PayJobWar(division string, c *enterworld.Character, p jobwar.Payout) []wire.Frame {
	if rt == nil || rt.JobWar == nil || c == nil || p.Reward == (jobwar.Reward{}) {
		return nil
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	live := rt.findCharacter(division, c.Name)
	if live == nil || live.ID != p.CharID {
		return nil
	}
	at := rt.Now()
	key := jobWarPayoutKey(p)
	left := rt.JobWar.GoldLeft(p.Account, at)
	var frames []wire.Frame
	var gold int64
	credited, repaid, expRefused := false, false, false
	rt.deps.Update(live, "job-war-pay", func() bool {
		if live.DeletePending {
			return false
		}
		if jobWarPaidHolds(live.PaidJobWarKeys(), key) {
			repaid = true
			return false
		}
		frames = frames[:0]
		// The one step that may refuse runs first: a refused door must
		// have changed nothing, so the job record is put back.
		if p.Reward.JobExp > 0 {
			job := live.Job
			experience, ok := rt.addJobExperience(division, live, p.Reward.JobExp)
			if !ok {
				live.Job = job
				expRefused = true
				return false
			}
			frames = append(frames, experience...)
		}
		gold = jobWarGoldCredit(p.Reward.Gold, left, goldOf(live))
		if gold > 0 {
			setGold(live, goldOf(live)+uint64(gold))
			frames = append(frames, goldFrame(live))
		}
		live.SetPaidJobWarKeys(appendJobWarPaid(live.PaidJobWarKeys(), key, at))
		credited = true
		return true
	})
	entry := simulation.JobWarLog.WithFields(log.Fields{"payout": key, "character": live.Name})
	if !credited && !repaid {
		entry.WithField("jobExpRefused", expRefused).Warn("jobwar: payment door refused; the row stays unpaid")
		return nil
	}
	honorPoints, honorSettled := rt.payJobWarHonor(entry, p, key)
	if !honorSettled {
		// The credit stands (its key is in the record); the row stays
		// unpaid so the next payment attempt awards the honor again.
		if credited {
			return append(frames, jobWarRewardFrame(gold, p.Reward.JobExp, 0))
		}
		return nil
	}
	if err := rt.JobWar.Paid(p, gold, at); err != nil {
		entry.WithError(err).Warn("jobwar: paid row not recorded; the record's key guards the retry")
	}
	if repaid {
		entry.Info("jobwar: payout already credited, row marked paid")
		return nil
	}
	entry.WithFields(log.Fields{"gold": gold, "jobExp": p.Reward.JobExp, "honor": honorPoints}).Info("jobwar: payout paid")
	return append(frames, jobWarRewardFrame(gold, p.Reward.JobExp, honorPoints))
}

/*
================
jobWarRewardFrame

The private line a payment shows, naming only what the payment
credited: its gold, its job EXP, and its honor points when Activity
Honor granted some (with SRO_ACTIVITY_HONOR off none). A part at zero is
left out, so a gold-only row never reads "0 job EXP".
================
*/
func jobWarRewardFrame(gold, jobExp, honorPoints int64) wire.Frame {
	var parts []string
	for _, part := range []struct {
		format string
		v      int64
	}{{jobWarRewardGoldNotice, gold}, {jobWarRewardExpNotice, jobExp}, {jobWarRewardHonorNotice, honorPoints}} {
		if part.v > 0 {
			parts = append(parts, fmt.Sprintf(part.format, part.v))
		}
	}
	text := jobWarRewardNotice + strings.Join(parts, ", ") + "."
	return wire.Frame{Opcode: chat.OpChatBroadcast, Payload: chat.EncodeChatNotice(text)}
}

/*
================
payJobWarHonor

A payout's honor part, awarded through Activity Honor (HonorAwards)
under the payout's key, so a retried payment never credits it twice.
Returns the points granted and whether the row may be marked paid: a
transient refusal (the engine's schedule behind) keeps it unpaid for a
retry; a final one (the character gone or refusing) is logged and
settled. With Activity Honor off the honor part is skipped and logged.
================
*/
func (rt *Runtime) payJobWarHonor(entry *log.Entry, p jobwar.Payout, key string) (int64, bool) {
	if p.Reward.Honor <= 0 {
		return 0, true
	}
	if rt.HonorAwards == nil {
		entry.WithField("honor", p.Reward.Honor).Info("jobwar: activity honor is off, the honor part is skipped")
		return 0, true
	}
	result, err := rt.HonorAwards.Award(honor.Award{CharacterID: p.CharID, Source: jobWarHonorSource, Ref: key, Points: p.Reward.Honor})
	switch {
	case err == nil:
		return result.Granted, true
	case errors.Is(err, honor.ErrScheduleBehind):
		entry.WithError(err).Warn("jobwar: honor award delayed; the row stays unpaid for a retry")
		return 0, false
	default:
		entry.WithError(err).WithField("honor", p.Reward.Honor).Warn("jobwar: honor award refused; the honor part is dropped")
		return 0, true
	}
}

/*
================
jobWarEntryFrames

The world entry's pending payouts: every unpaid row of the entering
character is paid now. Only the row's own character pays it (one
rewarded character per account: an alt never collects another
character's row). Called from EntryEventFrames before it takes the
division lock.
================
*/
func (rt *Runtime) jobWarEntryFrames(division string, c *enterworld.Character) []enterworld.Packet {
	if rt == nil || rt.JobWar == nil || c == nil {
		return nil
	}
	var packets []enterworld.Packet
	for _, p := range rt.JobWar.Pending(c) {
		if p.CharID != c.ID {
			continue
		}
		for _, frame := range rt.PayJobWar(division, c, p) {
			packets = append(packets, enterworld.NewPacket(frame.Opcode, frame.Payload))
		}
	}
	return packets
}

/*
================
jobWarKill

A job kill the event may credit, captured inside the kill's door and
posted to the hooks after its commit (payJobKillShares). killer and
victim are detached copies: the hooks read them outside any door.
================
*/
type jobWarKill struct {
	killer, victim *enterworld.Character
	at             simulation.Spawn
}

/*
================
jobWarKillInDoor

The kill hook's capture inside payPlayerKillInDoor's job-kill branch:
only a kill between opposite event roles (hunter and thief) is passed
on; the event's own rules (engagement, radius, cooldown, cap) are the
ledger's. False with the event off.
================
*/
func (rt *Runtime) jobWarKillInDoor(division string, killer, victim *enterworld.Character, now int64) (jobWarKill, bool) {
	if rt.JobWar == nil || killer == nil || victim == nil {
		return jobWarKill{}, false
	}
	from, to := jobWarRole(killer), jobWarRole(victim)
	if from == jobwar.RoleNone || to == jobwar.RoleNone || from == to {
		return jobWarKill{}, false
	}
	at := rt.liveSpawn(simulation.WorldKey(division, victim.Name), victim, now)
	return jobWarKill{killer: killer.Snapshot(), victim: victim.Snapshot(), at: at}, true
}

/*
================
postJobWarKills

The committed kills' hook calls, after the kill's door (payJobKillShares).
================
*/
func (rt *Runtime) postJobWarKills(kills []jobWarKill) []RecipientFrames {
	if rt.JobWar == nil {
		return nil
	}
	var out []RecipientFrames
	for _, k := range kills {
		out = append(out, rt.JobWar.JobKill(k.killer, k.victim, k.at, rt.Now())...)
	}
	return out
}

/*
================
JobWarSample

Every online character of the division as the event sees it, against
the Behemoth's position at: role (the dressed suit), alive, in the
default world, and the flat 2D world distance (simulation.
WorldDistance2D, region-aware). Read inside the division's read door,
as goodsVictim reads the roster. An offline character is not sampled.
The role is read from the worn suit, which no teleport or loading
screen changes, so no transient state can read as RoleNone. Each
sample carries the character's party (RewardParties, a process-local
key) for the thieves' party shares.
================
*/
func (rt *Runtime) JobWarSample(division string, at simulation.Spawn) []jobwar.Sample {
	if rt == nil || rt.deps == nil {
		return nil
	}
	now := rt.Now().UnixMilli()
	parties := rt.jobWarParties(division)
	var out []jobwar.Sample
	rt.deps.Read(division, func() {
		for _, c := range rt.deps.CharactersForDivision(division) {
			if c == nil {
				continue
			}
			if _, online := rt.characterAdmissions.Load(simulation.WorldKey(division, c.Name)); !online {
				continue
			}
			pos := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, now)
			s := JobWarSampleOf(c, simulation.WorldDistance2D(pos, at))
			s.Party = parties[s.Gid]
			out = append(out, s)
		}
	})
	return out
}

/*
================
JobWarSampleOf

One character as the event sees it (JobWarSample's row): its role (the
dressed suit), alive, in the default world, at dist from the Behemoth.
The kill and sale hooks build their samples with it, so every seam
reads a character the same way.
================
*/
func JobWarSampleOf(c *enterworld.Character, dist float64) jobwar.Sample {
	return jobwar.Sample{
		CharID: c.ID, Gid: enterworld.ObjectIDForCharacter(c), Account: c.AccountID,
		Role: jobWarRole(c), Alive: enterworld.CharacterAlive(c),
		OpenWorld: domain.CharacterWorldInstance(c) == domain.DefaultWorldInstance,
		Dist:      dist,
	}
}

/*
================
AnnounceJobWar

One Job War shard notice (JOB_WAR.md "Announcements": before the
departure, the departure, the ferry, the arrival), queued on its own
per-minute bucket (announceJobWar) and sent by the next tick, outside
every door. False when the bucket dropped it.
================
*/
func (rt *Runtime) AnnounceJobWar(division, text string, nowMs int64) bool {
	if rt == nil {
		return false
	}
	return rt.announce(division, announceJobWar, text, wire.NoticeLink{}, 0, nowMs)
}

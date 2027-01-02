/*
===========================================================================

announce_alchemy.go - the alchemy failure notices: break and failed reinforce

Split from announce.go on its responsibility: the two notices a failed
reinforcement can post, their shared per-character quiet window, the item
name they show, and how they name the character (#1738's job alias, or
the character name under SRO_ANNOUNCE_FAIL_NAMES). The announce channel,
buckets and the success notices stay in announce.go.

===========================================================================
*/

package action

import (
	"fmt"
	"strings"
	"unicode/utf16"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
Runtime.breakNoticeQuiet

Whether this character's last break-channel notice is at least
breakNoticePerCharacterMs old (#1738: the per-character cap under the
break kind's per-minute shard cap) or was for a lower plus than this
attempt. A caller that goes on to post records the line with
breakNoticeRecord.
================
*/
func (rt *Runtime) breakNoticeQuiet(division, name string, attempted int, nowMs int64) bool {
	a := &rt.announcer
	a.mu.Lock()
	defer a.mu.Unlock()
	key := division + "\x00" + name
	if last, seen := a.breaks[key]; seen && nowMs-last.atMs < breakNoticePerCharacterMs && attempted <= last.attempted {
		return false
	}
	if len(a.breaks) >= jobKillPairPrune {
		for key, last := range a.breaks {
			if nowMs-last.atMs >= breakNoticePerCharacterMs {
				delete(a.breaks, key)
			}
		}
	}
	return true
}

/*
================
Runtime.breakNoticeRecord

Starts the character's breakNoticePerCharacterMs window at the attempted
plus, called by a line that is posting (the break line records at its
gate, the failure line only once its post is confirmed, so a
bucket-dropped failure never consumes the window its folded break line
would need).
================
*/
func (rt *Runtime) breakNoticeRecord(division, name string, attempted int, nowMs int64) {
	a := &rt.announcer
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.breaks == nil {
		a.breaks = map[string]failNotice{}
	}
	a.breaks[division+"\x00"+name] = failNotice{atMs: nowMs, attempted: attempted}
}

/*
================
Runtime.announceBreak

#1738 (port-only, not native; owner-approved vote 2026-10-26, #1604
P7.2): a reinforcement that destroyed the item, after its commit, when
the shard flag is on AND the character opted in on the account page
(character.BreakNotice). The notice names the character's job alias -
set or not, worn or not; alchemy happens in town, out of the suit - or
"a player" when they set none, never the character name, and links
nothing, so the alias cannot lead to a character (the job-kill notice's
rule). The destroyed item is named by its reference name and seal, as
the plus notice names it; codename is the item the outcome destroyed,
read from the bag before the commit because a destroyed item is not in
outcome.Items. A notice only: the break's odds and outcome are the
reinforcement's own, untouched.
================
*/
func (rt *Runtime) announceBreak(division string, character *enterworld.Character, codename string, outcome alchemy.Outcome, nowMs int64) {
	if !rt.Announce.Break || character == nil || !character.BreakNotice {
		return
	}
	if outcome.Success || !outcome.Destroyed {
		return
	}
	attempted := int(outcome.From) + 1
	if !rt.breakNoticeQuiet(division, character.Name, attempted, nowMs) {
		return
	}
	rt.breakNoticeRecord(division, character.Name, attempted, nowMs)
	name, seal := rt.announceItemName(codename)
	who := rt.failNoticeName(character)
	text := fmt.Sprintf("%s broke %s%s", who, name, seal)
	// The seal is the part to give up, as in the plus notice.
	if len(utf16.Encode([]rune(text))) > noticeMaxUnits {
		text = fmt.Sprintf("%s broke %s", who, name)
	}
	rt.announce(division, announceBreak, text, wire.NoticeLink{}, 0, nowMs)
}

/*
================
Runtime.announceItemName

An item's reference name and its " (Seal Of ...)" suffix, as the plus
and break notices name one; the codename itself when no reference or
name answers.
================
*/
func (rt *Runtime) announceItemName(codename string) (name, seal string) {
	name = codename
	if items := rt.deps.ItemReferences(); items != nil {
		if ref, found := items.ItemRefByCodename(codename); found && ref.Name != "" {
			name = ref.Name
			if tier, sealed := enterworld.EquipmentSeal(ref); sealed {
				seal = " (" + sealNoticeNames[tier] + ")"
			}
		}
	}
	return name, seal
}

/*
================
Runtime.failNoticeName

The name a break or failed-reinforce notice shows: the character name
when SRO_ANNOUNCE_FAIL_NAMES is on (as the success notice names it),
else #1738's alias (announceAlias).
================
*/
func (rt *Runtime) failNoticeName(character *enterworld.Character) string {
	if rt.Announce.FailNames {
		return character.Name
	}
	return announceAlias(character)
}

/*
================
announceAlias

How an alias notice names its character (#1738): the job alias, or
"a player" when they set none. Never the character name.
================
*/
func announceAlias(character *enterworld.Character) string {
	if who := strings.TrimSpace(character.Job.Alias); who != "" {
		return who
	}
	return "a player"
}

/*
================
publicName

How a port-only ranking names a player to others: the character name, or
in a job suit the alias notice's name (announceAlias), so a suited player
is never named, not even one without an alias.
================
*/
func publicName(character *enterworld.Character) string {
	live, _ := publicNames(character)
	return live
}

/*
================
publicNames

Snapshot both labels while the suit is known. A live alias may itself
match a character name, so a profile-linked history never receives it.
================
*/
func publicNames(character *enterworld.Character) (live, history string) {
	if enterworld.DressedJob(character) != 0 {
		return announceAlias(character), domain.HiddenUniqueKiller
	}
	return character.Name, character.Name
}

/*
================
Runtime.announcePlusFail

#2852 (port-only, not native), opt-out since #3682 (owner decision
2026-11-14): a failed reinforce whose attempted plus (the plus before
the attempt, +1, outcome.From) reaches SRO_ANNOUNCE_PLUS_FAIL_MIN is
announced when the shard flag is on, unless the character opted out -
character.PlusFailOptOut, set on the account page or with "/plusfail
off" in game. (It rode the break notice's opt-in, character.BreakNotice,
until #3682 gave it a field of its own; the break notice keeps that
opt-in.) The privacy rule is #1738's: the job alias or "a player",
never the character name. The line takes the success line's
later-client wording (#3260): "[<alias>] has failed in augmenting
<<item>> to [+N]", and still names the outcome after it: destroyed,
saved by its Immortal option, saved by a Magic Proof Stone (#4573),
or dropped to its new plus.
The chat line links the item inside the <<>> - the item as it stands
after the attempt, or, destroyed, the item as the door read it before
the commit (target) - and links no player, so the alias cannot lead
to a character. Returns true only when the line actually posted (the
kind's shard bucket can still drop it), so the caller folds a destroyed
item's break line into this one instead of posting both, and only then.
The line also keeps the break channel's per-character window, shared
with the break line, and spends it only on a post; a higher attempt
passes it. A notice only: the reinforcement's outcome stands either way.
================
*/
func (rt *Runtime) announcePlusFail(division string, character *enterworld.Character, target inventory.Item, outcome alchemy.Outcome, nowMs int64) bool {
	if !rt.Announce.PlusFail || character == nil || character.PlusFailOptOut || outcome.Success {
		return false
	}
	attempted := int(outcome.From) + 1
	if attempted < rt.Announce.PlusFailMin {
		return false
	}
	if !rt.breakNoticeQuiet(division, character.Name, attempted, nowMs) {
		return false
	}
	name, seal := rt.announceItemName(target.Codename)
	who := rt.failNoticeName(character)
	var text string
	switch {
	case outcome.Destroyed:
		text = fmt.Sprintf("[%s] has failed in augmenting <<%s%s>> to [+%d]: destroyed.", who, name, seal, attempted)
	case outcome.ImmortalSaved:
		text = fmt.Sprintf("[%s] has failed in augmenting <<%s%s>> to [+%d]: saved by Immortal.", who, name, seal, attempted)
	case outcome.ProofSaved:
		text = fmt.Sprintf("[%s] has failed in augmenting <<%s%s>> to [+%d]: saved by a Magic Proof Stone.", who, name, seal, attempted)
	default:
		final := 0
		for _, item := range outcome.Items {
			if item.Slot == outcome.Target {
				final = int(item.Plus)
			}
		}
		text = fmt.Sprintf("[%s] has failed in augmenting <<%s%s>> to [+%d]: dropped to +%d.", who, name, seal, attempted, final)
	}
	// The seal is the part to give up, as in the break notice.
	if len(utf16.Encode([]rune(text))) > noticeMaxUnits {
		text = strings.Replace(text, seal, "", 1)
	}
	// The linked item: as it stands after the attempt, or - destroyed,
	// absent from the outcome - as it stood before it.
	body, refObjID := target.Body().Encode(), target.RefObjID
	for _, item := range outcome.Items {
		if item.Slot == outcome.Target {
			body, refObjID = item.Body().Encode(), item.RefObjID
		}
	}
	posted := rt.announce(division, announcePlusFail, text, wire.NoticeLink{Body: body}, refObjID, nowMs)
	if posted {
		rt.breakNoticeRecord(division, character.Name, attempted, nowMs)
	}
	return posted
}

/*
===========================================================================

ballooneffect.go - the worn mall balloon's buff, on and off

Port-only, not native to v1.150 (#4668; the balloon's socket is
nasrun.BalloonSocket). A worn balloon's item row names its buff skill in
the parameter cell the summon scrolls use for their creature, and the
reference server installs a worn avatar's contributions as it installs
equipment's, so the skill stands on the wearer while the balloon is
worn and leaves when it comes off:

  - an avatar move settles it on the next snapshot (avatartransfer.go);
  - an entering session settles it before its stats are first sent
    (restoreBalloon, beside the Spirit's restore);
  - a standing watch (advanceBalloons) renews the instance before its
    own authored duration runs out and replaces one the body lost, so
    wearing is what holds the buff, not the cast's thirty minutes.

The instance is an ordinary character effect from the shared owner
(commitCharacterEffect): its parameters, icon and group are the skill
row's own. Only the instance token this file minted is ever retired by
it, so a same-skill buff from another source (an event balloon's cast)
is never taken down by the balloon coming off.

Wave 1 "Earn, Don't Buy" (slice 12, decision 13; port-only, custom):
SRO_BALLOON_BUFF_OFF=on makes the mall balloons cosmetic. Silk keeps
buying looks, never a stat: a worn balloon names no buff, so every
settle takes down an instance it still holds. Off (the default) keeps
the buff above.

===========================================================================
*/

package action

import (
	"os"
	"sort"
	"strings"
	"sync/atomic"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/world/simulation"
)

// EnvBalloonBuffOff names the switch: "on" wears the balloons bare.
const EnvBalloonBuffOff = "SRO_BALLOON_BUFF_OFF"

// balloonRefreshMarginMs is how long before the instance's own end the
// worn balloon's buff is renewed (the skills author thirty minutes).
const balloonRefreshMarginMs = 30_000

// balloonVerifyMs is the standing watch's recheck period: the longest a
// lost instance (a death the registry retired) stays missing.
const balloonVerifyMs = 30_000

/*
================
balloonWatch

One index entry: the balloon instance a wearer currently holds, and
the instant the watch next checks it. Token 0 means the wearer has a
balloon but no live instance yet (a failed install awaits its retry).
================
*/
type balloonWatch struct {
	division, name string
	skillID, token uint32
	dueMs          int64
}

/*
================
wornBalloonSkill

The buff skill the avatar storage's balloon names, or false: no balloon
in its slot, no item row behind it, or a skill the skill data lacks (a
variant built without the balloon import), in which case the balloon is
worn bare, as a granted skill the table lacks is for the Spirit. With
the buff switched off every balloon is worn bare.
================
*/
func (rt *Runtime) wornBalloonSkill(avatars *domain.AvatarInventory) (enterworld.SkillRow, bool) {
	if rt.BalloonBuffOff || avatars == nil || rt.deps.ItemReferences() == nil {
		return enterworld.SkillRow{}, false
	}
	for _, row := range avatars.Rows {
		if row.Slot != int64(nasrun.BalloonSlot) || !nasrun.IsBalloon(row.TypeFlags, row.Codename) {
			continue
		}
		ref, found := rt.deps.ItemReferences().ItemRefByCodename(row.Codename)
		if !found {
			return enterworld.SkillRow{}, false
		}
		return rt.skillByCodename(strings.TrimSpace(ref.AssociatedSkillCodename))
	}
	return enterworld.SkillRow{}, false
}

/*
================
BalloonBuffOffFromEnv
================
*/
func BalloonBuffOffFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvBalloonBuffOff))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
balloonInstanceLive

The watch's instance as the registry holds it, and the milliseconds it
has left (0 when it carries no end of its own).
================
*/
func (rt *Runtime) balloonInstance(watch balloonWatch, nowMs int64) (live bool, leftMs int64) {
	if watch.token == 0 {
		return false, 0
	}
	for _, effect := range rt.effects.Snapshot(watch.division, watch.name) {
		if effect.InstanceToken != watch.token || effect.SkillID != watch.skillID {
			continue
		}
		if effect.ExpiresAtMs <= 0 {
			return true, balloonVerifyMs
		}
		return true, effect.ExpiresAtMs - nowMs
	}
	return false, 0
}

/*
================
syncBalloonEffect

Settles the worn balloon's buff against the registry: the named skill
stands as this file's instance, any earlier instance of another skill
(or a spent one of the same) is retired. The caller holds the character
door; the transfer, entry restore and watch all settle through here.
================
*/
func (rt *Runtime) syncBalloonEffect(division string, c *enterworld.Character, avatars *domain.AvatarInventory, nowMs int64) (public, actor []wire.Frame) {
	if rt.effects == nil {
		return nil, nil
	}
	key := simulation.WorldKey(division, c.Name)
	stored, indexed := rt.balloonActors.Load(key)
	var watch balloonWatch
	if indexed {
		watch = stored.(balloonWatch)
	}
	skill, worn := rt.wornBalloonSkill(avatars)
	if !worn {
		if indexed {
			public, actor = rt.retireBalloonInstance(division, c, watch, nowMs)
			rt.balloonActors.Delete(key)
		}
		return public, actor
	}
	live, left := rt.balloonInstance(watch, nowMs)
	if live && watch.skillID == skill.ID && left > balloonRefreshMarginMs {
		watch.dueMs = nowMs + balloonVerifyMs
		rt.balloonActors.Store(key, watch)
		return nil, nil
	}
	if live {
		public, actor = rt.retireBalloonInstance(division, c, watch, nowMs)
	}
	token := atomic.AddUint32(&rt.castTokenCounter, 1)
	if token == 0 {
		token = atomic.AddUint32(&rt.castTokenCounter, 1)
	}
	watch = balloonWatch{division: division, name: c.Name, skillID: skill.ID, dueMs: nowMs + balloonVerifyMs}
	frames, ok := rt.commitCharacterEffect(division, c, skill, token,
		statuseffect.StateActive, false, EffectPresentation{Phase: 2}, nowMs)
	if !ok {
		rt.balloonActors.Store(key, watch)
		return public, actor
	}
	watch.token = token
	if skill.EffectDurationMs > 0 {
		if renew := nowMs + int64(skill.EffectDurationMs) - balloonRefreshMarginMs; renew < watch.dueMs {
			watch.dueMs = renew
		}
	}
	rt.balloonActors.Store(key, watch)
	return append(public, frames...), actor
}

/*
================
retireBalloonInstance

Ends the watch's own instance and finishes its frames, as a Spirit
coming off ends what leaned on it.
================
*/
func (rt *Runtime) retireBalloonInstance(division string, c *enterworld.Character, watch balloonWatch, nowMs int64) (public, actor []wire.Frame) {
	if watch.token == 0 {
		return nil, nil
	}
	ended := rt.effects.RetireInstances(division, c.Name, []uint32{watch.token})
	if len(ended) == 0 {
		return nil, nil
	}
	return rt.finishEndedEffects(division, c, ended, nowMs)
}

/*
================
restoreBalloon

An entering session's balloon buff: settled before the entry projection
first counts it, beside the Spirit's restore.
================
*/
func (rt *Runtime) restoreBalloon(division, name string) {
	c := rt.findCharacter(division, name)
	if c == nil || c.AvatarInventory == nil {
		return
	}
	nowMs := rt.Now().UnixMilli()
	rt.deps.UpdateDeferred(c, "balloon-restore", func() bool {
		rt.syncBalloonEffect(division, c, c.AvatarInventory, nowMs)
		return true
	})
}

/*
================
advanceBalloons

The action tick's worn-balloon pass: every watch whose check has come
due settles its wearer's buff again, in name order.
================
*/
func (rt *Runtime) advanceBalloons(nowMs int64) []simulation.DivisionFrames {
	var keys []string
	rt.balloonActors.Range(func(k, v any) bool {
		if v.(balloonWatch).dueMs <= nowMs {
			keys = append(keys, k.(string))
		}
		return true
	})
	sort.Strings(keys)
	var out []simulation.DivisionFrames
	for _, key := range keys {
		value, ok := rt.balloonActors.Load(key)
		if !ok {
			continue
		}
		job := value.(balloonWatch)
		sourceGID, public, actor := rt.refreshBalloonInDivision(key, job, nowMs)
		if len(public) != 0 {
			batch := simulation.DivisionFrames{DivisionID: job.division, SourceGID: sourceGID}
			for _, f := range public {
				batch.Frames = append(batch.Frames, simulation.Frame{Opcode: f.Opcode, Payload: f.Payload})
			}
			out = append(out, batch)
		}
		if len(actor) != 0 && rt.PushCharacterFrames != nil {
			rt.PushCharacterFrames(job.division, job.name, actor)
		}
	}
	return out
}

/*
================
refreshBalloonInDivision

Settles one due watch under its division's door. A wearer who left the
world drops out of the watch; the settlement itself re-arms or clears
the entry.
================
*/
func (rt *Runtime) refreshBalloonInDivision(key string, job balloonWatch, nowMs int64) (sourceGID uint32, public, actor []wire.Frame) {
	unlock := rt.lockDivision(job.division)
	defer unlock()
	c := rt.findCharacter(job.division, job.name)
	if c == nil {
		rt.balloonActors.CompareAndDelete(key, job)
		return 0, nil, nil
	}
	sourceGID = enterworld.ObjectIDForCharacter(c)
	rt.deps.UpdateDeferred(c, "balloon-refresh", func() bool {
		public, actor = rt.syncBalloonEffect(job.division, c, c.AvatarInventory, nowMs)
		return true
	})
	return sourceGID, public, actor
}

package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"testing"
	"time"
)

func TestPvpDuelRoundReuse(t *testing.T) {
	r := newDuelRig(t)
	m := r.startOneVsOne(t)
	r.fight(t, m)
	skill := enterworld.SkillRow{Group: 17, CoolTimeGroup: 7, CoolTimeMs: 120000}
	now := r.clock.NowMs()
	for _, c := range r.chars[:2] {
		registerOffensiveCooldown(c, skill, now)
		c.ItemUseCooldowns[0] = now + 120000
		c.SkillActionRecoveryUntilMs = now + 120000
	}
	duelRigKill(r.chars[1])
	r.tick(duelRigStepMs * time.Millisecond)
	r.tick(pvpDuelResetMs * time.Millisecond)
	for _, c := range r.chars[:2] {
		if skillCooldownDeadline(c, skill) != 0 || c.ReuseDeadline(17, 0) != 0 || c.SkillActionRecoveryUntilMs != 0 || c.ItemUseCooldowns[0] != now+120000 {
			t.Fatal("warmup clocks", c.Name)
		}
	}
	c := r.chars[0]
	registerOffensiveCooldown(c, skill, r.clock.NowMs())
	deadline := skillCooldownDeadline(c, skill)
	r.fight(t, m)
	if deadline == 0 || skillCooldownDeadline(c, skill) != deadline {
		t.Fatal("lost warmup cooldown")
	}
	exit := domain.CloneCharacter(r.chars[1])
	exit.EventMembership = nil
	if skillCooldownDeadline(exit, skill) != now+120000 {
		t.Fatal("world cooldown wiped")
	}
}

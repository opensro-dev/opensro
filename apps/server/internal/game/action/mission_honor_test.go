/*
===========================================================================

mission_honor_test.go - the Activity Honor a Server Mission contribution
pays

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestSnowSlaveKillPlansMissionHonor

A counted Snow Slave kill reports true and its plan pays one
server-mission award after the door; another monster reports false.
================
*/
func TestSnowSlaveKillPlansMissionHonor(t *testing.T) {
	c := testCharacter()
	rt := winterMissionRuntime(t, c, &memoryWinterStore{})
	awards := &fakeHonorAwards{rewards: map[string]int64{honor.SourceServerMission: 1}}
	rt.HonorAwards = awards
	nowMs := rt.Now().UnixMilli()
	if rt.reportWinterKill(testDivision, c, monster.Instance{Ref: monster.MonsterRef{Codename: "MOB_CH_MANGNYANG"}}, nowMs) {
		t.Fatal("another monster counted")
	}
	slave := monster.Instance{Ref: monster.MonsterRef{Codename: progression.ChristmasSnowSlaveCodename}}
	if !rt.reportWinterKill(testDivision, c, slave, nowMs) {
		t.Fatal("the Snow Slave kill did not count")
	}
	settlement := monsterSettlement{uniqueHonor: []killHonorPlan{missionHonorPlan(c, missionHonorKill, nowMs)}}
	rt.payNasrunUniqueHonor(c, &settlement, nowMs)
	if len(awards.awards) != 1 || awards.awards[0].Source != honor.SourceServerMission || awards.awards[0].Points != 1 {
		t.Fatalf("awards = %+v, want one server-mission point", awards.awards)
	}
}

/*
================
TestSoOkExchangePaysMissionHonorOnce

A So-ok exchange pays one server-mission award whatever its gift count;
unpriced it pays nothing.
================
*/
func TestSoOkExchangePaysMissionHonorOnce(t *testing.T) {
	c := testCharacter()
	rt := winterMissionRuntime(t, c, &memoryWinterStore{})
	unpriced := &fakeHonorAwards{}
	rt.HonorAwards = unpriced
	rt.countWinterExchange(testDivision, c, 3, rt.Now())
	if len(unpriced.awards) != 0 {
		t.Fatalf("unpriced exchange earned %+v", unpriced.awards)
	}
	awards := &fakeHonorAwards{rewards: map[string]int64{honor.SourceServerMission: 1}}
	rt.HonorAwards = awards
	rt.countWinterExchange(testDivision, c, 3, rt.Now())
	if len(awards.awards) != 1 || awards.awards[0].Points != 1 {
		t.Fatalf("awards = %+v, want one server-mission point", awards.awards)
	}
}

/*
================
TestMissionHonorStaysQuietOutsideTheEvent

With the event off a contribution counts nothing and pays nothing.
================
*/
func TestMissionHonorStaysQuietOutsideTheEvent(t *testing.T) {
	c := testCharacter()
	rt := winterMissionRuntime(t, c, &memoryWinterStore{})
	t.Setenv(progression.EnvChristmasEvent, "off")
	rt.Christmas = progression.ChristmasEventFromEnv()
	awards := &fakeHonorAwards{rewards: map[string]int64{honor.SourceServerMission: 1}}
	rt.HonorAwards = awards
	slave := monster.Instance{Ref: monster.MonsterRef{Codename: progression.ChristmasSnowSlaveCodename}}
	if rt.reportWinterKill(testDivision, c, slave, rt.Now().UnixMilli()) {
		t.Fatal("a kill counted with the event off")
	}
	rt.countWinterExchange(testDivision, c, 3, rt.Now())
	if len(awards.awards) != 0 {
		t.Fatalf("event off: awards %+v", awards.awards)
	}
}

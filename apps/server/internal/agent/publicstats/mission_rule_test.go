/*
===========================================================================

mission_rule_test.go - the public rules view follows the mission engine

===========================================================================
*/
package publicstats

import "testing"

/*
================
TestMissionRuleRefreshesWithoutMutatingBootRules
================
*/
func TestMissionRuleRefreshesWithoutMutatingBootRules(t *testing.T) {
	rules := make([]Rule, 1, 2)
	var on bool
	service := Service{src: Sources{
		Rules:       RulesResponse{Rules: rules},
		MissionRule: func() Rule { return Rule{On: on} },
	}}
	before, err := service.rules(nil)
	if err != nil {
		t.Fatal(err)
	}
	on = true
	after, err := service.rules(nil)
	if err != nil {
		t.Fatal(err)
	}
	first, second := before.(RulesResponse).Rules, after.(RulesResponse).Rules
	if len(first) != 2 || len(second) != 2 || first[1].On || !second[1].On || rules[:2][1].On {
		t.Fatalf("mission rule leaked across responses: %v then %v", first, second)
	}
}

/*
===========================================================================

config_test.go - the operator file: defaults and every refusal

===========================================================================
*/
package servermission

import (
	"strings"
	"testing"
)

/*
================
TestConfigDefaults

Unset timings take the spec's values: 4 h cooldown, 10 min preparation,
reminders 5 and 1 min (longest first). A mission has no validity of its
own: it ends at the next day reset (lifecycle.go).
================
*/
func TestConfigDefaults(t *testing.T) {
	config, err := ParseConfig([]byte(testConfig), TestKinds())
	if err != nil {
		t.Fatal(err)
	}
	if config.CooldownMinutes != 240 || *config.Events[0].PreparationMinutes != 10 {
		t.Fatalf("defaults = %+v", config)
	}
	if len(config.ReminderMinutes) != 2 || config.ReminderMinutes[0] != 5 || config.ReminderMinutes[1] != 1 {
		t.Fatalf("reminders = %v", config.ReminderMinutes)
	}
}

/*
================
TestConfigRefusals
================
*/
func TestConfigRefusals(t *testing.T) {
	mission := `{"id":"m1","kind":"test-counter","name":"M","target":3}`
	event := `{"id":"e1","kind":"test-timer","name":"E","params":{"durationSeconds":60}}`
	file := func(head, missions, events string) string {
		return `{` + head + `"missions":[` + missions + `],"events":[` + events + `]}`
	}
	cases := map[string]string{
		"unknown field":      file(`"surprise":1,`, mission, event),
		"mission validity":   file("", strings.Replace(mission, `"target":3`, `"target":3,"validityMinutes":1440`, 1), event),
		"trailing data":      file("", mission, event) + "{}",
		"no mission":         file("", "", event),
		"no enabled event":   file("", mission, strings.Replace(event, `"id"`, `"disabled":true,"id"`, 1)),
		"unknown kind":       file("", strings.Replace(mission, "test-counter", "alchemy", 1), event),
		"duplicate id":       file("", mission, strings.Replace(event, `"e1"`, `"m1"`, 1)),
		"bad id":             file("", strings.Replace(mission, `"m1"`, `"M 1"`, 1), event),
		"zero target":        file("", strings.Replace(mission, `"target":3`, `"target":0`, 1), event),
		"negative cooldown":  file(`"cooldownMinutes":-5,`, mission, event),
		"repeated reminder":  file(`"reminderMinutes":[5,5],`, mission, event),
		"handler params":     file("", mission, strings.Replace(event, "60", "0", 1)),
		"long name":          file("", strings.Replace(mission, `"M"`, `"`+strings.Repeat("x", 41)+`"`, 1), event),
		"long unit":          file("", strings.Replace(mission, `"target":3`, `"target":3,"unit":"`+strings.Repeat("u", maxUnitBytes+1)+`"`, 1), event),
		"negative prep":      file("", mission, strings.Replace(event, `"params"`, `"preparationMinutes":-1,"params"`, 1)),
		"counter params set": file("", strings.Replace(mission, `"target":3`, `"target":3,"params":{"x":1}`, 1), event),
		"detail tone":        file("", mission, strings.Replace(event, "60}", `60,"details":[{"label":"a","value":"b","tone":"red"}]}`, 1)),
		"too many details": file("", mission, strings.Replace(event, "60}",
			`60,"details":[`+strings.TrimSuffix(strings.Repeat(`{"label":"a","value":"b"},`, DetailRowsMax+1), ",")+`]}`, 1)),
	}
	for name, text := range cases {
		if _, err := ParseConfig([]byte(text), TestKinds()); err == nil {
			t.Errorf("%s: accepted %s", name, text)
		}
	}
	if _, err := ParseConfig([]byte(file(`"reminderMinutes":[],`, mission, strings.Replace(event, `"params"`, `"preparationMinutes":0,"params"`, 1))), TestKinds()); err != nil {
		t.Errorf("no reminders and an immediate start were refused: %v", err)
	}
}

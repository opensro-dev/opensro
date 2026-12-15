/*
===========================================================================

reentry_refused_test.go - a refused re-entry names its step (#6103)

A teleport whose re-entry is refused rolls back with no notice to the
player, so encodeReentry names the step that refused and the refusal is
logged with it.

===========================================================================
*/
package enterworld

import (
	"testing"

	log "github.com/sirupsen/logrus"
	"github.com/sirupsen/logrus/hooks/test"
)

/*
================
TestEncodeReentryNamesTheRefusingStep
================
*/
func TestEncodeReentryNamesTheRefusingStep(t *testing.T) {
	d := &Deps{}
	if _, step := d.encodeReentry(nil, nil); step != reentryRefusedBuild {
		t.Fatalf("nil build: step %q, want %q", step, reentryRefusedBuild)
	}
	failed := &BootstrapResult{NativeResult: nativeResultSuccess + 1, Reason: "spawn"}
	if _, step := d.encodeReentry(failed, nil); step != reentryRefusedBuild {
		t.Fatalf("failed build: step %q, want %q", step, reentryRefusedBuild)
	}
	headless := &BootstrapResult{NativeResult: nativeResultSuccess}
	if _, step := d.encodeReentry(headless, nil); step != reentryRefusedReset {
		t.Fatalf("no reset head: step %q, want %q", step, reentryRefusedReset)
	}
}

/*
================
TestReentryRefusalIsLogged
================
*/
func TestReentryRefusalIsLogged(t *testing.T) {
	hook := test.NewGlobal()
	defer hook.Reset()
	logReentryRefused("Hero", reentryRefusedBuild, &BootstrapResult{NativeResult: 2, NativeErrorCode: 7, Reason: "spawn"})
	entry := hook.LastEntry()
	if entry == nil || entry.Level != log.WarnLevel {
		t.Fatalf("no warning logged: %+v", entry)
	}
	if entry.Data["character"] != "Hero" || entry.Data["step"] != reentryRefusedBuild || entry.Data["reason"] != "spawn" ||
		entry.Data["errorCode"] != 7 {
		t.Fatalf("fields %+v", entry.Data)
	}
}

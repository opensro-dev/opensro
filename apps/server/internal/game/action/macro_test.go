/*
===========================================================================

macro_test.go - the SRO Macro lane on the runtime, flag off and on

===========================================================================
*/
package action

import (
	"bytes"
	"encoding/binary"
	"testing"

	"opensro.online/server/internal/game/macro"
)

/*
================
TestMacroLaneOffIsNative

Off sends no 0x3555 at login and answers no 0x7554, and the character
is untouched.
================
*/
func TestMacroLaneOffIsNative(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, nil)
	if got := rt.macroEntryFrames(c); got != nil {
		t.Fatalf("login frames with the lane off: %+v", got)
	}
	result := rt.HandleMacroRequest(testDivision, c, []byte{0, macro.KindHunt, 1})
	if len(result.Frames) != 0 || c.Macro.HuntOn {
		t.Fatalf("off answered %+v, hunt on %v", result.Frames, c.Macro.HuntOn)
	}
}

/*
================
TestMacroLaneStoresIndependentGear
================
*/
func TestMacroLaneStoresIndependentGear(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, nil)
	rt.ConfigureMacro(true)

	for _, change := range []struct {
		tag byte
		ref uint32
	}{{6, 11233}, {7, 22587}, {8, 10991}, {7, 0}} {
		request := binary.LittleEndian.AppendUint32([]byte{1, macro.KindSkill, 3, 0, change.tag}, change.ref)
		result := rt.HandleMacroRequest(testDivision, c, request)
		if len(result.Frames) != 1 || !bytes.Equal(result.Frames[0].Payload, []byte{1, macro.KindSkill, 1, 0}) {
			t.Fatalf("save answer = %+v", result.Frames)
		}
	}
	if c.MacroGearRefs == nil || *c.MacroGearRefs != [4]uint32{11233, 0, 10991, 0} {
		t.Fatalf("independent loadouts = %v", c.MacroGearRefs)
	}
	packets := rt.macroEntryFrames(c)
	if len(packets) != 2 || packets[0].NativeOpcode != macro.OpGearConfig || packets[1].NativeOpcode != macro.OpConfig {
		t.Fatalf("login frames = %+v", packets)
	}
	want := []byte{0xe1, 0x2b, 0, 0, 0, 0, 0, 0, 0xef, 0x2a, 0, 0, 0, 0, 0, 0}
	if !bytes.Equal(packets[0].Payload, want) {
		t.Fatalf("gear replay % x, want % x", packets[0].Payload, want)
	}
}

/*
================
TestMacroLaneStoresAndReplays

On, a switch is stored and acknowledged, and the next login replays it.
================
*/
func TestMacroLaneStoresAndReplays(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, nil)
	rt.ConfigureMacro(true)

	result := rt.HandleMacroRequest(testDivision, c, []byte{0, macro.KindHunt, 1})
	if len(result.Frames) != 1 || result.Frames[0].Opcode != macro.OpAnswer ||
		!bytes.Equal(result.Frames[0].Payload, []byte{0, macro.KindHunt, 1, 0, 1}) {
		t.Fatalf("switch answer = %+v", result.Frames)
	}
	if !c.Macro.HuntOn {
		t.Fatal("hunt switch was not stored on the character")
	}

	packets := rt.macroEntryFrames(c)
	if len(packets) != 1 || packets[0].NativeOpcode != macro.OpConfig {
		t.Fatalf("login frames = %+v", packets)
	}
	if want := macro.ConfigPayload(c.Macro); !bytes.Equal(packets[0].Payload, want) {
		t.Fatalf("login replay % x, want % x", packets[0].Payload, want)
	}
}

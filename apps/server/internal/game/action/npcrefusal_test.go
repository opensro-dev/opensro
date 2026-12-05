/*
===========================================================================

npcrefusal_test.go - every refused NPC function request answers

A refused 0x7338 must retire the client's pending function request with
0xB338 kind 2 and the branch's reason code; no branch may return silence.

===========================================================================
*/

package action

import (
	"errors"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
assertNpcFunctionRefusal

One 0xB338 kind-2 frame carrying code, and nothing else.
================
*/
func assertNpcFunctionRefusal(t *testing.T, frames []wire.Frame, refusal string, code uint8) {
	t.Helper()
	if refusal == "" || len(frames) != 1 || frames[0].Opcode != wire.OpNpcInteractionAck ||
		string(frames[0].Payload) != string(wire.EncodeNpcInteractionRefusal(code)) {
		t.Fatalf("refusal = %+v / %q, want one B338 kind-2 code %d", frames, refusal, code)
	}
}

/*
================
merchantRefusalFixture

The merchant fixture with its window closed again: re-selecting the
merchant ends the function the fixture opened, so a refusal case runs
against the branch it names instead of the busy byte. The busy byte
itself has TestNpcTalkWhileBusyIsRefused.
================
*/
func merchantRefusalFixture(t *testing.T) (*Runtime, *enterworld.Character) {
	t.Helper()
	rt, c := merchantFixture(t)
	rt.Selected.Set(testDivision, c.Name, 17)
	return rt, c
}

/*
================
TestNpcFunctionForUnboundObjectIsRefused

The request names an NPC that is not the bound selection: the native
no-object answer (code 3) retires it.
================
*/
func TestNpcFunctionForUnboundObjectIsRefused(t *testing.T) {
	rt, c := merchantRefusalFixture(t)
	rt.Selected.Set(testDivision, c.Name, 18)
	frames, refusal := rt.HandleNpcAction(testDivision, c, npcActionBody(17, simulation.NpcTalkFlagShop))
	assertNpcFunctionRefusal(t, frames, refusal, selectObjectNotFound)
}

/*
================
TestNpcFunctionForOutOfScopeNpcIsRefused

The bound NPC is not live in the viewer's scope: code 3 again.
================
*/
func TestNpcFunctionForOutOfScopeNpcIsRefused(t *testing.T) {
	rt, c := merchantRefusalFixture(t)
	rt.NpcRoster = nil
	frames, refusal := rt.HandleNpcAction(testDivision, c, npcActionBody(17, simulation.NpcTalkFlagShop))
	assertNpcFunctionRefusal(t, frames, refusal, selectObjectNotFound)
}

/*
================
TestNpcTalkWithoutSpeechIsRefused

The NPC grants talk but has no base-speech line: the talk entry resolves
to no dialog, so code 3 retires the request.
================
*/
func TestNpcTalkWithoutSpeechIsRefused(t *testing.T) {
	rt, c := merchantRefusalFixture(t)
	rt.NpcRoster[0].TalkFlags = simulation.NpcTalkFlagTalk
	frames, refusal := rt.HandleNpcAction(testDivision, c, npcActionBody(17, simulation.NpcTalkFlagTalk))
	assertNpcFunctionRefusal(t, frames, refusal, selectObjectNotFound)
}

/*
================
TestNpcTalkWithBrokenQuestRowIsRefused

A quest row with an incomplete symbol contract is a server-side defect:
the generic invalid-request code retires the request.
================
*/
func TestNpcTalkWithBrokenQuestRowIsRefused(t *testing.T) {
	rt, c := merchantRefusalFixture(t)
	rt.NpcRoster[0].TalkFlags = simulation.NpcTalkFlagTalk
	rt.NpcRoster[0].BaseSpeechSymbol = "NPC_BS"
	rt.NpcQuests = NpcQuestHooks{
		Options: func(string, *enterworld.Character, string) []NpcQuestOption {
			return []NpcQuestOption{{Codename: "Q_BROKEN", TitleSymbol: "", PromptSymbol: "SN_TALK_Q_BROKEN"}}
		},
	}
	frames, refusal := rt.HandleNpcAction(testDivision, c, npcActionBody(17, simulation.NpcTalkFlagTalk))
	assertNpcFunctionRefusal(t, frames, refusal, wire.ErrCodeInvalidRequest)
}

/*
================
TestNpcTalkWhileBusyIsRefused

While an exchange is open, a stall is kept, a stall is being visited, an
NPC function window is already open, an alchemy batch is running, or the
player's motion is locked by an open cast, the talk refuses IM_BUSY
before anything else; a pending exchange request alone does not make the
player busy. The merchant fixture stands with its shop window open, so
each case first re-selects the merchant - the selection closes the
window - and only the window case opens it again.
================
*/
func TestNpcTalkWhileBusyIsRefused(t *testing.T) {
	shop := npcActionBody(17, simulation.NpcTalkFlagShop)
	talk := npcActionBody(17, simulation.NpcTalkFlagTalk)
	busy := []struct {
		name string
		// body is the request the case sends; the exchange, stall and
		// motion arms refuse every function, while the window and
		// alchemy arms refuse the talk request (a function opening
		// replaces the byte instead).
		body []byte
		open func(t *testing.T, rt *Runtime, c *enterworld.Character)
	}{
		{"exchange open", shop, func(t *testing.T, rt *Runtime, c *enterworld.Character) {
			rt.Exchanges.Open(testDivision, c.Name, "partner")
		}},
		{"stall kept", shop, func(t *testing.T, rt *Runtime, c *enterworld.Character) {
			if err := rt.Stalls.Open(testDivision, c.Name, "wares", 0); err != nil {
				t.Fatal(err)
			}
		}},
		{"stall visited", shop, func(t *testing.T, rt *Runtime, c *enterworld.Character) {
			if err := rt.Stalls.Open(testDivision, "keeper", "wares", 0); err != nil {
				t.Fatal(err)
			}
			if _, err := rt.Stalls.Enter(testDivision, c.Name, "keeper"); err != nil {
				t.Fatal(err)
			}
		}},
		// The interaction byte's window values: a shop window already open.
		{"NPC window open", talk, func(t *testing.T, rt *Runtime, c *enterworld.Character) {
			rt.Selected.OpenFunction(testDivision, c.Name, 17)
		}},
		// The byte's alchemy arm: a compound batch still executing.
		{"alchemy batch running", talk, func(t *testing.T, rt *Runtime, c *enterworld.Character) {
			rt.storeCompoundJob(compoundKey{testDivision, c.Name}, compoundJob{character: c})
		}},
		// The motion-change lock: a skill cast still open.
		{"mid-cast", shop, func(t *testing.T, rt *Runtime, c *enterworld.Character) {
			rt.pendingSkillFinalizes = append(rt.pendingSkillFinalizes, newPendingSkillFinalize(testDivision, c.Name))
		}},
	}
	for _, tc := range busy {
		rt, c := merchantRefusalFixture(t)
		tc.open(t, rt, c)
		frames, refusal := rt.HandleNpcAction(testDivision, c, tc.body)
		if refusal == "" || len(frames) != 1 ||
			string(frames[0].Payload) != string(wire.EncodeNpcInteractionRefusal(errCodeKeeperBusy)) {
			t.Fatalf("%s: frames %+v refusal %q, want the IM_BUSY refusal", tc.name, frames, refusal)
		}
	}

	// Idle, and with only a pending exchange request, the talk is admitted.
	rt, c := merchantRefusalFixture(t)
	if _, refusal := rt.HandleNpcAction(testDivision, c, shop); refusal != "" {
		t.Fatalf("idle talk refused: %q", refusal)
	}
	rt, c = merchantRefusalFixture(t)
	rt.Exchanges.Propose(testDivision, c.Name, "partner", rt.Now().UnixMilli())
	if _, refusal := rt.HandleNpcAction(testDivision, c, shop); refusal != "" {
		t.Fatalf("pending-request talk refused: %q", refusal)
	}
}

/*
================
TestNpcStorageWithoutAuthorityIsRefused

The NPC grants storage but no storage authority is configured: the
generic invalid-request code retires the request.
================
*/
func TestNpcStorageWithoutAuthorityIsRefused(t *testing.T) {
	rt, c := merchantRefusalFixture(t)
	rt.NpcRoster[0].TalkFlags = simulation.NpcTalkFlagStorage
	frames, refusal := rt.HandleNpcAction(testDivision, c, npcActionBody(17, simulation.NpcTalkFlagStorage))
	assertNpcFunctionRefusal(t, frames, refusal, wire.ErrCodeInvalidRequest)
}

/*
================
TestNpcMagicOptionWithoutAlchemyIsRefused

The NPC grants the magic-option function but no alchemy catalogue is
configured: the generic invalid-request code retires the request.
================
*/
func TestNpcMagicOptionWithoutAlchemyIsRefused(t *testing.T) {
	rt, c := merchantRefusalFixture(t)
	rt.NpcRoster[0].TalkFlags = simulation.NpcTalkFlagMagicOption
	frames, refusal := rt.HandleNpcAction(testDivision, c, npcActionBody(17, simulation.NpcTalkFlagMagicOption))
	assertNpcFunctionRefusal(t, frames, refusal, wire.ErrCodeInvalidRequest)
}

/*
================
TestNpcWithdrawalWithoutServiceIsRefused

The NPC grants the withdrawal row but no quest owner is wired: the
generic invalid-request code retires the request.
================
*/
func TestNpcWithdrawalWithoutServiceIsRefused(t *testing.T) {
	rt, c := merchantRefusalFixture(t)
	rt.NpcRoster[0].TalkFlags = simulation.NpcTalkFlagWithdrawSkill
	frames, refusal := rt.HandleNpcAction(testDivision, c, npcActionBody(17, simulation.NpcTalkFlagWithdrawSkill))
	assertNpcFunctionRefusal(t, frames, refusal, wire.ErrCodeInvalidRequest)
}

/*
================
TestNpcWithdrawalRefusedByOwnerIsRefused

The quest owner refuses the player (under its level gate, say): the
generic invalid-request code retires the request.
================
*/
func TestNpcWithdrawalRefusedByOwnerIsRefused(t *testing.T) {
	rt, c := merchantRefusalFixture(t)
	rt.NpcRoster[0].TalkFlags = simulation.NpcTalkFlagWithdrawSkill
	rt.NpcQuests = NpcQuestHooks{
		OpenResuscitation: func(*enterworld.Character, string) ([]wire.Frame, error) {
			return nil, errors.New("resuscitation service unavailable")
		},
	}
	frames, refusal := rt.HandleNpcAction(testDivision, c, npcActionBody(17, simulation.NpcTalkFlagWithdrawSkill))
	assertNpcFunctionRefusal(t, frames, refusal, wire.ErrCodeInvalidRequest)
}

/*
================
TestNpcWithdrawalOpensThroughTheQuestOwner

The row's click reaches the quest owner for the bound NPC and returns
its frames unchanged: the native 0x3230 open.
================
*/
func TestNpcWithdrawalOpensThroughTheQuestOwner(t *testing.T) {
	rt, c := merchantRefusalFixture(t)
	rt.NpcRoster[0].TalkFlags = simulation.NpcTalkFlagWithdrawSkill
	opened := ""
	rt.NpcQuests = NpcQuestHooks{
		OpenResuscitation: func(_ *enterworld.Character, npcCodename string) ([]wire.Frame, error) {
			opened = npcCodename
			return []wire.Frame{{Opcode: 0x3230}}, nil
		},
	}
	frames, refusal := rt.HandleNpcAction(testDivision, c, npcActionBody(17, simulation.NpcTalkFlagWithdrawSkill))
	if refusal != "" || opened != rt.NpcRoster[0].Codename || len(frames) != 1 || frames[0].Opcode != 0x3230 {
		t.Fatalf("withdrawal open = %+v / %q (npc %q)", frames, refusal, opened)
	}
}

/*
================
TestNpcFunctionWithNoOwnerIsRefused

The NPC grants a mask no gameplay module owns: the not-offered code
retires the request rather than leaving it pending.
================
*/
func TestNpcFunctionWithNoOwnerIsRefused(t *testing.T) {
	const unownedMask uint32 = 0x40000000
	rt, c := merchantRefusalFixture(t)
	rt.NpcRoster[0].TalkFlags = unownedMask
	frames, refusal := rt.HandleNpcAction(testDivision, c, npcActionBody(17, unownedMask))
	assertNpcFunctionRefusal(t, frames, refusal, npcFunctionNotOffered)
}

/*
================
TestGachaRequestWithoutCatalogueIsRefused

A Magic Pop click routed with no gacha catalogue configured answers the
generic invalid-request refusal instead of leaving the client's pending
function request hanging on silence.
================
*/
func TestGachaRequestWithoutCatalogueIsRefused(t *testing.T) {
	rt, c := merchantRefusalFixture(t)
	rt.GachaCatalog = nil
	frames, refusal := rt.routeNpcAction(testDivision, c, gacha.InteractionFlagGacha, npcActionBody(17, gacha.InteractionFlagGacha))
	assertNpcFunctionRefusal(t, frames, refusal, wire.ErrCodeInvalidRequest)
}

/*
================
TestGachaOpenWithoutCatalogueIsRefused

The handler itself, called with no catalogue, answers the generic
invalid-request refusal; the routed path is pinned above.
================
*/
func TestGachaOpenWithoutCatalogueIsRefused(t *testing.T) {
	rt, c, _ := gachaFixture(t)
	rt.GachaCatalog = nil
	frames, refusal := rt.HandleGachaNpcAction(testDivision, c, npcActionBody(17, gacha.InteractionFlagGacha))
	assertNpcFunctionRefusal(t, frames, refusal, wire.ErrCodeInvalidRequest)
}

/*
================
TestGachaOpenWithMalformedPayloadIsRefused

A Magic Pop action whose body does not decode answers the generic
invalid-request refusal instead of leaving the request pending.
================
*/
func TestGachaOpenWithMalformedPayloadIsRefused(t *testing.T) {
	rt, c, _ := gachaFixture(t)
	frames, refusal := rt.HandleGachaNpcAction(testDivision, c, []byte{17, 0, 0})
	assertNpcFunctionRefusal(t, frames, refusal, wire.ErrCodeInvalidRequest)
}

/*
================
TestGachaOpenWithUnsupportedFlagsIsRefused

The dispatcher routes only the Magic Pop flag here, but the handler
itself refuses any other flag set rather than answering silence.
================
*/
func TestGachaOpenWithUnsupportedFlagsIsRefused(t *testing.T) {
	rt, c, _ := gachaFixture(t)
	frames, refusal := rt.HandleGachaNpcAction(testDivision, c, npcActionBody(17, 0x20000))
	assertNpcFunctionRefusal(t, frames, refusal, wire.ErrCodeInvalidRequest)
}

/*
================
TestGachaOpenForUnselectedNpcIsRefused

The machine named is not the bound selection: the native no-object
answer (code 3) retires the request.
================
*/
func TestGachaOpenForUnselectedNpcIsRefused(t *testing.T) {
	rt, c, _ := gachaFixture(t)
	rt.Selected.Set(testDivision, c.Name, 18)
	frames, refusal := rt.HandleGachaNpcAction(testDivision, c, npcActionBody(17, gacha.InteractionFlagGacha))
	assertNpcFunctionRefusal(t, frames, refusal, selectObjectNotFound)
}

/*
================
TestGachaOpenForNpcWithoutSetIsRefused

The bound NPC is live but has no Magic Pop set: the not-offered answer
(code 5) retires the request.
================
*/
func TestGachaOpenForNpcWithoutSetIsRefused(t *testing.T) {
	rt, c, _ := gachaFixture(t)
	rt.NpcRoster[0].RefObjID = 9999
	frames, refusal := rt.HandleGachaNpcAction(testDivision, c, npcActionBody(17, gacha.InteractionFlagGacha))
	assertNpcFunctionRefusal(t, frames, refusal, npcFunctionNotOffered)
}

/*
================
TestNpcWithdrawalRowFollowsTheQuestOwner

The select answer offers the herbalist's withdrawal bit only to a viewer
the quest owner admits (the reference server adds option 0xA at level
20); every other bit stands, and an unwired owner offers it to nobody.
================
*/
func TestNpcWithdrawalRowFollowsTheQuestOwner(t *testing.T) {
	rt, c := merchantFixture(t)
	npc := simulation.NpcDef{Codename: "NPC_CH_POTION", TalkFlags: simulation.NpcTalkFlagShop | simulation.NpcTalkFlagWithdrawSkill}
	if got := rt.withdrawalOfferedFlags(testDivision, c, npc, npc.TalkFlags); got != simulation.NpcTalkFlagShop {
		t.Fatalf("unwired owner offered %#x", got)
	}
	admitted := false
	rt.NpcQuests.ResuscitationOffered = func(division string, viewer *enterworld.Character, codename string) bool {
		if division != testDivision || viewer != c || codename != npc.Codename {
			t.Fatal(division, viewer.Name, codename)
		}
		return admitted
	}
	if got := rt.withdrawalOfferedFlags(testDivision, c, npc, npc.TalkFlags); got != simulation.NpcTalkFlagShop {
		t.Fatalf("refused viewer offered %#x", got)
	}
	admitted = true
	if got := rt.withdrawalOfferedFlags(testDivision, c, npc, npc.TalkFlags); got != npc.TalkFlags {
		t.Fatalf("admitted viewer offered %#x, want %#x", got, npc.TalkFlags)
	}
}

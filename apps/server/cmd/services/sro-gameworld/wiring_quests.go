/*
===========================================================================

wiring_quests.go - quest composition for one gameworld division

Wires the quest runtime's doors (its inventory and monster-spawn
seats, every quest hook the item lane calls, and the instanced-world
doors of #321 step 5) to the action lane, which owns parties, layers
and transfers, then registers the quest programmes that subscribe to
those worlds. The division is bound here, as it is for the quest
spawn door; quest code itself stays division-agnostic.

===========================================================================
*/
package main

import (
	"errors"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
wireQuestRoster

The quest runtime's seats that read the NPC roster: the Blue Berserk level
(wiring_hwan.go), then the check that every quest marker's NPC has an authored
placement. Kept here so wiring_gameplay.go stays at the source-size limit.
================
*/
func (game *gameplayPlane) wireQuestRoster(quests *quest.Runtime) error {
	if err := game.wireHwanLevel(quests); err != nil {
		return err
	}
	return game.validateQuestMarkerRoster()
}

/*
================
wireQuestDoors

The quest runtime's own doors and the item lane's quest hooks: the
inventory planner and the monster spawn, trap capture and quest item
use, the minute and calendar pulses, monster drops, and the NPC
conversation hooks; then the programme composition below.
================
*/
func (game *gameplayPlane) wireQuestDoors(quests *quest.Runtime) {
	quests.PlanInventory = game.items.PlanQuestInventory
	quests.RewardRoom = game.items.QuestRewardRoom
	// Port-only, not native (#5994): a reward row's Egypt temple area
	// points go to the action lane's book (the native GameServer sends
	// 0x74DB to the ShardManager); SRO_PHARAOH_TEMPLE off answers nothing.
	quests.AwardTempleAP = func(job uint8, apType string, points int32) error {
		err := game.items.AwardTempleReputationForJob(game.divisionID, apType, job, points)
		if errors.Is(err, action.ErrTempleReputationOff) {
			return nil
		}
		return err
	}
	quests.SpawnQuestMonster = func(character *enterworld.Character, request simulation.QuestMonsterSpawn) bool {
		return game.items.SpawnQuestMonster(game.divisionID, character, request)
	}
	quests.SelectedMonster = func(character *enterworld.Character) (string, simulation.Spawn, bool) {
		return game.items.SelectedMonster(game.divisionID, character)
	}
	quests.RetireSelectedMonster = func(character *enterworld.Character) bool {
		return game.items.RetireSelectedMonster(game.divisionID, character)
	}
	quests.RaiseCapturedFollower = func(character *enterworld.Character, codename string) []wire.Frame {
		return game.items.RaiseCapturedFollower(game.divisionID, character, codename)
	}
	quests.DismissCapturedFollower = func(character *enterworld.Character) []wire.Frame {
		return game.items.DismissCapturedFollower(game.divisionID, character)
	}
	quests.CharacterPosition = func(character *enterworld.Character) (simulation.Spawn, bool) {
		return game.items.CharacterPosition(game.divisionID, character)
	}
	quests.InSharingParty = func(character *enterworld.Character) bool {
		return game.items.CharacterInSharingParty(game.divisionID, character)
	}
	quests.InNpcConversation = func(character *enterworld.Character) bool {
		return game.items.CharacterInNpcConversation(game.divisionID, character)
	}
	game.wireQuestProgrammes(quests)
	game.items.CanPlaceQuestTrap = quests.CanPlaceTrap
	game.items.CaptureQuestTrap = quests.CaptureQuestTrap
	game.items.UpdateQuestInventory = quests.InventoryUpdater()
	game.items.UpdateQuestJobWar = quests.JobWarUpdater()
	game.items.UpdateQuestPvpMatch = quests.PvpMatchUpdater()
	game.items.UpdateQuestPlayerKill = quests.PlayerKillUpdater()
	game.items.UpdateQuestKill = quests.KillUpdater()
	game.items.UpdateQuestKillFor = quests.CreditKillQuests
	game.items.NoteQuestKillChains = quests.NoteKillChains
	game.items.QuestKillTakers = func(character *enterworld.Character, codename string, rarity uint8) []action.QuestKillTaker {
		var out []action.QuestKillTaker
		for _, taker := range quests.KillTakers(character, codename, rarity) {
			out = append(out, action.QuestKillTaker{RefID: taker.RefID, DivideType: taker.DivideType, Drop: taker.Drop})
		}
		return out
	}
	game.items.QuestMonsterDropsFor = quests.MonsterDropsFor
	game.items.QuestGatheringPickupRefused = quests.GatheringPickupRefused
	game.items.UpdateQuestTeleport = quests.TeleportUpdater()
	game.items.NoteQuestKillSite = quests.NoteKillSite
	game.items.PetKillCounts = quest.PetKillCounts
	quests.SpawnExitGate = func(world instance.ID, fell simulation.Spawn) bool {
		_, ok := game.items.SpawnQuestExitGate(world, fell)
		return ok
	}
	quests.RemoveExitGates = game.items.RemoveQuestExitGates
	game.items.QuestTravelBlocks = quests.TravelBlocks
	game.items.AdvanceQuestMinute = quests.AdvanceMinute
	game.items.AdvanceQuestSecond = quests.AdvanceSecond
	game.items.AdvanceQuestItem = quests.AdvanceItemUse
	game.items.ForgetQuestItem = quests.ForgetItemUse
	game.items.UseQuestItem = quests.BeginItemUse
	game.items.ReleaseQuestCapturesOnDeath = quests.ReleaseCapturesOnDeath
	game.items.CapturedFollowerDied = quests.NoteCapturedFollowerDeath
	game.items.AdvanceQuestCalendar = quests.AdvanceCalendar
	game.items.QuestMonsterDrops = quests.MonsterDrops
	game.items.NpcQuests = action.NpcQuestHooks{
		Prepare: quests.PrepareNpcQuest,
		Options: func(divisionID string, character *enterworld.Character, npcCodename string) []action.NpcQuestOption {
			var rows []quest.NpcOption
			var resuscitation bool
			game.deps.Read(divisionID, func() {
				rows = quests.OptionsForNpc(character, npcCodename)
				resuscitation = quest.ResuscitationAvailable(character, npcCodename)
			})
			out := make([]action.NpcQuestOption, 0, len(rows))
			for _, row := range rows {
				pages := make([]action.NpcDialogPage, 0, len(row.Pages))
				for _, page := range row.Pages {
					pages = append(pages, action.NpcDialogPage{PromptSymbol: page.PromptSymbol, ReplySymbol: page.ReplySymbol,
						RefuseSymbol: page.RefuseSymbol, RefuseResponseSymbol: page.RefuseResponseSymbol})
				}
				branches := make([]action.NpcDialogBranch, 0, len(row.Branches))
				for _, branch := range row.Branches {
					branches = append(branches, action.NpcDialogBranch{Codename: branch.Codename, ReplySymbol: branch.ReplySymbol,
						AcceptResponseSymbol: branch.AcceptResponseSymbol})
				}
				out = append(out, action.NpcQuestOption{
					Codename: row.Codename, TitleSymbol: row.TitleSymbol,
					PromptSymbol: row.PromptSymbol, Complete: row.Complete,
					AcceptResponseSymbol: row.AcceptResponseSymbol, DenyResponseSymbol: row.DenyResponseSymbol,
					Pages: pages, Branches: branches, Informational: row.Informational, SideTalk: row.SideTalk,
					AcceptRowSymbol: row.AcceptRowSymbol, Reward: row.Reward,
				})
			}
			if resuscitation {
				out = append(out, action.NpcQuestOption{
					Codename: quest.ResuscitationService, TitleSymbol: "SN_TALK_QSP_ALL_POTION_1_07",
					PromptSymbol: "SN_TALK_QSP_ALL_POTION_1_00", Immediate: true,
				})
			}
			// The Halloween rows (port-only): the rolled exchange and
			// the flat-price prize rows, appended last and only while
			// the event runs, so So-ok's quest rows (Capture the Flag
			// among them) keep their order and places.
			out = append(out, game.items.HalloweenTalkOptions(npcCodename, character)...)
			// The Christmas rows (port-only), the same way.
			out = append(out, game.items.ChristmasTalkOptions(npcCodename, character)...)
			// So-Ok's Christmas Gift (port-only), the same way; it never
			// runs beside the Christmas rows (progression/christmas_mode.go).
			out = append(out, game.items.SoOkChristmasTalkOptions(npcCodename, character)...)
			out = append(out, game.items.FlagWarTrophyTalkOptions(npcCodename, character)...)
			return out
		},
		Accept: func(character *enterworld.Character, codename string) ([]wire.Frame, error) {
			result, err := quests.StartQuest(character, codename)
			return result.Frames, err
		},
		Finish: func(character *enterworld.Character, codename, npcCodename string) ([]wire.Frame, error) {
			if frames, hire := game.caravanHireService(character, codename); hire {
				return frames, nil
			}
			if codename == action.HalloweenExchangeService {
				return game.items.ExchangeHalloweenBox(character, npcCodename)
			}
			if len(codename) > len(action.HalloweenPrizeServicePrefix) &&
				codename[:len(action.HalloweenPrizeServicePrefix)] == action.HalloweenPrizeServicePrefix {
				return game.items.ExchangeHalloweenPrize(character, npcCodename, codename)
			}
			if codename == action.ChristmasExchangeService {
				return game.items.ExchangeChristmasSnowflakes(character, npcCodename)
			}
			if codename == action.FlagWarTrophyExchangeService {
				return game.items.ExchangeFlagWarTrophies(character, npcCodename)
			}
			if codename == action.SoOkChristmasExchangeService {
				return game.items.ExchangeSoOkChristmasBoxes(character, npcCodename)
			}
			if codename == quest.ResuscitationService {
				result, err := quests.OpenResuscitation(character, npcCodename)
				return result.Frames, err
			}
			result, err := quests.AdvanceNpcQuest(character, codename, npcCodename)
			return result.Frames, err
		},
		Refuse: func(character *enterworld.Character, codename string) ([]wire.Frame, error) {
			result, err := quests.RefuseQuestOffer(character, codename)
			return result.Frames, err
		},
		OpenResuscitation: func(character *enterworld.Character, npcCodename string) ([]wire.Frame, error) {
			result, err := quests.OpenResuscitation(character, npcCodename)
			return result.Frames, err
		},
		ResuscitationOffered: func(divisionID string, character *enterworld.Character, npcCodename string) bool {
			offered := false
			game.deps.Read(divisionID, func() {
				offered = quest.ResuscitationAvailable(character, npcCodename)
			})
			return offered
		},
	}
	game.items.GMQuests = gmQuestHooks(quests)
}

/*
================
wireQuestProgrammes

The quest programmes' instanced-world doors: the runtime clock, frame
delivery by character name, the party facts the talk gates read, the
party invitation that opens a layer, the per-character return and the
layer close. Rahid 6 is the first programme registered.
================
*/
func (game *gameplayPlane) wireQuestProgrammes(quests *quest.Runtime) {
	quests.NowMs = func() int64 { return game.items.Now().UnixMilli() }
	quests.PushCharacterFrames = func(name string, frames []wire.Frame) {
		game.items.PushCharacterFrames(game.divisionID, name, frames)
	}
	quests.InstancePartyFacts = func(character *enterworld.Character) quest.InstancePartyFacts {
		facts := game.items.InstancePartyFacts(game.divisionID, character.Name)
		return quest.InstancePartyFacts{
			Found: facts.Found, InParty: facts.InParty, Leader: facts.Leader,
			Shared: facts.Shared, Transported: facts.Transported, JobSuit: facts.JobSuit,
		}
	}
	quests.InstanceInvite = func(leader *enterworld.Character, call quest.InstanceInviteCall) quest.InstanceInviteOutcome {
		result := game.items.InvitePartyToInstance(action.InstanceInviteRequest{
			Division:   game.divisionID,
			LeaderName: leader.Name,
			FromStage:  call.FromStage,
			Definition: call.Definition,
			Entry:      call.Entry,
			DeadlineMs: call.DeadlineMs,
			Eligible:   call.Eligible,
			Solo:       call.Solo,
		})
		return quest.InstanceInviteOutcome{
			Opened:     result.OpenStatus == instance.Success,
			LeaderIn:   result.LeaderStatus == instance.Success,
			Lease:      result.Lease,
			Prompted:   result.Prompted,
			AnswerByMs: result.AnswerByMs,
			Skipped:    result.Skipped,
		}
	}
	quests.InstanceReturn = func(character *enterworld.Character) bool {
		return game.items.ReturnCharacterFromInstance(game.divisionID, character) == instance.Success
	}
	quests.InstanceClose = func(lease instance.Lease) {
		game.items.CloseInstanceWorld(game.divisionID, lease)
	}
	quests.RegisterRahid6Programme()
	quests.RegisterGeneralOrder4Programme()
	quests.RegisterBaekryoung10Programme()
	quests.RegisterBaekryoung13Programme()
	quests.RegisterBaekryoung14Programme()
	quests.RegisterBaekryoung15Programme()
	quests.RegisterBaekryoung16Programme()
	quests.RegisterBaekryoung17Programme()
	quests.RegisterEasteu21Programme()
	quests.RegisterIvy3Programme()
	quests.RegisterGoria7Programme()
	quests.RegisterHwanArenaProgrammes()
}

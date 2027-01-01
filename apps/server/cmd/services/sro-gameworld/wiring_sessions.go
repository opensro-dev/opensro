/*
===========================================================================

wiring_sessions.go - admitted character and session teardown ordering

Exclusive binding precedes session-owned gameplay and public chat replay.
Close hooks release transient state without deleting durable authority.

===========================================================================
*/
package main

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/social/guild"
	"strings"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/community"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

/*
================
installSessionLifecycle
================
*/
func (game *gameplayPlane) installSessionLifecycle(hub *transport.Hub, authorityStore *store.Store) {
	// Port-only: the economy ledger's committed gold per reason.
	hub.SetEconomyMetrics(authorityStore.EconomyCounters)
	hub.SetStoreLockMetrics(func() any { return authorityStore.LockTiming() })
	// Attack pet fights that ended on a dead or departed target (petdiagnostics.go).
	hub.SetPetCombatMetrics(game.items.PetCombatCounters)
	// DiagnosticRefusal reasons a request returned (register.go, #4222).
	hub.SetDiagnosticRefusalMetrics(game.items.DiagnosticRefusalCounters)
	// Players a non-walk path placed inside a closed object (placementguard.go).
	hub.SetPlacementMetrics(game.items.PlacementCounters)
	game.deps.LockPublication = game.items.LockPublication
	game.deps.OnWorldBound = func(
		session *transport.Session,
		divisionID string,
		character *enterworld.Character,
	) {
		game.worldBound(hub, authorityStore, session, divisionID, character)
	}
	// The entry batch carries the 0x32C4 seed: the guild lane records the
	// block in the same order as the send (guild/baseline.go). A resumed
	// session is bound already, so its mailbox is sent again behind the
	// batch (community/mailroom.go).
	publishGuildEntry := guild.EntryPublisher(func() domain.GuildStore { return game.deps.Guilds })
	game.deps.PublishEntry = func(
		session *transport.Session,
		divisionID string,
		character *enterworld.Character,
		send func() error,
	) error {
		if err := publishGuildEntry(session, divisionID, character, send); err != nil {
			return err
		}
		game.mailroom.Relist(session, divisionID, character)
		return nil
	}
	game.deps.LeaveWorld = func(session *transport.Session) {
		game.sessionClosed(session, nil, authorityStore)
	}
	hub.OnSessionClose(func(session *transport.Session, cause error) {
		game.sessionClosed(session, cause, authorityStore)
		guild.ForgetSession(session)
	})
}

/*
================
worldBound

Publish exclusive identity before opening gameplay owners; recheck deletion
after binding because its reservation is protected by a different lock.
================
*/
func (game *gameplayPlane) worldBound(
	hub *transport.Hub,
	authorityStore *store.Store,
	session *transport.Session,
	divisionID string,
	character *enterworld.Character,
) {
	key := divisionID + ":" + strings.ToLower(character.Name)
	if previous, replaced := hub.BindExclusive(key, session); replaced {
		previous.ClearGameplayContext()
		// Without its context the replaced session's close cannot name the
		// character. Settled here, or the character would go back to a closed
		// session when this one ends, and never leave the world.
		game.items.ForgetCharacterSession(divisionID, character.Name, previous.ID)
		log.Infof(
			"transport: session %d replaced session %d as %s",
			session.ID,
			previous.ID,
			key,
		)
	}
	if session.Evicted() {
		log.Infof(
			"transport: session %d evicted during world bind of %s; skipping session state",
			session.ID,
			key,
		)
		return
	}

	// Delete reservation and world bind publish under different locks. Once
	// the bind is visible, re-read durable state so at least one side observes
	// the other and a delete-pending character can never remain playable.
	deletePending := false
	authorityStore.ReadState(func() {
		deletePending = character.DeletePending
	})
	if deletePending {
		session.ClearGameplayContext()
		game.items.ForgetCharacterSession(divisionID, character.Name, session.ID)
		session.CloseWhenDrained(transport.ByeReasonNormal)
		log.Warnf(
			"transport: session %d bound delete-pending character %s; closing",
			session.ID,
			key,
		)
		return
	}

	game.items.BeginCommerceSession(divisionID, character, session.ID)
	game.items.BindPetSession(divisionID, character, session.ID)
	game.items.BindRecoverySession(divisionID, character, session.ID)
	game.movement.WorldBound(session, divisionID, character)
	community.FriendWorldBound(game.deps, game.presence, divisionID, character)
	game.mailroom.Relist(session, divisionID, character)
	// #1689 (port-only): a rename applied at login is announced to the
	// character's online friends and guild members, once.
	community.RenameNoticeWorldBound(game.deps, game.presence, divisionID, character)
	game.parties.WorldBound(session, divisionID, character)
	game.matches.WorldBound(divisionID, character)
	game.guildInvites.WorldBound(divisionID, character)
	guild.MemberWorldBound(game.deps, game.presence, divisionID, character)
	game.unions.DropPendingInvite(divisionID, character.Name)
	game.guildWars.DropPendingInvite(divisionID, character.Name)
	game.items.AbandonExchange(divisionID, character.Name)
	game.items.AbandonStall(divisionID, character.Name)
	game.items.DropInstanceInvite(divisionID, character.Name)
	game.items.DropPartySummon(divisionID, character.Name)
	game.items.DropTempleRecall(divisionID, character.Name)
	game.mentorInvites.WorldBound(session, divisionID, character)
	game.attendanceWorldBound(session.Send, divisionID, character)
	game.muteWorldBound(session.Send, divisionID, character)
	var cooldown []wire.Frame
	authorityStore.ReadState(func() {
		cooldown = action.FortressReturnCooldownFrames(character, game.items.Now().UnixMilli())
		cooldown = append(cooldown, action.MercenaryCooldownFrames(character, game.items.Now().UnixMilli())...)
	})
	cooldown = append(cooldown, game.items.FortressEntryFrames(divisionID, character)...)
	for _, frame := range cooldown {
		_ = session.Send(frame.Opcode, frame.Payload)
	}
	game.chat.WorldBound(session, divisionID, character.Name)
}

/*
================
sessionClosed

cause is the transport's close cause: a server shutdown is no player's
disconnect, so the port-only trader cargo rule skips it. It is nil when the
character leaves and the session stays open (LeaveWorld).
================
*/
func (game *gameplayPlane) sessionClosed(session *transport.Session, cause error, authorityStore *store.Store) {
	community.FriendSessionClosed(game.deps, game.presence, session)
	guild.MemberSessionClosed(game.deps, game.presence, session)
	if game.friends != nil {
		game.friends.SessionClosed(session)
	}
	game.parties.SessionClosed(session)
	game.matches.SessionClosed(session)
	game.guildInvites.SessionClosed(session)
	game.unions.SessionClosed(session)
	game.guildWars.SessionClosed(session)
	game.mentorInvites.SessionClosed(session)

	character, divisionID, bound := enterworld.SessionCharacter(game.deps, session)
	if bound {
		// The closing member's un-credited hunted GP lands on their
		// current guild (issue #4051), or is dropped when guildless.
		game.gpAccrual.SessionClosed(divisionID, character.ID)
		// A character leaving the world dead in an ordinary world saves
		// the appointed town as its place (#4490 U20-10).
		game.items.SettleDeadExitPlace(divisionID, character, session.ID)
		// Port-only (#2675): the session's last time-online credit. The
		// record's anchor makes this safe against an evicted duplicate
		// session closing after its replacement: only un-credited time
		// remains to count.
		game.deps.MutateCharacter(character, "online-credit", func() {
			character.CreditOnline(game.items.Now().UnixMilli())
		})
		game.items.EndCommerceSession(divisionID, character, session.ID)
		game.items.AbandonExchange(divisionID, character.Name)
		game.items.AbandonStall(divisionID, character.Name)
		game.items.DropInstanceInvite(divisionID, character.Name)
		game.items.DropPartySummon(divisionID, character.Name)
		game.items.DropTempleRecall(divisionID, character.Name)
		game.items.DropDisconnectedCargo(divisionID, character.Name, session.ID, cause)
		game.items.ForgetCharacterSession(divisionID, character.Name, session.ID)
		authorityStore.ReleaseCommittedCopy(divisionID, character.ID)
	}
}

/*
================
creditOnlineSessions

Port-only (#2675): the periodic time-online credit, one pass a second
(onlineCreditPassMs) over the entered sessions. Each entered character is
credited from its record's anchor through the tick's deferred door once a
minute is owed (domain CreditOnlinePeriodic), and the batched commit stays
the only write. Duplicate sessions of one character credit once: the
anchor moves with the first credit. Sub-second remainders stay in the
anchor (domain CreditOnline).
================
*/
func (game *gameplayPlane) creditOnlineSessions(views []simulation.SessionView, nowMs int64) {
	seen := make(map[int64]bool)
	for _, view := range views {
		if view.DivisionID != game.divisionID || view.CharacterID == 0 || seen[view.CharacterID] {
			continue
		}
		seen[view.CharacterID] = true
		character := game.deps.CharacterByID(game.divisionID, view.CharacterID)
		if character == nil {
			continue
		}
		game.deps.UpdateDeferred(character, "online-credit", func() bool {
			return character.CreditOnlinePeriodic(nowMs)
		})
	}
}

/*
===========================================================================

moderation_wiring.go - the restriction books and the console actions

The books open at boot (before admission, so a sanctioned character's
first bind already finds the record), the reaper ends sanctions on
time, and the console's conduct actions reach the mute book and the
presence directory. The trade-block book (#5746) seats beside the mute
book; its only writer is the GM lane's /TRADEBLOCK, so it has no console
action. One owner per piece: the book owns sanctions, the hub owns live
records, the presence directory ends sessions (#2671). The /report
intake (#2959) seats here too: it is the other half of the same staff
lane.

===========================================================================
*/
package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	log "github.com/sirupsen/logrus"
	agentapi "opensro.online/server/internal/agent/api"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/gmcommand"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/moderation"
	"opensro.online/server/internal/game/social/chatreport"
	"opensro.online/server/internal/transport"
)

/*
================
openMuteBook

The book lives beside the shard's other state files. A corrupt book stops
the boot: forgetting every mute silently is worse than a loud refusal.
================
*/
func openMuteBook(hub *transport.Hub, shard string) (*moderation.Book, error) {
	path := filepath.Join(store.DirForShardFromEnv(shard), moderation.MuteFileName)
	book, err := moderation.OpenBook(path, hub, time.Now, store.WriteFileAtomic)
	if err != nil {
		return nil, fmt.Errorf("chat mutes: %w", err)
	}
	return book, nil
}

/*
================
openTradeBook

The trade-block book (#5746) beside the mute book: same boot discipline,
its own file, the trade restriction kind.
================
*/
func openTradeBook(hub *transport.Hub, shard string) (*moderation.Book, error) {
	path := filepath.Join(store.DirForShardFromEnv(shard), moderation.TradeFileName)
	book, err := moderation.OpenTradeBook(path, hub, time.Now, store.WriteFileAtomic)
	if err != nil {
		return nil, fmt.Errorf("trade blocks: %w", err)
	}
	return book, nil
}

/*
================
openRestrictionBooks

Both books, mute first: they open before admission, so a sanctioned
character's first bind after a restart already finds its record
(#2671, #5746).
================
*/
func openRestrictionBooks(hub *transport.Hub, shard string) (mutes, tradeBlocks *moderation.Book, err error) {
	mutes, err = openMuteBook(hub, shard)
	if err != nil {
		return nil, nil, err
	}
	tradeBlocks, err = openTradeBook(hub, shard)
	if err != nil {
		return nil, nil, err
	}
	return mutes, tradeBlocks, nil
}

/*
================
gameplayPlane.wireMutes

Seats the open mute book: a player in the world reads a new mute at once.
================
*/
func (game *gameplayPlane) wireMutes(book *moderation.Book) {
	game.mutes = book
	book.Announce = func(mute moderation.Mute) {
		game.items.PushCharacterFrames(mute.Division, mute.Character, []wire.Frame{game.muteNotice(mute)})
	}
}

/*
================
gameplayPlane.muteWorldBound

Tells a muted player at login how long the mute still runs, in their own
message log. It goes out once the scene is ready: a line sent while the
scene loads is lost.
================
*/
func (game *gameplayPlane) muteWorldBound(send func(uint16, []byte) error, divisionID string, character *enterworld.Character) {
	if game.mutes == nil {
		return
	}
	mute, muted := game.mutes.Active(divisionID, character.Name)
	if !muted {
		return
	}
	notice := game.muteNotice(mute)
	_ = send(notice.Opcode, notice.Payload)
}

/*
================
gameplayPlane.muteNotice
================
*/
func (game *gameplayPlane) muteNotice(mute moderation.Mute) wire.Frame {
	return wire.StatusNotificationFrame(mute.Notice(game.items.Now()))
}

/*
================
runBookReaper

Ends one book's sanctions whose time is up, every
moderation.ReapInterval, until ctx ends. what names the sanction in the
log ("chat mute", "trade block"). A failed save leaves the sanctions
enforced and retries next pass.
================
*/
func runBookReaper(ctx context.Context, book *moderation.Book, what string) {
	ticker := time.NewTicker(moderation.ReapInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			ended, err := book.Reap()
			if err != nil {
				log.WithError(err).Warn(what + " book: reap failed; retrying next pass")
				continue
			}
			for _, mute := range ended {
				log.WithFields(log.Fields{"character": mute.Character, "clause": mute.Clause}).Info(what + " ended")
			}
		}
	}
}

/*
================
conductOperations

The console's mute-chat, unmute-chat and kick hooks. read reports the
character after the change, as every other player operation does.
================
*/
func conductOperations(game *gameplayPlane, book *moderation.Book, shard string, read func(string) (any, error)) (mute, unmute, kick func(agentapi.PlayerOperation) (any, error)) {
	mute = func(request agentapi.PlayerOperation) (any, error) {
		record, err := book.Mute(moderation.Mute{Division: shard, Character: request.Character, Operator: request.Operator,
			Clause: request.Clause, Reason: request.Reason}, time.Duration(request.Minutes)*time.Minute)
		if err != nil {
			return nil, err
		}
		return withMute(read, request.Character, record)
	}
	unmute = func(request agentapi.PlayerOperation) (any, error) {
		if _, err := book.Unmute(shard, request.Character); err != nil {
			return nil, err
		}
		return read(request.Character)
	}
	kick = func(request agentapi.PlayerOperation) (any, error) {
		if game.presence == nil || !game.presence.EndSessionByName(shard, request.Character) {
			return nil, fmt.Errorf("%s is not in the world", request.Character)
		}
		return read(request.Character)
	}
	return mute, unmute, kick
}

/*
================
gmLaneOwner

The GM lane's owner: the action runtime, which answers every command it
always has, plus the moderation desk the moderation commands act on.
================
*/
type gmLaneOwner struct {
	*action.Runtime
	desk *gmcommand.Moderation
	// honor answers /HONOR (wiring_honor_gm.go); its engine is nil on a
	// native shard, which /HONOR reports.
	honor gmHonor
	// missions answers /MISSION (wiring_servermission_gm.go); nil on a
	// native shard, which /MISSION reports.
	missions *serverMissions
}

// The lane finds /WEATHER on the runtime the owner embeds; a rename there
// must break the build, not silently refuse every /WEATHER.
var _ gmcommand.WeatherControl = gmLaneOwner{}

// The lane finds /HONOR on the owner the same way.
var _ gmcommand.HonorControl = gmLaneOwner{}

// And /MISSION.
var _ gmcommand.ServerMissionControl = gmLaneOwner{}

/*
================
GMModeration
================
*/
func (owner gmLaneOwner) GMModeration() *gmcommand.Moderation {
	return owner.desk
}

/*
================
withMute

The character view plus the mute just applied, so the console shows the
end time the server will keep.
================
*/
func withMute(read func(string) (any, error), name string, record moderation.Mute) (any, error) {
	view, err := read(name)
	if err != nil {
		return nil, err
	}
	if fields, ok := view.(map[string]any); ok {
		fields["chatMute"] = record
	}
	return view, nil
}

/*
================
wireChatReports

Port-only, not native (#2959): seats the chat handler's /report intake
(internal/game/social/chatreport) on this shard. The pair's context is
read from the same moderation chat log the console searches, and the
report is delivered through the bug-report flow, so it lands in the
staff triage the Discord bot already feeds. The intake exists only
where a bug-report sink reaches this process (SRO_BUG_REPORT_*);
without one "/report ..." stays ordinary chat text. The target
resolver answers inside the deps door because it walks the live
character indexes.
================
*/
func wireChatReports(game *gameplayPlane) {
	reports := chatreport.FromEnv(os.Getenv, store.DirForShardFromEnv(game.divisionID), func(divisionID, name string) (string, string, bool) {
		account, canonical, found := "", "", false
		game.deps.Read(divisionID, func() {
			for _, candidate := range game.deps.CharactersForDivision(divisionID) {
				if candidate != nil && strings.EqualFold(candidate.Name, name) {
					snapshot := candidate.Snapshot()
					account, canonical, found = snapshot.AccountID, snapshot.Name, true
					return
				}
			}
		})
		return account, canonical, found
	})
	if reports == nil {
		return
	}
	game.chat.Reports = reports
	log.Info("chat: /report intake ON (bug-report sink configured)")
}

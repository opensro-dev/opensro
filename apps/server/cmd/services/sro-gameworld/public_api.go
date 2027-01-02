/*
===========================================================================

public_api.go - wiring the community site's public read API (port-only)

Starts publicstats on its own loopback listener (SRO_PUBLIC_API_ADDR,
"off" disables it), hands it read-only sources (characters, kills, uniques,
the online count and tick counters, the fortress and maintenance calendar),
and records unique kills:
the action runtime's hook only enqueues (it runs inside a character door,
where a store call would re-enter the door), and one goroutine commits the
queue to the authority store. Shutdown closes the listener and drains the
queue before the store closes.

Port-only, not native: the original has no public read API.

===========================================================================
*/
package main

import (
	"errors"
	"os"
	"strings"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/market"
	"opensro.online/server/internal/game/referral"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/social/chatfeed"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/census"
	"opensro.online/server/internal/platform/sealboard"
	"opensro.online/server/internal/transport"
	"opensro.online/server/internal/transport/worldsession"
)

// uniqueKillQueue bounds the kills waiting for their store commit.
const uniqueKillQueue = 256

// maxPublicWriteTokenBytes bounds the token file.
const maxPublicWriteTokenBytes = 4 << 10

/*
================
publicAPI

The running service and the kill recorder it shares a lifetime with.
================
*/
type recordedKill struct {
	domain.UniqueKill
	eligible bool
}

type publicAPI struct {
	stopAwards func()
	service    *publicstats.Service
	kills      chan recordedKill
	done       chan struct{}
	once       sync.Once

	// mu guards closed: the hook never sends on the queue once Close has
	// closed it, whatever order shutdown runs in.
	mu     sync.Mutex
	closed bool
}

/*
================
installPublicAPI

Wires the recorder and starts the listener. A listener that cannot start is
logged and skipped: the site API never stops the game from booting.
================
*/
func installPublicAPI(gameplay *gameplayPlane, hub *transport.Hub, authority *store.Store, shard string, sealBoard *sealboard.Service, censusService *census.Service) *publicAPI {
	api := &publicAPI{kills: make(chan recordedKill, uniqueKillQueue), done: make(chan struct{})}
	enabled := enableAwards(authority)
	go api.recordKills(authority, shard)
	gameplay.items.RecordUniqueKill = func(division, ownerName string, kill domain.UniqueKill, eligible bool) {
		if division != shard {
			return
		}
		api.enqueue(kill, enabled && eligible)
		// The Lottery's ticket drop (#3539): the same kill earns its
		// owner one ticket while the EventBot host runs.
		if gameplay.eventBot != nil {
			gameplay.eventBot.TicketForKill(division, ownerName)
		}
	}

	addr := strings.TrimSpace(os.Getenv(publicstats.EnvAddr))
	if strings.EqualFold(addr, "off") {
		log.Infof("public api: disabled (%s=off)", publicstats.EnvAddr)
		return api
	}
	sources := publicSources(gameplay, hub, authority, shard, sealBoard, censusService)
	if enabled {
		sources.MonthlyKills = func(start, end int64) ([]domain.UniqueKill, error) { return authority.MonthlyKills(shard, start, end) }
	}
	service := publicstats.New(sources)
	if enabled {
		api.stopAwards = startAwards(service)
	}
	if err := service.Start(addr); err != nil {
		log.WithError(err).Warn("public api: listener not started; the community site reads its cache")
		return api
	}
	api.service = service
	log.Infof("public api: serving on %s", service.Addr())
	return api
}

/*
================
publicFortressTown

A fortress codename's town in lower case (FORTRESS_JANGAN -> "jangan"),
the one name the guild list and the fortress list share.
================
*/
func publicFortressTown(codeName string) string {
	return strings.ToLower(strings.TrimPrefix(codeName, "FORTRESS_"))
}

/*
================
publicFortresses

P11's rows: every fortress the siege lane serves, named by its codename's
town as the guild list names it, with the occupying guild's name. A guild
the store no longer has reads as unclaimed rather than as a bare id.
================
*/
func publicFortresses(lane *siege.Lane, authority *store.Store, shard string) []publicstats.FortressEntry {
	holdings := lane.Holdings()
	out := make([]publicstats.FortressEntry, 0, len(holdings))
	for _, holding := range holdings {
		entry := publicstats.FortressEntry{Town: publicFortressTown(holding.CodeName),
			TaxRate: int(holding.TaxRate)}
		if holding.GuildID != 0 {
			if guild, _, ok := authority.Guilds().Guild(shard, holding.GuildID); ok {
				entry.Owner, entry.OwnerID = guild.Name, holding.GuildID
			}
		}
		out = append(out, entry)
	}
	return out
}

/*
================
publicFortressHolders

The town whose fortress each guild holds, from the fortress list itself: a
fortress the shard runs is named for its holder on the guild list, and one
that is switched off is not, though the store keeps its old owner.
================
*/
func publicFortressHolders(entries []publicstats.FortressEntry) map[int64]string {
	towns := map[int64]string{}
	for _, entry := range entries {
		if entry.OwnerID != 0 {
			towns[entry.OwnerID] = entry.Town
		}
	}
	return towns
}

/*
================
setPrivacyFlag

A privacy write (the profile's hidden flag, or its gear's). The owner
check and the write share one store door, so a character deleted or
transferred meanwhile is refused, not written.
================
*/
func setPrivacyFlag(
	authority *store.Store,
	shard, account, name, reason string,
	hidden bool,
	flag func(*domain.Character) *bool,
) error {
	var target *domain.Character
	authority.ReadCharacters(shard, func(characters []*domain.Character) {
		for _, c := range characters {
			if strings.EqualFold(c.Name, name) {
				target = c
				return
			}
		}
	})
	if target == nil {
		return publicstats.ErrNotOwned
	}
	owned := false
	authority.UpdateCharacter(target, reason, func() bool {
		if target.AccountID != account || target.DeletePending {
			return false
		}
		owned = true
		if *flag(target) == hidden {
			return false
		}
		*flag(target) = hidden
		return true
	})
	if !owned {
		return publicstats.ErrNotOwned
	}
	if authority.Health().LastError != "" {
		return errors.New("privacy write not persisted")
	}
	return nil
}

/*
================
publicTradePage

One page of an account's trade history (trades.go), read from the authority
store. A character the account does not own answers publicstats.ErrNotOwned,
the answer every account read gives for a name that is not the account's.
================
*/
func publicTradePage(authority *store.Store, shard, account, character string, before *domain.TradeCursor, limit int) (domain.TradePage, error) {
	page, err := authority.TradeHistory(shard, account, character, before, limit)
	if errors.Is(err, store.ErrTradeCharacterNotOwned) {
		return domain.TradePage{}, publicstats.ErrNotOwned
	}
	return page, err
}

/*
================
readPublicWriteToken

The write token file, or "" (write disabled) when unset, unreadable or
shorter than publicstats.MinWriteTokenBytes.
================
*/
func readPublicWriteToken() string {
	path := strings.TrimSpace(os.Getenv(publicstats.EnvTokenPath))
	if path == "" {
		return ""
	}
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxPublicWriteTokenBytes {
		log.WithField("path", path).Warn("public api: write token unreadable; privacy write disabled")
		return ""
	}
	payload, err := os.ReadFile(path)
	if err != nil {
		log.WithError(err).Warn("public api: write token unreadable; privacy write disabled")
		return ""
	}
	token := strings.TrimSpace(string(payload))
	if len(token) < publicstats.MinWriteTokenBytes {
		// Also catches a template that rendered "<no value>" for a missing item.
		if token != "" {
			log.WithField("path", path).Warn("public api: write token too short; privacy write disabled")
		}
		return ""
	}
	return token
}

/*
================
enqueue

Never blocks the tick: a full queue or a closed recorder drops the kill
with a warning.
================
*/
func (api *publicAPI) enqueue(kill domain.UniqueKill, eligible bool) {
	api.mu.Lock()
	defer api.mu.Unlock()
	if api.closed {
		log.WithField("unique", kill.RefObjID).Warn("public api: recorder closed; kill not recorded")
		return
	}
	select {
	case api.kills <- recordedKill{kill, eligible}:
	default:
		log.WithField("unique", kill.RefObjID).Warn("public api: unique-kill queue full; kill not recorded")
	}
}

/*
================
recordKills

Commits each queued kill until Close drains the queue.
================
*/
func (api *publicAPI) recordKills(authority *store.Store, shard string) {
	defer close(api.done)
	for kill := range api.kills {
		if _, err := authority.RecordRankedUniqueKill(shard, kill.UniqueKill, kill.eligible); err != nil {
			log.WithError(err).WithField("unique", kill.RefObjID).Warn("public api: unique kill not recorded")
		}
	}
}

/*
================
Close

Stops the listener, then lets the recorder commit what is queued.
================
*/
func (api *publicAPI) Close() error {
	var err error
	api.once.Do(func() {
		if api.stopAwards != nil {
			api.stopAwards()
		}
		if api.service != nil {
			err = api.service.Close()
		}
		api.mu.Lock()
		api.closed = true
		close(api.kills)
		api.mu.Unlock()
		<-api.done
	})
	return err
}

/*
================
publicGuildEntries

Every guild of the division for the public guild list: the guild ids the
characters carry, each guild read through its door (as GuildOf does), the
other guilds of its union from the union door and the fortress it holds
(publicFortressHolders). A failed union read leaves that field empty, not
the list.
================
*/
func publicGuildEntries(authority *store.Store, shard string, fortresses map[int64]string) []publicstats.GuildEntry {
	ids := map[int64]bool{}
	authority.ReadCharacters(shard, func(characters []*domain.Character) {
		for _, c := range characters {
			if c.GuildID != nil {
				ids[*c.GuildID] = true
			}
		}
	})
	unions := map[int64][]int64{}
	if alliances, err := authority.Alliances().Alliances(shard); err == nil {
		for _, alliance := range alliances {
			for _, guild := range alliance.Guilds {
				for _, other := range alliance.Guilds {
					if guild != 0 && other != 0 && other != guild {
						unions[guild] = append(unions[guild], other)
					}
				}
			}
		}
	}
	out := make([]publicstats.GuildEntry, 0, len(ids))
	for id := range ids {
		guild, members, ok := authority.Guilds().Guild(shard, id)
		if !ok {
			continue
		}
		entry := publicstats.GuildEntry{ID: id, Name: guild.Name, Level: guild.Level, Union: unions[id],
			Fortress: fortresses[id], FoundedAtMs: guild.FoundedAtMs}
		for _, member := range members {
			entry.Members = append(entry.Members, publicstats.GuildEntryMember{CharID: member.CharID, Grade: member.Grade})
		}
		out = append(out, entry)
	}
	return out
}

/*
================
publicSources

Everything the public API reads, wired to this GameWorld's authorities.
A builder of its own so a test can hold each wiring (the unique names
went unwired once, and every name printed as its codename).
================
*/
func publicSources(gameplay *gameplayPlane, hub *transport.Hub, authority *store.Store, shard string, sealBoard *sealboard.Service, censusService *census.Service) publicstats.Sources {
	bridge := worldsession.New(hub)
	monsters := gameplay.deps.MonsterState
	startedAt := time.Now()
	copies := &rosterCopies{}
	sources := publicstats.Sources{
		Characters:     func() []*domain.Character { return copies.read(authority, shard) },
		CharactersByID: func(ids []int64) []*domain.Character { return publicCharacters(authority, shard, ids) },
		DeletionWindow: authority.DeletionWindow,
		Kills:          func(afterSeq int64) ([]domain.UniqueKill, error) { return authority.UniqueKillsAfter(shard, afterSeq) },
		KillPage:       store.UniqueKillPage,
		Uniques: func() []simulation.UniqueState {
			if monsters == nil {
				return nil
			}
			return monsters.UniqueStates(shard)
		},
		UniqueName:  uniqueNameSource(monsters),
		UniqueBase:  uniqueBaseSource(monsters),
		UniqueBuild: uniqueBuildSource(monsters),
		Guilds: func() []publicstats.GuildEntry {
			return publicGuildEntries(authority, shard, publicFortressHolders(publicFortresses(gameplay.siege, authority, shard)))
		},
		GuildOf: func(c *domain.Character) (string, string) {
			if c.GuildID == nil {
				return "", ""
			}
			guild, members, ok := authority.Guilds().Guild(shard, *c.GuildID)
			if !ok {
				return "", ""
			}
			rank := "member"
			for _, member := range members {
				if member.CharID == c.ID && member.Grade == 0 {
					rank = "master"
				}
			}
			return guild.Name, rank
		},
		HasDurability: func(refObjID uint32) bool {
			// Without item references nothing can be told apart, so every
			// item keeps its durability as before; with them, a reference the
			// itemdata does not know has no Dur_U and so no durability.
			items := gameplay.deps.ItemReferences()
			if items == nil {
				return true
			}
			ref, ok := items.ItemRefByID(refObjID)
			return ok && ref != nil && ref.MaxDurability > 0
		},
		ItemGrade: func(refObjID uint32) (int, int, bool) {
			items := gameplay.deps.ItemReferences()
			if items == nil {
				return 0, 0, false
			}
			ref, ok := items.ItemRefByID(refObjID)
			if !ok || ref == nil {
				return 0, 0, false
			}
			tier, sealed := enterworld.EquipmentSeal(ref)
			return enterworld.EquipmentDegree(ref), tier, sealed
		},
		ModelRef: gameplay.deps.CharacterModelRef,
		Online: func(characterID int64) bool {
			for _, view := range bridge.SnapshotSessionViews() {
				if view.DivisionID == shard && view.CharacterID == characterID {
					return true
				}
			}
			return false
		},
		Rules:       publicRules(gameplay.items, gameplay.jobWar),
		MissionRule: gameplay.serverMissions.publicRule,
		Shard:       "beta",
		SetHidden: func(account, name string, hidden bool) error {
			return setPrivacyFlag(authority, shard, account, name, "public-hidden", hidden,
				func(c *domain.Character) *bool { return &c.PublicHidden })
		},
		SetGearHidden: func(account, name string, hidden bool) error {
			return setPrivacyFlag(authority, shard, account, name, "public-gear-hidden", hidden,
				func(c *domain.Character) *bool { return &c.PublicGearHidden })
		},
		// The Contributor title's read and pick (port-only, not native; #135)
		// reach the registry at call time (wiring_contributor.go): with
		// SRO_CONTRIBUTOR_TITLES off there is none, and both answer not found.
		ContributorTitleOf: func(account string) (bool, bool, bool) {
			return contributorTitleOf(gameplay, account)
		},
		TakeContributorTitle: func(account string) error {
			return takeContributorTitle(gameplay, account)
		},
		Trades: func(account, character string, before *domain.TradeCursor, limit int) (domain.TradePage, error) {
			return publicTradePage(authority, shard, account, character, before, limit)
		},
		WriteToken: readPublicWriteToken(),
		Sample: func() (int, transport.Metrics) {
			online := 0
			for _, view := range bridge.SnapshotSessionViews() {
				if view.DivisionID == shard && view.CharacterID != 0 {
					online++
				}
			}
			return online, hub.Metrics()
		},
		StartedAt:            startedAt,
		MasteryTotalOverride: int(gameplay.deps.MasteryTotalOverride),
		ExpRequired: func(level int64) (int64, bool) {
			levels := gameplay.deps.LevelData()
			if levels == nil {
				return 0, false
			}
			return levels.ExpRequired(level)
		},
		Activity: func() map[string]int {
			if gameplay == nil {
				return nil
			}
			return gameplay.items.ActivityCounts(shard)
		},
		Schedule: func(now time.Time) []publicstats.ScheduledEvent {
			return publicSchedule(scheduleSourcesOf(gameplay), now)
		},
		Fortresses: func() []publicstats.FortressEntry { return publicFortresses(gameplay.siege, authority, shard) },
		// A muted author's lines are left out while the mute holds, on or
		// off line: the by-character restriction record is read directly
		// (Hub.CharacterRestricted). restriction.Report would also send
		// the muted player its notice on every poll.
		Chat: func() []chatfeed.Line {
			return gameplay.chatFeed.Lines(shard, func(author string) bool {
				return hub.CharacterRestricted(shard, author, transport.CommandRestrictionChat)
			})
		},
		Events: func() []chatfeed.Line { return gameplay.chatFeed.Events(shard) },
	}
	// The account page's notice switches (#1738, #3682) exist only
	// while their shard flag is on (#4305), read the way the in-game
	// /plusfail switch reads it (wiring_plusfail.go): with the flag
	// off the setter stays nil, so the route is never registered and
	// the character row sends no field.
	announce := action.AnnouncementsFromEnv()
	if announce.Break {
		sources.SetBreakNotice = func(account, name string, on bool) error {
			return setPrivacyFlag(authority, shard, account, name, "break-notice", on,
				func(c *domain.Character) *bool { return &c.BreakNotice })
		}
	}
	if announce.PlusFail {
		sources.SetPlusFailNotice = func(account, name string, on bool) error {
			// The route carries the choice in its positive sense; the
			// stored field is the opt-out (#3682).
			return setPrivacyFlag(authority, shard, account, name, "plus-fail-notice", !on,
				func(c *domain.Character) *bool { return &c.PlusFailOptOut })
		}
	}
	// The weekly seal board (#1641): a nil counter leaves the route
	// unserved (404), which is SRO_SEAL_BOARD off.
	// Referrals (#3518, port-only, not native): with SRO_REFERRALS off the
	// source stays nil and the routes answer 404.
	if referral.FromEnv() {
		sources.Referrals = authority
		rewards := referral.Rewards()
		sources.ReferralRules = publicstats.ReferralRules{Level: referral.QualifyingLevel,
			ReferrerSilk: rewards.ReferrerSilk, RefereeSilk: rewards.RefereeSilk, RewardCap: rewards.RewardCap}
	}
	if sealBoard != nil {
		sources.SealCounts = sealBoard.Counts
		sources.SealCountingSince = sealBoard.CountingSince
	}
	// The job honor board (#3530): a nil ledger leaves it unserved.
	if gameplay.jobHonor != nil {
		sources.JobHonorCurrent = gameplay.jobHonor.Current
		sources.JobHonorPrevious = gameplay.jobHonor.Previous
	}
	// The PvP Kings board: a nil ledger (SRO_PVP_QUEUE off) leaves it unserved.
	if gameplay.pvpRating != nil {
		sources.PvpBoard = gameplay.pvpRating.Board
	}
	// The player census's public counts (console#9 part 4,
	// opensro-web#78): a nil service - the connection journal off -
	// leaves the status fields omitted, and a failed read counts as
	// unavailable beside them.
	if censusService != nil {
		sources.CensusPeople = func() (int, int, bool) {
			peopleNow, uniquePeople7d, err := censusService.PublicCounts()
			if err != nil {
				return 0, 0, false
			}
			return peopleNow, uniquePeople7d, true
		}
	}
	if market.FromEnv() {
		sources.Market = marketService(gameplay, authority, shard, sources.Online)
	}
	return sources
}

/*
================
uniqueNameSource

Every unique name the API prints (the board, the kill feed, world-firsts)
goes through this: the monster's retail display name. Unwired, each fell
back to its codename (MOB_OA_URUCHI) on the site.
================
*/
func uniqueNameSource(monsters *simulation.MonsterState) func(uint32) string {
	return func(refObjID uint32) string {
		if monsters == nil {
			return ""
		}
		return monsters.MonsterName(refObjID)
	}
}

/*
================
uniqueBaseSource
================
*/
func uniqueBaseSource(monsters *simulation.MonsterState) func(uint32) uint32 {
	if monsters == nil {
		return nil
	}
	return monsters.UniqueBaseRef
}

/*
================
uniqueBuildSource
================
*/
func uniqueBuildSource(monsters *simulation.MonsterState) func(uint32) string {
	if monsters == nil {
		return nil
	}
	return monsters.UniqueBuildLabel
}

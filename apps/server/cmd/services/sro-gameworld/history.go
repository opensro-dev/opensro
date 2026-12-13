/*
===========================================================================
history.go - composition adapter from transport facts to durable history
===========================================================================
*/
package main

import (
	"strconv"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/platform/history"
	"opensro.online/server/internal/transport"
)

/*
================
historyObserver
================
*/
type historyObserver struct{ *history.Journal }

/*
================
RecordLifecycle
================
*/
func (observer historyObserver) RecordLifecycle(e transport.LifecycleEvent) {
	event := history.Event{Session: e.Session, Account: e.Account, Shard: e.Shard, Character: e.Character,
		Kind: e.Kind, Category: e.Category, Code: e.Code, Message: e.Message, Lifecycle: true, Attached: e.Attached, InWorld: e.InWorld}
	// How the session connected (#1449): the journal's session row picks
	// these two fields up; everything else about the event is unchanged.
	if e.Transport != "" || e.Fallback != "" {
		event.Fields = map[string]string{}
		if e.Transport != "" {
			event.Fields["transport"] = e.Transport
		}
		if e.Fallback != "" {
			event.Fields["fallback"] = e.Fallback
		}
	}
	observer.Record(event)
}

/*
================
silkGrantEvent

One GM or operator silk grant as an operator history event: who granted,
to whom, how much, and the wallet it left.
================
*/
func silkGrantEvent(grant action.SilkGrant) history.Event {
	return history.Event{Kind: "silk_grant", Category: "operator", Code: grant.Source, Shard: grant.Division,
		Account: grant.Account, Character: grant.Character,
		Message: grant.Grantor + " granted " + strconv.FormatUint(uint64(grant.Amount), 10) + " silk",
		Fields: map[string]string{"grantor": grant.Grantor, "amount": strconv.FormatUint(uint64(grant.Amount), 10),
			"balance": strconv.FormatUint(uint64(grant.Balance), 10)}}
}

/*
================
characterLifecycleEvent

One committed character lifecycle fact from the authority store (a
record created, a record deleted) as an operator history event (#5750).
================
*/
func characterLifecycleEvent(fact store.CharacterEvent) history.Event {
	return history.Event{Kind: "character_" + fact.Kind, Category: "expected", Code: fact.Kind, Shard: fact.Division,
		Account: fact.Account, Character: fact.Name,
		Message: "character " + fact.Name + " " + fact.Kind,
		Fields:  map[string]string{"level": strconv.FormatInt(fact.Level, 10)}}
}

/*
================
characterLevelEvent

One committed level change (a gain, or a death's loss) as an operator
history event: the character and the level it now stands at (#5750).
================
*/
func characterLevelEvent(shard string, character *enterworld.Character) history.Event {
	level := int64(1)
	if character.Level != nil {
		level = *character.Level
	}
	// Snapshot spendable balances here. A later character read can include
	// hours of post-cap farming and spending.
	fields := map[string]string{"level": strconv.FormatInt(level, 10)}
	if character.SkillPoints != nil {
		fields["skillPoints"] = strconv.FormatInt(*character.SkillPoints, 10)
	}
	if character.Gold != nil {
		fields["gold"] = strconv.FormatInt(*character.Gold, 10)
	}
	return history.Event{Kind: "character_level", Category: "expected", Code: "level", Shard: shard,
		Account: character.AccountID, Character: character.Name,
		Message: "character " + character.Name + " now stands at level " + strconv.FormatInt(level, 10),
		Fields:  fields}
}

/*
================
characterDeathEvent

One settled player death as an operator history event: the victim,
its settled death kind and the killer where one dealt the blow
(#5750).
================
*/
func characterDeathEvent(division string, victim *enterworld.Character, deathKind uint8, killerName string) history.Event {
	fields := map[string]string{"deathKind": strconv.Itoa(int(deathKind))}
	if killerName != "" {
		fields["killer"] = killerName
	}
	if victim.Level != nil {
		fields["level"] = strconv.FormatInt(*victim.Level, 10)
	}
	return history.Event{Kind: "character_death", Category: "expected", Code: "death", Shard: division,
		Account: victim.AccountID, Character: victim.Name,
		Message: "character " + victim.Name + " died",
		Fields:  fields}
}

/*
================
crestChangeEvent

One committed crest change as an audit event (#2282, owner
contract): the character, the guild, and the old and new payload
hashes - an upload by the crest's master, or a staff removal
(Code "operator").
================
*/
func crestChangeEvent(change action.CrestChange) history.Event {
	message := change.Character + " registered the " + change.Kind + " crest at revision " +
		strconv.FormatUint(uint64(change.NewRevision), 10)
	if change.Source == "operator" {
		message = change.Operator + " removed the " + change.Kind + " crest"
	}
	return history.Event{Kind: "crest_change", Category: "operator", Code: change.Source, Shard: change.Division,
		Character: change.Character, Message: message,
		Fields: map[string]string{"guild": strconv.FormatInt(change.GuildID, 10),
			"alliance": strconv.FormatInt(change.AllianceID, 10),
			"oldHash":  change.OldHash, "newHash": change.NewHash,
			"oldRevision": strconv.FormatUint(uint64(change.OldRevision), 10),
			"newRevision": strconv.FormatUint(uint64(change.NewRevision), 10)}}
}

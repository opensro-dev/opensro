/*
===========================================================================

jobhonor.go - scoring job honor from server-verified job events (#3530)

Port-only, not native (SRO_JOB_HONOR, owner-approved spec 2026-11-15; the
later reference server has no job honor, #3530 native check). With the
flag on the composition root installs platform/jobhonor as the sink; off
(the default) the sink is nil and nothing scores.

This slice scores the trade sale: the profit the native sale already
computes (tradeSaleValue's profit, the job EXP input), never the goods'
value, so buying the dearest stack scores nothing by itself. A thief's
sale at the thieves' merchant scores at a richer rate, since the goods
were taken at risk. One run scores at most honorRunPointCap: a run is
the sales between two loads of goods, so a run opens when its trader
buys goods or its thief picks some up. The account's daily cap lives in
the ledger, shared by every character of the account.

A thief's steal decays per victim (the spec's per-victim decay): the
thief's account scores a victim trader's goods in full the first time in
an honor day, at half the second, and not at all after. A thieves'
merchant pays for the goods' whole value, so without the decay a
player's own trader alt on another account could buy a dear stack, have
the player's thief take it and score a fresh run four times a day at no
risk. The victim is the account behind the goods' trade owner (the native
owner alias), not the alias: one account holds four characters, and
four trader aliases would be four victims. Several stacks of one load
picked up into one unsold run are one steal.
A steal also needs a real loss (owner, 2026-11-16): the thief's account
must have killed the trader, or the trader's transport, whose death
scattered the goods. Goods a monster's kill, a logout or another
player dropped score nothing, so no alt can hand goods over for free.
Goods the thief's own caravan shed (its transport fell on the road) go
back into the haul they left when it picks them up again: they neither
spoil it nor open a scoring run of their own.
The steal counts are memory only: a restart forgets them, as it forgets
the open runs. INFERENCE: worth a restart's reset, which the operator
alone can cause.

A job kill (both dressed, victim carrying goods or holding points)
and a hunter's escort damage on a thief marked for attacking a caravan
score below; the tier's honor buff folds into honor_buffs.go, the hot
route lives in hotroute.go, and the ambush is a later slice of #3530.

===========================================================================
*/
package action

import (
	"os"
	"strings"
	"sync"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/platform/jobhonor"
)

// EnvJobHonor turns the port-only job honor on ("on", "1", "true").
// Off, the native default, scores nothing.
const EnvJobHonor = "SRO_JOB_HONOR"

// The scoring rates. INFERENCE (#3530 left the numbers to the build):
// a level-cap three-star run in v1.150 clears a few million gold of
// profit, so 10,000 profit a point lets one good run reach the run cap
// and five runs the daily cap; a thief's point costs half, the spec's
// "more per steal than a trader's run".
const (
	honorTraderGoldPerPoint = 10_000
	honorThiefGoldPerPoint  = 5_000
	honorRunPointCap        = 250
	// honorStealsScored is how many steals of one victim in one honor
	// day score at all; each after the first scores half the one before.
	honorStealsScored = 2
	// honorKillPoints is what a job kill scores before its per-victim
	// decay (honorKillsScored kills score: full, half, then nothing).
	// INFERENCE (#3530 left the numbers to the build): a kill is worth
	// a fifth of a run's cap, so kills season a day a sale built.
	honorKillPoints = 20
	// honorKillsScored is how many kills of one victim in one honor
	// day score at all.
	honorKillsScored = 2
	// honorHunterDamagePerPoint turns escort damage on a marked thief
	// into points when its caravan arrives, one point per this much
	// applied damage, at most a run's cap per hunter per caravan.
	// INFERENCE: a robbery fight at the cap moves tens of thousands of
	// HP, so a fought-off robbery pays like a small run.
	honorHunterDamagePerPoint = 1000
	// honorAmbushChancePercent is a run's chance of the NPC bandit
	// ambush (#3530's "a small chance"), rolled when the run opens.
	// INFERENCE: the issue gives no number; a tenth of runs keeps the
	// ambush a spice beside the native star ambush, not a tax.
	honorAmbushChancePercent = 10
	// honorAmbushBandits is the honor pack's size, a small fight
	// beside the native star pack, which already scales with cargo.
	honorAmbushBandits = 2
)

/*
================
JobHonorSink

Where scored points go: platform/jobhonor's Service. It applies the
account's daily cap and returns the points it kept. Memory only: it runs
after a trade commits, outside the store door.
================
*/
type JobHonorSink interface {
	AwardJobHonor(account string, characterID int64, job int, points int, at time.Time) int
	// HeldTier is the tier the newest snapshot gave a character for a
	// job; the tier's honor buff reads it (jobHonorTierRank below).
	HeldTier(characterID int64, job int) int
}

/*
================
jobHonorTierBuffRank

The Academy evaluation rank a job honor tier grants for the day
(honor_buffs.go: 1 King, 2 Gold, 3 Silver; a job tier has no Bronze).
================
*/
func jobHonorTierBuffRank(tier int) uint8 {
	switch tier {
	case jobhonor.TierKing:
		return 1
	case jobhonor.TierGold:
		return 2
	case jobhonor.TierSilver:
		return 3
	}
	return 0
}

/*
================
strongerHonorRank

The stronger of two Academy evaluation ranks: nonzero beats none, and
the lower number is the stronger rank.
================
*/
func strongerHonorRank(a, b uint8) uint8 {
	if a == 0 {
		return b
	}
	if b == 0 || a < b {
		return a
	}
	return b
}

/*
================
jobHonorTierRank

The evaluation rank a character's job honor tier grants: the tier it
holds for the job it is dressed as, so another job's suit - or none -
carries no job buff. Port-only (#3530): a nil sink grants nothing, and
off (the native default) the fold in SyncTrainingCampHonorBuffs never
sees a rank from here.
================
*/
func (rt *Runtime) jobHonorTierRank(c *enterworld.Character) uint8 {
	if rt == nil || rt.JobHonor == nil || c == nil {
		return 0
	}
	job := enterworld.DressedJob(c)
	if job == 0 {
		return 0
	}
	return jobHonorTierBuffRank(rt.JobHonor.HeldTier(c.ID, int(job)))
}

/*
================
CampHonorRank

The Academy evaluation rank a character holds as a camp master (0 when
it masters no camp): the mentor lane's own input to
SyncTrainingCampHonorBuffs, read here so the job honor convergence can
pass the same want for a master.
================
*/
func (rt *Runtime) CampHonorRank(division string, charID int64) uint8 {
	if rt == nil || rt.deps == nil || charID <= 0 {
		return 0
	}
	// The action Dependencies do not name the camp store; deps that
	// carry it (enterworld.Deps) answer through this facet, the same
	// optional seam findCharacterByID uses for CharacterLookup.
	source, ok := rt.deps.(interface {
		TrainingCampAuthority() enterworld.TrainingCampStore
	})
	if !ok {
		return 0
	}
	authority := source.TrainingCampAuthority()
	if authority == nil {
		return 0
	}
	campID, joined := authority.CampOfCharacter(division, charID)
	if !joined {
		return 0
	}
	camp, _, ok := authority.Camp(division, campID)
	if !ok || camp.MasterCharID != charID {
		return 0
	}
	return camp.EvaluationRank
}

/*
================
JobHonorFromEnv

Reads EnvJobHonor. Off is the native default.
================
*/
func JobHonorFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvJobHonor))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
honorRuns

Each character's current run, by character id, and the day's steal
counts. Its zero value is ready; the composition root never touches it.
================
*/
type honorRuns struct {
	mu     sync.Mutex
	runs   map[int64]*honorRun
	steals map[honorSteal]int
	// marks is a thief's last attack on a caravan (by thief character
	// id); escort is the hunter damage held against a caravan's
	// arrival; kills counts the day's scored kills per victim.
	marks  map[int64]honorCaravanMark
	escort map[honorEscort]honorEscortDue
	kills  map[honorKill]int
}

// honorRun is one run: the points it scored, and for a thief's haul the
// victim and the halvings its steal decay applies (honorStealsScored or
// more scores nothing). sold marks a haul that has reached a sale, so a
// later pickup opens a new steal even when the sale scored nothing.
// ambush is the run's rolled bandit ambush (#3530) still waiting for
// the caravan's road: the caravan fire takes it, once (caravan.go's
// fireHonorAmbush), and a run that ends first never meets it.
type honorRun struct {
	validTheft      bool
	cargoOwner      string // original alias on a stolen stack, independent of the payer
	profitRemainder int64
	salePoints      int
	paid            bool
	opponent        string
	damage          int64
	sold            bool
	scored          int
	victim          string
	decay           int
	ambush          bool
}

// honorSteal keys the per-victim decay: the thief's account, the
// victim's account (goodsVictim), the honor day.
type honorSteal struct {
	account string
	victim  string
	day     int64
}

// honorCaravanMark is one thief's last attack on one caravan: the
// trader whose arrival will pay the escort damage, and when (strike
// clock, ms). The rob window (caravanRobWindowMs) bounds it, as it
// bounds the five-star bounty mark.
type honorCaravanMark struct {
	trader int64
	at     int64
}

// honorEscort keys escort damage held against one caravan's arrival.
type honorEscort struct {
	trader int64
	hunter int64
}

// honorEscortDue is the damage one hunter dealt a marked thief, and
// the account the arrival pays it to.
type honorEscortDue struct {
	opponent  string
	contested int64
	account   string
	damage    int64
}

// honorKill keys the kill decay: the killer's account, the victim's
// account, the honor day.
type honorKill struct {
	account string
	victim  string
	day     int64
}

/*
================
tradeHonorPoints

The points one sale's profit scores for the suited job, before any cap.
Only a trader's or a thief's profitable sale scores.
================
*/
func tradeHonorPoints(job uint8, profit int64) int {
	if profit <= 0 {
		return 0
	}
	switch job {
	case domain.JobTrader:
		return int(min(profit/honorTraderGoldPerPoint, honorRunPointCap))
	case domain.JobThief:
		return int(min(profit/honorThiefGoldPerPoint, honorRunPointCap))
	}
	return 0
}

/*
================
openHonorRun

A load of goods opens a new run for the character.
================
*/
func (rt *Runtime) openHonorRun(c *enterworld.Character) {
	if rt == nil || rt.JobHonor == nil || c == nil {
		return
	}
	ambush := rt.rollHonorAmbush()
	rt.jobHonorRuns.mu.Lock()
	defer rt.jobHonorRuns.mu.Unlock()
	if rt.jobHonorRuns.runs == nil {
		rt.jobHonorRuns.runs = map[int64]*honorRun{}
	}
	rt.jobHonorRuns.runs[c.ID] = &honorRun{ambush: ambush}
}

/*
================
honorRoll

The ambush roll's domain: its own, never the caravan's - the native
bandit draws fall exactly where they fall natively, flag or no flag.
The composition root injects a deterministic one in tests; the zero
value is the secure roll.
================
*/
func (rt *Runtime) honorRoll() combat.Roll32767 {
	if rt.JobHonorRoll != nil {
		return rt.JobHonorRoll
	}
	return combat.SecureRoll32767
}

/*
================
rollHonorAmbush

This run's ambush draw: one roll in honorAmbushChancePercent of
opening a run. A failed draw means no ambush.
================
*/
func (rt *Runtime) rollHonorAmbush() bool {
	value, err := rt.honorRoll()()
	return err == nil && value%100 < honorAmbushChancePercent
}

/*
================
takeHonorAmbush

Takes the run's pending ambush, once: the caravan fire calls it on
the road, and a run whose cargo sold (or emptied) first never meets
its bandits - the mark dies with the entry the next load replaces.
================
*/
func (rt *Runtime) takeHonorAmbush(c *enterworld.Character) bool {
	if rt == nil || rt.JobHonor == nil || c == nil {
		return false
	}
	rt.jobHonorRuns.mu.Lock()
	defer rt.jobHonorRuns.mu.Unlock()
	run := rt.jobHonorRuns.runs[c.ID]
	if run == nil || !run.ambush {
		return false
	}
	run.ambush = false
	return true
}

/*
================
goodsVictim

The decay key of goods owned by alias: the account of the division's
character carrying that job alias. An alias no character carries any
more (deleted, or renamed since the goods were bought) keys by itself,
so it still decays. The walk reads live character records, so it runs
inside the division's read door (the roster contract), and is called
after the pickup's update door has closed.

A hired AI Trader's goods are its hirer's, who paid for them
(caravanai.HireOffer): they key by the hirer's account, so neither the
hirer's own Thief nor a Thief the hirer hired scores robbing them. The
bag's drop time (droppedAt) picks the hire that ran when it fell, so a
dismissal before the pickup does not free the goods.
================
*/
func (rt *Runtime) goodsVictim(division, alias string, droppedAt time.Time) string {
	if alias == "" {
		return ""
	}
	victim := "alias:" + strings.ToLower(alias)
	agent := ""
	rt.deps.Read(division, func() {
		for _, other := range rt.deps.CharactersForDivision(division) {
			if other == nil || !strings.EqualFold(other.Job.Alias, alias) {
				continue
			}
			if other.RuntimeOnly {
				agent = other.Name
			} else if other.AccountID != "" {
				victim = honorAccountVictim(other.AccountID)
			}
			return
		}
	})
	if payer := rt.agentCargoVictim(division, agent, droppedAt); payer != "" {
		return payer
	}
	return victim
}

/*
================
agentCargoVictim

The verified trader identity or account that paid for its goods
dropped at droppedAt (a zero time: the current hirer), "" for no agent,
unknown payer or AI caravans off. The hire lookup takes the caravan runtime's
own lock, so it runs outside the division's read door.
================
*/
func (rt *Runtime) agentCargoVictim(division, agent string, droppedAt time.Time) string {
	if agent == "" || rt.AgentHirer == nil {
		return ""
	}
	droppedAtMs := int64(0)
	if !droppedAt.IsZero() {
		droppedAtMs = droppedAt.UnixMilli()
	}
	hirer, trader := rt.AgentHirer(division, agent, droppedAtMs)
	if !trader {
		return ""
	}
	if hirer == "" {
		return honorAgentPrefix + strings.ToLower(agent)
	}
	account := ""
	rt.deps.Read(division, func() {
		if c := rt.findCharacter(division, hirer); c != nil && !c.RuntimeOnly && c.AccountID != "" {
			account = honorAccountVictim(c.AccountID)
		}
	})
	return account
}

/*
================
honorAccountVictim

The decay key of an account's goods.
================
*/
func honorAccountVictim(account string) string {
	return "account:" + account
}

/*
================
openCargoRun

A thief's haul of victim's goods (goodsVictim's key), lost to the
account lostTo (grounditem.Item.LostTo; "" when no player's kill
dropped them), shed by the caravan of the character shedBy
(grounditem.Item.ShedBy; "" for goods no caravan shed). More of the
same victim's goods into a run that has not sold yet are the same steal;
otherwise a new run opens and the steal counts toward the victim's decay
for the day. Only a real loss scores and counts: goods the thief's own
account did not kill for open a run that scores nothing. Goods the
thief's own caravan shed (its transport died, or it rode out) go back
into the haul they left: they neither spoil it nor open a scoring run.
================
*/
func (rt *Runtime) openCargoRun(c *enterworld.Character, victim, lostTo, shedBy, owner string, at time.Time) {
	if rt == nil || rt.JobHonor == nil || c == nil {
		return
	}
	ambush := rt.rollHonorAmbush()
	rt.jobHonorRuns.mu.Lock()
	defer rt.jobHonorRuns.mu.Unlock()
	runs := &rt.jobHonorRuns
	// A steal scores only on a real loss (owner, 2026-11-16): goods the
	// thief's own account took by killing their trader or its transport
	// (grounditem.Item.LostTo). Goods dropped any other way - a monster's
	// kill, a logout, another player's kill - cost the thief nothing to
	// take, so a player's own trader alt could feed them. One such pickup
	// spoils the whole unsold haul: a sale cannot be split by stack, so
	// mixing free goods into a real haul would otherwise score them.
	// The thief's own shed haul (BR-261210-1810-AFA9: a thief whose
	// transport fell to bandits on the way to the den picked its stolen
	// goods back up and the sale scored nothing) is the haul it already
	// holds, never a new loss: a kill stamped on it by another character
	// of the thief's own account must not open a scoring run.
	ownShed := shedBy != "" && strings.EqualFold(shedBy, c.Name)
	// An AI Thief's own kill is keyed by its agent identity (honorAccount),
	// so a hired Thief's haul can score for its hirer (jobhonor_hire.go).
	realLoss := lostTo != "" && lostTo == honorAccount(c) && !ownShed
	// Only the registered trader's own shed cargo qualifies for the AI bonus.
	// A second thief cannot recycle its label by dropping it again.
	if agent, ok := strings.CutPrefix(victim, honorAgentPrefix); ok && !strings.EqualFold(shedBy, agent) {
		realLoss = false
	}
	run := runs.runs[c.ID]
	if run != nil && !run.sold && run.victim == victim {
		if !realLoss && !ownShed {
			run.validTheft = false
			run.decay = honorStealsScored
		}
		return
	}
	if runs.runs == nil {
		runs.runs = map[int64]*honorRun{}
	}
	// Goods of the thief's own account are no steal: with several
	// characters online at once, one account could run a trader and a
	// thief together. The run scores nothing and counts toward nothing.
	if victim == honorAccountVictim(c.AccountID) || !realLoss {
		runs.runs[c.ID] = &honorRun{victim: victim, decay: honorStealsScored, ambush: ambush}
		return
	}
	decay := runs.takeSteal(honorAccount(c), victim, at)
	runs.runs[c.ID] = &honorRun{victim: victim, cargoOwner: owner, validTheft: true, decay: decay, ambush: ambush}
}

/*
================
tradeSaleReceipt

Scores one committed trade sale: its points are cut to what the run has
left, then to what the account's day has left (the sink). The run is
charged only what the sink kept. A sale on the hour's hot route counts
its profit at hotRouteHonorPercent before the same caps (hotroute.go).
Take the reason from the scored run under its lock. Pay the wallet
outside that lock and report only what the ledger actually credited.
================
*/
func (rt *Runtime) tradeSaleReceipt(c *enterworld.Character, job uint8, profit int64, hot bool, owner string, at time.Time) (receipt saleReceipt) {
	if rt == nil || rt.JobHonor == nil || c == nil || c.ID <= 0 || c.AccountID == "" || c.RuntimeOnly {
		return receipt
	}
	if hot {
		profit = profit * hotRouteHonorPercent / 100
	}
	points := tradeHonorPoints(job, profit)
	if points == 0 && (job != domain.JobThief || profit <= 0) {
		return receipt
	}
	role := "trader"
	if job == domain.JobThief {
		role = "thief"
	}
	var rival string
	defer func() {
		if rival != "" {
			receipt.wallet = rt.payParticipation(c.ID, c.AccountID, rival, honor.SourceCaravan, role, 2, at)
		}
	}()
	rt.jobHonorRuns.mu.Lock()
	defer rt.jobHonorRuns.mu.Unlock()
	if rt.jobHonorRuns.runs == nil {
		rt.jobHonorRuns.runs = map[int64]*honorRun{}
	}
	run := rt.jobHonorRuns.runs[c.ID]
	if run == nil {
		run = &honorRun{}
		rt.jobHonorRuns.runs[c.ID] = run
	}
	if job == domain.JobThief && run.validTheft && !strings.EqualFold(run.cargoOwner, owner) {
		receipt.reason = "This cargo is from a different haul."
		return receipt
	}
	if job == domain.JobThief && strings.HasPrefix(run.victim, honorAgentPrefix) {
		role = "thief-ai"
	}
	// Count fractions across small stack sales without changing Job Honor rounding.
	progress := points
	if job == domain.JobThief {
		run.profitRemainder += profit % honorThiefGoldPerPoint
		progress += int(run.profitRemainder / honorThiefGoldPerPoint)
		run.profitRemainder %= honorThiefGoldPerPoint
	}
	// Score participation before the independent Job Honor rank limits
	// and repeated-victim decay. Split stacks still form a single run.
	run.salePoints = min(contestedSalePoints, run.salePoints+progress)
	receipt.reason = contestRequirement(run, job)
	if rt.ObserveHonor != nil && !run.paid && run.salePoints < contestedSalePoints {
		rt.ObserveHonor(role, "below-sale", 1)
	}
	if !run.paid && run.salePoints >= contestedSalePoints {
		if job == domain.JobThief {
			rival = run.theftRival()
		} else if job == domain.JobTrader && run.damage >= contestedDamage {
			rival = run.opponent
		}
		run.paid = rival != ""
		if rt.ObserveHonor != nil && !run.paid {
			rt.ObserveHonor(role, "uncontested-or-unverified", 1)
		}
	}
	if job == domain.JobThief {
		run.sold = true
		// A thief's sale with no steal behind it (goods the thief never
		// hauled this run) scores nothing; a decayed steal halves.
		if run.victim == "" || run.decay >= honorStealsScored {
			return receipt
		}
		points >>= run.decay
	}
	points = min(points, honorRunPointCap-run.scored)
	if points <= 0 {
		return receipt
	}
	kept := rt.JobHonor.AwardJobHonor(c.AccountID, c.ID, int(job), points, at)
	run.scored += kept
	receipt.rank = kept
	return receipt
}

/*
================
honorAppliedDamage

The HP a committed player strike actually removed.
================
*/
func honorAppliedDamage(struck playerStruck) int64 {
	var total int64
	for i, impact := range struck.impacts {
		total += int64(min(struck.before[i], impact.Damage))
	}
	return total
}

/*
================
honorOneAccount

Whether both characters are one account's. An account never scores off
itself; an actor of the server's own has no account and is nobody's.
================
*/
func honorOneAccount(a, b *enterworld.Character) bool {
	return a.AccountID != "" && a.AccountID == b.AccountID
}

/*
================
noteHonorCaravanAttack

A dressed thief's landed hit on a caravan - its trader, or its trade
transport - marks the thief for the escort escrow: hunters damaging
the marked thief are held against that caravan's arrival. Any caravan
marks (the five-star bounty keeps its own, narrower mark). Called
once the hit is in, so refused or whiffed casts never mark. An attack
on a caravan of the thief's own account is no robbery and marks nothing.
================
*/
func (rt *Runtime) noteHonorCaravanAttack(attacker, owner *enterworld.Character, now int64) {
	if rt == nil || rt.JobHonor == nil || attacker == nil || owner == nil || attacker.ID == owner.ID ||
		honorOneAccount(attacker, owner) {
		return
	}
	if enterworld.DressedJob(attacker) != domain.JobThief ||
		enterworld.DressedJob(owner) != domain.JobTrader {
		return
	}
	rt.jobHonorRuns.mu.Lock()
	defer rt.jobHonorRuns.mu.Unlock()
	if rt.jobHonorRuns.marks == nil {
		rt.jobHonorRuns.marks = map[int64]honorCaravanMark{}
	}
	rt.jobHonorRuns.marks[attacker.ID] = honorCaravanMark{trader: owner.ID, at: now}
}

/*
================
noteHonorEscortDamage

A dressed hunter's landed damage on a thief marked for attacking a
caravan accrues against that caravan's arrival. Standing near a
caravan scores nothing: only damage on the marked thief counts, and
only inside the rob window. A thief of the hunter's own account never
counts.
================
*/
func (rt *Runtime) noteHonorEscortDamage(attacker, victim *enterworld.Character, damage int64, now int64) {
	if rt == nil || rt.JobHonor == nil || attacker == nil || victim == nil || damage <= 0 ||
		honorOneAccount(attacker, victim) {
		return
	}
	if enterworld.DressedJob(attacker) != domain.JobHunter ||
		enterworld.DressedJob(victim) != domain.JobThief {
		return
	}
	rt.jobHonorRuns.mu.Lock()
	defer rt.jobHonorRuns.mu.Unlock()
	mark, ok := rt.jobHonorRuns.marks[victim.ID]
	if !ok {
		return
	}
	if now < mark.at || now-mark.at > caravanRobWindowMs {
		delete(rt.jobHonorRuns.marks, victim.ID)
		return
	}
	if rt.jobHonorRuns.escort == nil {
		rt.jobHonorRuns.escort = map[honorEscort]honorEscortDue{}
	}
	key := honorEscort{trader: mark.trader, hunter: attacker.ID}
	due := rt.jobHonorRuns.escort[key]
	due.account = attacker.AccountID
	due.damage += damage
	if due.opponent != victim.AccountID && due.contested < contestedDamage {
		due.opponent = victim.AccountID
		due.contested = 0
	}
	if due.opponent == victim.AccountID {
		due.contested += damage
	}
	rt.jobHonorRuns.escort[key] = due
}

/*
================
payHonorEscorts

A trader's trade-goods sale is its caravan's arrival: the escort
damage held against it pays out, a point per
honorHunterDamagePerPoint applied damage, at most a run's cap per
hunter. Paid once: the escrow clears whether or not the sale scored
the trader anything itself. An arrival on the hour's hot route pays
the escrow at hotRouteHonorPercent, still under the run cap. Guarding a
caravan of the hunter's own account pays nothing.
================
*/
func (rt *Runtime) payHonorEscorts(division string, trader *enterworld.Character, hot bool, at time.Time) {
	if rt == nil || rt.JobHonor == nil || trader == nil {
		return
	}
	var bonuses []participationBonus
	defer func() {
		for _, b := range bonuses {
			rt.payParticipation(b.id, b.account, b.opponent, honor.SourceCaravan, "hunter", b.points, at)
		}
	}()
	rt.jobHonorRuns.mu.Lock()
	defer rt.jobHonorRuns.mu.Unlock()
	for key, due := range rt.jobHonorRuns.escort {
		if key.trader != trader.ID {
			continue
		}
		delete(rt.jobHonorRuns.escort, key)
		points := int(min(due.damage/honorHunterDamagePerPoint, honorRunPointCap))
		if hot {
			points = min(points*hotRouteHonorPercent/100, honorRunPointCap)
		}
		if points > 0 && due.account != "" && due.account != trader.AccountID {
			kept := rt.JobHonor.AwardJobHonor(due.account, key.hunter, int(domain.JobHunter), points, at)
			rt.oweJobStones(jobStoneDue{division: division, account: due.account, character: key.hunter, job: domain.JobHunter, points: kept})
			if rt.ObserveHonor != nil && due.contested < contestedDamage {
				rt.ObserveHonor("hunter", "below-damage", 1)
			}
			if due.contested >= contestedDamage && due.opponent != trader.AccountID {
				bonuses = append(bonuses, participationBonus{key.hunter, due.account, due.opponent, 2})
			}
		}
	}
}

/*
================
onlyJobWarGoods

Whether every row of a loaded cargo is a marked Job War good (D7: the
event's goods are never honor's stake). A cargo holding anything else
stakes the kill as natively.
================
*/
func onlyJobWarGoods(rows []domain.InventoryRow) bool {
	for _, row := range rows {
		if !jobWarMarked(row.TradeOwner) {
			return false
		}
	}
	return len(rows) > 0
}

/*
================
honorKillStake

Whether a job-kill victim had anything at stake: trade goods loaded
on its transport or carried, or honor points kept today. A failed
points read counts as no points; the goods still stake.
================
*/
func (rt *Runtime) honorKillStake(victim *enterworld.Character, at time.Time) bool {
	if victim == nil {
		return false
	}
	// Port-only (D7, jobwar_goods.go): marked event goods are no stake.
	if rt.loadedTransport(victim.ActiveCOS) && !onlyJobWarGoods(victim.ActiveCOS.Container.Rows) {
		return true
	}
	for _, row := range victim.MissionInventory {
		if inventory.IsTradeGoods(row.TypeFlags) && !jobWarMarked(row.TradeOwner) {
			return true
		}
	}
	points, ok := rt.JobHonor.(interface {
		CharacterPoints(characterID int64, from, to time.Time) (map[int]int64, error)
	})
	if !ok {
		return false
	}
	day := jobhonor.DayStart(at)
	today, err := points.CharacterPoints(victim.ID, day, day.AddDate(0, 0, 1))
	if err != nil {
		return false
	}
	for _, kept := range today {
		if kept > 0 {
			return true
		}
	}
	return false
}

/*
================
scoreHonorKill

A job kill scores honorKillPoints for the killer's job, cut by the
per-victim decay (full, half, then nothing more that day) and by the
account cap in the sink. The victim must have had goods or points at
stake (honorKillStake), both killers must be dressed (checked by the
caller classification and here), and an account never scores off
itself. Returns what the sink kept.
================
*/
func (rt *Runtime) scoreHonorKill(killer, victim *enterworld.Character, stake bool, at time.Time) int {
	if rt == nil || rt.JobHonor == nil || killer == nil || victim == nil || !stake {
		return 0
	}
	killerJob := enterworld.DressedJob(killer)
	if killerJob == 0 || enterworld.DressedJob(victim) == 0 {
		return 0
	}
	if killer.AccountID == "" || killer.AccountID == victim.AccountID {
		return 0
	}
	day := jobhonor.DayStart(at).Unix()
	rt.jobHonorRuns.mu.Lock()
	defer rt.jobHonorRuns.mu.Unlock()
	if rt.jobHonorRuns.kills == nil {
		rt.jobHonorRuns.kills = map[honorKill]int{}
	}
	for key := range rt.jobHonorRuns.kills {
		if key.day != day {
			delete(rt.jobHonorRuns.kills, key)
		}
	}
	key := honorKill{account: killer.AccountID, victim: honorAccountVictim(victim.AccountID), day: day}
	decay := rt.jobHonorRuns.kills[key]
	rt.jobHonorRuns.kills[key]++
	if decay >= honorKillsScored {
		return 0
	}
	return rt.JobHonor.AwardJobHonor(killer.AccountID, killer.ID, int(killerJob), honorKillPoints>>decay, at)
}

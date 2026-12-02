/*
===========================================================================

rewards.go - reward settlement: the payout rows a run owes

Settle turns a ledger's acquired items into payout rows, one per item
(JOB_WAR.md "Rewards"): the hunter base and bonus once, each credited
kill with its own sequence, and the thieves' sale rows (thiefsales.go).
The rows pay nothing here: the payment layer applies
them, keyed on (RunID, CharID, Kind, Seq), which is unique within a run
so a retried payment is idempotent. An interrupted run settles the same
way: only what was acquired is there to pay.

Port-only, not native.

===========================================================================
*/
package jobwar

// firstSeq is the sequence of a once-per-run row (base, bonus).
const firstSeq = 1

/*
================
PayoutKind

Which acquired item a payout row pays.
================
*/
type PayoutKind string

const (
	PayoutHunterBase  PayoutKind = "hunter-base"
	PayoutHunterBonus PayoutKind = "hunter-bonus"
	PayoutHunterKill  PayoutKind = "hunter-kill"
	PayoutThiefKill   PayoutKind = "thief-kill"
	PayoutThiefSale   PayoutKind = "thief-sale"
)

/*
================
Payout

One row owed: Reward for item Seq of Kind to CharID. RunID, CharID, Kind
and Seq identify the row within the run.
================
*/
type Payout struct {
	RunID   string
	CharID  int64
	Account string
	Role    Role
	Kind    PayoutKind
	Seq     int
	Reward  Reward
}

/*
================
Settle

The payout rows of every engaged character, ordered by character then
kind then sequence. Hunters earn base and bonus once and a row per kill;
thieves a row per kill, then their sale rows follow (ThiefSettlement:
the first call settles the sales, every call returns the same rows). A
character that changed suit keeps what it acquired before. An all-zero
Reward makes no row.
================
*/
func Settle(l *Ledger, rw Rewards) []Payout {
	runID := l.RunID()
	var out []Payout
	for _, e := range l.Earners() {
		row := func(kind PayoutKind, seq int, r Reward) {
			if r == (Reward{}) {
				return
			}
			out = append(out, Payout{
				RunID: runID, CharID: e.CharID, Account: e.Account, Role: e.Role,
				Kind: kind, Seq: seq, Reward: r,
			})
		}
		killKind, killReward := PayoutThiefKill, rw.ThiefKill
		if e.Role == RoleHunter {
			killKind, killReward = PayoutHunterKill, rw.HunterKill
			if e.HunterBase {
				row(PayoutHunterBase, firstSeq, rw.HunterBase)
			}
			if e.HunterBonus {
				row(PayoutHunterBonus, firstSeq, rw.HunterBonus)
			}
		}
		for n := 1; n <= e.Kills; n++ {
			row(killKind, n, killReward)
		}
	}
	return append(out, l.ThiefSettlement(rw.ThiefSale)...)
}

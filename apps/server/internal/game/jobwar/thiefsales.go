/*
===========================================================================

thiefsales.go - the thieves' sale rewards: party shares, micro-stars, rows

Port-only, not native (owner, 2026-12-01). A thief earns by reselling the
run's goods at Thief Town. Each committed sale is worth stars measured by
the native reference (the action layer: the goods' value over the full
101-slot reference transport's, 5 stars full), as micro-stars, so the
measure depends only on what was sold: splitting the goods over sales or
transports adds nothing. The sale is shared, whole, with every thief of
the seller's party who has stood in that party for PartyMinutes and is
engaged in the run as a thief (one rewarded character per account holds:
only an account's participant ever shares).

Each character accumulates micro-stars; its reward is the accumulated
total times the per-star gold and honor, rounded down once, capped per
run. Rows pay it: the run's end issues one row per thief for what it has
earned, a sale after the end issues a row for what that sale added
(the capped total minus what earlier rows credited), so nothing paid is
ever recalculated or revoked, and a row once issued is reissued as is
(the store ignores a duplicate key).

Durability: a sale is written through to the store as a ThiefSale record
(the controller), and a restored ledger replays the records past its
SaleSeq (ReplayThiefSales) and takes back the rows the store holds
(KeepThiefRows), so a crash between a sale and the next flush loses
neither the sale nor a row.

===========================================================================
*/
package jobwar

import "sort"

// MicroStarsPerStar is the fixed-point unit of a sale's stars.
const MicroStarsPerStar = 1_000_000

// maxMicroStars bounds the micro-stars a reward is computed on, so the
// per-star products cannot overflow (1000 stars: far past any run).
const maxMicroStars = 1000 * MicroStarsPerStar

/*
================
ThiefRow

One thief-sale payout row issued to a character: its sequence in the run
and what it credits.
================
*/
type ThiefRow struct {
	Seq   int   `json:"seq"`
	Honor int64 `json:"honor"`
	Gold  int64 `json:"gold"`
}

/*
================
ThiefSale

One committed sale as the store keeps it: its sequence in the run, the
seller, its micro-stars and the characters it was shared with (the
seller first), frozen at the sale.
================
*/
type ThiefSale struct {
	Seq     int     `json:"seq"`
	Seller  int64   `json:"seller"`
	Micro   int64   `json:"micro"`
	Members []int64 `json:"members"`
	AtMs    int64   `json:"atMs"`
}

/*
================
partySeat

An online character's party and since when it stands in it.
================
*/
type partySeat struct {
	key     uint64
	sinceMs int64
}

/*
================
seatLocked

Times each sampled character's party: a character keeps its seat while
the samples see it in the same party; a new party, no party or a missing
sample (offline) starts over. Under mu.
================
*/
func (l *Ledger) seatLocked(nowMs int64, samples []Sample) {
	seats := make(map[int64]partySeat, len(samples))
	for _, s := range samples {
		if s.Party == 0 {
			continue
		}
		if old, ok := l.seats[s.CharID]; ok && old.key == s.Party {
			seats[s.CharID] = old
			continue
		}
		seats[s.CharID] = partySeat{key: s.Party, sinceMs: nowMs}
	}
	l.seats = seats
}

//============================================================================

/*
================
SellMarked

A committed Thief Town sale of the run's goods by seller, worth micro
micro-stars. It counts while the run walks and until SaleWindowMinutes
after its arrival, and only when the seller earns in the run as a
thief. The sale is shared with the seller's qualifying party
(partyLocked) and applied; after the run's end it also issues the rows
it adds (rw). Returns the sale to write through, those rows, and false
when the sale earns nothing.
================
*/
func (l *Ledger) SellMarked(seller Sample, micro int64, rw ThiefSaleReward, nowMs int64) (ThiefSale, []Payout, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if micro <= 0 || l.st.Arrived && nowMs > l.st.ArrivedMs+int64(l.cfg.SaleWindowMinutes)*msPerMinute {
		return ThiefSale{}, nil, false
	}
	if p := l.earningLocked(seller); p == nil || p.Role != RoleThief {
		return ThiefSale{}, nil, false
	}
	sale := ThiefSale{Seq: l.st.SaleSeq + 1, Seller: seller.CharID, Micro: micro,
		Members: l.partyLocked(seller.CharID, nowMs), AtMs: nowMs}
	l.applySaleLocked(sale)
	var rows []Payout
	if l.st.ThiefSettled {
		rows = l.issueLocked(sale.Members, rw)
	}
	return sale, rows, true
}

/*
================
partyLocked

The characters a sale by seller is shared with: the seller first, then
every other thief seated in the seller's party for at least
PartyMinutes and engaged in the run as a thief still earning, in
character order. Under mu.
================
*/
func (l *Ledger) partyLocked(seller int64, nowMs int64) []int64 {
	members := []int64{seller}
	seat, ok := l.seats[seller]
	if !ok {
		return members
	}
	minMs := int64(l.cfg.PartyMinutes) * msPerMinute
	var others []int64
	for char, s := range l.seats {
		if char == seller || s.key != seat.key || nowMs-s.sinceMs < minMs {
			continue
		}
		if p := l.st.Participants[char]; p == nil || p.Stopped || p.Role != RoleThief {
			continue
		}
		others = append(others, char)
	}
	sort.Slice(others, func(i, j int) bool { return others[i] < others[j] })
	return append(members, others...)
}

/*
================
applySaleLocked

Credits a sale's micro-stars to each of its members, once: a sale at or
below SaleSeq was already applied. Under mu.
================
*/
func (l *Ledger) applySaleLocked(sale ThiefSale) {
	if sale.Seq <= l.st.SaleSeq {
		return
	}
	for _, char := range sale.Members {
		l.st.ThiefMicro[char] += sale.Micro
	}
	l.st.SaleSeq = sale.Seq
}

/*
================
ReplayThiefSales

Applies the store's sale records past SaleSeq, in sequence order: the
sales a crash took from the ledger before its next flush. A restored
ledger calls it before KeepThiefRows.
================
*/
func (l *Ledger) ReplayThiefSales(sales []ThiefSale) {
	sorted := append([]ThiefSale(nil), sales...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].Seq < sorted[j].Seq })
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, sale := range sorted {
		l.applySaleLocked(sale)
	}
}

//============================================================================

/*
================
ThiefSettlement

The run's end: every thief with micro-stars is issued a row for what it
earned (once: the first call settles), then every row issued in the run
is returned, settlement and later sales alike, so a retried settlement
writes the same rows again.
================
*/
func (l *Ledger) ThiefSettlement(rw ThiefSaleReward) []Payout {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.st.ThiefSettled {
		l.issueLocked(l.thievesLocked(), rw)
		l.st.ThiefSettled = true
	}
	var out []Payout
	for _, char := range l.thievesWithRowsLocked() {
		for _, row := range l.st.ThiefRows[char] {
			out = append(out, l.payoutLocked(char, row))
		}
	}
	return out
}

/*
================
IssueThiefDeltas

A restored run that was already settled: marks it settled and issues
the rows its replayed sales still owe (a sale whose row a crash lost).
Returns only the new rows.
================
*/
func (l *Ledger) IssueThiefDeltas(rw ThiefSaleReward) []Payout {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.st.ThiefSettled = true
	return l.issueLocked(l.thievesLocked(), rw)
}

/*
================
KeepThiefRows

Takes back the thief-sale rows the store holds for this run: a row is
written through when issued but reaches the stored ledger only at the
next flush, so after a crash the restored ledger may lack it and would
issue its sequence again (a duplicate key: lost) or credit it twice.
================
*/
func (l *Ledger) KeepThiefRows(rows []Payout) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, p := range rows {
		if p.Kind != PayoutThiefSale || p.RunID != l.st.RunID {
			continue
		}
		held := l.st.ThiefRows[p.CharID]
		known := false
		for _, row := range held {
			if row.Seq == p.Seq {
				known = true
				break
			}
		}
		if known {
			continue
		}
		held = append(held, ThiefRow{Seq: p.Seq, Honor: p.Reward.Honor, Gold: p.Reward.Gold})
		sort.Slice(held, func(i, j int) bool { return held[i].Seq < held[j].Seq })
		l.st.ThiefRows[p.CharID] = held
	}
}

/*
================
issueLocked

Issues each character's row for what it is owed and was not credited:
its capped reward on the accumulated micro-stars (thiefDue) minus the
sum of its rows. Nothing is issued when nothing more is owed; a smaller
due never takes anything back. Under mu.
================
*/
func (l *Ledger) issueLocked(chars []int64, rw ThiefSaleReward) []Payout {
	var out []Payout
	for _, char := range chars {
		honor, gold := thiefDue(l.st.ThiefMicro[char], rw)
		rows := l.st.ThiefRows[char]
		seq := 0
		for _, row := range rows {
			honor -= row.Honor
			gold -= row.Gold
			seq = max(seq, row.Seq)
		}
		honor, gold = max(honor, 0), max(gold, 0)
		if honor == 0 && gold == 0 {
			continue
		}
		row := ThiefRow{Seq: seq + 1, Honor: honor, Gold: gold}
		l.st.ThiefRows[char] = append(rows, row)
		out = append(out, l.payoutLocked(char, row))
	}
	return out
}

/*
================
thiefDue

A character's whole reward for micro accumulated micro-stars: the
per-star gold and honor times the stars, rounded down once on the total
(never per sale), each capped (0: no cap).
================
*/
func thiefDue(micro int64, rw ThiefSaleReward) (honor, gold int64) {
	micro = min(max(micro, 0), maxMicroStars)
	honor = micro * rw.HonorPerStar / MicroStarsPerStar
	gold = micro * rw.GoldPerStar / MicroStarsPerStar
	if rw.HonorCap > 0 {
		honor = min(honor, rw.HonorCap)
	}
	if rw.GoldCap > 0 {
		gold = min(gold, rw.GoldCap)
	}
	return honor, gold
}

/*
================
payoutLocked

The payout row of a character's thief-sale row. Under mu.
================
*/
func (l *Ledger) payoutLocked(char int64, row ThiefRow) Payout {
	account := ""
	if p := l.st.Participants[char]; p != nil {
		account = p.Account
	}
	return Payout{
		RunID: l.st.RunID, CharID: char, Account: account, Role: RoleThief,
		Kind: PayoutThiefSale, Seq: row.Seq, Reward: Reward{Gold: row.Gold, Honor: row.Honor},
	}
}

/*
================
thievesLocked

The characters holding micro-stars, in character order. Under mu.
================
*/
func (l *Ledger) thievesLocked() []int64 {
	chars := make([]int64, 0, len(l.st.ThiefMicro))
	for char, micro := range l.st.ThiefMicro {
		if micro > 0 {
			chars = append(chars, char)
		}
	}
	sort.Slice(chars, func(i, j int) bool { return chars[i] < chars[j] })
	return chars
}

/*
================
thievesWithRowsLocked

The characters holding issued rows, in character order. Under mu.
================
*/
func (l *Ledger) thievesWithRowsLocked() []int64 {
	chars := make([]int64, 0, len(l.st.ThiefRows))
	for char := range l.st.ThiefRows {
		chars = append(chars, char)
	}
	sort.Slice(chars, func(i, j int) bool { return chars[i] < chars[j] })
	return chars
}

/*
================
ThiefMicroStars

The micro-stars a character has accumulated in the run.
================
*/
func (l *Ledger) ThiefMicroStars(char int64) int64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.st.ThiefMicro[char]
}

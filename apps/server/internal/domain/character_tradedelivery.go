/*
===========================================================================

character_tradedelivery.go - the trade run a Trade Festival mission follows

Port-only, custom (SRO_SERVER_MISSIONS, schema 97). The Server Mission
Engine's trade-delivery kind (game/servermission/tradefestival) counts a
trade run once its intercity sales add up to the required stars. A run
is the sales between two goods loads, as Job Honor reads it; its state
lives on the character, so a run survives a restart with the transport
and the cargo it follows. It holds only what the stars need: the goods
sold so far, one entry per good with its cumulative count, never a row
per stack. Nothing native reads it, and with the switch off nothing
writes it.

===========================================================================
*/
package domain

const (
	// TradeDeliveryMaxCount saturates one good's cumulative count. A
	// full ordinary transport holds 101 stacks of 40 (4,040), so the cap
	// is never reached by play; it keeps price x count far inside uint64
	// and the native cargo count inside uint32 for the star reads.
	TradeDeliveryMaxCount int64 = 1 << 24
	// TradeDeliveryMaxGoods bounds the distinct goods one run lists:
	// v1.150 authors 47 trade goods rows.
	TradeDeliveryMaxGoods = 64
)

/*
================
TradeDeliveryGoods

One good's sales in a run: its codename and the count sold so far.
================
*/
type TradeDeliveryGoods struct {
	Codename string `json:"codename"`
	Count    int64  `json:"count"`
}

/*
================
TradeDeliveryRun

The run: its identity on the character (Seq, one more per load), the
engine generation and transport model it was loaded under, whether it
already counted, and its eligible sales.
================
*/
type TradeDeliveryRun struct {
	Seq          uint32               `json:"seq"`
	TransportRef uint32               `json:"transportRef"`
	Generation   int64                `json:"generation"`
	Counted      bool                 `json:"counted,omitempty"`
	Goods        []TradeDeliveryGoods `json:"goods,omitempty"`
}

/*
================
TradeDeliveryRun.Add

Adds a sale of count goods to the run: one entry per good, its count
saturating at TradeDeliveryMaxCount. A new good past
TradeDeliveryMaxGoods entries is not listed (no shipped run reaches it).
================
*/
func (r *TradeDeliveryRun) Add(codename string, count int64) {
	if codename == "" || count <= 0 {
		return
	}
	count = min(count, TradeDeliveryMaxCount)
	for i := range r.Goods {
		if r.Goods[i].Codename == codename {
			r.Goods[i].Count = min(r.Goods[i].Count+count, TradeDeliveryMaxCount)
			return
		}
	}
	if len(r.Goods) >= TradeDeliveryMaxGoods {
		return
	}
	r.Goods = append(r.Goods, TradeDeliveryGoods{Codename: codename, Count: count})
}

/*
================
cloneTradeDeliveryRun

A detached copy: the goods list gets its own backing store.
================
*/
func cloneTradeDeliveryRun(source *TradeDeliveryRun) *TradeDeliveryRun {
	if source == nil {
		return nil
	}
	clone := *source
	clone.Goods = cloneSlice(source.Goods)
	return &clone
}

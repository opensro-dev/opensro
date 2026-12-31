/*
===========================================================================

wiring_caravanhire.go - port-only caravan hire dialog, lead push and Den sales

Port-only, not native (SRO_AI_CARAVANS). Exposes the specialty-shop and
Thief Den hire menu row (0x3FCF / 0x7FCF), pushes party lead state to online
hirers, and settles stolen cargo handed to the Bandit Den buyer.

===========================================================================
*/
package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
caravanHireLabel / caravanHireService

The specialty shops (Hunters and Traders) and the Thief Den's buyer
(Thieves) offer one hire row. It is the first row of the NPC's own menu
(action.OpCaravanHireNpc, sent at select), not a conversation row; the
client opens the hire window with 0x7FCF operation 0. caravanHireService
still answers a conversation row from an older client.
================
*/
const (
	caravanHireServicePrefix = "caravan-hire:"
	caravanThiefDenNPC       = "NPC_TD_THIEF_BUY"
)

func (game *gameplayPlane) caravanHireLabel(npcCodename string) string {
	if game.caravanAgents == nil || !game.caravanAgents.Enabled() {
		return ""
	}
	switch npcCodename {
	case "NPC_CH_SPECIAL", "NPC_WC_SPECIAL", "NPC_KT_SPECIAL":
		return "Hire Hunters and Traders"
	case caravanThiefDenNPC:
		return "Hire Thieves"
	}
	return ""
}

func (game *gameplayPlane) caravanHireService(character *enterworld.Character, codename string) ([]wire.Frame, bool) {
	if _, ok := strings.CutPrefix(codename, caravanHireServicePrefix); !ok || game.caravanAgents == nil {
		return nil, false
	}
	return []wire.Frame{game.caravanHireWindow(character, "")}, true
}

/*
================
caravanHireWindow / caravanHireRequest

The hire window (port-only 0x3FCF): every agent hired where the player
stands, available ones first, with the Trader goods choices. The request
(0x7FCF) refreshes it or hires one agent and answers with the window again.
================
*/
type caravanHireRowJSON struct {
	Name      string `json:"name"`
	Display   string `json:"display"`
	Role      string `json:"role"`
	Town      string `json:"town"`
	Available bool   `json:"available"`
	Status    string `json:"status"`
	Extend    bool   `json:"extend,omitempty"`
	SunFee    string `json:"sunFee,omitempty"`
	SunAction string `json:"sunAction,omitempty"`
}

type caravanHireStarsJSON struct {
	Stars    uint8  `json:"stars"`
	Goods    string `json:"goods"`
	Total    string `json:"total"`
	SunTotal string `json:"sunTotal,omitempty"`
}

type caravanHireJSON struct {
	Version int                    `json:"version"`
	Title   string                 `json:"title"`
	Fee     string                 `json:"fee"`
	Message string                 `json:"message"`
	Rows    []caravanHireRowJSON   `json:"rows"`
	Stars   []caravanHireStarsJSON `json:"stars"`
}

func (game *gameplayPlane) caravanHireWindow(character *enterworld.Character, message string) wire.Frame {
	var job uint8
	var name string
	game.deps.Read(game.divisionID, func() { job, name = enterworld.DressedJob(character), character.Name })
	out := caravanHireJSON{Version: 1, Title: "Caravan Hire", Fee: caravanai.GoldText(game.caravanAgents.HireFee()), Message: message, Rows: []caravanHireRowJSON{}, Stars: []caravanHireStarsJSON{}}
	p, ok := game.caravanPlayer(game.divisionID, name)
	place, inPlace := caravanai.TownID(""), false
	if ok {
		place, inPlace = game.caravanAgents.PlaceAt(p.At)
	}
	if !inPlace {
		if out.Message == "" {
			out.Message = "Caravan help is hired at a specialty shop or in the Thief Den."
		}
	} else {
		roster := game.caravanAgents.HireRoster(game.divisionID, name, job, place, time.Now().UnixMilli())
		if place == caravanai.TownThiefDen {
			out.Title = "Thieves for Hire"
		} else {
			out.Title = "Hunters and Traders for Hire - " + formatCaravanTownName(place)
			// Goods are priced like a player's own load: by a Trader of this
			// town, whose transport and goods its hire would carry.
			trader := ""
			for _, row := range roster {
				if row.Role == caravanai.RoleTrader && row.Town == place {
					trader = row.Name
					break
				}
			}
			sun := caravanai.SunRosterEnabled()
			for s := uint8(1); s <= caravanai.MaxHireStars; s++ {
				goods := game.caravanAgents.StarGoods(game.divisionID, trader, s)
				fee := game.caravanAgents.HireFee()
				var sunTotal string
				if sun {
					sunTotal = caravanai.GoldText(caravanai.SunHireMultiplier*fee + goods)
				}
				out.Stars = append(out.Stars, caravanHireStarsJSON{
					Stars: s, Goods: caravanai.GoldText(goods),
					Total: caravanai.GoldText(fee + goods), SunTotal: sunTotal,
				})
			}
		}
		for _, row := range roster {
			item := caravanHireRowJSON{
				Name: row.Name, Display: caravanai.DisplayName(row.Name), Role: row.Role.Title(),
				Town: formatCaravanTownName(row.Town), Available: row.Available, Status: row.Status, Extend: row.Extend,
			}
			if caravanai.HasSunGear(row.Name) {
				item.Display += " [Sun]"
				item.SunFee = caravanai.GoldText(game.caravanAgents.HireFeeFor(row.Name))
				// Old tabs know only the base price. Keep the premium
				// buttons disabled unless the client reads the Sun quote.
				if row.Available {
					item.SunAction = "hire"
				} else if row.Extend {
					item.SunAction = "extend"
				}
				item.Available, item.Extend = false, false
			}
			out.Rows = append(out.Rows, item)
		}
	}
	payload, _ := json.Marshal(out)
	return wire.Frame{Opcode: action.OpCaravanHire, Payload: payload}
}

func (game *gameplayPlane) caravanHireRequest(division string, character *enterworld.Character, payload []byte) []wire.Frame {
	if game.caravanAgents == nil || division != game.divisionID {
		return nil
	}
	if payload[0] == 0 {
		return []wire.Frame{game.caravanHireWindow(character, "")}
	}
	var job uint8
	var name string
	game.deps.Read(division, func() { job, name = enterworld.DressedJob(character), character.Name })
	if payload[0] == action.CaravanHireOpExtend {
		reply := game.caravanAgents.ExtendHire(division, name, string(payload[2:]), time.Now().UnixMilli())
		return []wire.Frame{
			{Opcode: chat.OpChatBroadcast, Payload: chat.EncodeChatNotice(reply)},
			game.caravanHireWindow(character, reply),
		}
	}
	if payload[0] == action.CaravanHireOpLead {
		reply := game.caravanAgents.SetLead(division, name, string(payload[2:]))
		return []wire.Frame{{Opcode: chat.OpChatBroadcast, Payload: chat.EncodeChatNotice(reply)}}
	}
	reply := game.caravanAgents.HireAgentStars(division, name, job, string(payload[2:]), payload[1], time.Now().UnixMilli())
	return []wire.Frame{
		{Opcode: chat.OpChatBroadcast, Payload: chat.EncodeChatNotice(reply)},
		game.caravanHireWindow(character, reply),
	}
}

/*
================
pushCaravanLeads

Sends each online hirer who leads its hired Traders and who may
(action.OpCaravanLead), when that changes or the hirer reconnects; an
empty list once it has no hired Trader. The client marks the leader on
the party board and offers the others a lead button.
================
*/
func (game *gameplayPlane) pushCaravanLeads(ticker *simulation.Ticker, views []simulation.SessionView) {
	if game.caravanLeadSent == nil {
		game.caravanLeadSent = make(map[string]caravanLeadPush)
	}
	type leadRow struct {
		Name    string `json:"name"`
		Display string `json:"display"`
	}
	seen := map[string]bool{}
	for _, view := range views {
		if view.DivisionID != game.divisionID {
			continue
		}
		c := game.deps.CharacterByID(game.divisionID, view.CharacterID)
		if c == nil {
			continue
		}
		key := strings.ToLower(c.Name)
		leader, candidates := game.caravanAgents.LeadState(game.divisionID, c.Name)
		last, sent := game.caravanLeadSent[key]
		if len(candidates) == 0 && !sent {
			continue
		}
		seen[key] = true
		rows := make([]leadRow, 0, len(candidates))
		for _, name := range candidates {
			rows = append(rows, leadRow{Name: name, Display: caravanai.DisplayName(name)})
		}
		body, _ := json.Marshal(struct {
			Version    int       `json:"version"`
			Leader     string    `json:"leader"`
			Candidates []leadRow `json:"candidates"`
		}{1, leader, rows})
		if sent && last.session == view.SessionID && last.body == string(body) {
			continue
		}
		ticker.Push.PushToSession(view.SessionID, []simulation.Frame{{Opcode: action.OpCaravanLead, Payload: body}})
		if len(candidates) == 0 {
			delete(game.caravanLeadSent, key)
		} else {
			game.caravanLeadSent[key] = caravanLeadPush{session: view.SessionID, body: string(body)}
		}
	}
	for key := range game.caravanLeadSent {
		if !seen[key] {
			// Offline: send afresh on the next login.
			delete(game.caravanLeadSent, key)
		}
	}
}

/*
================
sellThiefHaul

A Thief sells the goods on its transport to the Den's buyer, steps down and
lets the transport go. A hirer gets the sale (the Den buyer's price for each
row, as a player Thief's sale is valued), its job EXP and the job honor
a player Thief's sale of the haul would score (action
ScoreHiredThiefSale, scored before the transport goes); without one the
gold is the agent's own and leaves the world with the goods.
================
*/
func (game *gameplayPlane) sellThiefHaul(c *enterworld.Character, hirer string) {
	gold, jobExp, _ := game.items.ServerActorCargoSaleReward(game.divisionID, c.Name, caravanThiefDenNPC)
	honor := game.items.ScoreHiredThiefSale(game.divisionID, c.Name, hirer, caravanThiefDenNPC)
	game.publishCaravanAction(c, game.items.ServerActorRide(game.divisionID, c.Name, false))
	frames := game.items.ServerActorDismissTransport(game.divisionID, c.Name)
	if len(frames) > 0 && game.items.PushDivisionPeerFrames != nil {
		game.items.PushDivisionPeerFrames(game.divisionID, c.Name, frames)
	}
	game.syncCaravanRunSpeed(c, nil, game.items.ServerActorMovementBuff(game.divisionID, c.Name))
	if hirer == "" {
		return
	}
	// After whichever sale notice below.
	defer game.noticeHiredHonor(hirer, honor)
	paidGold := gold > 0 && game.caravanHirePayout(game.divisionID, hirer, gold)
	paidExp := jobExp > 0 && game.caravanHireJobExp(game.divisionID, hirer, domain.JobThief, jobExp)
	if paidGold && paidExp {
		game.caravanNotice(game.divisionID, hirer, fmt.Sprintf("%s sold the stolen goods: %s gold and %s job EXP paid to you.", caravanai.DisplayName(c.Name), caravanai.GoldText(gold), caravanai.GoldText(jobExp)))
		return
	}
	if paidGold {
		game.caravanNotice(game.divisionID, hirer, fmt.Sprintf("%s sold the stolen goods: %s gold paid to you.", caravanai.DisplayName(c.Name), caravanai.GoldText(gold)))
		return
	}
	game.caravanNotice(game.divisionID, hirer, fmt.Sprintf("%s handed the stolen goods to the Den's buyer.", caravanai.DisplayName(c.Name)))
}

/*
================
noticeHiredHonor

Tells the hirer the job honor a hired Thief's sale scored, when it
scored any.
================
*/
func (game *gameplayPlane) noticeHiredHonor(hirer string, honor int) {
	if honor <= 0 {
		return
	}
	game.caravanNotice(game.divisionID, hirer, fmt.Sprintf("The sale earned you %d Job Honor.", honor))
}

package enterworld

// Keep these references readable after a shard disables the tavern. Only the
// ferry-enabled merchant issues them. Use recovery stats, cooldowns and resale
// from real potions, never the quest or cargo types of the icon donors.
const TavernTab = 289601
const TavernPrefix = "ITEM_ETC_TAVERN_"

type Dish struct {
	ID                        uint32
	Code, Name, Recovery, Art string
	Price                     uint64
}

var TavernMenu = [...]Dish{
	{61001, "DUMPLINGS", "Jangan Dumplings", "HP_POTION_03", "E060209_WHITE_DUMPLING", 200},
	{61002, "SOUP", "Rice Dumpling Soup", "HP_POTION_04", "E060125_RICEDUMPLINGSOUP", 400},
	{61003, "RICE_DRINK", "Sweet Rice Drink", "MP_POTION_03", "E050918_RICEDRINK", 200},
	{61004, "TEA", "Jasmine Tea", "MP_POTION_04", "E050918_RICEDRINK", 400},
}

func (t *TextdataItems) dish(d Dish) (*ItemRef, bool) {
	ref, ok := t.ItemRefByCodename("ITEM_ETC_" + d.Recovery)
	if !ok {
		return nil, false
	}
	item := *ref
	item.RefObjID = d.ID
	item.Codename = TavernPrefix + d.Code
	item.Name = d.Name
	item.NameStrID = "SN_" + item.Codename
	if art, ok := t.ItemRefByCodename("ITEM_ETC_" + d.Art); ok {
		item.Icon = art.Icon
	}
	return &item, true
}

func (t *TextdataItems) menuItem(codename string) (*ItemRef, bool) {
	for _, d := range TavernMenu {
		if codename == TavernPrefix+d.Code {
			return t.dish(d)
		}
	}
	return nil, false
}

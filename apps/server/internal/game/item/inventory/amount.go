package inventory

// ItemAmount is a version-independent authored grant or consumption request.
// The item authority resolves its codename against this world's item catalog.
// CharacterBound grants the item bound to its receiver (port-only, custom:
// an earned reward, Item.CharacterBound); consumption ignores it.
type ItemAmount struct {
	Codename       string
	Count          uint32
	CharacterBound bool
}

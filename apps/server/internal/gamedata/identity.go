/*
===========================================================================

identity.go - a game-data bundle's identity, apart from its files

The bundle manifest already carries the facts that say which data a
tree holds (bundle.go): its dataVersion, the content imports it was
built with and the digest of its whole descriptor set. A world that
was written with one bundle opens only under the same identity, so
the loader, the authority store and the local runner all compare
through this one shape instead of re-reading manifests ad hoc.

===========================================================================
*/
package gamedata

import (
	"fmt"
	"strings"
)

// describeDigestChars is how much of a content digest a bundle's
// short description carries ("sha256:" plus 12 hex digits): enough
// to name one bundle in a refusal without pasting the whole digest.
const describeDigestChars = len("sha256:") + 12

/*
================
Identity

Which data a bundle holds: the manifest's dataVersion, imports and
contentDigest, without the bundle's root or file list.
================
*/
type Identity struct {
	DataVersion   string
	Imports       []string
	ContentDigest string
}

/*
================
Identity

The loaded projection's identity, from its verified manifest.
================
*/
func (p Paths) Identity() Identity {
	return Identity{
		DataVersion:   p.DataVersion,
		Imports:       p.Imports,
		ContentDigest: p.ContentDigest,
	}
}

/*
================
SameData

Whether two identities name the same data. The import list is a
set: the order the build wrote it in carries no meaning, so a
rebuilt tree whose import rows moved still names the same data (its
contentDigest would have moved with any real change).
================
*/
func (i Identity) SameData(other Identity) bool {
	if i.DataVersion != other.DataVersion || i.ContentDigest != other.ContentDigest {
		return false
	}
	if len(i.Imports) != len(other.Imports) {
		return false
	}
	held := make(map[string]bool, len(i.Imports))
	for _, name := range i.Imports {
		held[name] = true
	}
	for _, name := range other.Imports {
		if !held[name] {
			return false
		}
	}
	return true
}

/*
================
Describe

The one-line naming of a bundle for refusals and boot logs: its
dataVersion, its imports (or none), and the head of its content
digest.
================
*/
func (i Identity) Describe() string {
	imports := "no imports"
	if len(i.Imports) > 0 {
		imports = "imports " + strings.Join(i.Imports, ", ")
	}
	digest := i.ContentDigest
	if len(digest) > describeDigestChars {
		digest = digest[:describeDigestChars] + "..."
	}
	return fmt.Sprintf("%s (%s; content %s)", i.DataVersion, imports, digest)
}

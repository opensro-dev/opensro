/*
===========================================================================

game_data_bundle.go - which game-data bundle a world was written with

A game-data bundle's identity is a plain record: the manifest's
dataVersion, the content imports the bundle was built with and the
digest of its whole descriptor set. The bundle loader projects it,
the authority store persists and compares it, and neither may depend
on the other - so the record lives here, in the dependency-free leaf
both already share.

===========================================================================
*/
package domain

import (
	"fmt"
	"strings"
)

// bundleDescribeDigestChars is how much of a content digest a bundle's
// short description carries ("sha256:" plus 12 hex digits): enough to
// name one bundle in a refusal without pasting the whole digest.
const bundleDescribeDigestChars = len("sha256:") + 12

/*
================
GameDataBundleIdentity

Which data a bundle holds: the manifest's dataVersion, imports and
contentDigest, without the bundle's root or file list.
================
*/
type GameDataBundleIdentity struct {
	DataVersion   string
	Imports       []string
	ContentDigest string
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
func (i GameDataBundleIdentity) SameData(other GameDataBundleIdentity) bool {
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
func (i GameDataBundleIdentity) Describe() string {
	imports := "no imports"
	if len(i.Imports) > 0 {
		imports = "imports " + strings.Join(i.Imports, ", ")
	}
	digest := i.ContentDigest
	if len(digest) > bundleDescribeDigestChars {
		digest = digest[:bundleDescribeDigestChars] + "..."
	}
	return fmt.Sprintf("%s (%s; content %s)", i.DataVersion, imports, digest)
}

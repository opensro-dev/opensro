/*
===========================================================================

identity.go - a game-data bundle's identity, apart from its files

The bundle manifest already carries the facts that say which data a
tree holds (bundle.go): its dataVersion, the content imports it was
built with and the digest of its whole descriptor set. A world that
was written with one bundle opens only under the same identity, so
the loader, the authority store and the local runner all compare
through this one shape instead of re-reading manifests ad hoc.

The shape itself is domain.GameDataBundleIdentity: the store that
persists it may not depend on this loader, so the record lives in
the shared leaf and this package keeps the loader's name for it.

===========================================================================
*/
package gamedata

import (
	"opensro.online/server/internal/domain"
)

/*
================
Identity

The loader's name for the bundle identity record
(domain.GameDataBundleIdentity).
================
*/
type Identity = domain.GameDataBundleIdentity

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

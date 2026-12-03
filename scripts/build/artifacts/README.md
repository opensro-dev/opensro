# Generated Artifact Lifecycle

This owner contains recoverable lifecycle operations for generated build
products. Superseded products are moved into the build state's
`generated-artifacts-archive` (beside the shared generated tree) with provenance
instead of being unlinked. Domain builders own the decision that an artifact is
superseded; this module owns only the collision-safe archive transaction.

Generic resource parsing and projection helpers do not belong here.

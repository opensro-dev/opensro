"""
===========================================================================

build/__init__.py - marks scripts/build as the package build

The scripts tree imports its Python by package from scripts/ (#5038):
`from build import <module>`. A regular package wins over a
same-named folder later on the path (the repository's tools/, an
installed distribution), which a namespace package would not.

===========================================================================
"""

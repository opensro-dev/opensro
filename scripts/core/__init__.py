"""
===========================================================================

core/__init__.py - marks scripts/core as the package core

The package of the shared Python core: paths, locks, the PK2 reader, state files, pins. The scripts tree imports its Python by package
from scripts/ (#5038): `from core import <module>`. A regular package
wins over a same-named folder later on the path, which a namespace package
would not.

===========================================================================
"""

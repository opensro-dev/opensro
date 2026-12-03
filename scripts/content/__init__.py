"""
===========================================================================

content/__init__.py - marks scripts/content as the package content

The package of the shard content importers, one module per feature behind its switch. The scripts tree imports its Python by package
from scripts/ (#5038): `from content import <module>`. A regular package
wins over a same-named folder later on the path, which a namespace package
would not.

===========================================================================
"""

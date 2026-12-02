"""
===========================================================================

variant/__init__.py - marks scripts/variant as the package variant

The package of the variant game root: its build, steps, stamps, reuse and archives. The scripts tree imports its Python by package
from scripts/ (#5038): `from variant import <module>`. A regular package
wins over a same-named folder later on the path, which a namespace package
would not.

===========================================================================
"""

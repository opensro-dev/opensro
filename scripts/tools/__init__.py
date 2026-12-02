"""
===========================================================================

tools/__init__.py - marks scripts/tools as the package tools

The scripts tree imports its Python by package from scripts/ (#5038):
`from tools import <module>`. A regular package wins over a
same-named folder later on the path (the repository's tools/, an
installed distribution), which a namespace package would not.

===========================================================================
"""

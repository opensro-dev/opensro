"""
===========================================================================

vsro/__init__.py - marks scripts/vsro as the package vsro

The package of the archive imports from the vSRO 1.188 and v1.696 clients. The scripts tree imports its Python by package
from scripts/ (#5038): `from vsro import <module>`. A regular package
wins over a same-named folder later on the path, which a namespace package
would not.

===========================================================================
"""

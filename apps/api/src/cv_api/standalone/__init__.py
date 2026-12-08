"""The installed offline copy: its own PostgreSQL cluster, configuration and API.

The desktop shell owns the lifecycle and runs the commands of `cv_api.standalone` one at a
time (`prepare`, `serve`, `proof`, `stop`). Everything with state lives here, in Python, where
`cv_foundation.settings` stays the only configuration validator and where the steps run
against a real PostgreSQL in tests. See docs/architecture/PACKAGING.md.
"""

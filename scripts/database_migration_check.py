"""Real isolated migration lifecycle; production downgrade is never recovery."""

import argparse
import hashlib
import json
from datetime import UTC, datetime
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
from cv_foundation.migration_ledger import current_migrations
from cv_foundation.settings import DatabaseTestSettings
from psycopg import sql

from scripts.database_migrate import migrate
from scripts.phase10_migration_raw import catalog, retain
from scripts.verification.core import private_path
from scripts.verification.storage import Child


def snapshot(
    connection: psycopg.Connection[Any], tables: list[str], columns: dict[str, list[str]]
) -> dict[str, list[str]]:
    result: dict[str, list[str]] = {}
    for table in tables:
        # Compare every column present BEFORE upgrade, including nulls. New additive
        # columns and construction_xid do not replace any original business value.
        rows = connection.execute(
            sql.SQL(
                "SELECT (SELECT jsonb_object_agg(key,value) FROM "
                "jsonb_each(to_jsonb(t)-'construction_xid') WHERE key=ANY(%s))::text "
                "FROM cv.{} t ORDER BY 1"
            ).format(sql.Identifier(table)),
            (columns[table],),
        ).fetchall()
        # Keep PostgreSQL's exact numeric JSON bytes, without Python float parsing.
        result[table] = [row[0] for row in rows]
    return result


def main() -> None:
    evidence_child = Child.from_environment()
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    args = parser.parse_args()
    settings = DatabaseTestSettings.model_validate_json(args.config.read_text())
    passwords = json.loads(Path(settings.credential_file).read_text())
    suffix = uuid4().hex.translate(str.maketrans("0123456789", "ghijklmnop"))
    database_name = "cv_phase03_migration_" + suffix
    config_file = private_path(
        evidence_child.root, Path(settings.cluster_directory).parent / "migration-check-config.json"
    )
    test_settings = settings.model_dump()
    test_settings["database"] = database_name
    config_file.write_text(DatabaseTestSettings.model_validate(test_settings).model_dump_json())
    admin = psycopg.connect(
        host=settings.host,
        port=settings.port,
        dbname="postgres",
        user="cv_cluster_admin",
        password=passwords["cv_cluster_admin"],
        connect_timeout=settings.connect_timeout_seconds,
        autocommit=True,
    )
    manifest_path = Path("contracts/migration-state-rubric-sql-text-repair.json")
    manifest = current_migrations(evidence_child.root)
    results: dict[str, object] = {
        "observed_at": datetime.now(UTC).isoformat(),
        "head": manifest["head"],
        "migration_manifest_sha256": hashlib.sha256(manifest_path.read_bytes()).hexdigest(),
    }
    created = False
    events = []

    def observe(action: str) -> None:
        with psycopg.connect(
            host=settings.host,
            port=settings.port,
            dbname=database_name,
            user="cv_cluster_admin",
            password=passwords["cv_cluster_admin"],
            connect_timeout=settings.connect_timeout_seconds,
        ) as connection:
            events.append({"action": action, **catalog(connection)})

    try:
        admin.execute(
            sql.SQL("CREATE DATABASE {} OWNER cv_migrator").format(sql.Identifier(database_name))
        )
        created = True
        migrate(config_file, "upgrade", "head")
        observe("empty-upgrade")
        results["empty_upgrade"] = "PASS"
        migrate(config_file, "downgrade", "base")
        observe("empty-downgrade")
        results["empty_downgrade"] = "PASS"
        migrate(config_file, "upgrade", "head")
        observe("empty-reupgrade")
        results["empty_reupgrade"] = "PASS"
        migrate(config_file, "downgrade", "base")
        migrate(config_file, "upgrade", "0004_command_parameters")
        # Reuse the same explicit synthetic seed without invoking a pytest fixture.
        fixture_path = Path(__file__).resolve().parents[1] / "tests/database/conftest.py"
        spec = spec_from_file_location("phase03_seed_fixture", fixture_path)
        if spec is None or spec.loader is None:
            raise RuntimeError("SYNTHETIC_FIXTURE_MODULE_MISSING")
        fixture = module_from_spec(spec)
        spec.loader.exec_module(fixture)
        fixture.seed_synthetic(DatabaseTestSettings.model_validate(test_settings), passwords)
        with psycopg.connect(
            host=settings.host,
            port=settings.port,
            dbname=database_name,
            user="cv_cluster_admin",
            password=passwords["cv_cluster_admin"],
            connect_timeout=settings.connect_timeout_seconds,
        ) as connection:
            tenant, company = uuid4(), uuid4()
            connection.execute(
                "INSERT INTO cv.agency(id,realm_key,name) VALUES(%s,%s,%s)",
                (tenant, "synthetic-migration", "SYNTHETIC preserved agency"),
            )
            connection.execute(
                "INSERT INTO cv.company VALUES(%s,%s,%s,1,NULL)",
                (tenant, company, "SYNTHETIC preserved company"),
            )
            tables = [
                row[0]
                for row in connection.execute(
                    "SELECT tablename FROM pg_tables WHERE schemaname='cv' ORDER BY tablename"
                ).fetchall()
            ]
            columns = {
                table: [
                    row[0]
                    for row in connection.execute(
                        "SELECT column_name FROM information_schema.columns "
                        "WHERE table_schema='cv' AND table_name=%s "
                        "AND column_name<>'construction_xid' ORDER BY ordinal_position",
                        (table,),
                    ).fetchall()
                ]
                for table in tables
            }
            before = snapshot(connection, tables, columns)
            results["preserved_columns"] = columns
            results["preserved_table_row_counts"] = {
                name: len(rows) for name, rows in before.items()
            }
        observe("populated-before")
        migrate(config_file, "upgrade", "head")
        with psycopg.connect(
            host=settings.host,
            port=settings.port,
            dbname=database_name,
            user="cv_cluster_admin",
            password=passwords["cv_cluster_admin"],
            connect_timeout=settings.connect_timeout_seconds,
        ) as connection:
            after = snapshot(connection, tables, columns)
        observe("populated-after")
        if before != after:
            raise RuntimeError("FORWARD_MIGRATION_DATA_CHANGED")
        results["populated_forward_preservation"] = "PASS"
        results["preserved_snapshot_sha256"] = hashlib.sha256(
            json.dumps(after).encode()
        ).hexdigest()
        try:
            migrate(config_file, "downgrade", "base")
        except RuntimeError as error:
            if str(error) != "POPULATED_DOWNGRADE_FORBIDDEN":
                raise
            results["populated_downgrade_denied"] = "PASS"
        else:
            raise RuntimeError("POPULATED_DOWNGRADE_NOT_DENIED")
        observe("denied-after")
        with psycopg.connect(
            host=settings.host,
            port=settings.port,
            dbname=database_name,
            user="cv_cluster_admin",
            password=passwords["cv_cluster_admin"],
            connect_timeout=settings.connect_timeout_seconds,
        ) as connection:
            after_denial = snapshot(connection, tables, columns)
        retain(
            evidence_child,
            {
                "kind": "lifecycle",
                "events": events,
                "columns": columns,
                "before": before,
                "after": after,
                "after_denial": after_denial,
                "denial": {"target": "base", "code": "POPULATED_DOWNGRADE_FORBIDDEN"},
            },
        )
        if before != after_denial:
            raise RuntimeError("DENIED_DOWNGRADE_CHANGED_DATA")
    finally:
        if created:
            # Exact database created by this invocation; no existing user's database.
            admin.execute(
                sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(database_name))
            )
        admin.close()
        config_file.unlink(missing_ok=True)
    evidence_child.json("migration-lifecycle.json", results)
    print(json.dumps(results))


if __name__ == "__main__":
    main()

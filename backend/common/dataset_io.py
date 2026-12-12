"""Shared tablib Dataset JSON/import helpers for backup and restore commands."""

from __future__ import annotations

from django.core.management.base import CommandError
from tablib import Dataset


def dataset_payload(dataset) -> dict:
    return {
        "headers": list(dataset.headers or []),
        "rows": [dict(row) for row in dataset.dict],
    }


def dataset_from_payload(name: str, payload) -> Dataset:
    if not isinstance(payload, dict):
        raise CommandError(f"Dataset {name} must be an object.")

    headers = payload.get("headers")
    rows = payload.get("rows")
    if not isinstance(headers, list):
        raise CommandError(f"Dataset {name} must include a headers list.")
    if not isinstance(rows, list):
        raise CommandError(f"Dataset {name} must include a rows list.")

    dataset = Dataset(headers=headers)
    for index, row in enumerate(rows, start=1):
        if not isinstance(row, dict):
            raise CommandError(f"Dataset {name} row {index} must be an object.")
        dataset.append([row.get(header) for header in headers])
    return dataset


def format_import_errors(result) -> str:
    parts = []
    if result.has_errors():
        row_errors = result.row_errors()
        parts.append(f"row errors: {row_errors[:20]}")
        if len(row_errors) > 20:
            parts.append(f"... {len(row_errors) - 20} additional row errors")
    if result.has_validation_errors():
        invalid_rows = result.invalid_rows
        parts.append(f"validation errors: {invalid_rows[:20]}")
        if len(invalid_rows) > 20:
            parts.append(f"... {len(invalid_rows) - 20} additional validation errors")
    return "\n".join(parts) or "unknown import error"


def import_or_raise(resource, dataset, label: str):
    result = resource.import_data(dataset, dry_run=False)
    if result.has_errors() or result.has_validation_errors():
        raise CommandError(f"Errors importing {label}:\n{format_import_errors(result)}")
    return result

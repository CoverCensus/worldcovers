"""Read-only checks for catalog color repair and consolidation. Run through Django shell.

Before: write expected hashes, not a database backup. After: compare them.
Keep application writes and imports paused between these two steps.
"""
import copy
import csv
import hashlib
import json
import os
from pathlib import Path

from django.core.serializers.json import DjangoJSONEncoder
from common import models


MODEL_NAMES = (
    "Color", "Marking", "Cover", "MarkingVersion", "CoverVersion",
    "Submission", "CatalogSourceItem", "Image", "Citation", "DateSeen",
    "CoverMarking", "MarkingRecycleBin", "CoverRecycleBin",
)

OPEN_SUBMISSION_STATUSES = (
    models.Submission.STATUS_DRAFT,
    models.Submission.STATUS_PENDING,
    models.Submission.STATUS_NEEDS_REVISION,
)


def _append_old_color(existing, old_name):
    note = f"Original color: {old_name}"
    base = (existing or "").rstrip()
    if not base:
        return note
    if note.casefold() in base.casefold():
        return base
    return f"{base}\n{note}"


def digest(rows):
    text = json.dumps(rows, cls=DjangoJSONEncoder, sort_keys=True, ensure_ascii=True)
    return hashlib.sha256(text.encode("ascii")).hexdigest()


def check(phase, mapping_path, state_path, actor_id=1, note_old_color=False):
    if phase not in ("before", "dry", "after"):
        raise ValueError("T65_PHASE must be before, dry, or after")
    state_path = Path(state_path)
    if phase == "before":
        with open(mapping_path, encoding="ascii", newline="") as fh:
            mapping = list(csv.DictReader(fh))
        colors = {c.pk: c for c in models.Color.objects.all()}
        changes = {}
        for item in mapping:
            action = (item.get("action") or "keep").strip().lower()
            if action == "keep":
                continue
            if action not in ("merge", "null"):
                raise ValueError("Unexpected mapping action")
            source = colors[int(item["color_id"])]
            if json.dumps(source.name, ensure_ascii=True)[1:-1] != item["name"]:
                raise ValueError("Mapping ID/name mismatch")
            target_name = (item.get("target") or "").strip()
            target = models.Color.objects.get(name__iexact=target_name) if target_name else None
            changes[source.pk] = (source.name, target.pk if target else None,
                                  target.name if target else None)
        state = {"models": {}, "mapping_hash": digest(mapping_path.read_bytes().hex())}
        open_submission_ids = set(
            models.Submission.objects.filter(status__in=OPEN_SUBMISSION_STATUSES).values_list(
                "pk", flat=True
            )
        )
    else:
        state = json.loads(state_path.read_text(encoding="ascii"))
        if state["mapping_hash"] != digest(mapping_path.read_bytes().hex()):
            raise ValueError("Mapping changed since the before check")
        open_submission_ids = set()

    for name in MODEL_NAMES:
        model = getattr(models, name)
        manager = getattr(model, "all_objects", model.objects)
        rows = list(manager.order_by("pk").values())
        if phase == "before":
            expected = copy.deepcopy(rows)
            changed = []
            if name == "Color":
                expected = [r for r in expected if r["id"] not in changes]
            for row in expected:
                if name in ("Marking", "Cover") and row["color_id"] in changes:
                    source_name, target_pk, _ = changes[row["color_id"]]
                    row["color_id"] = target_pk
                    if note_old_color and target_pk is not None:
                        field = "desc" if name == "Marking" else "description"
                        row[field] = _append_old_color(row.get(field), source_name)
                    row["modified_by_id"] = actor_id
                    changed.append(row["id"])
                elif name in ("MarkingVersion", "CoverVersion"):
                    snap = row["snapshot"]
                    for pk, (_, target_pk, _) in changes.items():
                        if snap.get("color_id") in (pk, str(pk)):
                            snap["color_id"] = target_pk
                elif name == "Submission":
                    data = row["submitted_data"]
                    for pk, (source, target_pk, target_name) in changes.items():
                        by_name = str(data.get("color", "")).casefold() == source.casefold()
                        if by_name or data.get("color_id") in (pk, str(pk)):
                            if target_pk is None:
                                data.pop("color", None)
                                data.pop("color_id", None)
                            else:
                                data["color"] = target_name
                                if "color_id" in data:
                                    data["color_id"] = (str(target_pk) if isinstance(
                                        data["color_id"], str) else target_pk)
                                is_edit = bool(data.get("edit_marking_id") or data.get("edit_cover_id"))
                                is_open = row["status"] in OPEN_SUBMISSION_STATUSES
                                if note_old_color and is_open and not is_edit:
                                    is_cover = str(
                                        data.get("submission_kind") or data.get("entity_type") or ""
                                    ).lower() == "cover"
                                    field = "description" if is_cover else "desc"
                                    data[field] = _append_old_color(data.get(field), source)
                            row["modified_by_id"] = actor_id
                            changed.append(row["id"])
                            break
                elif name == "CatalogSourceItem" and not row["applied"]:
                    evidence = row["evidence"]
                    decision = row["decision"]
                    ev_row = evidence.get("row") if isinstance(evidence, dict) else None
                    rp = decision.get("review_payload") if isinstance(decision, dict) else None
                    field = "description" if row["kind"] == "COVER" else "desc"
                    is_new_open = (
                        not (isinstance(decision, dict) and decision.get("target"))
                        and (not row["submission_id"] or row["submission_id"] in open_submission_ids)
                    )
                    for pk, (source, target_pk, target_name) in changes.items():
                        ev_match = (
                            isinstance(ev_row, dict)
                            and str(ev_row.get("color") or "").casefold() == source.casefold()
                        )
                        rp_match = (
                            isinstance(rp, dict)
                            and (
                                str(rp.get("color") or "").casefold() == source.casefold()
                                or rp.get("color_id") in (pk, str(pk))
                            )
                        )
                        if not (ev_match or rp_match):
                            continue
                        if ev_match:
                            ev_row["color"] = target_name if target_pk is not None else ""
                            if isinstance(decision, dict):
                                decision.setdefault("original_color", source)
                            if note_old_color and target_pk is not None and is_new_open:
                                ev_row[field] = _append_old_color(ev_row.get(field), source)
                        if rp_match:
                            if target_pk is None:
                                rp.pop("color", None)
                                rp.pop("color_id", None)
                            else:
                                rp["color"] = target_name
                                if "color_id" in rp:
                                    rp["color_id"] = (
                                        str(target_pk)
                                        if isinstance(rp["color_id"], str)
                                        else target_pk
                                    )
                                if note_old_color and is_new_open:
                                    rp[field] = _append_old_color(rp.get(field), source)
                        break
            for row in expected:
                if row[model._meta.pk.attname] in changed:
                    row.pop("modified_date", None)
            state["models"][name] = {"before": digest(rows), "after": digest(expected),
                                      "changed": changed, "count": len(expected)}
        else:
            entry = state["models"][name]
            if phase == "after":
                for row in rows:
                    if row[model._meta.pk.attname] in entry["changed"]:
                        row.pop("modified_date", None)
            if digest(rows) != entry["before" if phase == "dry" else "after"]:
                raise ValueError(f"FAIL: {name} differs from the expected {phase} state")
        print(f"{name}: {len(rows)} rows checked")

    if phase == "before":
        with state_path.open("x", encoding="ascii") as fh:
            json.dump(state, fh, indent=2, ensure_ascii=True)
    print(f"PASS: {phase}")


if __name__ == "__main__":
    note_flag = os.environ.get("T65_NOTE_OLD_COLOR", "").strip().lower() in ("1", "true", "yes")
    check(
        os.environ["T65_PHASE"],
        Path(os.environ["T65_MAPPING"]),
        os.environ["T65_STATE"],
        note_old_color=note_flag,
    )

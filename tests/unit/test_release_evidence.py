"""Offline tests for synchronous test-unified release evidence.

The router module can't be imported offline (service-only deps), so the real
function/class bodies are extracted from its AST and executed in a stub
namespace; only the sync runner, DB session and evaluator factory are faked.
"""
import ast
import asyncio
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

root_path = str(Path(__file__).resolve().parent.parent.parent)
if root_path not in sys.path:
    sys.path.insert(0, root_path)

from services.compliance.services.release_evidence import release_snapshot, scored_iterations

SYSTEMS = Path(root_path) / "services" / "compliance" / "routers" / "systems.py"
KEYS = {"a": "score_a", "b": "score_b"}


def _ok(value):
    return {"status": "completed", "result": {"score_x": value}}


def _it(a, b):
    return {"a": {"status": "completed", "result": {"score_a": a}},
            "b": {"status": "completed", "result": {"score_b": b}}}


# ---------- pure helpers ----------

def test_zero_score_counts_and_all_complete_is_ready():
    counts = scored_iterations(["a", "b"], [_it(0, 100), _it(0.0, 50)], KEYS)
    assert counts == {"a": 2, "b": 2}
    req = SimpleNamespace(evaluators=["a", "b"], iterations=2)
    snap = release_snapshot("rel-1", "1.0", req, {"status": "completed", "systemId": 7, "scored_iterations": counts})
    assert snap["review_status"] == "ready_for_review"
    assert snap["scored_iterations"] == {"a": 2, "b": 2}
    assert snap["system_id"] == 7 and snap["system_version"] == "1.0"


@pytest.mark.parametrize("bad", [True, float("nan"), float("inf"), -1, 101, "90", None])
def test_invalid_values_do_not_count(bad):
    assert scored_iterations(["a"], [_it(bad, 1)], KEYS) == {"a": 0}


def test_error_failed_missing_and_unknown_key_not_counted():
    iters = [
        {"a": {"status": "completed", "result": {"score_a": 50, "error": "x"}},
         "b": {"status": "failed", "error": "boom"}},
        {"a": {"status": "completed", "result": []}},
    ]
    assert scored_iterations(["a", "b", "c"], iters, KEYS) == {"a": 0, "b": 0, "c": 0}


def test_partial_or_non_completed_run_is_insufficient():
    req = SimpleNamespace(evaluators=["a", "b"], iterations=2)
    partial = release_snapshot(None, None, req, {"status": "completed", "systemId": 1, "scored_iterations": {"a": 2, "b": 1}})
    assert partial["review_status"] == "insufficient_evidence"
    failed = release_snapshot(None, None, req, {"status": "failed", "systemId": 1})
    assert failed["review_status"] == "insufficient_evidence"
    assert failed["scored_iterations"] == {"a": 0, "b": 0}


# ---------- route harness ----------

def _load_ns(sync_result):
    src = SYSTEMS.read_text(encoding="utf-8")
    wanted = {"TestExecutionRequest", "UnifiedTestExecutionRequest", "_primary_keys",
              "_calculate_overall_score", "run_system_test_unified", "get_test_execution_result"}
    nodes = []
    for n in ast.parse(src).body:
        if getattr(n, "name", None) in wanted:
            if hasattr(n, "decorator_list"):
                n.decorator_list = []
            nodes.append(n)

    from fastapi import HTTPException, status
    from sqlalchemy import select, text
    from services.shared.exceptions import NotFoundError, ValidationError
    from services.shared.models import AISystem

    class Factory:
        @staticmethod
        def get_evaluator(name):
            if name == "unknown":
                raise ValidationError("Evaluator not found: unknown")
            key = {"a": "score_a", "b": "score_b"}.get(name, "score_a")
            return SimpleNamespace(get_metadata=lambda: SimpleNamespace(primary_output_key=key))

    async def fake_sync(*args, **kwargs):
        return dict(sync_result)

    ns = {
        "json": json, "text": text, "select": select, "AISystem": AISystem,
        "HTTPException": HTTPException, "status": status,
        "NotFoundError": NotFoundError, "ValidationError": ValidationError,
        "EvaluatorFactory": Factory, "_run_compliance_test_sync": fake_sync,
        "release_snapshot": release_snapshot, "scored_iterations": scored_iterations,
        "ApiResponse": lambda **kw: SimpleNamespace(**kw),
        "Depends": lambda x=None: None, "get_current_active_user": None,
        "db_manager": SimpleNamespace(get_session_gen=None),
        "setup_unified_api_auth_dependency": None,
        "BackgroundTasks": object, "UserResponse": object, "AsyncSession": object,
        "logger": SimpleNamespace(info=lambda *a, **k: None, warning=lambda *a, **k: None,
                                  error=lambda *a, **k: None),
    }
    exec("from typing import Optional, Dict, Any, List\nfrom pydantic import BaseModel, Field\n", ns)
    exec(compile(ast.Module(body=nodes, type_ignores=[]), "systems.py", "exec"), ns)
    return ns


class FakeDB:
    def __init__(self, fail_commit=False, rows=()):
        self.fail_commit = fail_commit
        self.rows = list(rows)  # (owner_user_id, row tuple)
        self.inserts, self.events = [], []
        self.system = SimpleNamespace(version="2.1")

    async def execute(self, stmt, params=None):
        if params is None:
            return SimpleNamespace(scalar_one_or_none=lambda: self.system)
        sql = str(stmt)
        if "INSERT" in sql:
            self.inserts.append((sql, params))
            self.events.append("insert")
            return SimpleNamespace(scalar_one=lambda: 17)
        assert "s.user_id = :user_id" in sql
        match = [r for owner, r in self.rows
                 if r[0] == params["execution_id"] and r[1] == params["system_id"] and owner == params["user_id"]]
        return SimpleNamespace(fetchone=lambda: match[0] if match else None)

    async def commit(self):
        self.events.append("commit")
        if self.fail_commit:
            raise RuntimeError("secret-db-detail")

    async def rollback(self):
        self.events.append("rollback")


def _sync(scored=None, status_="completed"):
    ev = {"a": {"status": "completed", "result": {"score_a": 0, "iterations": 2}},
          "b": {"status": "completed", "result": {"score_b": 90, "iterations": 2}}}
    run = {"testId": "test_1_1", "status": status_, "systemId": 1, "evaluator_results": ev,
           "test_prompts": "p", "evaluators": ["a", "b"]}
    if scored is not None:
        run["scored_iterations"] = scored
    return run


def _run(ns, db, release_id=None, evaluators=("a", "b")):
    req = ns["UnifiedTestExecutionRequest"](
        test_prompts="p", evaluators=list(evaluators), evaluator_model_id=1, iterations=2, release_id=release_id)
    return asyncio.run(ns["run_system_test_unified"](
        1, req, None, SimpleNamespace(user_id=5), db, None))


def test_release_id_pattern_and_length():
    ns = _load_ns(_sync())
    from pydantic import ValidationError as PydanticError
    base = dict(test_prompts="p", evaluators=["a"], evaluator_model_id=1)
    assert ns["UnifiedTestExecutionRequest"](release_id="v1.2.3-rc+1/x:y", **base).release_id == "v1.2.3-rc+1/x:y"
    for bad in ("", " x", "-x", "a b", "x" * 129, "a\n"):
        with pytest.raises(PydanticError):
            ns["UnifiedTestExecutionRequest"](release_id=bad, **base)
    assert "release_id" not in ns["TestExecutionRequest"].model_fields


def test_tagged_complete_run_persists_snapshot_with_null_result():
    ns = _load_ns(_sync(scored={"a": 2, "b": 2}))
    db = FakeDB()
    resp = _run(ns, db, release_id="rel-1")
    _, params = db.inserts[0]
    assert params["status"] == "completed"
    assert params["res"] is None
    assert params["score"] == 45.0
    snap = resp.data["release_evidence"]
    assert snap["review_status"] == "ready_for_review" and snap["release_id"] == "rel-1"
    assert snap["system_version"] == "2.1"
    assert json.loads(params["details"])["release_evidence"] == snap
    assert resp.data["execution_id"] == 17
    assert db.events == ["insert", "commit"]


def test_incomplete_run_stores_null_score_and_result_even_untagged():
    ns = _load_ns(_sync(scored={"a": 2, "b": 1}))
    db = FakeDB()
    resp = _run(ns, db)
    _, params = db.inserts[0]
    assert params["score"] is None and params["res"] is None
    assert "release_evidence" not in resp.data
    assert "release_evidence" not in json.loads(params["details"])


def test_failed_run_is_stored_failed():
    ns = _load_ns({"testId": "t", "status": "failed", "systemId": 1, "error": "x"})
    db = FakeDB()
    _run(ns, db)
    assert db.inserts[0][1]["status"] == "failed"
    assert db.inserts[0][1]["score"] is None


def test_untagged_complete_keeps_legacy_threshold():
    ns = _load_ns(_sync(scored={"a": 2, "b": 2}))
    db = FakeDB()
    _run(ns, db)
    assert db.inserts[0][1]["res"] == "failed"  # mean(0, 90) = 45 < 70
    assert db.inserts[0][1]["score"] == 45.0


def test_tagged_commit_failure_returns_sanitized_503_and_rolls_back():
    from fastapi import HTTPException
    ns = _load_ns(_sync(scored={"a": 2, "b": 2}))
    db = FakeDB(fail_commit=True)
    with pytest.raises(HTTPException) as exc:
        _run(ns, db, release_id="rel-1")
    assert exc.value.status_code == 503
    assert exc.value.detail == "Release evidence could not be saved"
    assert "secret-db-detail" not in str(exc.value.detail)
    assert db.events == ["insert", "commit", "rollback"]


def test_untagged_commit_failure_still_returns_result_without_execution_id():
    ns = _load_ns(_sync(scored={"a": 2, "b": 2}))
    db = FakeDB(fail_commit=True)
    resp = _run(ns, db)
    assert resp.success and "execution_id" not in resp.data
    assert db.events[-1] == "rollback"


def test_unknown_evaluator_is_rejected_before_execution():
    from fastapi import HTTPException
    ns = _load_ns(_sync(scored={"a": 2}))
    db = FakeDB()
    with pytest.raises(HTTPException) as exc:
        _run(ns, db, release_id="rel-1", evaluators=("a", "unknown"))
    assert exc.value.status_code == 400
    assert db.inserts == [] and db.events == []


def test_valid_evaluator_without_receipt_blocks_ready():
    ns = _load_ns(_sync(scored={"a": 2}))
    db = FakeDB()
    snap = _run(ns, db, release_id="rel-1").data["release_evidence"]
    assert snap["scored_iterations"] == {"a": 2, "b": 0}
    assert snap["review_status"] == "insufficient_evidence"


def test_failed_tagged_run_carries_request_and_receipt():
    ns = _load_ns({"testId": "t", "status": "failed", "systemId": 1, "error": "x"})
    db = FakeDB()
    data = _run(ns, db, release_id="rel-1").data
    assert data["evaluators"] == ["a", "b"] and data["iterations"] == 2
    assert data["release_evidence"]["scored_iterations"] == {"a": 0, "b": 0}
    assert data["release_evidence"]["review_status"] == "insufficient_evidence"
    assert data["execution_id"] == 17
    assert db.inserts[0][1]["status"] == "failed"


def test_primary_keys_omit_unknown():
    ns = _load_ns(_sync())
    assert ns["_primary_keys"](["a", "unknown", "a", "b"]) == {"a": "score_a", "b": "score_b"}


def _row(execution_id, system_id, score):
    r = [None] * 17
    r[0], r[1], r[5], r[9], r[11] = execution_id, system_id, "completed", score, {"k": 1}
    return tuple(r)


def test_numeric_get_is_owner_scoped_and_keeps_zero_score():
    ns = _load_ns(_sync())
    db = FakeDB(rows=[(5, _row(17, 1, 0.0))])
    get = ns["get_test_execution_result"]
    ok = asyncio.run(get(1, "17", SimpleNamespace(user_id=5), db))
    assert ok.data["score"] == 0.0 and ok.data["details"] == {"k": 1}

    from fastapi import HTTPException
    with pytest.raises(HTTPException) as exc:
        asyncio.run(get(1, "17", SimpleNamespace(user_id=6), db))
    assert exc.value.status_code == 404

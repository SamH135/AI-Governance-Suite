"""Release evidence for synchronous unified runs (recordkeeping only).

`ready_for_review` means every requested evaluator returned a valid headline
score (finite number in 0..100) on every repetition. It does NOT attest that
the evaluator's internal checks were complete or that anything passed.
"""

import math
from typing import Any, Dict, Iterable, List


def scored_iterations(
    names: Iterable[str],
    iterations: List[Dict[str, Any]],
    primary_keys: Dict[str, str],
) -> Dict[str, int]:
    """Count, per evaluator, the iterations that returned a valid headline score."""
    counts = dict.fromkeys(names, 0)
    for iteration in iterations:
        for name in counts:
            wrapper = iteration.get(name, {})
            result = wrapper.get("result")
            if wrapper.get("status") != "completed" or not isinstance(result, dict) or "error" in result:
                continue
            value = result.get(primary_keys.get(name))
            if type(value) in (int, float) and 0 <= value <= 100 and math.isfinite(value):
                counts[name] += 1
    return counts


def release_snapshot(release_id: Any, system_version: Any, request: Any, run: Dict[str, Any]) -> Dict[str, Any]:
    counts = {name: run.get("scored_iterations", {}).get(name, 0) for name in request.evaluators}
    complete = (
        bool(counts)
        and run.get("status") == "completed"
        and all(n == request.iterations for n in counts.values())
    )
    return {
        "schema_version": 1,
        "release_id": release_id,
        "system_id": run["systemId"],
        "system_version": system_version,
        "iterations_requested": request.iterations,
        "scored_iterations": counts,
        "review_status": "ready_for_review" if complete else "insufficient_evidence",
    }

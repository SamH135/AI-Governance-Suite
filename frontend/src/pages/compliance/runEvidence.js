const RUN_STATUSES = ['completed', 'failed', 'running', 'pending', 'cancelled'];

const evaluatorState = (results, name, repetitions) => {
  if (!Object.hasOwn(results, name)) return 'missing';
  const row = results[name];
  if (row?.status === 'failed') return 'failed';
  if (row?.status === 'skipped') return 'skipped';

  const data = row?.result;
  const hasUsableResult = row?.status === 'completed'
    && data && typeof data === 'object' && !Array.isArray(data)
    && !Object.hasOwn(data, 'error');
  if (!hasUsableResult || repetitions === null) return 'inconclusive';

  const recorded = Number.isInteger(data.iterations) && data.iterations >= 0 ? data.iterations : null;
  if (recorded === null) return repetitions === 1 ? 'returned' : 'inconclusive';
  if (recorded === repetitions) return 'returned';
  return recorded < repetitions ? 'partial' : 'inconclusive';
};

// Evidence that an evaluator result was returned; never a pass/fail verdict or release decision.
export function buildRunEvidence(run) {
  const results = run.evaluator_results ?? {};
  const requested = Array.isArray(run.evaluators) ? run.evaluators : null;
  const repetitions = Number.isInteger(run.iterations) && run.iterations > 0 ? run.iterations : null;
  const release = releaseEvidenceOf(run);

  return {
    schema_version: 1,
    test_id: run.testId,
    run_status: RUN_STATUSES.includes(run.status) ? run.status : 'unknown',
    iterations_requested: repetitions,
    requested_evaluators_recorded: requested !== null,
    evaluators: [...new Set([...(requested ?? []), ...Object.keys(results)])].map((name) => {
      const count = Object.hasOwn(results, name) ? results[name]?.result?.iterations : undefined;
      return {
        name,
        requested: requested === null ? null : requested.includes(name),
        state: evaluatorState(results, name, repetitions),
        iterations_recorded: Number.isInteger(count) && count >= 0 ? count : null
      };
    }),
    ...(release ? { release_evidence: release } : {})
  };
}

const RELEASE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:+/-]*$/;
const REVIEW_STATUSES = ['ready_for_review', 'insufficient_evidence'];
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Sanitized release fields for a tagged run; null (fail closed) when the snapshot is absent or inconsistent with the run.
export function releaseEvidenceOf(run) {
  const snapshot = run.release_evidence;
  if (!isObject(snapshot) || snapshot.schema_version !== 1) return null;
  const { release_id: releaseId, review_status: reviewStatus, scored_iterations: counts } = snapshot;
  if (typeof releaseId !== 'string' || releaseId.length > 128 || !RELEASE_ID_PATTERN.test(releaseId)) return null;
  if (!REVIEW_STATUSES.includes(reviewStatus) || !isObject(counts)) return null;

  const iterations = run.iterations;
  if (!Number.isSafeInteger(iterations) || iterations <= 0 || snapshot.iterations_requested !== iterations) return null;
  if (!Number.isSafeInteger(run.execution_id) || run.execution_id <= 0) return null;
  if (!Number.isSafeInteger(snapshot.system_id) || snapshot.system_id !== run.systemId) return null;
  const systemVersion = snapshot.system_version ?? null;
  if (systemVersion !== null && (typeof systemVersion !== 'string' || systemVersion.length > 50)) return null;
  if (!Array.isArray(run.evaluators) || !run.evaluators.every((name) => typeof name === 'string')) return null;

  const names = [...new Set(run.evaluators)];
  const isValidCount = (name) => Object.hasOwn(counts, name) && Number.isInteger(counts[name]) && counts[name] >= 0 && counts[name] <= iterations;
  if (!names.every(isValidCount)) return null;
  if (reviewStatus === 'ready_for_review' && (run.status !== 'completed' || !names.length || names.some((name) => counts[name] !== iterations))) return null;

  return {
    release_id: releaseId,
    execution_id: run.execution_id,
    system_id: snapshot.system_id,
    system_version: systemVersion,
    iterations_requested: iterations,
    review_status: reviewStatus,
    scored_iterations: Object.fromEntries(names.map((name) => [name, counts[name]]))
  };
}

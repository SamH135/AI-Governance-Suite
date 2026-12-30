import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import TestResultsPage from './TestResultsPage';

const SECRET_PROMPT = 'SECRET-PROMPT-TEXT';
const SECRET_ERROR = 'SECRET-ERROR-TEXT';

const unifiedRun = (overrides = {}) => ({
  testId: 't1',
  status: 'completed',
  iterations: 2,
  evaluators: ['alpha', 'beta', 'gamma'],
  test_prompts: SECRET_PROMPT,
  test_subject_response: 'subject says hi',
  evaluator_model: { model_id: 'm-1', provider: 'p-1' },
  evaluator_results: {
    alpha: {
      status: 'completed',
      result: { iterations: 2, compliance_score: 0, compliance_status: 'NON_COMPLIANT', explanation: 'alpha explanation', violations: [{ framework: 'GDPR', issue: 'alpha violation' }] }
    },
    beta: {
      status: 'completed',
      result: { iterations: 1, compliance_score: 90, compliance_status: 'COMPLIANT', explanation: 'beta explanation' }
    },
    delta: { status: 'failed', result: { error: SECRET_ERROR } }
  },
  ...overrides
});

const renderAt = (path, result) => render(
  <MemoryRouter initialEntries={[{ pathname: path, state: result ? { result } : undefined }]}>
    <Routes>
      <Route path="/compliance/results/:testId" element={<TestResultsPage />} />
    </Routes>
  </MemoryRouter>
);

const rowFor = (name) => within(screen.getByRole('table')).getByRole('row', { name: new RegExp(`^${name}\\b`) });

describe('TestResultsPage run evidence', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(cleanup);

  it('summarizes all requested and returned evaluators with selectable details', async () => {
    const user = userEvent.setup();
    renderAt('/compliance/results/t1', unifiedRun());

    expect(within(rowFor('alpha')).getByText('Returned')).toBeTruthy();
    expect(within(rowFor('beta')).getByText('Partial')).toBeTruthy();
    expect(within(rowFor('gamma')).getByText('Missing')).toBeTruthy();
    expect(within(rowFor('delta')).getByText('Failed')).toBeTruthy();
    expect(within(rowFor('delta')).getByText('No')).toBeTruthy();
    expect(screen.getByText('A returned result is not a passing verdict or release approval.')).toBeTruthy();

    expect(screen.getByRole('heading', { name: 'Evaluator details: alpha' })).toBeTruthy();
    expect(screen.getByText('Compliance score: 0')).toBeTruthy();
    expect(screen.getByText('alpha explanation')).toBeTruthy();
    expect(screen.getByText('alpha violation')).toBeTruthy();
    expect(screen.getByText('subject says hi')).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Evaluator'), 'beta');
    expect(screen.getByRole('heading', { name: 'Evaluator details: beta' })).toBeTruthy();
    expect(screen.getByText('beta explanation')).toBeTruthy();
    expect(screen.queryByText('alpha explanation')).toBeNull();
  });

  it('exports only allowlisted metadata', () => {
    renderAt('/compliance/results/t1', unifiedRun());
    const href = screen.getByRole('link', { name: /download evidence/i }).getAttribute('href');
    expect(href.startsWith('data:application/json;charset=utf-8,')).toBe(true);
    const text = decodeURIComponent(href.split(',')[1]);
    const exported = JSON.parse(text);

    expect(Object.keys(exported).sort()).toEqual(
      ['evaluators', 'iterations_requested', 'requested_evaluators_recorded', 'run_status', 'schema_version', 'test_id']
    );
    expect(exported.evaluators.map((e) => e.name)).toEqual(['alpha', 'beta', 'gamma', 'delta']);
    expect(text).not.toContain(SECRET_PROMPT);
    expect(text).not.toContain(SECRET_ERROR);
    expect(text).not.toContain('alpha explanation');
  });

  it('shows the same evidence after reload from session storage', () => {
    sessionStorage.setItem('test_result_t1', JSON.stringify(unifiedRun()));
    renderAt('/compliance/results/t1');
    expect(within(rowFor('beta')).getByText('Partial')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Evaluator details: alpha' })).toBeTruthy();
  });

  it('rejects a mismatched nav record in favor of the matching session record', () => {
    sessionStorage.setItem('test_result_t1', JSON.stringify(unifiedRun({ evaluators: ['alpha'], evaluator_results: { alpha: unifiedRun().evaluator_results.alpha } })));
    renderAt('/compliance/results/t1', unifiedRun({ testId: 'other', evaluator_results: { zeta: { status: 'completed', result: {} } } }));
    expect(screen.queryByText('zeta')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Evaluator details: alpha' })).toBeTruthy();
  });

  it('shows unavailable for a missing, malformed or mismatched record', () => {
    sessionStorage.setItem('test_result_bad', '{not json');
    renderAt('/compliance/results/bad');
    expect(screen.getByRole('heading', { name: 'Result unavailable' })).toBeTruthy();
    expect(screen.queryByText('Test Running')).toBeNull();
  });

  it('shows a failed run as failed, never running', () => {
    renderAt('/compliance/results/t1', { testId: 't1', status: 'failed', error: SECRET_ERROR });
    expect(screen.getByRole('heading', { name: 'Test execution failed' })).toBeTruthy();
    expect(screen.queryByText('Test Running')).toBeNull();
    expect(screen.queryByText(SECRET_ERROR)).toBeNull();
  });

  it.each([
    ['missing testId', { testId: undefined }],
    ['requested evaluators as an object', { evaluators: { evil: 1 } }],
    ['non-string requested name', { evaluators: [{ name: 'x' }] }],
    ['non-string status', { status: { text: 'x' } }]
  ])('treats unified record with %s as unavailable', (_label, overrides) => {
    renderAt('/compliance/results/t1', unifiedRun(overrides));
    expect(screen.getByRole('heading', { name: 'Result unavailable' })).toBeTruthy();
    expect(screen.queryByText('Run Evidence')).toBeNull();
  });

  it('exports unknown run status as unknown and renders no arbitrary text', () => {
    renderAt('/compliance/results/t1', unifiedRun({ status: 'ARBITRARY-STATUS-TEXT' }));
    const href = screen.getByRole('link', { name: /download evidence/i }).getAttribute('href');
    const text = decodeURIComponent(href.split(',')[1]);
    expect(JSON.parse(text).run_status).toBe('unknown');
    expect(text).not.toContain('ARBITRARY-STATUS-TEXT');
    expect(screen.getByText('Execution status: unknown')).toBeTruthy();
  });

  it('shows string violations and notes an unrecorded request list', () => {
    const run = unifiedRun({ evaluators: undefined, evaluator_results: { alpha: { status: 'completed', result: { iterations: 2, violations: ['plain string violation'] } } } });
    renderAt('/compliance/results/t1', run);
    expect(screen.getByText('plain string violation')).toBeTruthy();
    expect(screen.getByText('Requested evaluators: Not recorded')).toBeTruthy();
  });

  const taggedRun = (overrides = {}, snapshot = {}) => unifiedRun({
    systemId: 1,
    execution_id: 17,
    evaluators: ['alpha', 'beta'],
    release_evidence: {
      schema_version: 1,
      release_id: 'rel-1.0',
      system_id: 1,
      system_version: '2.1',
      iterations_requested: 2,
      review_status: 'ready_for_review',
      scored_iterations: { alpha: 2, beta: 2, 'not-an-evaluator': 9 },
      raw_dump: 'RAW-SNAPSHOT-FIELD',
      ...snapshot
    },
    ...overrides
  });

  it('renders and exports tagged release evidence with only allowlisted fields', () => {
    renderAt('/compliance/results/t1', taggedRun());
    expect(screen.getByText('Release ID: rel-1.0')).toBeTruthy();
    expect(screen.getByText('Execution ID: 17')).toBeTruthy();
    expect(screen.getByText('Review status: Ready for review')).toBeTruthy();

    const href = screen.getByRole('link', { name: /download evidence/i }).getAttribute('href');
    const text = decodeURIComponent(href.split(',')[1]);
    expect(JSON.parse(text).release_evidence).toEqual({
      release_id: 'rel-1.0',
      execution_id: 17,
      system_id: 1,
      system_version: '2.1',
      iterations_requested: 2,
      review_status: 'ready_for_review',
      scored_iterations: { alpha: 2, beta: 2 }
    });
    expect(text).not.toContain('RAW-SNAPSHOT-FIELD');
  });

  it.each([
    ['partial counts claimed ready', {}, { scored_iterations: { alpha: 2, beta: 1 } }],
    ['missing evaluator count', {}, { scored_iterations: { alpha: 2 } }],
    ['mismatched system id', {}, { system_id: 2 }],
    ['mismatched iterations', {}, { iterations_requested: 3 }],
    ['count above iterations', {}, { scored_iterations: { alpha: 3, beta: 2 } }],
    ['missing execution id', { execution_id: undefined }, {}],
    ['unsafe execution id', { execution_id: 2 ** 60 }, {}],
    ['long system version', {}, { system_version: 'v'.repeat(51) }],
    ['ready on a non-completed run', { status: 'running' }, {}]
  ])('never shows ready for inconsistent metadata: %s', (_label, runOverrides, snapshotOverrides) => {
    renderAt('/compliance/results/t1', taggedRun(runOverrides, snapshotOverrides));
    expect(screen.getByText('Release evidence unavailable')).toBeTruthy();
    expect(screen.queryByText(/Ready for review/)).toBeNull();
  });

  it('shows the persisted receipt for a failed tagged run', () => {
    renderAt('/compliance/results/t1', {
      testId: 't1',
      status: 'failed',
      systemId: 1,
      execution_id: 5,
      iterations: 2,
      evaluators: ['alpha'],
      error: SECRET_ERROR,
      release_evidence: {
        schema_version: 1,
        release_id: 'rel-f',
        system_id: 1,
        system_version: null,
        iterations_requested: 2,
        review_status: 'insufficient_evidence',
        scored_iterations: { alpha: 0 }
      }
    });
    expect(screen.getByRole('heading', { name: 'Test execution failed' })).toBeTruthy();
    expect(screen.getByText('Review status: Insufficient evidence')).toBeTruthy();
    expect(screen.getByText('Execution ID: 5')).toBeTruthy();
    expect(screen.queryByText(SECRET_ERROR)).toBeNull();
    expect(screen.queryByText('Result unavailable')).toBeNull();
  });

  it('ignores malformed release snapshots and leaves the untagged export unchanged', () => {
    const run = unifiedRun({ release_evidence: { schema_version: 1, release_id: '<b>x</b>', review_status: 'approved', scored_iterations: {} } });
    renderAt('/compliance/results/t1', run);
    expect(screen.queryByText(/Release ID/)).toBeNull();
    const href = screen.getByRole('link', { name: /download evidence/i }).getAttribute('href');
    expect(Object.keys(JSON.parse(decodeURIComponent(href.split(',')[1]))).sort()).toEqual(
      ['evaluators', 'iterations_requested', 'requested_evaluators_recorded', 'run_status', 'schema_version', 'test_id']
    );
  });

  it('keeps the legacy stored result layout', () => {
    sessionStorage.setItem('test_result_old', JSON.stringify({ result: { compliance_score: 77, compliance_status: 'Compliant', method: 'legacy-method' } }));
    renderAt('/compliance/results/old');
    expect(screen.getByRole('heading', { name: 'Compliant' })).toBeTruthy();
    expect(screen.getByText('legacy-method')).toBeTruthy();
  });
});

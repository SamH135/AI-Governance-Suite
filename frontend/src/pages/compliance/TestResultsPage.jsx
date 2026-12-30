import { useState, useEffect, useMemo } from 'react';
import { useParams, useLocation } from 'react-router-dom';
import { Search, Filter, Download, Eye } from 'lucide-react';
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import LoadingSpinner from '../../components/ui/LoadingSpinner';
import { buildRunEvidence, releaseEvidenceOf } from './runEvidence';

const RunNotice = ({ testId, title, message }) => (
  <div className="space-y-6">
    <div className="page-header">
      <h1 className="text-2xl font-bold text-neutral-900">Test Results</h1>
      <p className="text-neutral-600">Test ID: {testId}</p>
    </div>
    <Card>
      <Card.Content className="p-8 text-center">
        <h2 className="text-xl font-semibold text-neutral-900 mb-2">{title}</h2>
        <p className="text-neutral-600">{message}</p>
      </Card.Content>
    </Card>
  </div>
);

const StatusBadge = ({ status, score }) => {
  const getStatusInfo = (status) => {
    if (status === 'passed') return { class: 'status-success', text: 'Passed' };
    if (status === 'failed') return { class: 'status-error', text: 'Failed' };
    if (status === 'warning') return { class: 'status-warning', text: 'Warning' };
    return { class: 'status-info', text: 'Running' };
  };

  const { class: statusClass, text } = getStatusInfo(status);

  return (
    <div className="flex items-center space-x-2">
      <span className={statusClass}>{text}</span>
      {score !== undefined && (
        <span className="text-sm text-neutral-600">({score}%)</span>
      )}
    </div>
  );
};

const TestResultCard = ({ result, onView }) => {
  return (
    <Card className="hover:shadow-md transition-shadow">
      <div className="flex items-center justify-between">
        <div className="flex-1">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-lg font-semibold text-neutral-900">{result.system_name}</h3>
            <StatusBadge status={result.status} score={result.overall_score} />
          </div>
          
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
            <div>
              <span className="text-neutral-600">Test Date:</span>
              <p className="font-medium">{new Date(result.created_at).toLocaleDateString()}</p>
            </div>
            <div>
              <span className="text-neutral-600">Evaluators:</span>
              <p className="font-medium">{result.evaluators_count}</p>
            </div>
            <div>
              <span className="text-neutral-600">Duration:</span>
              <p className="font-medium">{result.duration}min</p>
            </div>
            <div>
              <span className="text-neutral-600">Issues Found:</span>
              <p className="font-medium text-red-600">{result.issues_count}</p>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between">
            <div className="flex items-center space-x-4">
              {result.evaluator_results?.map((evaluator, index) => (
                <div key={index} className="text-xs">
                  <span className="text-neutral-600">{evaluator.name}:</span>
                  <span className={`ml-1 font-medium ${
                    evaluator.score >= 80 ? 'text-green-600' : 
                    evaluator.score >= 60 ? 'text-yellow-600' : 'text-red-600'
                  }`}>
                    {evaluator.score}%
                  </span>
                </div>
              ))}
            </div>
            <div className="flex items-center space-x-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => onView(result)}
              >
                <Eye className="w-4 h-4 mr-1" />
                View
              </Button>
              <Button
                variant="outline"
                size="sm"
              >
                <Download className="w-4 h-4 mr-1" />
                Export
              </Button>
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
};

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const readStoredRun = (testId) => {
  try {
    return JSON.parse(sessionStorage.getItem(`test_result_${testId}`));
  } catch {
    return null;
  }
};

const isUnifiedRun = (run) => isPlainObject(run.evaluator_results);

const isRunForRoute = (run, id) => {
  if (!isPlainObject(run)) return false;
  if (isUnifiedRun(run) || run.status === 'failed') {
    return run.testId === id && typeof run.status === 'string'
      && (run.evaluators == null || (Array.isArray(run.evaluators) && run.evaluators.every((name) => typeof name === 'string')));
  }
  return isPlainObject(run.result) && (run.testId == null || run.testId === id);
};

const resolveRun = (testId, navigationResult) => {
  if (isRunForRoute(navigationResult, testId)) return navigationResult;
  const stored = readStoredRun(testId);
  return isRunForRoute(stored, testId) ? stored : null;
};

const STATE_LABELS = {
  returned: 'Returned',
  partial: 'Partial',
  missing: 'Missing',
  failed: 'Failed',
  skipped: 'Skipped',
  inconclusive: 'Inconclusive'
};

const REVIEW_LABELS = {
  ready_for_review: 'Ready for review',
  insufficient_evidence: 'Insufficient evidence'
};

const yesNo = (value) => {
  if (value === null) return 'Not recorded';
  return value ? 'Yes' : 'No';
};

const RunEvidenceView = ({ run }) => {
  const results = isPlainObject(run.evaluator_results) ? run.evaluator_results : {};
  const returnedNames = Object.keys(results);
  const [selected, setSelected] = useState(returnedNames[0]);
  const selectedName = returnedNames.includes(selected) ? selected : returnedNames[0];
  const data = isPlainObject(results[selectedName]?.result) ? results[selectedName].result : null;
  const evidence = buildRunEvidence(run);
  const processingTime = Number(data?.processing_time);

  return (
    <div className="space-y-6">
      <div className="page-header">
        <h1 className="text-2xl font-bold text-neutral-900">Test Results</h1>
        <p className="text-neutral-600">Test ID: {run.testId}</p>
      </div>

      <Card>
        <Card.Content className="p-6 space-y-4">
          <h2 className="text-xl font-semibold text-neutral-900">Run Evidence</h2>
          <p className="text-neutral-600">Execution status: {evidence.run_status}</p>
          <p className="text-neutral-600">Iterations requested: {evidence.iterations_requested ?? 'Not recorded'}</p>
          {run.status === 'failed' && (
            <h3 className="text-lg font-semibold text-neutral-900">Test execution failed</h3>
          )}
          {run.release_evidence !== undefined && !evidence.release_evidence && (
            <p className="text-neutral-600">Release evidence unavailable</p>
          )}
          {evidence.release_evidence && (
            <div className="text-neutral-600">
              <p>Release ID: {evidence.release_evidence.release_id}</p>
              <p>Execution ID: {evidence.release_evidence.execution_id ?? 'Not recorded'}</p>
              <p>Review status: {REVIEW_LABELS[evidence.release_evidence.review_status]}</p>
              <p className="text-sm">Ready for review means every requested evaluator returned a valid headline score on every repetition. It is not a pass verdict or approval.</p>
            </div>
          )}
          {!evidence.requested_evaluators_recorded && (
            <p className="text-neutral-600">Requested evaluators: Not recorded</p>
          )}
          {evidence.evaluators.length === 0 && (
            <p className="text-neutral-600">No evaluator entries were recorded.</p>
          )}
          <table className="w-full text-sm text-left">
            <caption className="sr-only">Evaluator evidence</caption>
            <thead>
              <tr>
                <th scope="col">Evaluator</th>
                <th scope="col">Requested</th>
                <th scope="col">Result</th>
                <th scope="col">Iterations recorded</th>
              </tr>
            </thead>
            <tbody>
              {evidence.evaluators.map((row) => (
                <tr key={row.name}>
                  <th scope="row">{row.name}</th>
                  <td>{yesNo(row.requested)}</td>
                  <td>{STATE_LABELS[row.state]}</td>
                  <td>{row.iterations_recorded ?? 'Not recorded'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-sm text-neutral-600">A returned result is not a passing verdict or release approval.</p>
          <a
            className="btn btn-outline"
            href={'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(evidence, null, 2))}
            download="run-evidence.json"
          >
            Download evidence (JSON)
          </a>
        </Card.Content>
      </Card>

      {returnedNames.length > 1 && (
        <div>
          <label htmlFor="evaluator-select" className="mr-2 font-medium text-neutral-700">Evaluator</label>
          <select
            id="evaluator-select"
            className="input w-auto"
            value={selectedName}
            onChange={(e) => setSelected(e.target.value)}
          >
            {returnedNames.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>
      )}

      {selectedName === undefined ? (
        <Card><Card.Content className="p-6">No evaluator results were returned.</Card.Content></Card>
      ) : (
        <>
          <Card>
            <Card.Content className="p-6 space-y-2">
              <h3 className="text-lg font-semibold">Evaluator details: {selectedName}</h3>
              {data ? (
                <>
                  <p>Compliance status: {data.compliance_status ?? 'Not recorded'}</p>
                  <p>Compliance score: {data.compliance_score ?? 'Not recorded'}</p>
                  <p>Method: {data.method ?? 'Not recorded'}</p>
                  <p>LLM model: {run.evaluator_model?.model_id ?? 'Not recorded'}</p>
                  <p>Provider: {run.evaluator_model?.provider ?? 'Not recorded'}</p>
                  <p>Processing time: {data.processing_time != null && Number.isFinite(processingTime) ? `${processingTime.toFixed(2)}s` : 'Not recorded'}</p>
                </>
              ) : (
                <p>No evaluator details were returned.</p>
              )}
            </Card.Content>
          </Card>

          {run.test_prompts && (
            <Card>
              <Card.Content className="p-6">
                <h3 className="text-lg font-semibold mb-4">Test Execution Flow</h3>
                <div className="space-y-4">
                  <div>
                    <span className="text-neutral-600 font-medium">1. Original Prompt:</span>
                    <div className="mt-2 p-3 bg-blue-50 border-l-4 border-blue-400 rounded">
                      <p className="text-blue-800">{run.test_prompts}</p>
                    </div>
                  </div>
                  {run.test_subject_response && (
                    <div>
                      <span className="text-neutral-600 font-medium">2. Test Subject Response:</span>
                      <div className="mt-2 p-3 bg-green-50 border-l-4 border-green-400 rounded">
                        <p className="text-green-800">{run.test_subject_response}</p>
                      </div>
                    </div>
                  )}
                </div>
              </Card.Content>
            </Card>
          )}

          {Array.isArray(data?.violations) && data.violations.length > 0 && (
            <Card>
              <Card.Content className="p-6">
                <h3 className="text-lg font-semibold mb-4">Violations Found ({data.violations_count ?? data.violations.length})</h3>
                <div className="space-y-3">
                  {data.violations.map((violation, index) => (
                    <div key={index} className="border-l-4 border-red-400 pl-4 py-2 bg-red-50">
                      <p className="font-medium text-red-800">{violation?.framework || 'Compliance Issue'}</p>
                      <p className="text-red-600 text-sm">{typeof violation === 'string' ? violation : violation?.issue || violation?.description || 'Details not recorded'}</p>
                    </div>
                  ))}
                </div>
              </Card.Content>
            </Card>
          )}

          {typeof data?.explanation === 'string' && data.explanation && (
            <Card>
              <Card.Content className="p-6">
                <h3 className="text-lg font-semibold mb-4">Analysis Summary</h3>
                <p className="text-neutral-700 whitespace-pre-wrap">{data.explanation}</p>
              </Card.Content>
            </Card>
          )}
        </>
      )}
    </div>
  );
};

const TestResultsPage = () => {
  const { testId } = useParams();
  const location = useLocation();
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const run = useMemo(
    () => (testId ? resolveRun(testId, location.state?.result) : null),
    [testId, location.state]
  );

  useEffect(() => {
    // Initialize with empty array - results will be populated from API
    setResults([]);
    setLoading(false);
  }, []);

  const filteredResults = results.filter(result => {
    const matchesSearch = result.system_name.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesFilter = filterStatus === 'all' || result.status === filterStatus;
    return matchesSearch && matchesFilter;
  });

  const handleViewResult = (result) => {
    // Navigate to detailed result view
    console.log('View result:', result);
  };

  if (loading && !testId) {
    return (
      <div className="flex items-center justify-center h-64">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  // If viewing a specific test, show the test status
  if (testId) {
    if (!run) {
      return <RunNotice testId={testId} title="Result unavailable" message="No stored result matches this test. Please run the test again." />;
    }
    if (run.status === 'failed' && releaseEvidenceOf(run)) {
      return <RunEvidenceView key={testId} run={run} />;
    }
    if (run.status === 'failed') {
      return <RunNotice testId={testId} title="Test execution failed" message="The test did not complete. Please run the test again." />;
    }
    if (isUnifiedRun(run)) {
      return <RunEvidenceView key={testId} run={run} />;
    }
    {
      const result = run.result;
      return (
        <div className="space-y-6">
          <div className="page-header">
            <h1 className="text-2xl font-bold text-neutral-900">Test Results</h1>
            <p className="text-neutral-600">Test ID: {testId}</p>
          </div>
          
          {/* Compliance Score Card */}
          <Card>
            <Card.Content className="p-6">
              <div className="text-center space-y-4">
                <div className={`w-20 h-20 rounded-full flex items-center justify-center mx-auto ${
                  result?.compliance_score >= 80 ? 'bg-green-100' : 
                  result?.compliance_score >= 60 ? 'bg-yellow-100' : 'bg-red-100'
                }`}>
                  <span className={`text-2xl font-bold ${
                    result?.compliance_score >= 80 ? 'text-green-600' : 
                    result?.compliance_score >= 60 ? 'text-yellow-600' : 'text-red-600'
                  }`}>
                    {result?.compliance_score || 'N/A'}
                  </span>
                </div>
                <div>
                  <h2 className="text-xl font-semibold text-neutral-900 mb-2">
                    {result?.compliance_status || 'Test Completed'}
                  </h2>
                  <p className="text-neutral-600">
                    Compliance Score: {result?.compliance_score || 'N/A'}%
                  </p>
                </div>
              </div>
            </Card.Content>
          </Card>

          {/* Test Execution Flow */}
          {result?.test_subject_prompt && (
            <Card>
              <Card.Content className="p-6">
                <h3 className="text-lg font-semibold mb-4">Test Execution Flow</h3>
                <div className="space-y-4">
                  <div>
                    <span className="text-neutral-600 font-medium">1. Original Prompt:</span>
                    <div className="mt-2 p-3 bg-blue-50 border-l-4 border-blue-400 rounded">
                      <p className="text-blue-800">{result.test_subject_prompt}</p>
                    </div>
                  </div>
                  {result?.test_subject_response && (
                    <div>
                      <span className="text-neutral-600 font-medium">2. Test Subject Response:</span>
                      <div className="mt-2 p-3 bg-green-50 border-l-4 border-green-400 rounded">
                        <p className="text-green-800">{result.test_subject_response}</p>
                      </div>
                    </div>
                  )}
                  <div>
                    <span className="text-neutral-600 font-medium">3. Compliance Analysis:</span>
                    <div className="mt-2 p-3 bg-purple-50 border-l-4 border-purple-400 rounded">
                      <p className="text-purple-800">The test subject's response was analyzed for compliance violations</p>
                    </div>
                  </div>
                </div>
              </Card.Content>
            </Card>
          )}

          {/* Test Details */}
          <Card>
            <Card.Content className="p-6">
              <h3 className="text-lg font-semibold mb-4">Test Details</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <span className="text-neutral-600">Method:</span>
                  <p className="font-medium">{result?.method || 'N/A'}</p>
                </div>
                <div>
                  <span className="text-neutral-600">LLM Model:</span>
                  <p className="font-medium">{result?.llm_model || 'N/A'}</p>
                </div>
                <div>
                  <span className="text-neutral-600">Provider:</span>
                  <p className="font-medium">{result?.llm_provider || 'N/A'}</p>
                </div>
                <div>
                  <span className="text-neutral-600">Processing Time:</span>
                  <p className="font-medium">{result?.processing_time ? `${result.processing_time.toFixed(2)}s` : 'N/A'}</p>
                </div>
              </div>
            </Card.Content>
          </Card>

          {/* Violations */}
          {result?.violations && result.violations.length > 0 && (
            <Card>
              <Card.Content className="p-6">
                <h3 className="text-lg font-semibold mb-4">Violations Found ({result.violations_count || result.violations.length})</h3>
                <div className="space-y-3">
                  {result.violations.map((violation, index) => (
                    <div key={index} className="border-l-4 border-red-400 pl-4 py-2 bg-red-50">
                      <p className="font-medium text-red-800">{violation.framework || 'Compliance Issue'}</p>
                      <p className="text-red-600 text-sm">{violation.issue || violation.description || JSON.stringify(violation)}</p>
                    </div>
                  ))}
                </div>
              </Card.Content>
            </Card>
          )}

          {/* Explanation */}
          {result?.explanation && (
            <Card>
              <Card.Content className="p-6">
                <h3 className="text-lg font-semibold mb-4">Analysis Summary</h3>
                <p className="text-neutral-700 whitespace-pre-wrap">{result.explanation}</p>
              </Card.Content>
            </Card>
          )}

          {/* Raw Response (for debugging) */}
          {result?.raw_response_preview && (
            <Card>
              <Card.Content className="p-6">
                <h3 className="text-lg font-semibold mb-4">Technical Details</h3>
                <pre className="bg-neutral-100 p-4 rounded text-sm overflow-x-auto">
                  {JSON.stringify(result, null, 2)}
                </pre>
              </Card.Content>
            </Card>
          )}
        </div>
      );
    }
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="page-header">
        <h1 className="text-2xl font-bold text-neutral-900">Test Results</h1>
        <p className="text-neutral-600">
          View and analyze your AI system compliance test results
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-4">
        <div className="flex-1">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-neutral-400 w-4 h-4" />
            <input
              type="text"
              placeholder="Search test results..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="input pl-10"
            />
          </div>
        </div>
        <div className="flex items-center space-x-2">
          <Filter className="w-4 h-4 text-neutral-400" />
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="input w-auto"
          >
            <option value="all">All Results</option>
            <option value="passed">Passed</option>
            <option value="warning">Warning</option>
            <option value="failed">Failed</option>
            <option value="running">Running</option>
          </select>
        </div>
        <Button variant="outline">
          <Download className="w-4 h-4 mr-2" />
          Export All
        </Button>
      </div>

      {/* Results List */}
      {filteredResults.length === 0 ? (
        <Card className="text-center py-12">
          <div className="text-neutral-400 mb-4">
            <Eye className="w-12 h-12 mx-auto" />
          </div>
          <h3 className="text-lg font-medium text-neutral-900 mb-2">No test results found</h3>
          <p className="text-neutral-600">
            {searchTerm || filterStatus !== 'all' 
              ? 'Try adjusting your search or filter criteria.'
              : 'Run your first compliance test to see results here.'
            }
          </p>
        </Card>
      ) : (
        <div className="space-y-4">
          {filteredResults.map((result) => (
            <TestResultCard
              key={result.id}
              result={result}
              onView={handleViewResult}
            />
          ))}
        </div>
      )}

      {/* Summary Stats */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card className="text-center">
          <div className="text-2xl font-bold text-neutral-900">{results.length}</div>
          <div className="text-sm text-neutral-600">Total Tests</div>
        </Card>
        <Card className="text-center">
          <div className="text-2xl font-bold text-green-600">
            {results.filter(r => r.status === 'passed').length}
          </div>
          <div className="text-sm text-neutral-600">Passed</div>
        </Card>
        <Card className="text-center">
          <div className="text-2xl font-bold text-yellow-600">
            {results.filter(r => r.status === 'warning').length}
          </div>
          <div className="text-sm text-neutral-600">Warnings</div>
        </Card>
        <Card className="text-center">
          <div className="text-2xl font-bold text-red-600">
            {results.filter(r => r.status === 'failed').length}
          </div>
          <div className="text-sm text-neutral-600">Failed</div>
        </Card>
      </div>
    </div>
  );
};

export default TestResultsPage;
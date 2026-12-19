import { useEffect, useMemo, useState } from 'react';
import { getJson } from '../lib/api';
import type { AssuranceStatus, Finding } from '../lib/api';

import './ChangeApprovalWizard.css';

interface Props {
  findings: Finding[];
  onClose: () => void;
}

interface ImpactResult {
  source: {
    id: string;
    name: string;
    componentType: string;
    pipelineStage: string | null;
  };
  affected: {
    id: string;
    name: string;
    componentType: string;
    pipelineStage: string | null;
  }[];
}

type Decision =
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'REQUESTED_CHANGES';

const statusPriority: Record<AssuranceStatus, number> = {
  CRITICAL: 0,
  WARNING: 1,
  UNKNOWN: 2,
  HEALTHY: 3,
};

export default function ChangeApprovalWizard({
  findings,
  onClose,
}: Props) {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const [title, setTitle] = useState('Upgrade shared collector');
  const [owner, setOwner] = useState('SOC Engineering');
  const [targetComponentId, setTargetComponentId] = useState('');
  const [plannedStart, setPlannedStart] = useState('');
  const [plannedEnd, setPlannedEnd] = useState('');
  const [expectedImpact, setExpectedImpact] = useState(
    'Temporary interruption to log collection may occur.',
  );

  const [impact, setImpact] = useState<ImpactResult | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactError, setImpactError] = useState('');

  const [decision, setDecision] =
    useState<Decision>('PENDING_APPROVAL');

  const [approvalComment, setApprovalComment] = useState('');

  const components = useMemo(() => {
    const unique = new Map<
      string,
      {
        id: string;
        name: string;
      }
    >();

    for (const finding of findings) {
      if (
        finding.componentId &&
        finding.component &&
        !unique.has(finding.componentId)
      ) {
        unique.set(finding.componentId, {
          id: finding.componentId,
          name: finding.component,
        });
      }
    }

    return [...unique.values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }, [findings]);

  useEffect(() => {
    if (targetComponentId || components.length === 0) return;

    const collector =
      components.find((component) =>
        component.name.toUpperCase().includes('COLLECTOR'),
      ) ?? components[0];

    setTargetComponentId(collector.id);
  }, [components, targetComponentId]);

  useEffect(() => {
    if (step === 1 || !targetComponentId) return;

    const controller = new AbortController();

    async function loadImpact() {
      setImpactLoading(true);
      setImpactError('');

      try {
        const result = await getJson<ImpactResult>(
          `/impact/${targetComponentId}`,
          controller.signal,
        );

        setImpact(result);
      } catch (cause) {
        setImpact(null);

        setImpactError(
          cause instanceof Error
            ? cause.message
            : 'Could not calculate dependency impact.',
        );
      } finally {
        setImpactLoading(false);
      }
    }

    void loadImpact();

    return () => controller.abort();
  }, [step, targetComponentId]);

  const targetFindings = findings
    .filter(
      (finding) =>
        finding.componentId === targetComponentId,
    )
    .sort(
      (a, b) =>
        statusPriority[a.status] -
        statusPriority[b.status],
    );

  const targetFinding = targetFindings[0];

  const impactedIds = new Set<string>();

  if (targetComponentId) {
    impactedIds.add(targetComponentId);
  }

  for (const component of impact?.affected ?? []) {
    impactedIds.add(component.id);
  }

  const affectedCustomers = [
    ...new Set(
      findings
        .filter(
          (finding) =>
            finding.componentId &&
            impactedIds.has(finding.componentId),
        )
        .map((finding) => finding.customer)
        .filter(
          (value): value is string => Boolean(value),
        ),
    ),
  ];

  const affectedServices = [
    ...new Set(
      findings
        .filter(
          (finding) =>
            finding.componentId &&
            impactedIds.has(finding.componentId),
        )
        .map((finding) => finding.service)
        .filter(
          (value): value is string => Boolean(value),
        ),
    ),
  ];

  const impactedFindings = findings
    .filter(
      (finding) =>
        finding.componentId &&
        impactedIds.has(finding.componentId),
    )
    .sort(
      (a, b) =>
        statusPriority[a.status] -
        statusPriority[b.status],
    );

  const activeProblems = impactedFindings.filter(
    (finding) => finding.status !== 'HEALTHY',
  );

  const decisionLabel = decision.replaceAll('_', ' ');

  return (
    <div className="change-overlay">
      <div className="change-modal">
        <div className="change-header">
          <div>
            <p className="eyebrow">
              PROPOSED MANAGEMENT WORKFLOW
            </p>

            <h2>Change Approval</h2>

            <p className="muted">
              Review operational impact before approving
              a production change.
            </p>
          </div>

          <button
            className="change-close"
            onClick={onClose}
            aria-label="Close change approval"
          >
            ×
          </button>
        </div>

        <div className="change-steps">
          <button
            className={step === 1 ? 'active' : ''}
            onClick={() => setStep(1)}
          >
            <span>1</span>
            Change Request
          </button>

          <div className="change-step-line" />

          <button
            className={step === 2 ? 'active' : ''}
            onClick={() => setStep(2)}
            disabled={!targetComponentId}
          >
            <span>2</span>
            Impact Review
          </button>

          <div className="change-step-line" />

          <button
            className={step === 3 ? 'active' : ''}
            onClick={() => setStep(3)}
            disabled={!impact}
          >
            <span>3</span>
            Approval
          </button>
        </div>

        {step === 1 && (
          <div className="change-body">
            <div className="change-section-heading">
              <div>
                <span className="change-section-number">01</span>
                <div>
                  <h3>Change request</h3>
                  <p>
                    Define what will change and when.
                  </p>
                </div>
              </div>

              <span className="change-status pending">
                DRAFT
              </span>
            </div>

            <div className="change-form-grid">
              <label className="change-field full">
                <span>Change title</span>

                <input
                  value={title}
                  onChange={(event) =>
                    setTitle(event.target.value)
                  }
                />
              </label>

              <label className="change-field">
                <span>Owner / Team</span>

                <input
                  value={owner}
                  onChange={(event) =>
                    setOwner(event.target.value)
                  }
                />
              </label>

              <label className="change-field">
                <span>Target component</span>

                <select
                  value={targetComponentId}
                  onChange={(event) =>
                    setTargetComponentId(
                      event.target.value,
                    )
                  }
                >
                  {components.map((component) => (
                    <option
                      key={component.id}
                      value={component.id}
                    >
                      {component.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="change-field">
                <span>Planned start</span>

                <input
                  type="datetime-local"
                  value={plannedStart}
                  onChange={(event) =>
                    setPlannedStart(event.target.value)
                  }
                />
              </label>

              <label className="change-field">
                <span>Planned end</span>

                <input
                  type="datetime-local"
                  value={plannedEnd}
                  onChange={(event) =>
                    setPlannedEnd(event.target.value)
                  }
                />
              </label>

              <label className="change-field full">
                <span>Expected impact</span>

                <textarea
                  rows={4}
                  value={expectedImpact}
                  onChange={(event) =>
                    setExpectedImpact(
                      event.target.value,
                    )
                  }
                />
              </label>
            </div>

            <div className="change-footer">
              <div className="change-help">
                OpsX will use the selected component
                to calculate dependency impact.
              </div>

              <button
                className="change-primary"
                disabled={
                  !title.trim() ||
                  !owner.trim() ||
                  !targetComponentId
                }
                onClick={() => setStep(2)}
              >
                Analyze impact →
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="change-body">
            <div className="change-section-heading">
              <div>
                <span className="change-section-number">02</span>

                <div>
                  <h3>Operational impact review</h3>
                  <p>
                    OpsX checks dependencies and the current
                    assurance state.
                  </p>
                </div>
              </div>

              <span className="change-status pending">
                ANALYSIS
              </span>
            </div>

            {impactLoading && (
              <div className="change-loading">
                Calculating dependency impact…
              </div>
            )}

            {impactError && (
              <div className="change-error">
                {impactError}
              </div>
            )}

            {impact && !impactLoading && (
              <>
                <div className="impact-summary-grid">
                  <article>
                    <span>Target</span>
                    <strong>{impact.source.name}</strong>
                    <small>
                      {impact.source.pipelineStage ??
                        impact.source.componentType}
                    </small>
                  </article>

                  <article>
                    <span>Customers</span>
                    <strong>
                      {affectedCustomers.length}
                    </strong>
                    <small>potentially affected</small>
                  </article>

                  <article>
                    <span>Services</span>
                    <strong>
                      {affectedServices.length}
                    </strong>
                    <small>potentially affected</small>
                  </article>

                  <article>
                    <span>Components</span>
                    <strong>
                      {impact.affected.length}
                    </strong>
                    <small>mapped dependents</small>
                  </article>
                </div>

                <div className="change-two-column">
                  <div className="change-review-card">
                    <span className="change-card-label">
                      DEPENDENCY IMPACT
                    </span>

                    <h4>
                      Potentially affected components
                    </h4>

                    <div className="impact-component-list">
                      {impact.affected.length === 0 && (
                        <p className="muted">
                          No dependent components are
                          currently mapped.
                        </p>
                      )}

                      {impact.affected.map(
                        (component) => (
                          <div
                            key={component.id}
                            className="impact-component"
                          >
                            <div>
                              <strong>
                                {component.name}
                              </strong>

                              <span>
                                {component.pipelineStage ??
                                  component.componentType}
                              </span>
                            </div>

                            <span>Potential impact</span>
                          </div>
                        ),
                      )}
                    </div>
                  </div>

                  <div className="change-review-card">
                    <span className="change-card-label">
                      CURRENT STATE
                    </span>

                    <h4>
                      Operational conditions
                    </h4>

                    <div className="impact-component-list">
                      {targetFinding && (
                        <div className="impact-component">
                          <div>
                            <strong>
                              {targetFinding.component}
                            </strong>

                            <span>
                              Target component
                            </span>
                          </div>

                          <span
                            className={`badge ${targetFinding.status.toLowerCase()}`}
                          >
                            {targetFinding.status}
                          </span>
                        </div>
                      )}

                      {activeProblems
                        .filter(
                          (finding) =>
                            finding.componentId !==
                            targetComponentId,
                        )
                        .slice(0, 5)
                        .map((finding) => (
                          <div
                            key={finding.id}
                            className="impact-component"
                          >
                            <div>
                              <strong>
                                {finding.component}
                              </strong>

                              <span>
                                {finding.reason}
                              </span>
                            </div>

                            <span
                              className={`badge ${finding.status.toLowerCase()}`}
                            >
                              {finding.status}
                            </span>
                          </div>
                        ))}

                      {activeProblems.length === 0 && (
                        <p className="muted">
                          No active assurance issues are
                          currently mapped to this impact
                          scope.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="change-context-note">
                  <strong>Expected impact</strong>
                  <span>{expectedImpact}</span>
                </div>

                <div className="change-context-note">
                  <strong>Important</strong>
                  <span>
                    Dependency impact represents modeled
                    exposure. It does not confirm that an
                    outage will occur.
                  </span>
                </div>
              </>
            )}

            <div className="change-footer">
              <button
                className="change-secondary"
                onClick={() => setStep(1)}
              >
                ← Back
              </button>

              <button
                className="change-primary"
                disabled={!impact}
                onClick={() => {
                  setDecision('PENDING_APPROVAL');
                  setStep(3);
                }}
              >
                Submit for approval →
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="change-body">
            <div className="change-section-heading">
              <div>
                <span className="change-section-number">03</span>

                <div>
                  <h3>Management approval</h3>
                  <p>
                    Review the request and record a decision.
                  </p>
                </div>
              </div>

              <span
                className={`change-status ${decision.toLowerCase()}`}
              >
                {decisionLabel}
              </span>
            </div>

            <div className="approval-overview">
              <div>
                <span>Change ID</span>
                <strong>CHG-DEMO-001</strong>
              </div>

              <div>
                <span>Change</span>
                <strong>{title}</strong>
              </div>

              <div>
                <span>Owner</span>
                <strong>{owner}</strong>
              </div>

              <div>
                <span>Target</span>
                <strong>
                  {impact?.source.name ?? 'Unavailable'}
                </strong>
              </div>

              <div>
                <span>Customers affected</span>
                <strong>{affectedCustomers.length}</strong>
              </div>

              <div>
                <span>Components affected</span>
                <strong>
                  {impact?.affected.length ?? 0}
                </strong>
              </div>
            </div>

            <div className="approval-window">
              <div>
                <span>Planned start</span>
                <strong>
                  {plannedStart || 'Not specified'}
                </strong>
              </div>

              <div className="approval-arrow">→</div>

              <div>
                <span>Planned end</span>
                <strong>
                  {plannedEnd || 'Not specified'}
                </strong>
              </div>
            </div>

            {activeProblems.length > 0 && (
              <div className="approval-warning">
                <strong>
                  Existing operational issues detected
                </strong>

                <span>
                  {activeProblems.length} non-healthy
                  assurance finding
                  {activeProblems.length === 1
                    ? ''
                    : 's'}{' '}
                  exist within the modeled impact scope.
                </span>
              </div>
            )}

            <label className="change-field full">
              <span>Approver comment</span>

              <textarea
                rows={4}
                placeholder="Add approval notes or required changes..."
                value={approvalComment}
                onChange={(event) =>
                  setApprovalComment(event.target.value)
                }
              />
            </label>

            <div className="approval-actions">
              <button
                className="change-reject"
                onClick={() =>
                  setDecision('REJECTED')
                }
              >
                Reject
              </button>

              <button
                className="change-request"
                onClick={() =>
                  setDecision('REQUESTED_CHANGES')
                }
              >
                Request changes
              </button>

              <button
                className="change-approve"
                onClick={() =>
                  setDecision('APPROVED')
                }
              >
                Approve
              </button>
            </div>

            {decision !== 'PENDING_APPROVAL' && (
              <div className="decision-result">
                <div>
                  <span>Decision</span>
                  <strong>{decisionLabel}</strong>
                </div>

                <div>
                  <span>Comment</span>
                  <strong>
                    {approvalComment ||
                      'No comment provided.'}
                  </strong>
                </div>

                <small>
                  Demo workflow only — persistence and
                  authenticated approver identity will be
                  added after workflow approval.
                </small>
              </div>
            )}

            <div className="change-footer">
              <button
                className="change-secondary"
                onClick={() => setStep(2)}
              >
                ← Impact review
              </button>

              <button
                className="change-secondary"
                onClick={onClose}
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

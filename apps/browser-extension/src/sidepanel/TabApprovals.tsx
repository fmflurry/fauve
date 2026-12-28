import type { TabAsks, TabDecision } from '../core/tab-approvals';

type Props = {
  readonly asks: TabAsks;
  readonly onDecide: (id: string, decision: TabDecision) => void;
};

export function TabApprovals({ asks, onDecide }: Props) {
  const [first, ...rest] = asks.asks;
  if (first === undefined) {
    return null;
  }
  const running = asks.running === first.id;
  return (
    <section className="tab-asks" aria-label="Browser actions waiting for you">
      <div className="tab-ask" role="alertdialog" aria-labelledby={`ask-${first.id}`}>
        <div className="tab-ask-who" id={`ask-${first.id}`}>
          {first.botName.length > 0 ? first.botName : 'An agent'} wants to use this browser
        </div>
        <div className="tab-ask-what">{first.summary}</div>
        {first.where !== null && <div className="tab-ask-where">on {first.where}</div>}
        {running ? (
          <p className="muted tab-ask-running" role="status">
            Running…
          </p>
        ) : (
          <div className="row">
            <button type="button" className="primary" onClick={() => onDecide(first.id, 'allow')}>
              Allow once
            </button>
            <button type="button" onClick={() => onDecide(first.id, 'deny')}>
              Deny
            </button>
          </div>
        )}
      </div>
      {rest.length > 0 && (
        <p className="muted tab-ask-more">
          {rest.length === 1 ? 'One more action waits.' : `${rest.length} more actions wait.`}
        </p>
      )}
    </section>
  );
}

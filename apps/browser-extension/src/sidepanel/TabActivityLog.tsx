import type { TabActivity } from '../core/tab-activity';

type Props = {
  readonly activity: readonly TabActivity[];
  readonly timeZone?: string;
};

function clock(at: number, timeZone: string | undefined): string {
  return new Date(at).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    ...(timeZone === undefined ? {} : { timeZone }),
  });
}

export function TabActivityLog({ activity, timeZone }: Props) {
  const latest = activity[0];
  if (latest === undefined) {
    return null;
  }
  const failed = activity.filter((entry) => entry.outcome === 'error').length;
  return (
    <details className="tab-activity">
      <summary>
        <span className="tab-activity-title">Browser activity</span>
        <span className="muted">
          {' '}
          · {activity.length} {activity.length === 1 ? 'action' : 'actions'}
          {failed > 0 ? `, ${failed} failed` : ''} · last: {latest.action}
        </span>
      </summary>
      <ol className="tab-activity-list" aria-label="Recent browser actions">
        {activity.map((entry) => (
          <li key={entry.id} className={`tab-activity-entry ${entry.outcome}`}>
            <time dateTime={new Date(entry.at).toISOString()}>{clock(entry.at, timeZone)}</time>
            <span className="tab-activity-action">
              {entry.botName.length > 0 ? `${entry.botName}: ` : ''}
              {entry.action}
            </span>
            <span className="tab-activity-origin muted">{entry.origin ?? 'no web page'}</span>
            <span className="tab-activity-outcome" role="status">
              {entry.outcome === 'running' ? 'Running…' : entry.outcome === 'ok' ? 'OK' : 'Error'}
            </span>
            {entry.error !== null && <span className="tab-activity-error">{entry.error}</span>}
          </li>
        ))}
      </ol>
    </details>
  );
}

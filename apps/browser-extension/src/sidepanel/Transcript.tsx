import {
  isAtBottom,
  mapMarkerLine,
  mapMarkerUrl,
  splitInterfaces,
  uiMapLinkLabel,
  uiSpecMaps,
  type Approval,
  type ChatMessage,
  type MessageAttachment,
  type UiMapData,
  StickToBottom,
  watchReaderScroll,
} from '@fauve/shared';
import { fileSize } from '../core/owner-file';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Transcript as TranscriptState } from '../core/chat-turn';
import { readPageMessage, type PageMessage } from '../core/page-fence';
import { renderMarkdown } from './markdown';

function PageMessageCard({ page }: { readonly page: PageMessage }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="page-card sent">
      <div className="page-title">{page.title.length > 0 ? page.title : page.address}</div>
      <div className="page-url">{page.address}</div>
      <button type="button" className="link" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? 'Hide page text' : 'Show page text'}
      </button>
      {open && <pre className="page-text">{page.body}</pre>}
    </div>
  );
}

export function replyMaps(content: string): UiMapData[] {
  if (!content.includes('fauve-ui')) {
    return [];
  }
  return splitInterfaces(content).flatMap((segment) =>
    segment.kind === 'ui' && segment.spec !== null ? uiSpecMaps(segment.spec) : [],
  );
}

function MapLink({ url }: { readonly url: string | null }) {
  const href = mapMarkerUrl(url);
  return href === null ? null : (
    <a className="map-link" href={href} target="_blank" rel="noopener noreferrer">
      {uiMapLinkLabel}
    </a>
  );
}

function MapPlaces({ map }: { readonly map: UiMapData }) {
  return (
    <div className="map-places">
      <div className="map-places-title">
        Map: {map.markers.length} {map.markers.length === 1 ? 'place' : 'places'}
      </div>
      <ul>
        {map.markers.map((marker, index) => (
          <li key={index}>
            <span className="map-dot" style={{ background: marker.color }} aria-hidden="true" />
            {mapMarkerLine(marker, map.legend)}
            <MapLink url={marker.url} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Markdown({ content }: { readonly content: string }) {
  const html = useMemo(() => renderMarkdown(content), [content]);
  const maps = useMemo(() => replyMaps(content), [content]);
  return (
    <>
      <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
      {maps.map((map, index) => (
        <MapPlaces key={index} map={map} />
      ))}
    </>
  );
}

function MessageBody({ content, role }: { readonly content: string; readonly role: string }) {
  if (role === 'assistant') {
    return <Markdown content={content} />;
  }
  const page = role === 'user' ? readPageMessage(content) : null;
  if (page === null) {
    return <div className="text">{content}</div>;
  }
  return (
    <>
      {page.ownerText.length > 0 && <div className="text">{page.ownerText}</div>}
      <PageMessageCard page={page} />
    </>
  );
}

export function attachmentUrl(baseUrl: string, file: MessageAttachment): string {
  return `${baseUrl}/v1/attachments/${encodeURIComponent(file.id)}?token=${encodeURIComponent(file.token)}`;
}

function Attachments({
  files,
  baseUrl,
}: {
  readonly files: readonly MessageAttachment[];
  readonly baseUrl: string;
}) {
  return (
    <div className="attachments">
      {files.map((file) => {
        const url = attachmentUrl(baseUrl, file);
        return file.kind === 'image' ? (
          <a key={file.id} href={url} target="_blank" rel="noopener noreferrer" title={file.name}>
            <img
              className="attachment-image"
              src={url}
              alt={file.name}
              referrerPolicy="no-referrer"
            />
          </a>
        ) : (
          <a
            key={file.id}
            className="file-chip sent"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="file-name">📎 {file.name}</span>
            <span className="meta">{fileSize(file.size)}</span>
          </a>
        );
      })}
    </div>
  );
}

function Row({ message, baseUrl }: { readonly message: ChatMessage; readonly baseUrl: string }) {
  const files = message.attachments ?? [];
  return (
    <li className={`message ${message.role}`}>
      <MessageBody content={message.content} role={message.role} />
      {files.length > 0 && <Attachments files={files} baseUrl={baseUrl} />}
    </li>
  );
}

function ApprovalCard({
  approval,
  onDecide,
}: {
  readonly approval: Approval;
  readonly onDecide: (decision: 'approve_once' | 'deny') => void;
}) {
  return (
    <li className="approval">
      <div className="approval-title">The agent asks to run {approval.action}</div>
      <pre className="approval-args">{approval.argsSummary}</pre>
      <div className="row">
        <button type="button" className="primary" onClick={() => onDecide('approve_once')}>
          Approve once
        </button>
        <button type="button" onClick={() => onDecide('deny')}>
          Deny
        </button>
      </div>
    </li>
  );
}

export function TranscriptView({
  transcript,
  onDecide,
  baseUrl = '',
}: {
  readonly transcript: TranscriptState;
  readonly onDecide: (decision: 'approve_once' | 'deny') => void;
  readonly baseUrl?: string;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const stick = useRef(new StickToBottom()).current;
  const [away, setAway] = useState(false);
  const { messages, pending, draft, approval, status } = transcript;

  const pin = (): void => {
    const element = box.current;
    if (element !== null && stick.shouldPin) {
      element.scrollTop = element.scrollHeight;
      stick.placed(element);
    }
    if (element !== null) {
      setAway(!isAtBottom(element));
    }
  };

  useEffect(() => {
    const element = box.current;
    if (element === null) {
      return;
    }
    const stop = watchReaderScroll(element, stick, () => setAway(!isAtBottom(element)));
    const grown = typeof ResizeObserver === 'function' ? new ResizeObserver(() => pin()) : null;
    const list = element.querySelector('ol');
    if (list !== null) {
      grown?.observe(list);
    }
    return () => {
      stop();
      grown?.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    if (pending !== null) {
      stick.follow();
    }
  }, [pending, stick]);

  useLayoutEffect(pin, [messages.length, pending, draft, approval, status]);

  const jumpToLatest = (): void => {
    const element = box.current;
    if (element !== null) {
      element.scrollTop = element.scrollHeight;
      stick.jumped(element);
      setAway(!isAtBottom(element));
    }
  };

  return (
    <div className="transcript" ref={box}>
      {messages.length === 0 && pending === null && (
        <p className="muted center">No messages yet. Say hello.</p>
      )}
      <ol>
        {messages.map((message) => (
          <Row key={message.id} message={message} baseUrl={baseUrl} />
        ))}
        {pending !== null && (
          <li className="message user pending">
            <MessageBody content={pending.content} role="user" />
            <div className="meta">Sending…</div>
          </li>
        )}
        {draft.length > 0 && (
          <li className="message assistant streaming">
            <Markdown content={draft} />
          </li>
        )}
        {approval !== null && <ApprovalCard approval={approval} onDecide={onDecide} />}
      </ol>
      {status !== null && <p className="turn-status">{status}</p>}
      {away && (
        <button type="button" className="jump-latest" onClick={jumpToLatest}>
          {draft.length > 0 ? 'New reply ↓' : 'Jump to latest ↓'}
        </button>
      )}
    </div>
  );
}

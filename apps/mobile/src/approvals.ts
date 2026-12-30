import { parseApproval, type Approval, type ApprovalDecisionName } from '@fauve/shared';
import { authHeaders, requestJson } from './gateway-json';
import type { FetchLike } from './load-bots';

export async function loadApprovals(
  baseUrl: string,
  token: string,
  fetchImpl: FetchLike = fetch,
): Promise<Approval[]> {
  const payload = await requestJson(baseUrl, '/v1/approvals?status=pending', fetchImpl, {
    headers: authHeaders(token),
  });
  if (!isRecord(payload) || !Array.isArray(payload['approvals'])) {
    throw new Error('Approval list is invalid');
  }
  return payload['approvals'].map((item) => {
    const parsed = parseApproval(item);
    if (!parsed.success) {
      throw new Error('Approval list is invalid');
    }
    return parsed.data;
  });
}

export async function decideApproval(
  baseUrl: string,
  token: string,
  approvalId: string,
  decision: ApprovalDecisionName,
  fetchImpl: FetchLike = fetch,
): Promise<Approval> {
  const payload = await requestJson(
    baseUrl,
    `/v1/approvals/${encodeURIComponent(approvalId)}`,
    fetchImpl,
    {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ decision }),
    },
  );
  const parsed = parseApproval(payload);
  if (!parsed.success) {
    throw new Error('Approval list is invalid');
  }
  return parsed.data;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

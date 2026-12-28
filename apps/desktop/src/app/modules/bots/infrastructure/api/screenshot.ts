export async function loadScreenshotBlob(
  baseUrl: string,
  token: string,
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Blob | null> {
  const headers = new Headers();
  const trimmed = token.trim();
  if (trimmed.length > 0) {
    headers.set('authorization', `Bearer ${trimmed}`);
  }
  const response = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/v1/screenshots/${id}`, {
    headers,
  });
  return response.ok ? response.blob() : null;
}

export async function loadScreenshot(
  baseUrl: string,
  token: string,
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const blob = await loadScreenshotBlob(baseUrl, token, id, fetchImpl);
  return blob === null ? null : URL.createObjectURL(blob);
}

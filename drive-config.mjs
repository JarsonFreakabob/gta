// Generated deployment config contains a public, referrer-restricted browser key.
export async function loadDriveConfig({fetchImpl = fetch} = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetchImpl(new URL('./drive-config.json', import.meta.url), {
      cache:'no-store', credentials:'omit', redirect:'error', signal:controller.signal,
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Could not load this site’s Google Drive configuration. Reload to retry.');
    const text = await response.text();
    if (text.length > 4096) throw new Error('Invalid Google Drive site configuration.');
    const config = JSON.parse(text);
    if (!config || typeof config.apiKey !== 'string' || !config.apiKey.trim() || config.apiKey.length > 200 || /[\u0000-\u001f\u007f]/.test(config.apiKey)) {
      throw new Error('Google Drive link loading is not configured for this site.');
    }
    return {apiKey:config.apiKey.trim()};
  } finally { clearTimeout(timer); }
}

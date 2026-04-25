/** Shown at http://host:port/ when the React admin bundle has not been built yet. */
export function remoteLandingPageHtml(port: number): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Broadcast — Remote API</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 42rem; margin: 2rem auto; padding: 0 1rem;
      background: #0f172a; color: #e2e8f0; line-height: 1.5; }
    code { background: #1e293b; padding: 0.15rem 0.35rem; border-radius: 4px; }
    a { color: #38bdf8; }
    ul { padding-left: 1.2rem; }
  </style>
</head>
<body>
  <h1>Remote API is running</h1>
  <p>The full admin UI (<strong>out/admin</strong>) was not found on disk, so you are seeing this fallback page.</p>
  <p><strong>Fix:</strong> from the project folder run:</p>
  <pre style="background:#1e293b;padding:1rem;border-radius:8px;overflow:auto"><code>npm run build</code></pre>
  <p>or only the admin bundle:</p>
  <pre style="background:#1e293b;padding:1rem;border-radius:8px;overflow:auto"><code>npx vite build --config vite.admin.config.ts</code></pre>
  <p>Then restart the Electron app and reload this page.</p>
  <hr style="border-color:#334155;margin:1.5rem 0" />
  <h2>Quick checks (no admin UI needed)</h2>
  <ul>
    <li><a href="/health">GET /health</a> — should return JSON <code>{"ok":true,...}</code></li>
    <li><a href="/api/meta">GET /api/meta</a> — public; shows port ${port}</li>
    <li>Authenticated JSON: <code>GET /api/queue</code> with header <code>Authorization: Bearer &lt;token from desktop app&gt;</code></li>
  </ul>
  <p class="muted">Token: Desktop app → <strong>Phase 4 — Remote API</strong> → <strong>Show API token</strong>.</p>
</body>
</html>`
}

// The server-rendered pages: device sign-in (type a code, confirm it) and
// errors. The consent page is public/consent.html. All in the home page's
// style (site/public/assets/site.css).

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export const STYLE = `
:root { --bg:#0d0f1c; --bg-2:#161a2e; --card:#1b2038; --line:#2c3354; --text:#f1f2f8; --muted:#a6acc8; --moon:#f3d36b; --danger:#ff6b6b; }
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; }
body { background: radial-gradient(circle at 82% 8%, rgba(243,211,107,.16), transparent 38%), linear-gradient(180deg, var(--bg), var(--bg-2)); color: var(--text); font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; line-height: 1.5; min-height: 100vh; }
main { max-width: 480px; margin: 0 auto; padding: 40px 16px; }
.brand { display: inline-flex; align-items: center; gap: 12px; color: var(--text); text-decoration: none; font-weight: 700; }
.moon { width: 32px; height: 32px; border-radius: 50%; background: radial-gradient(circle at 35% 35%, #fff4c4, var(--moon) 60%, #c9a43d); box-shadow: 0 0 30px rgba(243,211,107,.4); }
.panel { margin-top: 24px; background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 24px 22px; overflow-wrap: anywhere; }
h1 { margin: 0 0 8px; font-size: 26px; line-height: 1.2; }
p { margin: 0 0 14px; }
.muted { color: var(--muted); }
.error { color: var(--danger); font-weight: 600; }
.primary, .secondary { font: inherit; font-weight: 700; border-radius: 6px; padding: 12px 16px; cursor: pointer; min-height: 44px; }
.primary { color: #1a1405; background: var(--moon); border: 0; }
.primary:hover { background: #f7df8d; }
.secondary { color: var(--text); background: transparent; border: 1px solid var(--line); }
.primary:focus-visible, .secondary:focus-visible, input:focus-visible { outline: 3px solid var(--text); outline-offset: 2px; }
.primary[disabled], .secondary[disabled] { opacity: .6; cursor: progress; }
.actions { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 18px; }
.actions > * { flex: 1 1 160px; }
input[type=text] { font: inherit; font-size: 22px; letter-spacing: .1em; text-transform: uppercase; text-align: center; color: var(--text); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 10px 12px; width: 100%; }
.code { font-size: 26px; font-weight: 700; letter-spacing: .12em; text-align: center; margin: 8px 0 16px; }
`;

export function page(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${esc(title)} · Cheetah Moon Games</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<a class="brand" href="https://cheetahmoongames.com/"><span class="moon" aria-hidden="true"></span>Cheetah Moon Games</a>
<div class="panel">
${body}
</div>
</main>
</body>
</html>`;
}

// What the device pages show of an agent: its host (the only part of a
// client_id metadata document it can't make up) and the name it gives.
function agentLabel(client) {
  let host = '';
  try { host = new URL(client.clientId).host; } catch { /* not a URL */ }
  const name = client.clientName && client.clientName !== host ? `${client.clientName} (${host})` : host || client.clientId;
  return esc(name);
}

export function deviceSources() {
  return {
    // Typing the code an agent shows. Opening the page approves nothing.
    async userCodeInputSource(ctx, form, out, err) {
      let msg = '<p class="muted">Type the code your AI agent is showing you.</p>';
      if (err && (err.userCode || err.name === 'NoCodeError')) msg = '<p class="error" role="alert">That code isn\'t right. Check it and try again.</p>';
      else if (err && err.name === 'AbortedError') msg = '<p class="error" role="alert">That sign-in was stopped.</p>';
      else if (err) msg = '<p class="error" role="alert">Something went wrong. Try again.</p>';
      ctx.type = 'html';
      ctx.body = page('Connect an AI agent', `<h1>Connect an AI agent</h1>${msg}
${form.replace('<input ', '<input aria-label="Code" autocomplete="off" ')}
<div class="actions"><button class="primary" type="submit" form="op.deviceInputForm">Continue</button></div>`);
    },
    // Checking the code matches before going on to sign in and consent.
    async userCodeConfirmSource(ctx, form, client, deviceInfo, userCode) {
      ctx.type = 'html';
      ctx.body = page('Connect an AI agent', `<h1>Is this your agent?</h1>
<p><strong>${agentLabel(client)}</strong> wants to connect to your Cheetah Moon games.</p>
<p class="muted">Check this code is the one it's showing you:</p>
<p class="code">${esc(userCode)}</p>
<p class="muted">If you didn't start this, press Cancel.</p>
${form}
<div class="actions">
<button class="primary" type="submit" form="op.deviceConfirmForm">It matches, continue</button>
<button class="secondary" type="submit" form="op.deviceConfirmForm" value="yes" name="abort">Cancel</button>
</div>`);
    },
    async successSource(ctx) {
      ctx.type = 'html';
      ctx.body = page('Agent connected', `<h1>All done</h1>
<p>Your agent is connected. You can go back to it now, and close this page.</p>
<p class="muted">See or disconnect your agents on <a href="https://cheetahmoongames.com/profile" style="color:var(--moon)">your account page</a>.</p>`);
    },
  };
}

// An error from the library: its OAuth error code and description, never
// anything else about the request.
export function errorPage(out) {
  const code = typeof out?.error === 'string' ? out.error : 'server_error';
  const description = typeof out?.error_description === 'string' ? out.error_description : '';
  return page('Something went wrong', `<h1>That didn't work</h1>
<p>The AI agent's sign-in couldn't go ahead.</p>
<p class="muted">${esc(code)}${description ? `: ${esc(description)}` : ''}</p>`);
}

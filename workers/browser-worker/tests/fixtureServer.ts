import http from 'node:http';

// Valid 1x1 PNG pixel buffer (base64 decoded) for the working image scenario
const VALID_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

export interface FixtureServerHandle {
  baseUrl: string;
  close: () => Promise<void>;
}

/**
 * Local test website fixture containing all 9 required verification scenarios:
 * 1. Working navigation link (/about)
 * 2. Broken internal link (/missing -> HTTP 404)
 * 3. Working image (/ok.png)
 * 4. Missing image (/broken.png -> HTTP 404)
 * 5. Form with required-field validation (/form)
 * 6. Button triggering an actual DOM action (#action-btn)
 * 7. Non-visible element (#hidden-note display:none)
 * 8. JavaScript console error (/console-error)
 * 9. HTTP 500 error page (/error)
 * Plus duplicate links (deduplication test) and duplicate buttons (ambiguity test).
 */
export async function startFixtureServer(): Promise<FixtureServerHandle> {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;

    if (pathname === '/ok.png') {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': VALID_PNG_BUFFER.length });
      res.end(VALID_PNG_BUFFER);
      return;
    }

    if (pathname === '/broken.png') {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Image not found');
      return;
    }

    if (pathname === '/missing') {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>Not Found</title></head><body><h1>404 Missing Page</h1></body></html>');
      return;
    }

    if (pathname === '/error') {
      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><html><head><title>Server Error</title></head><body><h1>500 Internal Fixture Error</h1></body></html>'
      );
      return;
    }

    if (pathname === '/about') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>About Fixture</title></head>
  <body>
    <header><nav aria-label="Primary"><a href="/">Home</a></nav></header>
    <main>
      <h1>About Z-Test Fixture</h1>
      <section aria-label="Summary">
        <p>Working internal navigation page reached from home.</p>
        <a href="/form">Open Form</a>
      </section>
    </main>
  </body>
</html>`);
      return;
    }

    if (pathname === '/form') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Validation Form Fixture</title></head>
  <body>
    <main>
      <h1>Account Preferences</h1>
      <form id="pref-form" novalidate>
        <label for="email-input">Work Email</label>
        <input id="email-input" name="email" type="email" required placeholder="name@example.com" />

        <label for="role-select">Role</label>
        <select id="role-select" name="role">
          <option value="qa">QA Engineer</option>
          <option value="dev">Developer</option>
          <option value="pm">Product Manager</option>
        </select>

        <label for="alerts-check">Enable Alerts</label>
        <input id="alerts-check" name="alerts" type="checkbox" />

        <button id="submit-btn" type="submit">Save Preferences</button>
        <button id="disabled-btn" type="button" disabled>Locked Action</button>
      </form>
      <p id="form-result" data-testid="form-result" style="display:none;"></p>
    </main>
    <script>
      document.getElementById('pref-form').addEventListener('submit', function(e) {
        e.preventDefault();
        var email = document.getElementById('email-input').value.trim();
        var role = document.getElementById('role-select').value;
        var alerts = document.getElementById('alerts-check').checked;
        var out = document.getElementById('form-result');
        out.style.display = 'block';
        if (!email) {
          out.textContent = 'Validation failed: Work Email is required';
          return;
        }
        out.textContent = 'Saved: ' + email + ' (' + role + ', alerts=' + alerts + ')';
      });
    </script>
  </body>
</html>`);
      return;
    }

    if (pathname === '/console-error') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Console Error Fixture</title></head>
  <body>
    <main>
      <h1>Console Error Page</h1>
      <p>This page emits a deliberate console.error for verification.</p>
    </main>
    <script>
      console.error('Fixture console error triggered');
    </script>
  </body>
</html>`);
      return;
    }

    // Default home page with working + broken links, working + broken images, action button, hidden element, duplicates
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Z-Test Fixture Home</title></head>
  <body>
    <header>
      <nav aria-label="Primary">
        <a href="/about">About</a>
        <a href="/about/">About Duplicate Slash</a>
        <a href="/about#section">About Duplicate Hash</a>
        <a href="/form">Form</a>
        <a href="/console-error">Console Error</a>
        <a href="/missing">Broken Link</a>
        <a href="/error">Server Error</a>
      </nav>
    </header>
    <main>
      <h1>Z-Test Fixture Home</h1>
      <section aria-label="Media Check">
        <img src="/ok.png" alt="Valid Fixture Pixel" />
        <img src="/broken.png" alt="Broken Fixture Image" />
      </section>
      <section aria-label="Interactive Controls">
        <button id="action-btn" type="button" data-testid="action-btn">Trigger Action</button>
        <p id="action-output" data-testid="action-output">Idle</p>
        <p id="hidden-note" data-testid="hidden-note" style="display:none;">Hidden secret text</p>
      </section>
      <section aria-label="Ambiguity Check">
        <button type="button">Duplicate Action</button>
        <button type="button">Duplicate Action</button>
      </section>
    </main>
    <script>
      document.getElementById('action-btn').addEventListener('click', function() {
        document.getElementById('action-output').textContent = 'Action Executed';
      });
    </script>
  </body>
</html>`);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

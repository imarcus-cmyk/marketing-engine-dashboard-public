import http from 'node:http';
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 4173;
const host = process.env.HOST || '127.0.0.1';
const orchestratorRoot = process.env.MARKETING_ORCHESTRATOR_ROOT || path.resolve(__dirname, '..', 'Marketing-Orchestrator');
const orchestratorConfig = process.env.MARKETING_ORCHESTRATOR_CONFIG || path.join(orchestratorRoot, 'config', 'projects.json');
const projectRoot = (projectName, fallback) => {
  try {
    const config = JSON.parse(readFileSync(orchestratorConfig, 'utf8'));
    const projectPath = config.projects?.[projectName]?.path;
    return projectPath ? path.resolve(orchestratorRoot, projectPath) : fallback;
  } catch {
    return fallback;
  }
};

// Configure the data builder from the same project map the orchestrator uses.
process.env.AI_SOCIAL_ROOT ||= projectRoot('aiSocial', path.resolve(__dirname, '..', 'AI-Social-Media-Manager'));
process.env.WARMUP_ROOT ||= projectRoot('warmupMaster', path.resolve(__dirname, '..', 'Warmup Master'));
const { buildDashboardData } = await import('./scripts/build-data.mjs');

// Site-wide gate. When both are set, EVERY route (HTML, assets, APIs) requires
// HTTP Basic auth before anything is served. Leave unset to keep the site open.
const siteUsername = process.env.DASHBOARD_USERNAME || '';
const sitePassword = process.env.DASHBOARD_PASSWORD || '';
const siteAuthEnabled = Boolean(siteUsername && sitePassword);

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8'
};

const readCachedDashboardData = async () => {
  const candidates = [
    path.join(__dirname, 'data', 'dashboard-data.local.json'),
    path.join(__dirname, 'data', 'dashboard-data.json')
  ];

  for (const file of candidates) {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8'));
    } catch {
      // Try the next cache file.
    }
  }
  return null;
};

const send = (res, status, body, type = 'text/plain; charset=utf-8') => {
  res.writeHead(status, { 'Content-Type': type });
  res.end(body);
};

const matchesSecret = (provided, expected) => {
  const actual = Buffer.from(provided || '');
  const target = Buffer.from(expected);
  return actual.length === target.length && timingSafeEqual(actual, target);
};

const hasValidSiteCredentials = (authorization) => {
  if (!siteAuthEnabled) return true;
  if (typeof authorization !== 'string' || !authorization.startsWith('Basic ')) return false;
  try {
    const credentials = Buffer.from(authorization.slice(6), 'base64').toString('utf8');
    const separator = credentials.indexOf(':');
    if (separator < 0) return false;
    return matchesSecret(credentials.slice(0, separator), siteUsername)
      && matchesSecret(credentials.slice(separator + 1), sitePassword);
  } catch {
    return false;
  }
};

const serveFile = async (res, pathname) => {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.normalize(path.join(__dirname, safePath));
  if (!filePath.startsWith(__dirname)) {
    send(res, 403, 'Forbidden');
    return;
  }

  try {
    const body = await fs.readFile(filePath);
    send(res, 200, body, contentTypes[path.extname(filePath)] || 'application/octet-stream');
  } catch {
    send(res, 404, 'Not found');
  }
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/health') {
    send(res, 200, 'ok');
    return;
  }

  // Site-wide gate: block every other route until Basic credentials check out.
  if (!hasValidSiteCredentials(req.headers.authorization)) {
    res.setHeader('WWW-Authenticate', 'Basic realm="Marketing Engine Dashboard"');
    send(res, 401, 'Authentication required.');
    return;
  }

  if (url.pathname === '/api/dashboard') {
    try {
      const data = await buildDashboardData();
      if (!data.accounts?.length) {
        const cached = await readCachedDashboardData();
        if (cached) {
          send(res, 200, JSON.stringify({ ...cached, servedFromCache: true }), 'application/json; charset=utf-8');
          return;
        }
      }
      send(res, 200, JSON.stringify(data), 'application/json; charset=utf-8');
    } catch (error) {
      const cached = await readCachedDashboardData();
      if (cached) {
        send(res, 200, JSON.stringify({ ...cached, servedFromCache: true, cacheReason: error.message }), 'application/json; charset=utf-8');
        return;
      }
      send(res, 500, JSON.stringify({ error: error.message }), 'application/json; charset=utf-8');
    }
    return;
  }

  await serveFile(res, url.pathname);
});

server.listen(port, host, () => {
  console.log(`Marketing Engine Dashboard running at http://${host}:${port}`);
});

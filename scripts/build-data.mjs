import { promises as fs } from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.cwd());
const docs = path.resolve(root, '..');
const aiSocialRoot = process.env.AI_SOCIAL_ROOT || path.join(docs, 'AI-Social-Media-Manager');
const warmupRoot = process.env.WARMUP_ROOT || path.join(docs, 'Warmup Master');
const slackTranscriptPath = process.env.SLACK_TRANSCRIPT_PATH || path.join(root, 'data', 'slack-warmup-social-profiles.local.txt');
const dashboardDataPath = process.env.DASHBOARD_DATA_PATH || path.join(root, 'data', 'dashboard-data.local.json');
// Optional handle-import CSV. No default path: set IMPORTED_HANDLES_PATH to
// point at it, otherwise handle import is skipped.
const importedHandlesPath = process.env.IMPORTED_HANDLES_PATH || '';
const warmupPlanDays = 90;

// Blotato-connected accounts — source of truth is Blotato's "Connected accounts" list.
// Keyed by warmup profileId, loaded from an untracked local file so account
// identifiers never land in git. See data/profile-overrides.example.json.
const profileOverridesPath = process.env.PROFILE_OVERRIDES_PATH
  || path.join(root, 'data', 'profile-overrides.local.json');
let BLOTATO_ACCOUNTS = {};
const blotatoMeta = (account) => {
  const ids = [account.profileId, account.id, account.uid]
    .map((value) => String(value || '').replace(/^(warmup|ai-social):/, ''));
  return ids.map((id) => BLOTATO_ACCOUNTS[id]).find(Boolean) || null;
};
const blotatoStatus = (account) => {
  const meta = blotatoMeta(account);
  return { connected: Boolean(meta), group: meta?.group || null, connectedAt: meta?.connectedAt || null };
};

const platformKeywords = {
  instagram: ['instagram', 'insta', ' ig'],
  tiktok: ['tiktok', 'tik tok', 'tik-tok'],
  twitter: ['twitter', ' x ', 'x.com', 'tweet'],
  youtube: ['youtube', 'yt '],
  reddit: ['reddit']
};

const readJson = async (file, fallback) => {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
};

BLOTATO_ACCOUNTS = await readJson(profileOverridesPath, {});
if (!Object.keys(BLOTATO_ACCOUNTS).length) {
  console.warn(`!! no profile overrides at ${profileOverridesPath} — handles and Blotato groups will be blank.`);
}

const readText = async (file) => {
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return '';
  }
};

const readEnv = async (file) => {
  const text = await readText(file);
  return Object.fromEntries(text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && line.includes('='))
    .map((line) => {
      const index = line.indexOf('=');
      const key = line.slice(0, index).trim();
      const value = line.slice(index + 1).trim().replace(/^["']|["']$/g, '');
      return [key, value];
    }));
};

const listFiles = async (dir) => {
  try {
    return (await fs.readdir(dir)).map((name) => path.join(dir, name));
  } catch {
    return [];
  }
};

const latestFiles = async (dir, predicate, limit = 12) => {
  const files = (await listFiles(dir)).filter((file) => predicate(path.basename(file)));
  const stats = await Promise.all(files.map(async (file) => ({ file, stat: await fs.stat(file) })));
  return stats
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
    .slice(0, limit)
    .map(({ file }) => file);
};

const sumMetrics = (logs) => {
  const metrics = {};
  for (const log of logs) {
    for (const result of log.results || []) {
      for (const [key, value] of Object.entries(result.metrics || {})) {
        if (typeof value === 'number') metrics[key] = (metrics[key] || 0) + value;
      }
    }
  }
  return metrics;
};

const sumLogMetrics = (logs) => {
  const metrics = {};
  for (const log of logs) {
    const source = log.result?.metrics || log.metrics || {};
    for (const [key, value] of Object.entries(source)) {
      if (key === 'day') continue;
      if (typeof value === 'number') metrics[key] = (metrics[key] || 0) + value;
    }
  }
  return metrics;
};

const mergeMetrics = (...metricSets) => {
  const metrics = {};
  for (const set of metricSets) {
    for (const [key, value] of Object.entries(set || {})) {
      if (typeof value === 'number') metrics[key] = (metrics[key] || 0) + value;
    }
  }
  return metrics;
};

const readNdjson = async (file) => {
  const text = await readText(file);
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
};

const socialField = (entry, label) => entry.match(new RegExp(`^- \\*\\*${label}:\\*\\*\\s*(.+)$`, 'mi'))?.[1]?.trim() || '';

const sourceForGenerationMode = (mode) => mode === 'clone' ? 'AI Clone Generator' : 'Tango Marketing Engine';

const parsePublishedLog = async (file, { source, fallbackGroup }) => {
  const text = await readText(file);
  if (!text.trim()) return [];

  return text
    .split(/\n---\s*\n/g)
    .map((entry, index) => {
      if (!/\*\*Status:\*\*\s*Published\b/i.test(entry)) return null;
      const heading = entry.match(/^##\s+\[?([^\]\n]+)\]?\s+[—-]\s+(.+)$/m);
      const publishedAt = heading?.[1]?.trim() || '';
      const platform = socialField(entry, 'Platform').toLowerCase();
      const loggedSource = socialField(entry, 'Source');
      const twitterUrl = socialField(entry, 'Twitter') || socialField(entry, 'Twitter URL') || (platform === 'twitter' ? socialField(entry, 'Live URL') : '');
      const urls = Object.fromEntries([
        ['twitter', twitterUrl],
        ['youtube', socialField(entry, 'YouTube')],
        ['instagram', socialField(entry, 'Instagram')],
        ['tiktok', socialField(entry, 'TikTok')]
      ].filter(([, url]) => /^https?:\/\//i.test(url)));
      return {
        id: `${source}-${publishedAt}-${index}`,
        group: socialField(entry, 'Group') || fallbackGroup,
        source: ['AI Clone Generator', 'Tango Marketing Engine'].includes(loggedSource) ? loggedSource : source,
        publishedAt,
        type: heading?.[2]?.trim() || 'Published post',
        title: socialField(entry, 'YouTube title') || socialField(entry, 'Tweet') || socialField(entry, 'Copy') || heading?.[2]?.trim() || 'Published post',
        urls
      };
    })
    .filter(Boolean)
};

const loadStructuredPublishedPosts = async () => (await readNdjson(path.join(aiSocialRoot, 'outputs', 'preview_index.jsonl')))
  .filter((entry) => entry.status === 'published')
  .map((entry, index) => {
    const urls = Object.fromEntries([
      ['twitter', entry.live_urls?.twitter || entry.twitter_url || ''],
      ['youtube', entry.live_urls?.youtube || entry.youtube_url || ''],
      ['instagram', entry.live_urls?.instagram || ''],
      ['tiktok', entry.live_urls?.tiktok || '']
    ].filter(([, url]) => Boolean(url)));
    return {
      id: `structured-${entry.run_id || index}-${entry.recorded_at || ''}`,
      group: entry.group || null,
      source: sourceForGenerationMode(entry.generation_mode),
      publishedAt: entry.recorded_at || '',
      type: 'Published post',
      title: entry.youtube_title || entry.tweet || 'Published post',
      urls
    };
  });

const postIdentity = (post) => Object.values(post.urls || {}).find(Boolean)
  || `${post.source}|${post.group}|${post.title}|${post.publishedAt}`;

const loadPublishedPosts = async () => {
  const [groupPosts, tangoPosts, structuredPosts] = await Promise.all([
    parsePublishedLog(path.join(aiSocialRoot, 'trend-posts-log.md'), {
      source: 'Tango Marketing Engine',
      fallbackGroup: 'Group 1'
    }),
    parsePublishedLog(path.join(aiSocialRoot, 'tango-posts-log.md'), {
      source: 'Tango Marketing Engine',
      fallbackGroup: ''
    }),
    loadStructuredPublishedPosts()
  ]);
  const postsByIdentity = new Map();
  for (const post of [...groupPosts, ...tangoPosts]) postsByIdentity.set(postIdentity(post), post);
  for (const post of structuredPosts) {
    const existing = postsByIdentity.get(postIdentity(post));
    postsByIdentity.set(postIdentity(post), existing
      ? { ...existing, source: post.source, group: post.group || existing.group, urls: { ...existing.urls, ...post.urls } }
      : { ...post, group: post.group || 'Group 1' });
  }
  return [...postsByIdentity.values()].sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
};

const classifyProfile = (profile) => {
  const folder = (profile.folders || [])[0];
  if (folder) {
    const value = folder.toLowerCase();
    for (const [platform, keywords] of Object.entries(platformKeywords)) {
      if (keywords.some((keyword) => value.includes(keyword.trim()))) return platform;
    }
  }

  const name = ` ${(profile.name || '').toLowerCase()} `;
  for (const [platform, keywords] of Object.entries(platformKeywords)) {
    if (keywords.some((keyword) => name.includes(keyword))) return platform;
  }
  return 'unclassified';
};

const titleCase = (value) => value
  .split(/\s+/)
  .map((part) => part ? part[0].toUpperCase() + part.slice(1) : part)
  .join(' ');

const normalizeHandle = (value) => {
  const handle = String(value || '').trim();
  if (!handle) return null;
  return handle.startsWith('@') ? handle : `@${handle}`;
};

const firstHandle = (...values) => {
  for (const value of values.flat(Infinity)) {
    if (typeof value === 'string') {
      const handle = normalizeHandle(value);
      if (handle) return handle;
    }
  }
  return null;
};

const profileHandle = (profile) => firstHandle(
  profile.handle,
  profile.username,
  profile.userName,
  profile.login,
  profile.accountHandle,
  profile.accountName,
  profile.socialHandle,
  profile.socialUsername,
  profile.extra?.handle,
  profile.extra?.username,
  profile.metadata?.handle,
  profile.metadata?.username,
  profile.notes?.match(/(?:^|\s)@([a-z0-9._-]{2,})/i)?.[1]
);

const handleFromAccountName = (name, platform) => {
  const cleaned = String(name || '')
    .replace(new RegExp(`^${platform}\\b`, 'i'), '')
    .trim();
  if (!cleaned || /^#?\d/.test(cleaned) || /^june\b/i.test(cleaned)) return null;
  if (/\s/.test(cleaned)) return null;
  if (!/^[a-z0-9._-]{2,40}$/i.test(cleaned)) return null;
  return normalizeHandle(cleaned);
};

const parseCsvLine = (line) => {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      cells.push(cell);
      cell = '';
    } else {
      cell += char;
    }
  }
  cells.push(cell);
  return cells;
};

const importedProfileKey = (platform, month, dayValue) => {
  const day = Number(dayValue);
  if (!/^jun(?:e)?$/i.test(String(month || '')) && month !== '06') return null;
  if (!platform || !day) return null;
  return normalizeName(`${platform} june ${day}`);
};

const profileImportKey = (name) => normalizeName(String(name || '').replace(/\.\d+$/, ''));
const profileImportIndex = (name) => Math.max(0, Number(String(name || '').match(/\.(\d+)$/)?.[1] || 1) - 1);

const loadImportedHandles = async () => {
  const text = await readText(importedHandlesPath);
  const byProfileName = new Map();
  for (const line of text.split(/\r?\n/).slice(1)) {
    if (!line.trim()) continue;
    const [fileName, content] = parseCsvLine(line);
    const match = String(fileName || '').match(/^([A-Za-z]+)_(?:(\d{4})-(\d{2})-(\d{2})|([A-Za-z]+)_(\d{1,2}))/);
    if (!match) continue;
    const [, platform, , numericMonth, numericDay, namedMonth, namedDay] = match;
    const key = importedProfileKey(platform, numericMonth || namedMonth, numericDay || namedDay);
    const handle = normalizeHandle(content);
    if (!key || !handle) continue;
    if (!byProfileName.has(key)) byProfileName.set(key, []);
    byProfileName.get(key).push(handle);
  }

  return {
    get(profileName) {
      const key = profileImportKey(profileName);
      const handles = byProfileName.get(key) || [];
      return handles[profileImportIndex(profileName)] || null;
    }
  };
};

const loadSeedAccounts = async () => {
  const platformFiles = await listFiles(path.join(warmupRoot, 'src', 'platforms'));
  const byProfileId = new Map();
  for (const file of platformFiles.filter((item) => item.endsWith('.js'))) {
    const platform = path.basename(file, '.js');
    const text = await readText(file);
    for (const match of text.matchAll(/\{\s*profileId:\s*['"]([^'"]+)['"][^}]*name:\s*['"]([^'"]+)['"][^}]*\}/g)) {
      const [, profileId, name] = match;
      byProfileId.set(profileId, {
        profileId,
        name,
        handle: handleFromAccountName(name, platform)
      });
    }
  }
  return byProfileId;
};

const activeDays = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.max(0, Math.floor((Date.now() - date.getTime()) / 86400000));
};

const warmupProgress = (completedLogs, totalDays = warmupPlanDays) => {
  const value = Number(completedLogs);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(100, Math.round((value / totalDays) * 100));
};

const statusRank = { failed: 3, blocked: 2, skipped: 1, ok: 0, warmup: 0, active: 0, 'no-local-log': 0 };
const worstStatus = (statuses) => statuses.sort((a, b) => (statusRank[b] || 0) - (statusRank[a] || 0))[0] || 'active';

const normalizeName = (value) => String(value || '')
  .toLowerCase()
  .replace(/#(\d+)/g, '$1')
  .replace(/\b(\d+)(st|nd|rd|th)\b/g, '$1')
  .replace(/\byoutube\b/g, 'youtube')
  .replace(/\byt\b/g, 'youtube')
  .replace(/\btik tok\b/g, 'tiktok')
  .replace(/\btik-tok\b/g, 'tiktok')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim()
  .replace(/\s+/g, ' ');

const metricAliases = {
  bm: 'bookmarks',
  sub: 'subs',
  subs: 'subs',
  channels: 'channels',
  comments: 'comments',
  feed: 'feed',
  follow: 'follows',
  followback: 'followBacks',
  followbacks: 'followBacks',
  fyp: 'fyp',
  like: 'likes',
  popular: 'popular',
  profiles: 'profiles',
  read: 'read',
  reels: 'reels',
  scroll: 'scrolls',
  search: 'searches',
  shorts: 'shorts',
  stories: 'stories',
  story: 'stories',
  watch: 'watch',
  upvote: 'upvotes',
  join: 'joins',
  explore: 'explore'
};

const parseMetrics = (details) => {
  const metrics = {};
  const text = String(details || '').replace(/:[a-z_]+:/g, ' ');
  const patterns = [
    /(\d+)\s*\/\s*\d+\s+([a-z][a-z -]*)/gi,
    /([a-z][a-z -]*)\s+(\d+)\s*\/\s*\d+/gi,
    /(\d+)\s+([a-z][a-z -]*)/gi,
  ];

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const rawLabel = (Number.isFinite(Number(match[1])) ? match[2] : match[1])
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .pop();
      const value = Number(Number.isFinite(Number(match[1])) ? match[1] : match[2]);
      const key = metricAliases[rawLabel] || rawLabel;
      if (key && Number.isFinite(value)) metrics[key] = (metrics[key] || 0) + value;
    }
  }

  const day = text.match(/\bday\s+(\d+)\b/i);
  if (day) metrics.day = Number(day[1]);
  return metrics;
};

export const parseSlackTranscript = async () => {
  const text = await readText(slackTranscriptPath);
  if (!text.trim()) return [];

  const reports = [];
  let current = null;
  let sequence = 0;

  // Slack transcript carries the date in report headers (e.g. "Jun 10, 2026" or
  // "2026-06-05") and a per-message clock time ("APP  5:00 PM"). We carry the last
  // seen date forward to reports that only have a count in the header, advancing a
  // day whenever the clock wraps backward (PM -> next-morning AM).
  let baseDate = null;
  let dayOffset = 0;
  let lastMinutes = null;
  let pendingTime = null;

  const parseHeaderDate = (remainder) => {
    const cleaned = String(remainder || '').replace(/\s*\d+\s*\/\s*\d+.*$/, '').trim();
    // Only trust strict date formats the agent actually emits: ISO (2026-06-05)
    // or "Jun 8, 2026". Anything else (counts, status text) is not a date.
    const isDate = /^\d{4}-\d{2}-\d{2}$/.test(cleaned)
      || /^[A-Za-z]{3,9}\.?\s+\d{1,2},\s*\d{4}$/.test(cleaned);
    if (!isDate) return null;
    const date = new Date(cleaned);
    return Number.isNaN(date.getTime()) ? null : date;
  };

  const reportTimestamp = (remainder) => {
    const headerDate = parseHeaderDate(remainder);
    if (headerDate) {
      baseDate = headerDate;
      dayOffset = 0;
      lastMinutes = null;
    } else if (baseDate && pendingTime != null && lastMinutes != null && pendingTime < lastMinutes) {
      dayOffset += 1;
    }

    let generatedAt = null;
    if (baseDate) {
      const mins = pendingTime ?? 0;
      const dt = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + dayOffset, Math.floor(mins / 60), mins % 60);
      generatedAt = dt.toISOString();
    }
    if (pendingTime != null) lastMinutes = pendingTime;
    pendingTime = null;
    return generatedAt;
  };

  const startReport = (platform, title, generatedAt) => {
    current = { platform: titleCase(platform.toLowerCase()), title, entries: [], sequence: sequence++, generatedAt };
    reports.push(current);
  };

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    const timeMatch = line.match(/^(?:APP\s+)?(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
    if (timeMatch) {
      let hour = Number(timeMatch[1]);
      const minute = Number(timeMatch[2]);
      const ampm = timeMatch[3]?.toUpperCase();
      if (ampm === 'PM' && hour !== 12) hour += 12;
      if (ampm === 'AM' && hour === 12) hour = 0;
      pendingTime = hour * 60 + minute;
      continue;
    }

    const summaryHeader = line.match(/(?:@[^\s]+\s+)?(?::[a-z_]+:\s+)?([A-Za-z]+)\s+Warmup(?:\s+Summary)?\s+—\s+(.+)/i);
    const simpleHeader = line.match(/^([A-Za-z]+)\s+(?:\(TEST\)\s+)?warmup\s+—\s+(.+)/i);
    if (summaryHeader) {
      startReport(summaryHeader[1], `${summaryHeader[1]} warmup - ${summaryHeader[2]}`, reportTimestamp(summaryHeader[2]));
      continue;
    }
    if (simpleHeader) {
      startReport(simpleHeader[1], `${simpleHeader[1]} warmup - ${simpleHeader[2]}`, reportTimestamp(simpleHeader[2]));
      continue;
    }

    if (!current) continue;
    if (line.startsWith(':new:') || line.startsWith(':bar_chart:') || line.startsWith(':rotating_light:') || line.startsWith(':rocket:') || line.startsWith(':mortar_board:')) continue;

    let status = null;
    let body = null;
    if (line.startsWith('• ')) {
      body = line.slice(2).trim();
      if (body.includes(':x:') || /\bfailed\b/i.test(body)) status = 'failed';
      else if (body.includes(':warning:') || /\bblocked\b|\bunusable\b/i.test(body)) status = 'blocked';
      else if (body.includes(':fast_forward:') || /\bskipped\b|\bglobal time budget exceeded\b/i.test(body)) status = 'skipped';
      else status = 'ok';
      body = body.replace(/:(white_check_mark|x|warning|fast_forward):/g, '').trim();
    } else {
      const emoji = line.match(/^:(white_check_mark|x|warning|fast_forward):\s+(.+)/);
      if (!emoji) continue;
      status = {
        white_check_mark: 'ok',
        x: 'failed',
        warning: 'blocked',
        fast_forward: 'skipped'
      }[emoji[1]];
      body = emoji[2].trim();
    }

    const divider = body.includes(' — ') ? ' — ' : body.includes(' | ') ? ' | ' : null;
    const name = divider ? body.split(divider)[0].trim() : body.trim();
    const details = divider ? body.slice(body.indexOf(divider) + divider.length).trim() : '';
    if (!name || /^status:/i.test(name)) continue;

    current.entries.push({
      source: 'Slack',
      platform: current.platform,
      reportTitle: current.title,
      sequence: current.sequence,
      generatedAt: current.generatedAt,
      name,
      status,
      metrics: parseMetrics(details),
      text: `${current.title}\n${line}`
    });
  }

  return reports.flatMap((report) => report.entries);
};

const buildProfileMatcher = (profiles) => {
  const byName = new Map();
  const bySuffix = new Map();
  for (const profile of profiles) {
    byName.set(normalizeName(profile.name), profile.id);
    bySuffix.set(String(profile.id).slice(-4).toLowerCase(), profile.id);
    bySuffix.set(String(profile.id).slice(-6).toLowerCase(), profile.id);
  }

  return (entry) => {
    const normalized = normalizeName(entry.name);
    if (byName.has(normalized)) return byName.get(normalized);
    const acct = normalized.match(/\bacct\s+([a-z0-9]{4,6})\b/);
    if (acct && bySuffix.has(acct[1])) return bySuffix.get(acct[1]);

    const candidates = [...byName.entries()]
      .filter(([name]) => name === normalized || name.includes(normalized) || normalized.includes(name))
      .sort((a, b) => b[0].length - a[0].length);
    return candidates[0]?.[1] || null;
  };
};

const loadAiSocial = async () => {
  const accounts = await readJson(path.join(aiSocialRoot, 'accounts.json'), []);
  const logFiles = await latestFiles(path.join(aiSocialRoot, 'logs'), () => true, 10);
  const logs = await Promise.all(logFiles.map(async (file) => ({
    file: path.relative(aiSocialRoot, file),
    name: path.basename(file),
    text: (await readText(file)).split('\n').slice(-80).join('\n').trim()
  })));

  return accounts.map((account) => {
    const progress = account.warmup?.total_days
      ? Math.round((account.warmup.day_number / account.warmup.total_days) * 100)
      : 0;
    return {
      uid: `ai-social:${account.id}`,
      source: 'AI Social Media Manager',
      projectPath: aiSocialRoot,
      id: account.id,
      profileId: account.id,
      name: account.account_name,
      handle: normalizeHandle(account.handle || account.username || account.account_handle),
      platform: account.platform,
      status: account.status || 'active',
      analytics: {
        warmupDay: account.warmup?.day_number ?? null,
        totalDays: account.warmup?.total_days ?? null,
        postsPerDay: account.warmup?.posts_per_day ?? null,
        progress,
        active: Boolean(account.warmup?.active),
        nextAllowedPost: account.warmup?.next_allowed_post || 'not scheduled',
        metrics: {}
      },
      logs
    };
  });
};

const loadWarmupMaster = async () => {
  const env = await readEnv(path.join(warmupRoot, '.env'));
  const token = process.env.GL_API_TOKEN || process.env.GOLOGIN_API_KEY || env.GL_API_TOKEN || env.GOLOGIN_API_KEY;
  const seedAccounts = await loadSeedAccounts();
  const importedHandles = await loadImportedHandles();
  const jsonLogs = await latestFiles(path.join(warmupRoot, 'logs'), (name) => name.endsWith('.json'), 40);
  const dailyProfileFiles = await latestFiles(path.join(warmupRoot, 'logs', 'daily-profiles'), (name) => name.endsWith('.ndjson'), 40);
  const parsedLogs = [];
  for (const file of jsonLogs) {
    const log = await readJson(file, null);
    if (log) parsedLogs.push({ ...log, file: path.relative(warmupRoot, file), name: path.basename(file) });
  }
  for (const file of dailyProfileFiles) {
    const rows = await readNdjson(file);
    for (const row of rows) {
      if (!row?.profileId) continue;
      parsedLogs.push({
        generatedAt: row.generatedAt,
        runStartedAt: row.runStartedAt,
        summary: `${row.platform || 'Warmup'} daily profile log`,
        file: path.relative(warmupRoot, file),
        name: path.basename(file),
        results: [{
          platform: row.platform,
          name: row.name,
          profileId: row.profileId,
          mode: row.mode,
          phase: row.phase,
          lifecycle: row.lifecycle,
          status: row.status,
          metrics: row.metrics || {},
          events: row.events || [],
          error: row.error,
          blockReason: row.blockReason,
          skipped: row.skipped,
          requeued: row.requeued
        }]
      });
    }
  }

  const byProfile = new Map();
  // A warmup run is logged twice: once as a per-platform JSON file and once as a
  // per-profile row in daily-profiles/*.ndjson. Dedupe to one entry per profile
  // per calendar day. parsedLogs holds JSON first (richer fields), so first-seen
  // keeps the JSON copy and drops the ndjson twin; days that only exist in one
  // source are untouched.
  const seenByDay = new Set();
  for (const log of parsedLogs) {
    for (const result of log.results || []) {
      const key = result.profileId || `${result.platform}:${result.name}`;
      const day = String(log.generatedAt || log.runStartedAt || '').slice(0, 10);
      const dayKey = `${key}|${day}`;
      if (day && seenByDay.has(dayKey)) continue;
      if (day) seenByDay.add(dayKey);
      if (!byProfile.has(key)) byProfile.set(key, []);
      byProfile.get(key).push({ ...log, results: [result] });
    }
  }

  const slackEntries = await parseSlackTranscript();

  const liveProfiles = [];
  if (token) {
    let page = 1;
    let total = Infinity;
    while (liveProfiles.length < total) {
      const response = await fetch(`https://api.gologin.com/browser/v2?page=${page}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) throw new Error(`GoLogin profile list failed: ${response.status}`);
      const data = await response.json();
      const batch = data.profiles || (Array.isArray(data) ? data : []);
      if (!batch.length) break;
      liveProfiles.push(...batch);
      total = Number.isFinite(data.allProfilesCount) ? data.allProfilesCount : liveProfiles.length;
      page += 1;
    }
  }

  if (liveProfiles.length) {
    const matchSlackProfile = buildProfileMatcher(liveProfiles);
    const slackByProfile = new Map();
    for (const entry of slackEntries) {
      const profileId = matchSlackProfile(entry);
      if (!profileId) continue;
      if (!slackByProfile.has(profileId)) slackByProfile.set(profileId, []);
      slackByProfile.get(profileId).push({
        name: `${entry.platform} Slack report`,
        file: path.relative(root, slackTranscriptPath),
        generatedAt: entry.generatedAt,
        summary: entry.reportTitle,
        result: {
          platform: entry.platform,
          name: entry.name,
          status: entry.status,
          metrics: entry.metrics
        },
        status: entry.status,
        metrics: entry.metrics,
        text: entry.text,
        sequence: entry.sequence
      });
    }

    return liveProfiles.map((profile) => {
      const logs = byProfile.get(profile.id) || [];
      logs.sort((a, b) => new Date(b.generatedAt || 0) - new Date(a.generatedAt || 0));
      // The Slack transcript can emit two rows for one profile on one day (a bare
      // date-header plus the detailed count line). Collapse to one per day, keeping
      // the richer entry (most non-zero metrics), then newest-first.
      const slackByDay = new Map();
      for (const entry of (slackByProfile.get(profile.id) || [])) {
        const day = String(entry.generatedAt || '').slice(0, 10) || `seq-${entry.sequence}`;
        const richness = Object.values(entry.metrics || {}).filter((v) => typeof v === 'number' && v > 0).length;
        const current = slackByDay.get(day);
        if (!current || richness > current.richness || (richness === current.richness && (entry.sequence || 0) > (current.entry.sequence || 0))) {
          slackByDay.set(day, { entry, richness });
        }
      }
      const slackLogs = [...slackByDay.values()].map((v) => v.entry).sort((a, b) => b.sequence - a.sequence);
      const uiLogs = [
        ...slackLogs,
        ...logs.map((log) => ({
          file: log.file,
          name: log.name,
          generatedAt: log.generatedAt,
          summary: log.summary,
          result: log.results[0],
          text: JSON.stringify(log.results[0], null, 2)
        }))
      ].sort((a, b) => new Date(b.generatedAt || 0) - new Date(a.generatedAt || 0));
      const latest = logs[0];
      const latestResult = latest?.results?.[0] || {};
      const statuses = [
        ...logs.map((log) => log.results[0]?.status),
        ...slackLogs.map((log) => log.status)
      ].filter(Boolean);
      const age = activeDays(profile.createdAt);
      const platform = classifyProfile(profile);
      const latestSlack = slackLogs[0]?.result || {};
      const latestAny = latestResult.status ? latestResult : latestSlack;
      const currentStatus = latestAny.status || (statuses.length ? worstStatus(statuses) : 'no-local-log');
      const warmupDay = latestAny.metrics?.day || age;
      const warmupLogDays = uiLogs.length;
      const progress = warmupProgress(warmupLogDays);
      const seed = seedAccounts.get(profile.id);

      return {
        uid: `warmup:${profile.id}`,
        source: 'Warmup Master',
        projectPath: warmupRoot,
        id: profile.id,
        profileId: profile.id,
        name: profile.name || `Profile ${String(profile.id).slice(-6)}`,
        handle: profileHandle(profile) || seed?.handle || importedHandles.get(profile.name) || null,
        platform: platform === 'unclassified' ? 'Unclassified' : titleCase(platform),
        status: currentStatus,
        analytics: {
          warmupDay,
          warmupLogDays,
          totalDays: warmupPlanDays,
          postsPerDay: null,
          progress,
          active: latestAny.status === 'ok',
          phase: latestResult.phase || latestResult.kind || (slackLogs.length ? '90-day warmup log history' : 'awaiting warmup log'),
          attempts: latestResult.attempts ?? null,
          allowed: latestResult.allowed || [],
          createdAt: profile.createdAt,
          folder: (profile.folders || [])[0] || 'no folder',
          metrics: mergeMetrics(sumMetrics(logs), sumLogMetrics(slackLogs))
        },
        logs: uiLogs
      };
    }).sort((a, b) => a.platform.localeCompare(b.platform) || a.name.localeCompare(b.name));
  }

  const accounts = [];
  for (const [profileId, logs] of byProfile) {
    logs.sort((a, b) => new Date(b.generatedAt || 0) - new Date(a.generatedAt || 0));
    const latest = logs[0];
    const latestResult = latest.results[0] || {};
    const statuses = logs.map((log) => log.results[0]?.status).filter(Boolean);
    const warmupDay = latestResult.days ?? null;
    const warmupLogDays = logs.length;
    const progress = warmupProgress(warmupLogDays);
    accounts.push({
      uid: `warmup:${profileId}`,
      source: 'Warmup Master',
      projectPath: warmupRoot,
      id: latestResult.name || profileId,
      profileId,
      name: latestResult.name || `Profile ${String(profileId).slice(-6)}`,
      platform: latestResult.platform || latest.platform,
      status: worstStatus(statuses),
      analytics: {
        warmupDay,
        warmupLogDays,
        totalDays: warmupPlanDays,
        postsPerDay: null,
        progress,
        active: latestResult.status === 'ok',
        phase: latestResult.phase || latestResult.kind || 'warmup',
        attempts: latestResult.attempts ?? null,
        allowed: latestResult.allowed || [],
        metrics: sumMetrics(logs)
      },
      logs: logs.map((log) => ({
        file: log.file,
        name: log.name,
        generatedAt: log.generatedAt,
        summary: log.summary,
        result: log.results[0],
        text: JSON.stringify(log.results[0], null, 2)
      }))
    });
  }

  return accounts.sort((a, b) => a.platform.localeCompare(b.platform) || a.name.localeCompare(b.name));
};

export const buildDashboardData = async () => ({
  generatedAt: new Date().toISOString(),
  projects: [
    { name: 'Warmup Master', path: warmupRoot },
    { name: 'AI Social Media Manager', path: aiSocialRoot }
  ],
  accounts: (await loadWarmupMaster()).map((account) => {
    const handleOverride = normalizeHandle(blotatoMeta(account)?.handle);
    return { ...account, handle: handleOverride || account.handle, blotato: blotatoStatus(account) };
  }),
  publishedPosts: await loadPublishedPosts()
});

if (import.meta.url === `file://${process.argv[1]}`) {
  const data = await buildDashboardData();
  await fs.mkdir(path.join(root, 'data'), { recursive: true });
  await fs.writeFile(dashboardDataPath, JSON.stringify(data, null, 2));
  console.log(`Wrote ${data.accounts.length} accounts to data/dashboard-data.local.json`);
}

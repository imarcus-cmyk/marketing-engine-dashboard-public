const state = {
  data: null,
  search: '',
  selected: null,
  tab: 'analytics',
  view: 'accounts',
  group: null,
  platform: 'all',
  summaryOpen: false
};

const els = {
  summary: document.querySelector('#summary'),
  filters: document.querySelector('#projectFilters'),
  search: document.querySelector('#searchInput'),
  grid: document.querySelector('#accountGrid'),
  dialog: document.querySelector('#accountDialog'),
  close: document.querySelector('#closeDialog'),
  dialogProject: document.querySelector('#dialogProject'),
  dialogTitle: document.querySelector('#dialogTitle'),
  tabs: [...document.querySelectorAll('.tab')],
  analyticsPanel: document.querySelector('#analyticsPanel'),
  logsPanel: document.querySelector('#logsPanel'),
  viewtabs: [...document.querySelectorAll('.viewtab')],
  controls: document.querySelector('.controls'),
  groupsView: document.querySelector('#groupsView'),
  groupGrid: document.querySelector('#groupGrid'),
  groupPosts: document.querySelector('#groupPosts'),
  groupBack: document.querySelector('#groupBack'),
  groupBackBtn: document.querySelector('#groupBackBtn'),
  groupTitle: document.querySelector('#groupTitle')
};

const formatDate = (value) => {
  if (!value) return 'Slack transcript';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Slack transcript';
  return date.toLocaleString(undefined, {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'
  });
};
const asPercent = (value) => `${Math.max(0, Math.min(100, Number(value) || 0))}%`;
const platformDetails = {
  instagram: { label: 'Instagram', icon: 'instagram' },
  reddit: { label: 'Reddit', icon: 'reddit' },
  tiktok: { label: 'TikTok', icon: 'tiktok' },
  twitter: { label: 'X / Twitter', icon: 'x' },
  youtube: { label: 'YouTube', icon: 'youtube' }
};
const platformKey = (platform) => String(platform || '').toLowerCase().replace(/[^a-z]/g, '');
const platformInfo = (platform) => platformDetails[platformKey(platform)] || { label: platform || 'Other', icon: null };
const platformMark = (platform) => {
  const key = platformKey(platform);
  const info = platformInfo(key);
  return `<span class="platform-mark ${key}" aria-hidden="true">${info.icon ? `<img src="assets/${info.icon}.svg" alt="">` : '?'}</span>`;
};
// Handles come from the data layer. Manual per-profile overrides live in the
// untracked data/profile-overrides.local.json that build-data.mjs reads.
const displayHandle = (account) => account.handle || account.username || account.accountHandle || '';
const profileRef = (account) => account.profileId ? `...${String(account.profileId).slice(-6)}` : 'not available';
// Blotato connection status comes from the data layer (build-data.mjs emits account.blotato).
const blotatoMetadata = (account) => (account.blotato?.connected ? account.blotato : null);
const isBlotatoConnected = (account) => Boolean(account.blotato?.connected);

const visibleAccounts = () => {
  const search = state.search.trim().toLowerCase();
  return state.data.accounts.filter((account) => {
    const text = `${account.name} ${displayHandle(account)} ${account.platform} ${account.status} ${account.profileId}`.toLowerCase();
    return (state.platform === 'all' || platformKey(account.platform) === state.platform)
      && (!search || text.includes(search));
  });
};

const renderSummary = () => {
  const accounts = visibleAccounts();
  const active = accounts.filter((account) => ['ok', 'active', 'warmup'].includes(account.status)).length;
  const issues = accounts.filter((account) => ['failed', 'blocked', 'skipped'].includes(account.status)).length;
  const platformCounts = state.data.accounts.reduce((counts, account) => {
    const key = platformKey(account.platform);
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
  els.summary.innerHTML = [
    ['Accounts', accounts.length],
    ['Active', active],
    ['Needs review', issues]
  ].map(([label, value]) => `<button class="summary-stat" type="button" data-summary="breakdown" aria-expanded="${state.summaryOpen}"><strong>${value}</strong><span>${label}</span></button>`).join('')
    + (state.summaryOpen ? `<section class="summary-breakdown" aria-label="Accounts by platform">
      ${Object.entries(platformCounts).map(([key, count]) => `<button type="button" data-platform="${key}">${platformMark(key)}${platformInfo(key).label}<strong>${count}</strong></button>`).join('')}
    </section>` : '');
};

const renderFilters = () => {
  const platformCounts = state.data.accounts.reduce((counts, account) => {
    const key = platformKey(account.platform);
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
  const keys = Object.keys(platformDetails).filter((key) => platformCounts[key]);
  els.filters.innerHTML = `<span class="filter-label">Platform</span>
    <button type="button" class="platform-filter ${state.platform === 'all' ? 'active' : ''}" data-platform="all">All <span>${state.data.accounts.length}</span></button>
    ${keys.map((key) => `<button type="button" class="platform-filter ${state.platform === key ? 'active' : ''}" data-platform="${key}" aria-label="Filter ${platformInfo(key).label}">
      ${platformMark(key)}<span>${platformInfo(key).label}</span><span class="filter-count">${platformCounts[key]}</span>
    </button>`).join('')}`;
};

const primaryMetric = (account) => {
  const metrics = account.analytics.metrics || {};
  const key = platformKey(account.platform);
  const candidates = key === 'reddit'
    ? ['postKarma', 'commentKarma', 'karma']
    : key === 'instagram' || key === 'tiktok' || key === 'twitter' || key === 'youtube'
      ? ['followers', 'followerCount', 'engagementRate']
      : [];
  const metricKey = candidates.find((candidate) => metrics[candidate] !== undefined);
  if (metricKey) return { label: metricLabel(metricKey), value: metrics[metricKey] };
  return { label: 'Warmup coverage', value: asPercent(account.analytics.progress) };
};

const tileTemplate = (account) => {
  const platform = platformKey(account.platform);
  const metric = primaryMetric(account);
  return `
  <button class="tile platform-${platform}" data-uid="${account.uid}">
    <div>
      <div class="tile-topline">
        <span class="platform-identity">${platformMark(platform)}${escapeHtml(platformInfo(platform).label)}</span>
        <span class="log-count">${account.analytics.warmupLogDays ?? 0}/${account.analytics.totalDays ?? 90}<small>logs</small></span>
      </div>
      <h3>${escapeHtml(account.name)}</h3>
      ${displayHandle(account) ? `<p class="tile-handle">${escapeHtml(displayHandle(account))}</p>` : ''}
      <div class="tile-primary-metric"><span>${escapeHtml(metric.label)}</span><strong>${escapeHtml(metric.value)}</strong></div>
      <div class="tile-badges">
        <span class="badge ${escapeHtml(account.status)}">${escapeHtml(account.status)}</span>
        <span class="blotato-indicator ${isBlotatoConnected(account) ? 'connected' : 'not-connected'}">
          <span class="status-dot" aria-hidden="true"></span>
          Blotato ${isBlotatoConnected(account) ? 'Yes' : 'No'}
        </span>
        ${blotatoMetadata(account)?.group ? `<span class="badge">${escapeHtml(blotatoMetadata(account).group)}</span>` : ''}
      </div>
    </div>
    <div>
      <div class="progress" aria-label="Progress ${asPercent(account.analytics.progress)}">
        <span style="--value: ${asPercent(account.analytics.progress)}"></span>
      </div>
      <div class="tile-meta">
        <span>90-day log coverage</span>
        <span>${asPercent(account.analytics.progress)}</span>
      </div>
    </div>
  </button>
`;
};

const renderGrid = () => {
  const accounts = visibleAccounts();
  els.grid.innerHTML = accounts.length
    ? accounts.map(tileTemplate).join('')
    : '<div class="empty">No accounts match the current filters.</div>';
  renderFilters();
  renderSummary();
};

const accountGroup = (account) => blotatoMetadata(account)?.group || null;

const groupsIndex = () => {
  const map = new Map();
  state.data.accounts.forEach((account) => {
    const group = accountGroup(account);
    if (!group) return;
    if (!map.has(group)) map.set(group, []);
    map.get(group).push(account);
  });
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
};

const groupCardTemplate = ([group, accounts]) => `
  <button class="tile group-tile" data-group="${escapeHtml(group)}">
    <div>
      <div class="tile-meta"><span>Publishing group</span></div>
      <h3>${escapeHtml(group)}</h3>
      <div class="tile-badges">
        <span class="badge">${accounts.length} profile${accounts.length === 1 ? '' : 's'}</span>
        <span class="badge">${groupPosts(group).length} published</span>
      </div>
    </div>
    <div class="tile-meta"><span>Tap to view profiles</span><span>→</span></div>
  </button>
`;

const groupPosts = (group) => (state.data.publishedPosts || []).filter((post) => post.group === group);

const postLinks = (urls) => Object.entries(urls || {})
  .map(([platform, url]) => `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${escapeHtml(platform)}</a>`)
  .join('');

const groupPostsTemplate = (posts) => posts.length
  ? `<header class="group-posts-head"><h3>Published posts</h3><span>${posts.length} total</span></header>
      <div class="publish-log">${posts.map((post) => `
        <article class="publish-log-entry">
          <div>
            <strong>${escapeHtml(post.title)}</strong>
            <span>${escapeHtml(post.source)} · ${escapeHtml(post.type)} · ${escapeHtml(post.publishedAt)}</span>
          </div>
          <nav class="post-links" aria-label="Live post links">${postLinks(post.urls) || '<span>Links unavailable</span>'}</nav>
        </article>
      `).join('')}</div>`
  : `<div class="empty">No published posts have been logged for this group yet.</div>`;

const renderGroups = () => {
  if (state.group) {
    const accounts = groupsIndex().find(([group]) => group === state.group)?.[1] || [];
    const posts = groupPosts(state.group);
    els.groupBack.classList.remove('hidden');
    els.groupTitle.textContent = `${state.group} · ${accounts.length} profile${accounts.length === 1 ? '' : 's'}`;
    els.groupGrid.innerHTML = accounts.length
      ? accounts.map(tileTemplate).join('')
      : '<div class="empty">No profiles in this group.</div>';
    els.groupPosts.innerHTML = groupPostsTemplate(posts);
  } else {
    const groups = groupsIndex();
    els.groupBack.classList.add('hidden');
    els.groupGrid.innerHTML = groups.length
      ? groups.map(groupCardTemplate).join('')
      : '<div class="empty">No groups found.</div>';
    els.groupPosts.innerHTML = '';
  }
};

const setView = (view) => {
  state.view = view;
  if (view === 'accounts') state.group = null;
  els.viewtabs.forEach((button) => button.classList.toggle('active', button.dataset.view === view));
  const groups = view === 'groups';
  els.controls.classList.toggle('hidden', groups);
  els.grid.classList.toggle('hidden', groups);
  els.groupsView.classList.toggle('hidden', !groups);
  if (groups) renderGroups();
};

const metric = (label, value) => `
  <div class="metric">
    <span>${label}</span>
    <strong>${value ?? 'not available'}</strong>
  </div>
`;

const renderAnalytics = (account) => {
  const metricEntries = Object.entries(account.analytics.metrics || {});
  els.analyticsPanel.innerHTML = `
    <div class="metrics">
      ${metric('Platform', account.platform)}
      ${metric('Handle', displayHandle(account))}
      ${metric('Status', account.status)}
      ${metric('Blotato connected', isBlotatoConnected(account) ? 'Yes' : 'No')}
      ${metric('Blotato connected date', blotatoMetadata(account)?.connectedAt)}
      ${metric('Publishing group', blotatoMetadata(account)?.group)}
      ${metric('Profile ref', profileRef(account))}
      ${metric('Warmup logs', `${account.analytics.warmupLogDays ?? 0}/${account.analytics.totalDays ?? 90}`)}
      ${metric('Latest reported day', account.analytics.warmupDay)}
      ${metric('Target log days', account.analytics.totalDays)}
      ${metric('Progress', `${asPercent(account.analytics.progress)} of 90 daily warmup logs`)}
      ${metric('Posts per day', account.analytics.postsPerDay)}
      ${metric('Attempts', account.analytics.attempts)}
      ${metric('Next allowed post', account.analytics.nextAllowedPost)}
      ${metric('Phase', account.analytics.phase)}
      ${metric('Allowed actions', (account.analytics.allowed || []).join(', ') || 'not available')}
      ${metric('Project path', account.projectPath)}
      ${metricEntries.map(([key, value]) => metric(key, value)).join('')}
    </div>
  `;
};

const metricLabel = (key) => key
  .replace(/([A-Z])/g, ' $1')
  .replace(/^./, (char) => char.toUpperCase());

const logMetrics = (log) => Object.entries(log.result?.metrics || log.metrics || {})
  .filter(([, value]) => typeof value === 'number' && value > 0 && value !== null)
  .map(([key, value]) => `<span class="log-chip">${metricLabel(key)} ${value}</span>`)
  .join('');

const logTitle = (log) => {
  if (typeof log.summary === 'string') return log.summary;
  if (log.summary && typeof log.summary === 'object') {
    const total = log.summary.total ?? null;
    const ok = log.summary.ok ?? 0;
    const blocked = log.summary.blocked ?? 0;
    const failed = log.summary.failed ?? 0;
    const parts = [
      total != null ? `${total} total` : null,
      ok ? `${ok} ok` : null,
      blocked ? `${blocked} blocked` : null,
      failed ? `${failed} failed` : null
    ].filter(Boolean);
    if (parts.length) return parts.join(', ');
  }
  return log.name || log.file || 'Warmup report';
};

const eventText = (event) => {
  const action = metricLabel(event.action || 'event');
  const details = [
    event.opened != null ? `${event.opened} opened` : null,
    event.sub ? `r/${event.sub}` : null,
    event.category || null,
    event.query ? `search "${event.query}"` : null,
    event.url ? new URL(event.url).pathname.split('/').filter(Boolean).slice(0, 3).join(' / ') : null,
    event.dwellSec ? `${event.dwellSec}s` : null,
    event.reachedAfterSec ? `${event.reachedAfterSec}s cap` : null
  ].filter(Boolean);
  return details.length ? `${action}: ${details.join(' · ')}` : action;
};

const resultSummary = (result) => {
  if (!result || typeof result !== 'object') return '';
  const bits = [
    result.lifecycle,
    result.phase,
    result.mode,
    result.attempts ? `${result.attempts} attempt${result.attempts === 1 ? '' : 's'}` : null
  ].filter(Boolean);
  const events = (result.events || []).slice(0, 5).map(eventText);
  return [...bits, ...events].join('\n');
};

const logLine = (log) => {
  const summary = resultSummary(log.result);
  if (summary) return summary;
  const text = log.text || '';
  const parts = text.split('\n');
  const line = parts.length > 1 ? parts.slice(1).join('\n') : text;
  // Drop Slack emoji shortcodes (e.g. :white_check_mark:) from the displayed summary.
  return line.replace(/:[a-z0-9_+-]+:/gi, '').replace(/\s{2,}/g, ' ').trim();
};

const renderLogs = (account) => {
  els.logsPanel.innerHTML = account.logs?.length
    ? `<div class="log-list">${account.logs.map((log) => `
        <article class="log-entry">
          <header>
            <strong>${escapeHtml(logTitle(log))}</strong>
            <span class="log-date">${log.generatedAt ? `📅 ${formatDate(log.generatedAt)}` : 'Slack transcript'}</span>
          </header>
          <div class="log-status-row">
            <span class="badge ${log.status || log.result?.status || 'ok'}">${log.status || log.result?.status || 'ok'}</span>
            <span>${escapeHtml(log.result?.name || account.name)}</span>
          </div>
          <p class="log-summary">${escapeHtml(logLine(log))}</p>
          <div class="log-metrics">${logMetrics(log)}</div>
        </article>
      `).join('')}</div>`
    : '<div class="empty">No logs found for this account yet.</div>';
};

const escapeHtml = (value) => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#039;');

const openAccount = (uid) => {
  const account = state.data.accounts.find((item) => item.uid === uid);
  if (!account) return;
  state.selected = account;
  state.tab = 'analytics';
  els.dialogProject.textContent = `${account.source} / ${account.platform}`;
  els.dialogTitle.textContent = account.name;
  renderAnalytics(account);
  renderLogs(account);
  setTab('analytics');
  els.dialog.showModal();
};

const setTab = (tab) => {
  state.tab = tab;
  els.tabs.forEach((button) => button.classList.toggle('active', button.dataset.tab === tab));
  els.analyticsPanel.classList.toggle('hidden', tab !== 'analytics');
  els.logsPanel.classList.toggle('hidden', tab !== 'logs');
};

els.search.addEventListener('input', (event) => {
  state.search = event.target.value;
  renderGrid();
});

els.filters.addEventListener('click', (event) => {
  const filter = event.target.closest('[data-platform]');
  if (!filter) return;
  state.platform = filter.dataset.platform;
  renderGrid();
});

els.summary.addEventListener('click', (event) => {
  const platform = event.target.closest('[data-platform]');
  if (platform) {
    state.platform = platform.dataset.platform;
    state.summaryOpen = false;
    renderGrid();
    return;
  }
  if (event.target.closest('[data-summary="breakdown"]')) {
    state.summaryOpen = !state.summaryOpen;
    renderSummary();
  }
});

els.grid.addEventListener('click', (event) => {
  const tile = event.target.closest('.tile');
  if (tile) openAccount(tile.dataset.uid);
});

els.viewtabs.forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));

els.groupGrid.addEventListener('click', (event) => {
  const groupTile = event.target.closest('.group-tile');
  if (groupTile) {
    state.group = groupTile.dataset.group;
    renderGroups();
    return;
  }
  const tile = event.target.closest('.tile');
  if (tile) openAccount(tile.dataset.uid);
});

els.groupBackBtn.addEventListener('click', () => {
  state.group = null;
  renderGroups();
});

els.tabs.forEach((button) => button.addEventListener('click', () => setTab(button.dataset.tab)));
els.close.addEventListener('click', () => els.dialog.close());

fetch('/api/dashboard')
  .then((response) => {
    if (!response.ok) throw new Error('Dashboard data has not been generated yet.');
    return response.json();
  })
  .then((data) => {
    state.data = data;
    renderFilters();
    renderGrid();
  })
  .catch((error) => {
    els.grid.innerHTML = `<div class="empty">${error.message}<br>Run npm run build:data and refresh.</div>`;
  });

(function () {
  'use strict';
  const DATA = window.__RADAR_DATA__;
  const root = document.getElementById('app');
  if (!DATA || !root) {
    if (root) root.textContent = 'Missing snapshot radar data (../data.js).';
    return;
  }

  const params = new URLSearchParams(window.location.search);
  const state = {
    tab: params.get('tab') || 'radar',
    scope: params.get('scope') || 'all',
    category: params.get('category') || 'all',
    chain: params.get('chain') || 'all',
    growth: params.get('growth') || 'all',
    sort: params.get('sort') || 'implied',
    dir: params.get('dir') || 'desc',
    q: params.get('q') || '',
    detail: params.get('detail') || '',
    multScale: 1.0,
    growthWeight: 0.45,
    maturityWeight: 0.45,
    chainWeight: 0.035,
  };

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function fmtUsd(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return 'n/a';
    const abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function fmtPct(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return 'n/a';
    return (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
  }

  function fmtAge(days) {
    if (days === null || days === undefined) return 'n/a';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return days + 'd';
  }

  const categories = Array.from(new Set(DATA.rows.map((r) => r.category || 'Uncategorized'))).sort();
  const chainCounts = new Map();
  for (const r of DATA.rows) {
    for (const c of r.chains) chainCounts.set(c, (chainCounts.get(c) || 0) + 1);
  }
  const chains = Array.from(chainCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map((e) => e[0]);
  const maxImplied = Math.max(1, ...DATA.rows.map((r) => r.implied_value_usd));

  function filteredRows() {
    const q = state.q.trim().toLowerCase();
    const list = DATA.rows.filter((r) => {
      if (state.scope === 'watchlist' && r.tier !== 'watchlist') return false;
      if (state.scope === 'early' && r.tier !== 'early') return false;
      if (state.category !== 'all' && (r.category || 'Uncategorized') !== state.category) return false;
      if (state.chain !== 'all' && !r.chains.includes(state.chain)) return false;
      if (state.growth === 'surging' && !(r.change_7d !== null && r.change_7d >= 10)) return false;
      if (state.growth === 'positive' && !(r.change_7d !== null && r.change_7d > 0)) return false;
      if (state.growth === 'negative' && !(r.change_7d !== null && r.change_7d < 0)) return false;
      if (q) {
        const hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const mult = state.dir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      let diff = 0;
      if (state.sort === 'implied') diff = a.implied_value_usd - b.implied_value_usd;
      else if (state.sort === 'tvl') diff = a.tvl_usd - b.tvl_usd;
      else if (state.sort === 'change_7d') diff = (a.change_7d ?? -9999) - (b.change_7d ?? -9999);
      else if (state.sort === 'age') diff = (a.age_days ?? -1) - (b.age_days ?? -1);
      else if (state.sort === 'readiness') diff = a.readiness_score - b.readiness_score;
      return diff !== 0 ? diff * mult : a.rank - b.rank;
    });
    return list;
  }

  function resolveSelected(rows) {
    if (!state.detail) return null;
    if (state.detail === 'top') return rows[0] || DATA.rows[0] || null;
    return DATA.rows.find((r) => r.slug === state.detail) || null;
  }

  function parseStepHeader(step) {
    const m = step.match(/^(\d+\.\s+[^(:]+)\s+\(([^,]+),\s*cost\s+([^)]+)\):\s*(.*)$/i);
    if (!m) return { title: 'Action', time: '', cost: '', body: step };
    return { title: m[1], time: m[2], cost: m[3], body: m[4] };
  }

  function renderDetail(row) {
    if (!row) return '';
    const comp = DATA.category_comps.find((c) => c.category === (row.category || 'Uncategorized'));
    const peerNote = comp
      ? `${comp.peer_count} live ${esc(comp.category)} peers (empirical Bayes blended ${comp.multiple.toFixed(2)}x)`
      : `Global live median multiple (${DATA.global_median_multiple.toFixed(2)}x)`;
    const stepsHtml = row.farm_steps.map((s) => {
      const p = parseStepHeader(s);
      return `<li class="step-item">
        <div class="step-meta">
          <span class="step-tag">${esc(p.title)}</span>
          ${p.time ? `<span class="step-tag">${esc(p.time)}</span>` : ''}
          ${p.cost ? `<span class="step-tag cost">${esc(p.cost)}</span>` : ''}
        </div>
        <div>${esc(p.body)}</div>
      </li>`;
    }).join('');

    return `<aside class="panel detail-card" aria-label="Protocol detail">
      <div class="panel-head">
        <h2>Protocol Dossier · Rank #${row.rank}</h2>
        <button type="button" class="close-btn" data-action="close-detail">Close</button>
      </div>
      <div class="detail-body">
        <div class="detail-top">
          <div>
            <h3>${esc(row.name)}</h3>
            <div class="proto-meta">${esc(row.category || 'Uncategorized')} · ${row.tier === 'watchlist' ? 'Watchlist ($50M+ TVL)' : (row.tvl_usd >= DATA.floor_usd ? 'Early Cohort ($50M+ TVL)' : 'Early Radar (<$50M TVL)')} · Readiness ${row.readiness_score}/100</div>
            <div class="chains-row">${row.chains.slice(0, 6).map((c) => `<span class="chain-tag">${esc(c)}</span>`).join('')}${row.chains.length > 6 ? `<span class="chain-tag">+${row.chains.length - 6}</span>` : ''}</div>
          </div>
          <span class="badge ${row.tier === 'watchlist' ? 'badge-wl' : 'badge-early'}">${row.tier === 'watchlist' ? 'Watchlist' : 'Early'}</span>
        </div>

        <div class="band-grid">
          <div class="band-box"><div class="band-k">Bear (Q1 Peer)</div><div class="band-v mono">${fmtUsd(row.implied_low_usd)}</div></div>
          <div class="band-box base"><div class="band-k">Base Implied</div><div class="band-v mono">${fmtUsd(row.implied_value_usd)}</div></div>
          <div class="band-box"><div class="band-k">Bull (Q3 Peer)</div><div class="band-v mono">${fmtUsd(row.implied_high_usd)}</div></div>
        </div>

        <div class="decomp">
          <div class="decomp-row"><span>Reported TVL (DefiLlama)</span><span class="mono">${fmtUsd(row.tvl_usd)}</span></div>
          <div class="decomp-row"><span>Category Peer Multiple</span><span class="mono">${row.peer_multiple.toFixed(3)}x</span></div>
          <div class="decomp-row"><span>7d Momentum (${fmtPct(row.change_7d)})</span><span class="mono">${row.growth_mult.toFixed(3)}x</span></div>
          <div class="decomp-row"><span>Longevity (${fmtAge(row.age_days)})</span><span class="mono">${row.maturity_mult.toFixed(3)}x</span></div>
          <div class="decomp-row"><span>Chain Breadth (${row.chains.length} chains)</span><span class="mono">${row.chain_mult.toFixed(3)}x</span></div>
          <div class="decomp-row total"><span>Implied Token Value (if snapshot holds)</span><span class="mono">${fmtUsd(row.implied_value_usd)}</span></div>
          <div class="proto-meta" style="margin-top:5px">Calibrated from ${peerNote}. Records no token in snapshot.</div>
        </div>

        <div>
          <div class="kpi-label" style="margin-bottom:6px">Actionable 5-Step Farm Playbook</div>
          <ul class="steps-list">${stepsHtml}</ul>
        </div>
      </div>
    </aside>`;
  }

  function renderRadarTab() {
    const rows = filteredRows();
    const selected = resolveSelected(rows);
    const totalImplied = rows.reduce((acc, r) => acc + r.implied_value_usd, 0);
    const sortedVals = rows.map((r) => r.implied_value_usd).sort((a, b) => a - b);
    const medVal = sortedVals.length ? sortedVals[Math.floor(sortedVals.length / 2)] : 0;
    const wlInView = rows.filter((r) => r.tier === 'watchlist').length;

    const chips = [];
    if (state.scope !== 'all') chips.push(`Scope: ${state.scope === 'watchlist' ? 'Watchlist $50M+' : 'Early <$50M'}`);
    if (state.category !== 'all') chips.push(`Category: ${state.category}`);
    if (state.chain !== 'all') chips.push(`Chain: ${state.chain}`);
    if (state.growth !== 'all') chips.push(`7d: ${state.growth}`);
    if (state.q.trim()) chips.push(`Query: "${state.q.trim()}"`);
    if (state.sort !== 'implied' || state.dir !== 'desc') chips.push(`Sort: ${state.sort} (${state.dir})`);

    const rowsHtml = rows.slice(0, 120).map((r) => {
      const pctCls = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      const barW = Math.max(4, Math.round((r.implied_value_usd / maxImplied) * 100));
      const isSel = selected && selected.slug === r.slug;
      return `<tr data-slug="${esc(r.slug)}" class="${isSel ? 'selected' : ''}">
        <td class="mono">#${r.rank}</td>
        <td>
          <div class="proto-name">${esc(r.name)} <span class="badge ${r.tier === 'watchlist' ? 'badge-wl' : 'badge-early'}">${r.tier}</span></div>
          <div class="proto-meta">${esc(r.category || 'Uncategorized')} · ${esc(r.chains.slice(0, 3).join(', '))}${r.chains.length > 3 ? ` +${r.chains.length - 3}` : ''}</div>
        </td>
        <td class="num mono">${fmtUsd(r.tvl_usd)}</td>
        <td class="num mono ${pctCls}">${fmtPct(r.change_7d)}</td>
        <td class="num mono">${fmtAge(r.age_days)}</td>
        <td class="num mono">${r.peer_multiple.toFixed(2)}x</td>
        <td class="num val-cell">
          <div class="val-main mono">${fmtUsd(r.implied_value_usd)}</div>
          <div class="val-bar-track"><div class="val-bar-fill" style="width:${barW}%"></div></div>
          <div class="val-range mono">${fmtUsd(r.implied_low_usd)}–${fmtUsd(r.implied_high_usd)}</div>
        </td>
        <td class="num"><span class="score-pill mono ${r.readiness_score >= 70 ? 'score-hi' : ''}">${r.readiness_score}</span></td>
      </tr>`;
    }).join('');

    return `
      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-label">Filtered Implied Total</div><div class="kpi-val mono">${fmtUsd(totalImplied)}</div><div class="kpi-note">${rows.length} pre-token protocols shown</div></div>
        <div class="kpi"><div class="kpi-label">Watchlist Coverage</div><div class="kpi-val mono">${wlInView} / ${DATA.watchlist_count}</div><div class="kpi-note">Floor ${fmtUsd(DATA.floor_usd)} TVL covered 100%</div></div>
        <div class="kpi"><div class="kpi-label">Global Peer Median</div><div class="kpi-val mono">${DATA.global_median_multiple.toFixed(3)}x</div><div class="kpi-note">From ${DATA.live_comp_count} live Mcap/TVL peers</div></div>
        <div class="kpi"><div class="kpi-label">View Median Implied</div><div class="kpi-val mono">${fmtUsd(medVal)}</div><div class="kpi-note">Sorted by ${esc(state.sort)} (${esc(state.dir)})</div></div>
      </div>

      <div class="toolbar">
        <div class="scope-group">
          <button type="button" class="scope-btn ${state.scope === 'all' ? 'active' : ''}" data-scope="all">All (${DATA.rows.length})</button>
          <button type="button" class="scope-btn ${state.scope === 'watchlist' ? 'active' : ''}" data-scope="watchlist">Watchlist (${DATA.watchlist_count})</button>
          <button type="button" class="scope-btn ${state.scope === 'early' ? 'active' : ''}" data-scope="early">Early (${DATA.rows.length - DATA.watchlist_count})</button>
        </div>
        <input id="f-search" class="ctrl ctrl-search" type="search" placeholder="Search protocol, category, or chain..." value="${esc(state.q)}">
        <select id="f-cat" class="ctrl" aria-label="Category">
          <option value="all">All categories (${categories.length})</option>
          ${categories.map((c) => `<option value="${esc(c)}" ${state.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
        <select id="f-chain" class="ctrl" aria-label="Chain">
          <option value="all">All chains (${chains.length})</option>
          ${chains.map((c) => `<option value="${esc(c)}" ${state.chain === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
        <select id="f-growth" class="ctrl" aria-label="7d Momentum">
          <option value="all" ${state.growth === 'all' ? 'selected' : ''}>7d: Any</option>
          <option value="surging" ${state.growth === 'surging' ? 'selected' : ''}>7d: Surging (&ge;+10%)</option>
          <option value="positive" ${state.growth === 'positive' ? 'selected' : ''}>7d: Positive (&gt;0%)</option>
          <option value="negative" ${state.growth === 'negative' ? 'selected' : ''}>7d: Pullback (&lt;0%)</option>
        </select>
        <select id="f-sort" class="ctrl" aria-label="Sort field">
          <option value="implied" ${state.sort === 'implied' ? 'selected' : ''}>Sort: Implied Value</option>
          <option value="tvl" ${state.sort === 'tvl' ? 'selected' : ''}>Sort: TVL</option>
          <option value="change_7d" ${state.sort === 'change_7d' ? 'selected' : ''}>Sort: 7d Momentum</option>
          <option value="age" ${state.sort === 'age' ? 'selected' : ''}>Sort: Longevity</option>
          <option value="readiness" ${state.sort === 'readiness' ? 'selected' : ''}>Sort: Readiness</option>
        </select>
        <button type="button" class="btn-reset" data-action="toggle-dir">${state.dir === 'desc' ? 'Desc ↓' : 'Asc ↑'}</button>
        <button type="button" class="btn-reset" data-action="reset">Reset</button>
      </div>

      ${chips.length ? `<div class="active-filters"><span>Active filters:</span>${chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>` : ''}

      <div class="workspace ${selected ? 'has-detail' : ''}">
        <div class="panel">
          <div class="panel-head">
            <h2>Pre-Token Launch Radar (${rows.length} matching${rows.length > 120 ? ', showing top 120' : ''})</h2>
            <span class="panel-sub">Click any row to inspect valuation breakdown &amp; 5-step farm plan</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Protocol</th>
                  <th class="num">TVL</th>
                  <th class="num">7d</th>
                  <th class="num">Age</th>
                  <th class="num">Peer Mult</th>
                  <th class="num">Implied Value</th>
                  <th class="num">Score</th>
                </tr>
              </thead>
              <tbody>${rowsHtml || '<tr><td colspan="8" style="padding:20px;text-align:center;color:var(--muted)">No protocols match active filters. Click Reset to view full board.</td></tr>'}</tbody>
            </table>
          </div>
        </div>
        ${renderDetail(selected)}
      </div>`;
  }

  function renderLiveTab() {
    const liveHtml = DATA.live.map((p, idx) => `<tr style="cursor:default">
      <td class="mono">${idx + 1}</td>
      <td><div class="proto-name">${esc(p.name)}</div><div class="proto-meta">${esc(p.category || 'Uncategorized')} · ${esc(p.chains.slice(0, 3).join(', '))}</div></td>
      <td class="num mono">${fmtUsd(p.tvl_usd)}</td>
      <td class="num mono">${fmtUsd(p.mcap_usd)}</td>
      <td class="num mono">${p.mcap_tvl_ratio.toFixed(2)}x</td>
      <td class="num mono ${p.change_7d !== null && p.change_7d >= 0 ? 'pos' : 'neg'}">${fmtPct(p.change_7d)}</td>
    </tr>`).join('');

    const compHtml = DATA.category_comps.map((c) => `<tr style="cursor:default">
      <td><b>${esc(c.category)}</b></td>
      <td class="num mono">${c.peer_count}</td>
      <td class="num mono">${c.low.toFixed(3)}x</td>
      <td class="num mono"><b>${c.multiple.toFixed(3)}x</b></td>
      <td class="num mono">${c.high.toFixed(3)}x</td>
    </tr>`).join('');

    return `<div class="split-2">
      <div class="panel">
        <div class="panel-head"><h2>Live-Token Benchmarks (Strictly Separated)</h2><span class="panel-sub">Top ${DATA.live.length} of ${DATA.live_comp_count} trading protocols</span></div>
        <div class="table-wrap"><table><thead><tr><th>#</th><th>Protocol</th><th class="num">TVL</th><th class="num">Mcap</th><th class="num">Mcap/TVL</th><th class="num">7d</th></tr></thead><tbody>${liveHtml}</tbody></table></div>
      </div>
      <div class="panel">
        <div class="panel-head"><h2>Empirical Category Calibration</h2><span class="panel-sub">Bayesian shrinkage (prior=3) toward ${DATA.global_median_multiple.toFixed(3)}x</span></div>
        <div class="table-wrap"><table><thead><tr><th>Category</th><th class="num">Peers</th><th class="num">Q1</th><th class="num">Blended</th><th class="num">Q3</th></tr></thead><tbody>${compHtml}</tbody></table></div>
      </div>
    </div>`;
  }

  function renderSandboxTab() {
    const rescored = DATA.rows.map((r) => {
      const g = Math.min(120, Math.max(-60, r.change_7d ?? 0));
      const gMult = 1 + (g / 100) * state.growthWeight;
      const age = Math.min(1095, Math.max(0, r.age_days ?? 365));
      const mMult = (1 - state.maturityWeight * 0.78) + (age / 1095) * state.maturityWeight;
      const cMult = 1 + Math.min(Math.max(r.chains.length - 1, 0), 5) * state.chainWeight;
      const val = Math.max(1, Math.round(r.tvl_usd * r.peer_multiple * state.multScale * gMult * mMult * cMult));
      return { r, val };
    }).sort((a, b) => b.val - a.val || b.r.tvl_usd - a.r.tvl_usd);

    const rowsHtml = rescored.slice(0, 40).map((item, idx) => {
      const newRank = idx + 1;
      const delta = item.r.rank - newRank;
      const dStr = delta === 0 ? '—' : (delta > 0 ? `+${delta}` : `${delta}`);
      const dCls = delta > 0 ? 'pos' : delta < 0 ? 'neg' : '';
      return `<tr data-slug="${esc(item.r.slug)}" data-open-radar="1">
        <td class="mono">#${newRank}</td>
        <td class="mono ${dCls}">${dStr}</td>
        <td><b>${esc(item.r.name)}</b> <span class="proto-meta">${esc(item.r.category || '')}</span></td>
        <td class="num mono">${fmtUsd(item.r.tvl_usd)}</td>
        <td class="num mono">${fmtUsd(item.r.implied_value_usd)}</td>
        <td class="num mono"><b>${fmtUsd(item.val)}</b></td>
      </tr>`;
    }).join('');

    return `<div class="panel">
      <div class="panel-head"><h2>Interactive Model Sandbox</h2><span class="panel-sub">Stress-test weights and see live rank shifts vs base model</span></div>
      <div class="slider-grid">
        <div class="slider-box"><label><span>Multiple Scale</span><span class="mono">${state.multScale.toFixed(2)}x</span></label><input id="s-mult" type="range" min="0.5" max="1.5" step="0.05" value="${state.multScale}"></div>
        <div class="slider-box"><label><span>7d Growth Weight</span><span class="mono">${state.growthWeight.toFixed(2)}</span></label><input id="s-growth" type="range" min="0" max="0.9" step="0.05" value="${state.growthWeight}"></div>
        <div class="slider-box"><label><span>Maturity Weight</span><span class="mono">${state.maturityWeight.toFixed(2)}</span></label><input id="s-mat" type="range" min="0" max="0.9" step="0.05" value="${state.maturityWeight}"></div>
        <div class="slider-box"><label><span>Chain Breadth/chain</span><span class="mono">${state.chainWeight.toFixed(3)}</span></label><input id="s-chain" type="range" min="0" max="0.1" step="0.005" value="${state.chainWeight}"></div>
      </div>
      <div class="table-wrap"><table><thead><tr><th>New Rank</th><th>Delta</th><th>Protocol</th><th class="num">TVL</th><th class="num">Base Implied</th><th class="num">Sandbox Implied</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>
    </div>`;
  }

  function render() {
    root.innerHTML = `
      <header class="masthead">
        <div>
          <div class="eyebrow">Empirical Peer-Calibrated Pre-Token Research Desk</div>
          <h1>Token Launch Radar</h1>
          <div class="sub">Snapshot ${esc(DATA.as_of)} · Separates ${DATA.pretoken_universe_count} tokenless protocols from ${DATA.live_comp_count} live-token market benchmarks</div>
        </div>
        <div class="meta-pills">
          <span class="meta-pill">Model: <b>${esc(DATA.model_name)}</b></span>
          <span class="meta-pill">Watchlist Floor: <b class="mono">${fmtUsd(DATA.floor_usd)}</b></span>
          <span class="meta-pill">Ranked Board: <b class="mono">${DATA.rows.length}</b></span>
          <span class="meta-pill">Offline Bundle: <b>Zero Network</b></span>
        </div>
      </header>

      <div class="nav-bar">
        <div class="tabs">
          <button type="button" class="tab-btn ${state.tab === 'radar' ? 'active' : ''}" data-tab="radar">Pre-Token Radar (${DATA.rows.length})</button>
          <button type="button" class="tab-btn ${state.tab === 'live' ? 'active' : ''}" data-tab="live">Live Market Comps (${DATA.live_comp_count})</button>
          <button type="button" class="tab-btn ${state.tab === 'model' ? 'active' : ''}" data-tab="model">Model Sandbox</button>
        </div>
        <div class="formula-strip mono">Implied = TVL × CategoryPeerMult × GrowthMult(7d) × MaturityMult(Age) × ChainBreadth</div>
      </div>

      ${state.tab === 'radar' ? renderRadarTab() : state.tab === 'live' ? renderLiveTab() : renderSandboxTab()}

      <footer class="foot">
        <span>Data source: ${esc(DATA.source)}</span>
        <span>Implied values reflect snapshot-anchored peer multiples, not launch predictions.</span>
      </footer>
    `;
    bindEvents();
  }

  function bindEvents() {
    root.querySelectorAll('[data-tab]').forEach((btn) => btn.addEventListener('click', () => {
      state.tab = btn.getAttribute('data-tab') || 'radar';
      render();
    }));
    root.querySelectorAll('[data-scope]').forEach((btn) => btn.addEventListener('click', () => {
      state.scope = btn.getAttribute('data-scope') || 'all';
      render();
    }));
    const bindInput = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener(id === 'f-search' ? 'input' : 'change', (e) => {
        state[key] = e.target.value;
        render();
        if (id === 'f-search') {
          const next = document.getElementById('f-search');
          if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
        }
      });
    };
    bindInput('f-search', 'q');
    bindInput('f-cat', 'category');
    bindInput('f-chain', 'chain');
    bindInput('f-growth', 'growth');
    bindInput('f-sort', 'sort');

    const dirBtn = root.querySelector('[data-action="toggle-dir"]');
    if (dirBtn) dirBtn.addEventListener('click', () => { state.dir = state.dir === 'desc' ? 'asc' : 'desc'; render(); });

    const resetBtn = root.querySelector('[data-action="reset"]');
    if (resetBtn) resetBtn.addEventListener('click', () => {
      Object.assign(state, { scope: 'all', category: 'all', chain: 'all', growth: 'all', sort: 'implied', dir: 'desc', q: '', detail: '' });
      render();
    });

    const closeBtn = root.querySelector('[data-action="close-detail"]');
    if (closeBtn) closeBtn.addEventListener('click', () => { state.detail = ''; render(); });

    root.querySelectorAll('tr[data-slug]').forEach((tr) => tr.addEventListener('click', () => {
      const slug = tr.getAttribute('data-slug') || '';
      if (tr.getAttribute('data-open-radar')) state.tab = 'radar';
      state.detail = state.detail === slug ? '' : slug;
      render();
    }));

    const bindSlider = (id, key) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', (e) => { state[key] = parseFloat(e.target.value); render(); });
    };
    bindSlider('s-mult', 'multScale');
    bindSlider('s-growth', 'growthWeight');
    bindSlider('s-mat', 'maturityWeight');
    bindSlider('s-chain', 'chainWeight');
  }

  render();
})();

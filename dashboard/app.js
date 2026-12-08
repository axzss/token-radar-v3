// Token Radar — the dashboard. No network: every byte it shows is in data.js.
// The model lives here too, in impliedOf: the page recomputes each row's
// implied value from the row's own figures and says on the page whether the
// board it was handed agrees with the model it prints.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) { document.body.insertAdjacentHTML('beforeend', '<p>No data.</p>'); return; }
  var rows = D.rows;
  var fit = D.model.fit;

  // --- the model, as the page runs it -------------------------------------
  // predicted = exp(intercept + slope * ln TVL) * growth * maturity * tilt
  // implied   = predicted * launch odds        (pre-token candidates)
  // The constants are the model's structural choices; the intercept, slope
  // and tilts are fitted from the snapshot and arrive in the data.
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function growthMult(change7d) {
    var g = clamp(typeof change7d === 'number' ? change7d : 0, -50, 100);
    return 1 + 0.6 * (g / 100);
  }
  function maturityMult(ageDays) {
    var a = ageDays === null || ageDays === undefined ? 365 : ageDays;
    return 0.7 + 0.5 * (Math.min(Math.max(a, 0), 1460) / 1460);
  }
  function predictedOf(r) {
    return Math.max(1, Math.exp(fit.intercept + fit.slope * Math.log(Math.max(1, r.tvl_usd)))
      * growthMult(r.change_7d) * maturityMult(r.age_days) * (r.category_tilt || 1));
  }
  // The implied value, recomputed from the row's own stored figures: the
  // fitted value (already rounded to whole dollars by the program) times
  // the launch odds (already rounded to four decimals). The program
  // computes its stored implied value from exactly these rounded figures,
  // so the two agree to the dollar when the board is honest.
  function impliedOf(r) {
    if (r.lane === 'trading') return 1;
    if (r.lane === 'excluded') return r.implied_value_usd; // 2% of fitted, capped below the cheapest candidate — a rule, not a formula
    return Math.max(1, Math.round(r.predicted_value_usd * r.launch_odds));
  }
  // The board agrees with its own model when every candidate row's stored
  // implied value equals the recomputed one, and when the fitted value
  // recomputed from the raw figures (TVL, growth, age, tilt) lands within
  // 1% of the stored one — the second check catches a formula that drifted
  // from the program's, the first catches a board that was edited by hand.
  var checked = 0, agreed = 0, fitChecked = 0;
  rows.forEach(function (r) {
    if (r.lane === 'watchlist' || r.lane === 'early' || r.lane === 'below-floor') {
      checked++;
      if (impliedOf(r) === r.implied_value_usd) agreed++;
      if (Math.abs(predictedOf(r) - r.predicted_value_usd) <= 0.01 * r.predicted_value_usd) fitChecked++;
    }
  });

  // --- helpers ---------------------------------------------------------------
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    if (n === null || n === undefined) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + Math.round(n);
  }
  function moneyFull(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function pct(n) { return (n === null || n === undefined) ? '—' : (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function ageText(a) {
    if (a === null || a === undefined) return '—';
    if (a < 30) return a + 'd';
    if (a < 365) return Math.round(a / 30) + 'mo';
    return (a / 365).toFixed(1) + 'y';
  }
  function $(id) { return document.getElementById(id); }
  var maxImplied = rows.length ? rows[0].implied_value_usd : 1;

  // --- header stats ------------------------------------------------------------
  $('asof').textContent = D.as_of;
  var wl = rows.filter(function (r) { return r.lane === 'watchlist'; }).length;
  $('stats').innerHTML =
    '<div><dt>Watchlist covered</dt><dd>' + wl + ' / ' + D.watchlist_size + '</dd></div>' +
    '<div><dt>Board rows</dt><dd>' + D.board_size + '</dd></div>' +
    '<div><dt>Pre-token ranked</dt><dd>' + D.candidate_size + '</dd></div>' +
    '<div><dt>Top implied value</dt><dd>' + money(rows.length ? rows[0].implied_value_usd : 0) + '</dd></div>' +
    '<div><dt>Model fit (log mcap ~ log TVL)</dt><dd>slope ' + fit.slope.toFixed(2) + ' · n=' + fit.n + '</dd></div>';
  var agreeEl = $('agree');
  if (agreed === checked && fitChecked === checked) {
    agreeEl.textContent = 'Board agrees with its model: ' + agreed + ' of ' + checked + ' candidate rows recompute to their stored implied value to the dollar (impliedOf in app.js), and all ' + checked + ' fitted values recompute from the raw figures within 1%.';
  } else {
    agreeEl.textContent = 'Board disagrees with its model on ' + (checked - agreed) + ' of ' + checked + ' implied values and ' + (checked - fitChecked) + ' of ' + checked + ' fitted values — do not trust the ranks.';
    agreeEl.classList.add('bad');
  }

  // --- top 10 ------------------------------------------------------------------
  $('top10').innerHTML = rows.slice(0, 10).map(function (r) {
    return '<li tabindex="0" data-slug="' + esc(r.slug) + '"><span class="rk">#' + r.rank + '</span>' +
      '<span class="nm">' + esc(r.name) + '</span><span class="vl">' + money(r.implied_value_usd) + '</span><br>' +
      '<span class="ct">' + esc(r.category || 'Uncategorised') + ' · ' + money(r.tvl_usd) + ' TVL</span></li>';
  }).join('');

  // --- filters -------------------------------------------------------------------
  var cats = [], chains = [];
  rows.forEach(function (r) {
    if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category);
    (r.chains || []).forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); });
  });
  cats.sort(); chains.sort();
  $('cat').innerHTML += cats.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  $('chain').innerHTML += chains.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');

  function stateFromHash() {
    var h = location.hash.slice(1), out = {};
    h.split('&').forEach(function (kv) {
      var p = kv.split('=');
      if (p[0]) out[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || '');
    });
    return out;
  }
  function state() {
    return {
      q: $('q').value.trim().toLowerCase(),
      cat: $('cat').value, chain: $('chain').value, lane: $('lane').value,
      sort: $('sort').value, watchonly: $('watchonly').checked
    };
  }
  function applyFilter() {
    var s = state();
    var list = rows.filter(function (r) {
      if (s.watchonly && r.lane !== 'watchlist') return false;
      if (s.lane && r.lane !== s.lane) return false;
      if (s.cat && r.category !== s.cat) return false;
      if (s.chain && (r.chains || []).indexOf(s.chain) < 0) return false;
      if (s.q && (r.name.toLowerCase().indexOf(s.q) < 0 && r.slug.indexOf(s.q) < 0)) return false;
      return true;
    });
    var by = {
      implied: function (a, b) { return b.implied_value_usd - a.implied_value_usd || a.rank - b.rank; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd || a.rank - b.rank; },
      growth: function (a, b) { return (b.change_7d || 0) - (a.change_7d || 0) || a.rank - b.rank; },
      age: function (a, b) { return (b.age_days || 0) - (a.age_days || 0) || a.rank - b.rank; },
      name: function (a, b) { return a.name < b.name ? -1 : 1; }
    }[s.sort] || function (a, b) { return a.rank - b.rank; };
    list.sort(by);
    $('count').textContent = list.length + ' of ' + rows.length + ' rows';
    $('rows').innerHTML = list.map(function (r) {
      var w = Math.max(2, Math.round(100 * r.implied_value_usd / maxImplied));
      return '<tr data-slug="' + esc(r.slug) + '"><td>' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong><span class="sub">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '</td><td>' + esc((r.chains || []).slice(0, 2).join(', ') || '—') + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td><td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + ageText(r.age_days) + '</td>' +
        '<td class="num"><strong>' + money(r.implied_value_usd) + '</strong>' +
        '<span class="bar" style="width:' + w + '%"></span></td>' +
        '<td><span class="lane ' + r.lane + '">' + r.lane + '</span></td></tr>';
    }).join('');
  }
  ['q', 'cat', 'chain', 'lane', 'sort', 'watchonly'].forEach(function (id) {
    $(id).addEventListener('input', applyFilter);
    $(id).addEventListener('change', applyFilter);
  });

  // --- live tokens ---------------------------------------------------------------
  $('liverows').innerHTML = (D.live || []).map(function (p) {
    return '<tr><td><strong>' + esc(p.name) + '</strong><span class="sub">' + esc(p.slug) + '</span></td>' +
      '<td>' + esc(p.category || '—') + '</td><td>' + esc((p.chains || []).slice(0, 2).join(', ') || '—') + '</td>' +
      '<td class="num">' + money(p.tvl_usd) + '</td><td class="num">' + money(p.mcap_usd) + '</td>' +
      '<td class="num">' + pct(p.change_7d) + '</td></tr>';
  }).join('');

  // --- methodology ---------------------------------------------------------------
  var h = D.model.held_out.map(function (t) {
    return '<li><strong>' + esc(t.split) + ':</strong> trained on ' + t.train_n + ', tested on ' + t.test_n +
      ' — R² ' + t.r2.toFixed(2) + ', median error ' + Math.round(t.median_ape * 100) + '%.</li>';
  }).join('');
  var oddsRows = D.model.odds_table.map(function (t) {
    return '<tr><td>' + esc(t.group) + '</td><td>' + (t.age_lo === 0 ? 'under 1y' : t.age_lo === 365 ? '1–3y' : 'over 3y') +
      '</td><td class="num">' + t.n + '</td><td class="num">' + t.group_rate.toFixed(2) + '</td>' +
      '<td class="num">' + t.survival.toFixed(2) + '</td><td class="num">' + t.odds.toFixed(2) + '</td></tr>';
  }).join('');
  $('methodbody').innerHTML =
    '<p><strong>Implied value = fitted value × launch odds.</strong> The fitted value comes from a regression of log market cap on log TVL over the ' +
    fit.n + ' protocols whose token already trades (slope ' + fit.slope.toFixed(2) + ', intercept ' + fit.intercept.toFixed(2) +
    '), nudged by 7-day TVL growth (×0.6, clamped to −50…+100%), by tenure (×0.7 at listing to ×1.2 after four years) and by the protocol’s category tilt — the median of its peers’ log market-cap-per-TVL, shrunk toward the global median and clamped to 0.5…2.0. No protocol name is ever special-cased: the same function scores every row.</p>' +
    '<p><strong>Launch odds</strong> are the peer group’s token rate times the age band’s survival factor — the share of the band still recording no token, over the youngest band’s share. A protocol that has run three years with no token is a slow launcher: on this snapshot 67% of protocols under a year old still record no token, but only 21% of the over-three-year ones do, so the oldest band’s odds fall to about a third of the youngest’s. Odds cap at 0.60.</p>' +
    '<table><thead><tr><th>Peer group</th><th>Age band</th><th class="num">Peers</th><th class="num">Group rate</th><th class="num">Survival</th><th class="num">Odds</th></tr></thead><tbody>' + oddsRows + '</tbody></table>' +
    '<p><strong>Held-out honesty.</strong> The predictor is tested twice, on protocols it never saw:</p><ul>' + h + '</ul>' +
    '<p>The model ranks; it does not forecast prices. The walk-forward test scores below zero, and the page says so instead of hiding it. ' +
    'The chain-count signal was measured and dropped: protocols on six or more chains are tokenised at 61% against 53% on one chain — too weak and non-monotonic to price. ' +
    'Farm plans are built from each protocol’s own record (category, chains, TVL, age): capital $50 / $100 / $150 / $250 by TVL band, hold 90 / 60 / 45 days by age, gas cost by chain, a second position on the second chain when the protocol runs on two, one real action a week, and claim only from the protocol’s own published link — never pay to claim.</p>';

  // --- detail drawer ---------------------------------------------------------------
  function openDetail(slug) {
    var r = null;
    rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    var steps = (r.farm_steps || []).map(function (s, i) { return '<li>' + esc(s) + '</li>'; }).join('');
    $('detail').innerHTML =
      '<h2>' + esc(r.name) + '</h2><p class="meta">#' + r.rank + ' · ' + esc(r.slug) + ' · ' + esc(r.category || 'Uncategorised') +
      ' · <span class="lane ' + r.lane + '">' + r.lane + '</span> · ' + esc(r.token_status) + '</p>' +
      '<h3>Implied value: ' + moneyFull(r.implied_value_usd) + '</h3>' +
      '<dl class="kv">' +
      '<dt>Fitted value (before odds)</dt><dd>' + moneyFull(r.predicted_value_usd || 0) + '</dd>' +
      '<dt>Launch odds</dt><dd>' + (r.launch_odds !== undefined ? (r.launch_odds * 100).toFixed(0) + '%' : '—') + '</dd>' +
      '<dt>TVL</dt><dd>' + moneyFull(r.tvl_usd) + '</dd>' +
      '<dt>7-day TVL change</dt><dd>' + pct(r.change_7d) + ' <small>growth ×' + (r.growth_multiplier || 1).toFixed(2) + '</small></dd>' +
      '<dt>Age without a token</dt><dd>' + ageText(r.age_days) + ' <small>maturity ×' + (r.maturity_multiplier || 1).toFixed(2) + '</small></dd>' +
      '<dt>Category tilt</dt><dd>×' + (r.category_tilt || 1).toFixed(2) + ' <small>' + esc(r.category || 'no category') + '</small></dd>' +
      '<dt>Chains</dt><dd>' + esc((r.chains || []).join(', ') || '—') + '</dd>' +
      (r.mcap_usd ? '<dt>Market cap (already trading)</dt><dd>' + moneyFull(r.mcap_usd) + '</dd>' : '') +
      '</dl>' +
      '<p class="meta">Recomputed here as ' + moneyFull(impliedOf(r)) + ' from the figures above — the drawer and the board run the same function, <code>impliedOf</code>.</p>' +
      '<h3>Farm plan — ' + (r.farm_steps || []).length + ' steps</h3><ol class="steps">' + steps + '</ol>' +
      '<p class="meta">This protocol records no token in the snapshot. That is the record, not proof: it may still have a token the record does not carry.</p>';
    $('drawer').hidden = false;
    if (location.hash.indexOf('#detail=') !== 0) history.replaceState(null, '', '#detail=' + encodeURIComponent(slug));
  }
  function closeDetail() {
    $('drawer').hidden = true;
    if (location.hash.indexOf('#detail=') === 0) history.replaceState(null, '', '#');
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-slug]');
    if (t) openDetail(t.getAttribute('data-slug'));
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-slug]')) openDetail(e.target.getAttribute('data-slug'));
    if (e.key === 'Escape') closeDetail();
  });
  $('drawerclose').addEventListener('click', closeDetail);

  // --- hash routing ------------------------------------------------------------------
  function route() {
    var s = stateFromHash();
    if (s.detail) { openDetail(s.detail); return; }
    if (s.cat) { $('cat').value = s.cat; }
    if (s.q) { $('q').value = s.q; }
    applyFilter();
  }
  window.addEventListener('hashchange', route);
  route();
  applyFilter();
})();

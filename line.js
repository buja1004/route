/* UVIS '노선운행경로보기' 창에 그려진 운행 경로를 노선앱 경로선으로 보내기 (+ 앱에 없는 노선은 새로 등록)
 * - UVIS 서버에는 아무것도 요청하지 않음: 화면에 이미 그려진 위치 점만 읽음
 * - 보내는 것은 위치 점(첫 정류장~마지막 정류장 구간)뿐. 시각·차량·기사 정보는 보내지 않음
 * 북마클릿:
 * javascript:(function(){var s=document.createElement('script');s.src='https://buja1004.github.io/route/line.js?'+Date.now();document.body.appendChild(s);})();
 */
(function () {
  var SERVER = 'https://script.google.com/macros/s/AKfycby3LQEhIkQ8100E9GUcHPE1fVg0zZqgPYO3cJtagmzLPX_fkSu9VH4PwKSpTF7MPDgS/exec';
  var ON_ROUTE_M = 120;   // 정류장이 경로에서 이 거리 안이면 '경로 위'

  var old = document.getElementById('__rlPanel'); if (old) old.remove();
  var box = document.createElement('div'); box.id = '__rlPanel';
  box.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;width:380px;max-width:calc(100vw - 24px);box-sizing:border-box;max-height:90vh;overflow:auto;background:#fff;color:#0F172A;border:2px solid #16427E;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.3);font:14px/1.5 "Malgun Gothic",sans-serif;padding:14px 16px';
  document.body.appendChild(box);
  function fitBox() { try { var r = box.getBoundingClientRect(), vw = document.documentElement.clientWidth || innerWidth; if (r.right > vw - 4) { box.style.right = 'auto'; box.style.left = Math.max(4, vw - r.width - 16) + 'px'; } } catch (e) {} }
  function show(html) { setTimeout(fitBox, 0); box.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><b style="font-size:16px;color:#16427E">노선앱 경로선 보내기</b><button id="__rlX" style="border:0;background:none;font-size:20px;cursor:pointer">✕</button></div>' + html; box.querySelector('#__rlX').onclick = function () { box.remove(); }; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // 1) 경로 창 찾기 (이 화면 또는 안쪽 창)
  function findWin(w, depth) {
    try { if (w.fastMarkers && w.fastMarkers.length) return w; } catch (e) { return null; }
    if (depth > 3) return null;
    var fr = w.document.querySelectorAll('iframe');
    for (var i = 0; i < fr.length; i++) { try { var r = findWin(fr[i].contentWindow, depth + 1); if (r) return r; } catch (e) {} }
    return null;
  }
  var W = findWin(window, 0);
  if (!W) { show('<p>운행경로 창을 찾지 못했어요.</p><p>노선별운행실적에서 <b>운행 한 줄을 눌러 \'노선운행경로보기\' 창을 연 뒤</b> 다시 눌러 주세요.</p>'); return; }

  var pts = [];
  W.fastMarkers.forEach(function (m) { try { var p = m.getPosition(); pts.push([+p.lat().toFixed(6), +p.lng().toFixed(6)]); } catch (e) {} });
  var txt = W.document.body.innerText || '';
  var uName = ((txt.match(/노선명\s*([^\n\t]+)/) || [])[1] || '').replace(/^[□■◇◆○●\s]+/, '').trim();
  var uDir = ((txt.match(/운행구분\s*([^\n\t]+)/) || [])[1] || '').trim();
  var uStart = ((txt.match(/출발시간\s*([0-9]{1,2}:[0-9]{2})/) || [])[1] || '').trim();
  // UVIS 정류장 (번호.이름[..] : N명) — 캠퍼스 안 지점은 뺌
  function isCampus(la, lo) { return la >= 37.028 && la <= 37.0425 && lo >= 127.044 && lo <= 127.060; }
  var uStops = [], uCampus = [];
  (W.fastStationMarkers || []).forEach(function (m) {
    try {
      var p = m.getPosition(), nm = String(m.getTitle() || '').replace(/^\s*\d+\.\s*/, '').replace(/\s*\[.*$/, '').trim();
      var o = { name: nm, lat: +p.lat().toFixed(7), lng: +p.lng().toFixed(7) };
      if (isCampus(o.lat, o.lng)) uCampus.push(nm); else uStops.push(o);
    } catch (e) {}
  });
  // 노선명 정리 (시트 만들 때와 같은 규칙)
  var nBase = uName.split('_')[0].replace(/\((평일|주말|수,목,금|수,목|금요일|월-목)\)/g, '').trim();
  var nLabel = /\(교대\)/.test(uName) ? '교대' : '';
  var nName = nBase.replace(/\((공용|임직원 전용|교대)\)/g, '').replace('동탄2신도시', '동탄2').replace('동탄신도시', '동탄').replace('영통/흥덕/아주대', '아주대/흥덕/영통').trim();
  if (pts.length < 10) { show('<p>경로 점이 너무 적어요 (' + pts.length + '개). 다른 운행을 열어 주세요.</p>'); return; }

  function dist(a, b, c, d) { var R = 6371000, p = Math.PI / 180, x = (c - a) * p, y = (d - b) * p; var h = Math.sin(x / 2) * Math.sin(x / 2) + Math.cos(a * p) * Math.cos(c * p) * Math.sin(y / 2) * Math.sin(y / 2); return 2 * R * Math.asin(Math.sqrt(h)); }
  // 점 간격: 고속도로 구간에 끌려가지 않게 가운데 값(중앙값)으로
  var gaps = []; for (var g = 1; g < pts.length; g++) gaps.push(dist(pts[g - 1][0], pts[g - 1][1], pts[g][0], pts[g][1]));
  gaps.sort(function (a, b) { return a - b; }); var gap = gaps[Math.floor(gaps.length / 2)] || 0;

  show('<p>경로 점 ' + pts.length + '개를 읽었어요. 노선 목록을 받는 중…</p>');

  Promise.all([
    fetch(SERVER + '?mode=routes').then(function (r) { return r.json(); }),
    fetch(SERVER + '?mode=lines').then(function (r) { return r.json(); }).catch(function () { return { lines: {} }; })
  ]).then(function (res) {
    var routes = (res[0] && res[0].routes) || [], lines = (res[1] && res[1].lines) || {};
    // 2) 어느 노선인지: 정류장이 경로 위에 몇 곳 있는지로 고름
    function near(s, from) { var bi = from, bd = Infinity; for (var q = from; q < pts.length; q++) { var d = dist(s.lat, s.lng, pts[q][0], pts[q][1]); if (d < bd) { bd = d; bi = q; } } return [bi, bd]; }
    function fit(r) { var on = 0; r.stops.forEach(function (s) { if (near(s, 0)[1] <= ON_ROUTE_M) on++; }); return on; }
    var nUname = uName.replace(/_.*$/, '').replace(/\s+/g, '');
    var cands = routes.map(function (r) {
      var on = fit(r), keys = [r.name, r.name + '(' + (r.label || '') + ')'].concat(String(r.alias || '').split(' / ')).map(function (k) { return k.replace(/_.*$/, '').replace(/\s+/g, ''); });
      var nm = keys.indexOf(nUname) >= 0 ? 2 : (keys.some(function (k) { return k && nUname.indexOf(k) >= 0; }) ? 1 : 0);
      return { r: r, on: on, frac: on / r.stops.length, nm: nm, dirOk: !uDir || r.dir === uDir };
    }).sort(function (a, b) { return (b.dirOk - a.dirOk) || (b.frac - a.frac) || (b.nm - a.nm) || (b.on - a.on); });
    var opts = cands.map(function (c, i) {
      return '<option value="' + i + '">' + esc(c.r.name + ' · ' + c.r.dir + (c.r.label ? ' ' + c.r.label : '')) + ' — 정류장 ' + c.on + '/' + c.r.stops.length + (lines[c.r.code] ? ' (경로선 있음)' : '') + '</option>';
    }).join('');
    var best = cands[0], needNew = !best || best.frac < 0.8 || (best.nm === 0 && best.frac < 1);
    show('<div style="background:#F1F5F9;border-radius:8px;padding:8px 10px;margin-bottom:10px">UVIS: <b>' + esc(uName || '-') + '</b> · ' + esc(uDir || '-') + '<br>경로 점 ' + pts.length + '개 · 점 사이 보통 ' + Math.round(gap) + 'm</div>' +
      (gap > 35 ? '<p style="color:#B45309;margin:0 0 8px">점 간격이 넓어요. 창 위의 <b>주기 5초</b>를 고른 뒤 다시 누르면 더 정확해요.</p>' : '') +
      '<label>노선 선택 (경로에 맞는 순서)<br><select id="__rlSel" style="width:100%;font-size:14px;padding:6px;margin-top:4px">' + opts + '</select></label>' +
      '<div id="__rlInfo" style="margin:10px 0"></div>' +
      '<button id="__rlGo" style="width:100%;padding:12px;border:0;border-radius:10px;background:#16427E;color:#fff;font-size:16px;font-weight:bold;cursor:pointer">경로선 보내기</button>' +
      '<div style="border-top:1px solid #E2E8F0;margin-top:14px;padding-top:10px">' +
      (needNew ? '<p style="color:#C81E2B;margin:0 0 8px"><b>이 운행과 맞는 노선이 앱에 없는 것 같아요.</b></p>' : '') +
      '<a href="#" id="__rlNewT" style="color:#16427E;font-weight:bold">' + (needNew ? '▼' : '▶') + ' 앱에 없는 노선이면: 새 노선으로 등록</a>' +
      '<div id="__rlNew" style="display:' + (needNew ? 'block' : 'none') + ';margin-top:8px">' +
      '<label>노선명<br><input id="__rlNm" value="' + esc(nName) + '" style="width:100%;font-size:14px;padding:6px;margin-top:2px;box-sizing:border-box"></label>' +
      '<label style="display:block;margin-top:6px">방향 <select id="__rlDir" style="font-size:14px;padding:4px"><option' + (uDir === '출근' ? ' selected' : '') + '>출근</option><option' + (uDir === '퇴근' ? ' selected' : '') + '>퇴근</option></select>' +
      (nLabel ? ' · 버튼 이름: <b>교대</b>' : '') + (uStart ? ' · 출발 ' + esc(uStart) : '') + '</label>' +
      '<div style="margin:8px 0;font-size:13px;background:#F8FAFC;border-radius:8px;padding:6px 8px;max-height:160px;overflow:auto">정류장 ' + uStops.length + '곳 (캠퍼스 ' + uCampus.length + '곳 제외)<br>' +
      uStops.map(function (s, i) { return (i + 1) + '. ' + esc(s.name); }).join('<br>') + '</div>' +
      '<button id="__rlAdd" style="width:100%;padding:10px;border:0;border-radius:10px;background:#B45309;color:#fff;font-size:15px;font-weight:bold;cursor:pointer">새 노선 등록 + 경로선 저장</button>' +
      '<p style="font-size:12px;color:#64748B;margin:6px 0 0">등록한 뒤 시트 \'노선\' 탭에서 지역·순서를 채워 주세요. 같은 노선명·방향이 이미 있으면 등록되지 않아요.</p>' +
      '</div></div>');
    box.querySelector('#__rlNewT').onclick = function (e) { e.preventDefault(); var d = box.querySelector('#__rlNew'); d.style.display = d.style.display === 'none' ? 'block' : 'none'; };
    var addBtn = box.querySelector('#__rlAdd');
    if (!uStops.length) { addBtn.disabled = true; addBtn.style.opacity = .4; addBtn.textContent = '정류장을 읽지 못했어요'; }
    addBtn.onclick = function () {
      var nm = box.querySelector('#__rlNm').value.trim(), dr = box.querySelector('#__rlDir').value;
      if (!nm) { alertBox('노선명을 넣어 주세요'); return; }
      var a = near(uStops[0], 0), b2 = near(uStops[uStops.length - 1], a[0]), lineEnc = '', n = 0, km = 0;
      if (a[1] <= 150 && b2[1] <= 150 && b2[0] - a[0] >= 2) {
        var cut = simplify(pts.slice(a[0], b2[0] + 1), 4); n = cut.length; lineEnc = encode(cut);
        for (var q = 1; q < cut.length; q++) km += dist(cut[q - 1][0], cut[q - 1][1], cut[q][0], cut[q][1]);
        km = Math.round(km / 100) / 10;
      }
      addBtn.disabled = true; addBtn.textContent = '등록하는 중…';
      var body = JSON.stringify({ mode: 'newroute', name: nm, dir: dr, uvisName: nBase !== nm ? nBase : '', start: uStart, label: nLabel, campus: uCampus.join('→'),
        stops: uStops, line: lineEnc, n: n, km: km });
      fetch(SERVER, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' }, body: body })
        .then(function () { return new Promise(function (ok) { setTimeout(ok, 3500); }); })
        .then(function () { return fetch(SERVER + '?mode=routes&_=' + Date.now()).then(function (r) { return r.json(); }); })
        .then(function (j) {
          var hit = (j.routes || []).filter(function (r) { return r.name === nm && r.dir === dr; })[0];
          if (hit && hit.stops.length === uStops.length) { addBtn.textContent = '✓ 등록됐어요 (' + hit.code + ')'; addBtn.style.background = '#15803D'; }
          else if (hit) { addBtn.textContent = '같은 이름 노선이 이미 있어요 (' + hit.code + ')'; addBtn.style.background = '#64748B'; }
          else { addBtn.textContent = '확인 못 함 — 시트 \'노선\' 탭을 확인해 주세요'; addBtn.style.background = '#64748B'; }
        })
        .catch(function () { addBtn.textContent = '보내지 못했어요. 다시 눌러 주세요'; addBtn.disabled = false; addBtn.style.background = '#C81E2B'; });
    };
    function alertBox(m) { addBtn.textContent = m; setTimeout(function () { addBtn.textContent = '새 노선 등록 + 경로선 저장'; }, 2000); }
    var sel = box.querySelector('#__rlSel'), info = box.querySelector('#__rlInfo'), go = box.querySelector('#__rlGo'), cur = null;
    function prep() {
      var c = cands[+sel.value], S = c.r.stops;
      var a = near(S[0], 0), b = near(S[S.length - 1], a[0]);
      var bad = S.map(function (s, i) { return [i, near(s, 0)[1]]; }).filter(function (x) { return x[1] > ON_ROUTE_M; });
      var ok = a[1] <= 150 && b[1] <= 150 && b[0] - a[0] >= 2;
      cur = null;
      if (!ok) { info.innerHTML = '<p style="color:#C81E2B">이 운행은 첫 정류장이나 마지막 정류장을 지나지 않았어요. 다른 운행을 열어 주세요.</p>'; go.disabled = true; go.style.opacity = .4; return; }
      var cut = simplify(pts.slice(a[0], b[0] + 1), 4), km = 0;
      for (var q = 1; q < cut.length; q++) km += dist(cut[q - 1][0], cut[q - 1][1], cut[q][0], cut[q][1]);
      cur = { c: c, line: encode(cut), n: cut.length, km: Math.round(km / 100) / 10 };
      info.innerHTML = '첫 정류장 ~ 마지막 정류장 구간: <b>' + cur.km + 'km</b>, 점 ' + cur.n + '개' +
        (bad.length ? '<p style="color:#C81E2B;margin:6px 0 0">경로에서 ' + ON_ROUTE_M + 'm 넘게 떨어진 정류장: ' + bad.map(function (x) { return (x[0] + 1) + '번(' + Math.round(x[1]) + 'm)'; }).join(', ') + '<br>이 운행이 다른 길로 갔을 수 있어요. 맞는지 확인해 주세요.</p>' : '<p style="color:#15803D;margin:6px 0 0">모든 정류장이 경로 위에 있어요.</p>') +
        (lines[c.r.code] ? '<p style="color:#B45309;margin:6px 0 0">이 노선은 경로선이 이미 있어요. 보내면 새 경로로 바뀌어요.</p>' : '');
      go.disabled = false; go.style.opacity = 1;
    }
    sel.onchange = prep; prep();
    go.onclick = function () {
      if (!cur) return;
      go.disabled = true; go.textContent = '보내는 중…';
      var body = JSON.stringify({ mode: 'line', code: cur.c.r.code, name: cur.c.r.name, dir: cur.c.r.dir, line: cur.line, n: cur.n, km: cur.km });
      fetch(SERVER, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' }, body: body })
        .then(function () { return new Promise(function (ok) { setTimeout(ok, 2500); }); })
        .then(function () { return fetch(SERVER + '?mode=lines&_=' + Date.now()).then(function (r) { return r.json(); }); })
        .then(function (j) {
          if (j && j.lines && j.lines[cur.c.r.code] === cur.line) { go.textContent = '✓ 저장됐어요'; go.style.background = '#15803D'; }
          else { go.textContent = '확인 못 함 (잠시 뒤 시트 \'경로선\' 탭을 확인해 주세요)'; go.style.background = '#B45309'; }
        })
        .catch(function () { go.textContent = '보내지 못했어요. 다시 눌러 주세요'; go.disabled = false; go.style.background = '#C81E2B'; });
    };
  }).catch(function (e) { show('<p style="color:#C81E2B">노선 목록을 받지 못했어요: ' + esc(e) + '</p>'); });

  function simplify(p, tol) {
    if (p.length < 3) return p.slice();
    var ky = 111320, kx = 111320 * Math.cos(p[0][0] * Math.PI / 180), keep = new Array(p.length), st = [[0, p.length - 1]];
    keep[0] = keep[p.length - 1] = true;
    while (st.length) {
      var se = st.pop(), a = se[0], b = se[1], md = 0, mi = -1;
      var ax = p[a][1] * kx, ay = p[a][0] * ky, vx = p[b][1] * kx - ax, vy = p[b][0] * ky - ay, L2 = vx * vx + vy * vy || 1;
      for (var q = a + 1; q < b; q++) {
        var px = p[q][1] * kx - ax, py = p[q][0] * ky - ay, t = Math.max(0, Math.min(1, (px * vx + py * vy) / L2));
        var dx = px - vx * t, dy = py - vy * t, dd = Math.sqrt(dx * dx + dy * dy);
        if (dd > md) { md = dd; mi = q; }
      }
      if (md > tol && mi > 0) { keep[mi] = true; st.push([a, mi], [mi, b]); }
    }
    return p.filter(function (_, q) { return keep[q]; });
  }
  function encode(p) {
    var out = '', pl = 0, pg = 0;
    function e(v) { v = v < 0 ? ~(v << 1) : (v << 1); var s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); }
    p.forEach(function (x) { var la = Math.round(x[0] * 1e5), lo = Math.round(x[1] * 1e5); out += e(la - pl) + e(lo - pg); pl = la; pg = lo; });
    return out;
  }
})();

/* L1 实时层共享：SSE 连接、RPC、二维码、模式控制
 * 兼容双模式：
 *  - 本地版：无房间号 → 服务端用默认房间 main
 *  - 云版：URL 带 ?room=xxx 与 ?key=xxx，所有请求自动附带
 */
window.Live = (function () {
  'use strict';

  var source = null, state = {}, listeners = {};
  var params = new URLSearchParams(location.search);
  var room = params.get('room') || '';
  var hostKey = params.get('key') || '';

  function qs() {
    var s = '';
    if (room) s += (s ? '&' : '?') + 'room=' + encodeURIComponent(room);
    return s;
  }

  function connect() {
    if (source) return;
    source = new EventSource('/api/events' + qs());
    ['hello','mode','participants','danmu','shakes','photos','photo-add','votes','wins','state'].forEach(function (type) {
      source.addEventListener(type, function (ev) {
        var data = {};
        try { data = JSON.parse(ev.data); } catch (e) {}
        if (type === 'hello' || type === 'state') { state = data; }
        else if (type === 'mode') { state.mode = data.mode; state.voteOptions = data.voteOptions || []; }
        else if (type === 'participants') { state.participants = data.list; state.participantCount = data.count; }
        else if (type === 'danmu') { state.danmu = (state.danmu || []).concat([data]); if (state.danmu.length > 200) state.danmu.shift(); }
        else if (type === 'shakes') { state.shakes = data; }
        else if (type === 'photos') { state.photos = data; state.photoCount = data.length; }
        else if (type === 'photo-add') {
          state.photos = (state.photos || []).concat([data]);
          if (state.photos.length > 60) state.photos.shift();
          state.photoCount = state.photos.length;
        }
        else if (type === 'votes') { state.voteCounts = data; }
        else if (type === 'wins') { state.winLog = data; }
        emit(type, data);
      });
    });
    source.onerror = function () { emit('connection', { online: false }); };
    source.onopen = function () { emit('connection', { online: true }); };
  }

  function on(type, fn) { (listeners[type] = listeners[type] || []).push(fn); }
  function emit(type, data) { (listeners[type] || []).forEach(function (fn) { try { fn(data); } catch (e) {} }); }

  function rpc(action, body, cb) {
    var url = '/api/' + action + qs();
    var b = Object.assign({}, body || {});
    if (hostKey) b.hostKey = hostKey;
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(b)
    }).then(function (r) { return r.json(); })
      .then(function (j) { if (cb) cb(j); })
      .catch(function () { if (cb) cb({ error: 'network' }); });
  }

  function setMode(mode, options, cb) { rpc('mode', { mode: mode, options: options || [] }, cb); }

  function localIP() {
    return location.hostname === '127.0.0.1' || location.hostname === 'localhost' ? '' : location.hostname;
  }
  function joinUrl(joinId) {
    var base = location.protocol + '//' + location.host;
    var q = (room ? '?room=' + encodeURIComponent(room) : '') + (joinId ? (room ? '&' : '?') + 'j=' + encodeURIComponent(joinId) : '');
    return base + '/m.html' + q;
  }

  // 云版：大屏启动时创建房间（若 URL 无 room 且服务在云模式）
  function ensureRoom(cb) {
    if (room || location.protocol === 'file:') { cb(room, hostKey); return; }
    fetch('/api/room', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    }).then(function (r) { return r.json(); })
      .then(function (j) {
        if (j.ok) {
          room = j.roomId; hostKey = j.hostKey;
          var u = new URL(location.href);
          u.searchParams.set('room', room); u.searchParams.set('key', hostKey);
          history.replaceState(null, '', u.toString());
          cb(room, hostKey);
        } else cb('', ''); // 本地版没有 /api/room（返回 404），静默降级
      }).catch(function () { cb('', ''); });
  }

  return {
    connect: connect, on: on, rpc: rpc, setMode: setMode,
    getState: function () { return state; },
    getRoom: function () { return room; }, getHostKey: function () { return hostKey; },
    localIP: localIP, joinUrl: joinUrl, ensureRoom: ensureRoom,
    qrUrl: function (text) { return '/qr?text=' + encodeURIComponent(text); }
  };
})();

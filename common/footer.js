/* 统一页脚：备案号 + 开发服务推广链接。所有页面引入本文件即自动注入，跟随深浅主题。
 * 全屏大屏工具页用 fixed 贴底显示，不撑开布局、不干扰全屏体验。 */
(function () {
  'use strict';
  // 真实使用计数：MT_STATS.users 是离线兜底基数；联网时从服务端读真实值并上报匿名访客
  window.MT_STATS = window.MT_STATS || { users: 25 };
  var ICP = '豫ICP备13024967号';
  var ICP_URL = 'https://beian.miit.gov.cn/';
  var DEV_NAME = 'huigu.dev 独立开发工作室';
  var DEV_URL = 'https://dev.2rd.cn/';
  var COMMUNITY_NAME = 'Linux.do 技术社区';
  var COMMUNITY_URL = 'https://linux.do/';

  function updateCount(n) {
    window.MT_STATS.users = n;
    var badge = document.getElementById('use-count'); if (!badge) return;
    var wrap = document.getElementById('use-count-wrap');
    if (wrap) wrap.style.display = ''; // 数字到位才显示整行，避免先闪兜底基数
    var from = parseInt(badge.textContent, 10); if (isNaN(from)) from = 0;
    if (from === n || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      badge.textContent = n; return;
    }
    // 从 0 滚动到真实值（ease-out 700ms），观感是"涨上来"而不是"跳变"
    var t0 = null;
    function step(t) {
      if (t0 === null) t0 = t;
      var p = Math.min((t - t0) / 700, 1);
      badge.textContent = Math.round(from + (n - from) * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step); else badge.textContent = n;
    }
    requestAnimationFrame(step);
  }
  function visitorId() {
    try {
      var id = localStorage.getItem('mt_visitor_id');
      if (!id) { id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()); localStorage.setItem('mt_visitor_id', id); }
      return id;
    } catch (e) { return ''; }
  }
  function loadUsage() {
    if (location.protocol === 'file:') { updateCount(window.MT_STATS.users); return; } // 离线双击版：无服务端，直接显示基数
    fetch('/api/usage').then(function (r) { return r.json(); }).then(function (j) {
      if (typeof j.count === 'number') updateCount(j.count);
      // 首次访问上报：同一匿名 id 服务端去重，刷新不重复计数
      var id = visitorId();
      if (id && !sessionStorage.getItem('mt_usage_sent')) {
        sessionStorage.setItem('mt_usage_sent', '1');
        return fetch('/api/usage', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: id })
        }).then(function (r) { return r.json(); }).then(function (k) { if (typeof k.count === 'number') updateCount(k.count); });
      }
    }).catch(function () {}); // 请求失败：徽章保持隐藏，没有数据就不显示数字
  }

  function inject() {
    if (document.getElementById('mt-footer')) return;
    var full = getComputedStyle(document.body).overflow === 'hidden';
    var f = document.createElement('footer');
    f.id = 'mt-footer';
    if (full) {
      f.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:3;text-align:center;' +
        'padding:6px 10px;font-size:11px;line-height:1.6;color:var(--muted);' +
        'background:var(--topbar-bg);backdrop-filter:blur(8px);border-top:1px solid var(--line);';
    } else {
      f.style.cssText = 'position:relative;z-index:2;margin:28px auto 10px;padding:18px 20px 8px;' +
        'text-align:center;font-size:12px;line-height:1.9;color:var(--muted);' +
        'border-top:1px solid var(--line);max-width:1100px;';
    }
    f.innerHTML =
      '<span style="opacity:.9">© ' + new Date().getFullYear() + ' 年会工具箱 · ' +
      '<a href="' + DEV_URL + '" target="_blank" rel="noopener" style="color:var(--accent-strong);text-decoration:none;font-weight:600">' +
      DEV_NAME + '</a> · 网站/App/小程序定制开发 · ' +
      '<a href="' + COMMUNITY_URL + '" target="_blank" rel="noopener" style="color:var(--accent-strong);text-decoration:none;font-weight:600">' +
      COMMUNITY_NAME + '</a> · ' +
      '<a href="' + ICP_URL + '" target="_blank" rel="noopener" style="color:var(--muted);text-decoration:none">' + ICP + '</a></span>';
    document.body.appendChild(f);
    loadUsage();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', inject);
  else inject();
})();

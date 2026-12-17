/* 共享工具：配置、名单解析、公平随机、导出、本地存储 */
window.MT = (function () {
  'use strict';

  var CFG_KEY = 'mt_config_v1';
  var THEME_KEY = 'mt_theme_v1';
  var DEFAULT_CFG = {
    company: '未来科技',
    event: '2026 年度盛典',
    primary: '#f5c451',
    bg: '#0b0f1a',
    logo: ''              // 公司 Logo（压缩后的 dataURL，本地保存）
  };

  // ===== 深浅主题：全站一处切换、本地持久化 =====
  function getTheme() {
    try { return localStorage.getItem(THEME_KEY) || 'dark'; } catch (e) { return 'dark'; }
  }
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', getTheme());
    syncThemeButton();
  }
  function setTheme(t) {
    try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
    applyTheme();
  }
  function toggleTheme() { setTheme(getTheme() === 'dark' ? 'light' : 'dark'); }
  function syncThemeButton() {
    var b = document.getElementById('btn-theme');
    if (b) b.textContent = getTheme() === 'dark' ? '☀️ 浅色' : '🌙 深色';
  }
  // 自动在顶栏插入切换按钮（不必逐个改页面 HTML）
  function ensureThemeButton() {
    var bar = document.querySelector('.topbar');
    if (!bar || document.getElementById('btn-theme')) { syncThemeButton(); return; }
    var btn = document.createElement('button');
    btn.className = 'btn'; btn.id = 'btn-theme'; btn.onclick = toggleTheme;
    var spacer = bar.querySelector('.spacer');
    if (spacer) bar.insertBefore(btn, spacer); else bar.appendChild(btn);
    syncThemeButton();
  }
  function getCfg() {
    try { return Object.assign({}, DEFAULT_CFG, JSON.parse(localStorage.getItem(CFG_KEY) || '{}')); }
    catch (e) { return Object.assign({}, DEFAULT_CFG); }
  }
  function setCfg(cfg) { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); }
  function applyCfg() {
    var c = getCfg();
    // 默认主题色不写内联变量：让深色/浅色各自用 CSS 里定义的金色（浅色需深金才看得清）
    // 只有用户显式改过主题色时才覆盖
    if (c.primary && c.primary.toLowerCase() !== '#f5c451') {
      document.documentElement.style.setProperty('--gold', c.primary);
    } else {
      document.documentElement.style.removeProperty('--gold');
    }
    var newTitle = c.company + ' · ' + document.title.replace(/^.*? · /, '');
    document.title = newTitle;
    var el = document.querySelector('[data-company]'); if (el) el.textContent = c.company;
    var ev = document.querySelector('[data-event]'); if (ev) ev.textContent = c.event;
    applyLogo(c.logo);
  }
  // 顶栏 logo：优先显示在 🎊 位置之前；无顶栏（如手机端）则跳过
  function applyLogo(src) {
    var bar = document.querySelector('.topbar'); if (!bar) return;
    var holder = document.getElementById('mt-logo');
    if (!src) { if (holder) holder.remove(); return; }
    if (!holder) {
      holder = document.createElement('span');
      holder.id = 'mt-logo';
      holder.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;margin-right:-6px;';
      var logoEl = bar.querySelector('.logo');
      if (logoEl) bar.insertBefore(holder, logoEl); else bar.insertBefore(holder, bar.firstChild);
    }
    holder.innerHTML = '<img src="' + src + '" alt="公司Logo" style="max-width:100%;max-height:100%;object-fit:contain;border-radius:6px;">';
  }
  // 上传图片 → 压缩到正方形 dataURL（≤256px，保留透明），存本地配置
  function readLogo(file, cb) {
    if (!file || !/^image\//.test(file.type)) return cb(null, '请选图片文件');
    var r = new FileReader();
    r.onload = function () {
      var img = new Image();
      img.onload = function () {
        var size = 256;
        var c = document.createElement('canvas'); c.width = c.height = size;
        var ctx = c.getContext('2d');
        // 等比缩放居中，留透明边
        var s = Math.min(size / img.width, size / img.height);
        var w = img.width * s, h = img.height * s;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        cb(c.toDataURL('image/png'));
      };
      img.onerror = function () { cb(null, '图片读取失败'); };
      img.src = r.result;
    };
    r.onerror = function () { cb(null, '文件读取失败'); };
    r.readAsDataURL(file);
  }

  // 名单解析：支持每行一个、逗号/空格/顿号分隔、带工号后缀（"张三 1001"）
  function parseNames(text) {
    return String(text || '').split(/[\r\n,，、\t]+/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
  }

  // 公平随机：优先 crypto.getRandomValues，返回 [0,1)
  function random() {
    if (window.crypto && crypto.getRandomValues) {
      var a = new Uint32Array(1); crypto.getRandomValues(a);
      return a[0] / 4294967296;
    }
    return Math.random(); // 仅老浏览器兜底
  }
  function pick(arr) { return arr.length ? arr[Math.floor(random() * arr.length)] : null; }
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function download(filename, content, mime) {
    var blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a'); a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function downloadCSV(filename, rows) {
    var csv = rows.map(function (r) {
      return r.map(function (c) {
        var s = String(c == null ? '' : c);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(',');
    }).join('\r\n');
    download(filename, '\ufeff' + csv, 'text/csv;charset=utf-8');
  }

  var LS = {
    get: function (k, def) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };

  // 设置抽屉（所有工具共用）
  function setupDrawer(onChange) {
    var drawer = document.getElementById('drawer');
    if (!drawer) return;
    var cfg = getCfg();
    var f = document.getElementById('cfg-company'); if (f) f.value = cfg.company;
    var e = document.getElementById('cfg-event'); if (e) e.value = cfg.event;
    var p = document.getElementById('cfg-primary'); if (p) p.value = cfg.primary;
    // 自动注入 Logo 上传控件（页面 HTML 无需改动）
    var logoField = document.getElementById('cfg-logo-field');
    if (!logoField) {
      var anchor = document.getElementById('cfg-primary');
      if (anchor && anchor.closest('.field')) {
        logoField = document.createElement('div');
        logoField.className = 'field'; logoField.id = 'cfg-logo-field';
        logoField.innerHTML = '<label>公司 Logo（可选，PNG/JPG，自动压缩存本机）</label>' +
          '<div style="display:flex;align-items:center;gap:10px">' +
          '<img id="cfg-logo-preview" alt="Logo预览" style="width:48px;height:48px;object-fit:contain;border:1px solid var(--line);border-radius:8px;background:#fff">' +
          '<input type="file" id="cfg-logo-file" accept="image/*" style="flex:1;font-size:12px">' +
          '<button type="button" class="btn" id="cfg-logo-clear" style="width:auto;padding:8px 10px;margin:0">清除</button></div>';
        anchor.closest('.field').after(logoField);
      }
    }
    var preview = document.getElementById('cfg-logo-preview'); if (preview) preview.src = cfg.logo || '';
    var fileInput = document.getElementById('cfg-logo-file');
    var pendingLogo = null;
    if (fileInput) fileInput.onchange = function () {
      var file = fileInput.files[0]; if (!file) return;
      readLogo(file, function (data, err) {
        if (err) { alert(err); return; }
        pendingLogo = data; if (preview) preview.src = data;
      });
    };
    var clearBtn = document.getElementById('cfg-logo-clear');
    if (clearBtn) clearBtn.onclick = function () {
      pendingLogo = ''; if (fileInput) fileInput.value = '';
      if (preview) preview.src = '';
    };
    var open = function () { drawer.classList.add('open'); };
    var close = function () { drawer.classList.remove('open'); };
    var btn = document.getElementById('btn-settings'); if (btn) btn.onclick = open;
    var x = document.getElementById('btn-close-drawer'); if (x) x.onclick = close;
    drawer.addEventListener('click', function (ev) { if (ev.target === drawer) close(); });
    var save = document.getElementById('btn-save-cfg');
    if (save) save.onclick = function () {
      var nc = {
        company: (document.getElementById('cfg-company') || {}).value || cfg.company,
        event: (document.getElementById('cfg-event') || {}).value || cfg.event,
        primary: (document.getElementById('cfg-primary') || {}).value || cfg.primary,
        logo: pendingLogo !== null ? pendingLogo : cfg.logo
      };
      setCfg(nc); applyCfg(); close(); if (onChange) onChange(nc);
    };

    // 导出/导入配置：换电脑时一键迁移企业名/活动名/主题色/Logo
    var migField = document.getElementById('cfg-migrate-field');
    if (!migField) {
      migField = document.createElement('div');
      migField.className = 'field'; migField.id = 'cfg-migrate-field';
      migField.style.cssText = 'border-top:1px solid var(--line);padding-top:14px;margin-top:6px';
      migField.innerHTML = '<label>换电脑迁移配置</label>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
        '<button type="button" class="btn" id="cfg-export" style="width:auto;flex:1">⬇ 导出配置</button>' +
        '<button type="button" class="btn" id="cfg-import-btn" style="width:auto;flex:1">⬆ 导入配置</button>' +
        '<input type="file" id="cfg-import-file" accept="application/json,.json" style="display:none"></div>' +
        '<p class="small muted" style="margin:8px 0 0">导出文件含企业名/活动名/主题色/Logo，在新电脑点「导入配置」选该文件即可恢复。</p>';
      drawer.appendChild(migField);
    }
    var exportBtn = document.getElementById('cfg-export');
    if (exportBtn) exportBtn.onclick = function () {
      var c = getCfg();
      download('年会工具箱配置_' + (c.company || 'company') + '.json',
        JSON.stringify({ company: c.company, event: c.event, primary: c.primary, logo: c.logo }, null, 2),
        'application/json;charset=utf-8');
    };
    var importBtn = document.getElementById('cfg-import-btn');
    var importFile = document.getElementById('cfg-import-file');
    if (importBtn && importFile) {
      importBtn.onclick = function () { importFile.click(); };
      importFile.onchange = function () {
        var file = importFile.files[0]; if (!file) return;
        var r = new FileReader();
        r.onload = function () {
          var c;
          try { c = JSON.parse(r.result); }
          catch (e) { alert('配置文件格式不对'); return; }
          var nc = {
            company: String(c.company || cfg.company).slice(0, 60),
            event: String(c.event || cfg.event).slice(0, 60),
            primary: /^#[0-9a-fA-F]{6}$/.test(c.primary || '') ? c.primary : cfg.primary,
            logo: typeof c.logo === 'string' && /^data:image\//.test(c.logo) ? c.logo : cfg.logo
          };
          setCfg(nc); cfg = nc;
          if (document.getElementById('cfg-company')) document.getElementById('cfg-company').value = nc.company;
          if (document.getElementById('cfg-event')) document.getElementById('cfg-event').value = nc.event;
          if (document.getElementById('cfg-primary')) document.getElementById('cfg-primary').value = nc.primary;
          if (preview) preview.src = nc.logo || '';
          pendingLogo = null;
          applyCfg(); close(); if (onChange) onChange(nc);
          alert('配置已导入：' + nc.company);
        };
        r.readAsText(file, 'utf-8');
      };
    }
  }

  function fmtTime(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    var m = Math.floor(s / 60), r = s % 60;
    return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
  }

  applyCfg();
  applyTheme();
  // DOM 就绪后插入主题按钮（脚本多在 body 末尾，通常已就绪；兜底 DOMContentLoaded）
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureThemeButton);
  } else {
    ensureThemeButton();
  }

  return {
    getCfg: getCfg, setCfg: setCfg, applyCfg: applyCfg, readLogo: readLogo,
    getTheme: getTheme, setTheme: setTheme, toggleTheme: toggleTheme, applyTheme: applyTheme,
    parseNames: parseNames, random: random, pick: pick, shuffle: shuffle,
    download: download, downloadCSV: downloadCSV, LS: LS,
    setupDrawer: setupDrawer, fmtTime: fmtTime
  };
})();

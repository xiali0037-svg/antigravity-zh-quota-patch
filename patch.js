"use strict";
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT = __dirname;
const cfgPath = fs.existsSync(path.join(ROOT, "accounts.json"))
  ? path.join(ROOT, "accounts.json")
  : path.join(ROOT, "accounts.example.json");
const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));

const agDir = cfg.antigravityDir || "D:\\软件\\Antigravity";
const resDir = path.join(agDir, "resources");
const origAsar = path.join(resDir, "app.asar");
const bakAsar = path.join(resDir, "app.asar.bak");
const patchedAsar = path.join(resDir, "app.asar.patched");
const workDir = path.join(ROOT, ".tmp_asar_work");

const enableThoughtTranslate = cfg.enableThoughtTranslate !== false;
const apiUrl = cfg.apiUrl || cfg.ollamaUrl || "http://127.0.0.1:11434/api/generate";
const modelName = cfg.model || cfg.ollamaModel || "qwen3.5:4b";
const apiKey = cfg.apiKey || "";

function checkLocalModelSync() {
  if (!enableThoughtTranslate) return;
  try {
    const u = new URL(apiUrl);
    if (u.port === "11434" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) {
      const out = execSync(
        `node -e "const http=require('http');const req=http.get('${u.origin}/api/tags',{timeout:2000},r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>{try{const j=JSON.parse(d);const ok=(j.models||[]).some(m=>m.name==='${modelName}'||m.name.startsWith('${modelName}:'));console.log(ok?'OK':'MISSING')}catch{console.log('ERR')}})});req.on('error',()=>console.log('DOWN'));req.on('timeout',()=>{req.destroy();console.log('DOWN')})"`,
        { encoding: "utf8", timeout: 4000 }
      ).trim();
      if (out === "MISSING") {
        console.warn(`[Tip] Local Ollama is running, but model "${modelName}" was not found. Run: ollama pull ${modelName}`);
      } else if (out === "DOWN") {
        console.warn(`[Tip] Could not reach Ollama at ${u.origin}. Make sure Ollama is running before using thought translation.`);
      } else if (out === "OK") {
        console.log(`[Check] Ollama model "${modelName}" is ready.`);
      }
    }
  } catch {}
}

checkLocalModelSync();

if (!fs.existsSync(origAsar)) {
  console.error("app.asar not found:", origAsar);
  process.exit(1);
}

if (!fs.existsSync(bakAsar)) {
  console.log("Backing up original app.asar -> app.asar.bak");
  fs.copyFileSync(origAsar, bakAsar);
}

if (fs.existsSync(workDir)) {
  fs.rmSync(workDir, { recursive: true, force: true });
}

console.log("Extracting app.asar...");
execSync(`npx --yes @electron/asar extract "${origAsar}" "${workDir}"`, {
  stdio: "inherit",
});

const MARKER_START = "// === QQ_PATCH_START ===";
const MARKER_END = "// === QQ_PATCH_END ===";

function stripOldPatch(code) {
  const idx = code.indexOf(MARKER_START);
  if (idx !== -1) {
    const endIdx = code.indexOf(MARKER_END, idx);
    if (endIdx !== -1) {
      return code.slice(0, idx).trimEnd() + "\n" + code.slice(endIdx + MARKER_END.length).trimStart();
    }
    return code.slice(0, idx).trimEnd() + "\n";
  }
  return code;
}

const mainPatch = `
${MARKER_START}
(() => {
    try {
        const http = require('http');
        const https = require('https');
        const fs = require('fs');
        const path = require('path');
        const os = require('os');
        const { spawn } = require('child_process');

        const CFG = ${JSON.stringify({
          enableThoughtTranslate,
          apiUrl,
          model: modelName,
          apiKey,
          accounts: cfg.accounts || [],
        })};

        const cache = new Map();
        const queue = [];
        let running = false;

        function callTranslateApi(text) {
            const prompt = '请把下面这段英文AI思考摘要直接翻译成自然流畅的简体中文。只输出中文译文，不要加任何解释、引号或前后缀；保留代码、路径、文件名和英文专有名词：\\n\\n' + text;
            const isOpenAI = /\\/chat\\/completions/i.test(CFG.apiUrl);
            const payload = isOpenAI
                ? JSON.stringify({ model: CFG.model, messages: [{ role: 'user', content: prompt }], temperature: 0.1 })
                : JSON.stringify({ model: CFG.model, prompt, stream: false, think: false, options: { temperature: 0.1 } });
            const u = new URL(CFG.apiUrl);
            const mod = u.protocol === 'https:' ? https : http;
            const headers = {
                'Content-Type': 'application/json; charset=utf-8',
                'Content-Length': Buffer.byteLength(payload, 'utf8'),
            };
            if (CFG.apiKey) headers['Authorization'] = 'Bearer ' + CFG.apiKey;
            return new Promise((resolve, reject) => {
                const req = mod.request(CFG.apiUrl, {
                    method: 'POST',
                    headers,
                    timeout: 25000,
                }, (res) => {
                    let data = '';
                    res.setEncoding('utf8');
                    res.on('data', (c) => data += c);
                    res.on('end', () => {
                        try {
                            const j = JSON.parse(data);
                            const out = isOpenAI
                                ? (j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content)
                                : (j && j.response);
                            if (typeof out === 'string' && out.trim()) resolve(out.trim());
                            else reject(new Error('Empty response'));
                        } catch (e) { reject(e); }
                    });
                });
                req.on('timeout', () => req.destroy(new Error('Timeout')));
                req.on('error', reject);
                req.write(payload);
                req.end();
            });
        }

        async function drain() {
            if (running || queue.length === 0) return;
            running = true;
            while (queue.length > 0) {
                const item = queue.shift();
                try {
                    if (cache.has(item.text)) item.resolve(cache.get(item.text));
                    else {
                        const out = await callTranslateApi(item.text);
                        cache.set(item.text, out);
                        item.resolve(out);
                    }
                } catch (e) {
                    item.reject(e);
                }
            }
            running = false;
        }

        electron_1.ipcMain.handle('qq:translate-thought', (_ev, text) => {
            const s = String(text || '');
            if (cache.has(s)) return cache.get(s);
            return new Promise((resolve, reject) => {
                queue.push({ text: s, resolve, reject });
                drain();
            });
        });

        const SNAP_FILE = path.join(os.homedir(), '.gemini', 'antigravity', 'qq_quota_snapshots.json');
        function readSnapshots() {
            try { return JSON.parse(fs.readFileSync(SNAP_FILE, 'utf8')); } catch { return { accounts: {} }; }
        }
        function writeSnapshots(data) {
            try {
                fs.mkdirSync(path.dirname(SNAP_FILE), { recursive: true });
                fs.writeFileSync(SNAP_FILE, JSON.stringify(data, null, 2), 'utf8');
            } catch {}
        }

        function callLsMethod(method, payloadObj) {
            return new Promise((resolve) => {
                try {
                    const ls = require('./languageServer');
                    const baseUrl = ls.getLsBaseUrl && ls.getLsBaseUrl();
                    const csrf = ls.getLsCsrfToken && ls.getLsCsrfToken();
                    if (!baseUrl || !csrf) return resolve({ ok: false, error: 'LS not ready' });
                    const u = new URL(baseUrl);
                    const mod = u.protocol === 'https:' ? https : http;
                    const body = JSON.stringify(payloadObj || {});
                    const req = mod.request({
                        hostname: u.hostname,
                        port: Number(u.port),
                        path: '/exa.language_server_pb.LanguageServerService/' + method,
                        method: 'POST',
                        rejectUnauthorized: false,
                        headers: {
                            'Content-Type': 'application/json',
                            'Accept': 'application/json',
                            'Connect-Protocol-Version': '1',
                            'x-codeium-csrf-token': csrf,
                            'Content-Length': Buffer.byteLength(body),
                        },
                        timeout: 6000,
                    }, (res) => {
                        let raw = '';
                        res.setEncoding('utf8');
                        res.on('data', (c) => raw += c);
                        res.on('end', () => {
                            try { resolve({ ok: true, data: JSON.parse(raw) }); }
                            catch (e) { resolve({ ok: false, error: String(e) }); }
                        });
                    });
                    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'Timeout' }); });
                    req.on('error', (e) => resolve({ ok: false, error: e.message }));
                    req.write(body);
                    req.end();
                } catch (e) {
                    resolve({ ok: false, error: String(e) });
                }
            });
        }

        async function fetchCurrentQuotaFromLs() {
            const [usRes, sumRes] = await Promise.all([
                callLsMethod('GetUserStatus', {}),
                callLsMethod('RetrieveUserQuotaSummary', { forceRefresh: false }),
            ]);
            const us = usRes.ok && usRes.data && usRes.data.userStatus;
            const email = us ? (us.email || us.userEmail || '') : '';
            const models = [];

            const resp = sumRes.ok && sumRes.data && sumRes.data.response;
            if (resp) {
                const addBucket = (b, groupName) => {
                    if (!b) return;
                    const g = groupName || b.groupDisplayName || '';
                    const d = b.displayName || b.bucketId || '';
                    const label = g && d ? \`\${g} · \${d}\` : (d || g || 'Quota');
                    const rem = typeof b.remainingFraction === 'number' ? Math.round(b.remainingFraction * 100) : 0;
                    models.push({ label, remainingPercent: rem, resetTime: b.resetTime || null });
                };
                if (Array.isArray(resp.groups) && resp.groups.length > 0) {
                    for (const grp of resp.groups) {
                        for (const b of (grp.buckets || [])) addBucket(b, grp.displayName);
                    }
                } else if (Array.isArray(resp.buckets)) {
                    for (const b of resp.buckets) addBucket(b, b.groupDisplayName);
                }
            }

            if (models.length === 0 && us) {
                const configs = (us.cascadeModelConfigData && Array.isArray(us.cascadeModelConfigData.clientModelConfigs))
                    ? us.cascadeModelConfigData.clientModelConfigs : [];
                for (const c of configs) {
                    if (!c || !c.quotaInfo) continue;
                    const rem = typeof c.quotaInfo.remainingFraction === 'number'
                        ? Math.round(c.quotaInfo.remainingFraction * 100) : 0;
                    models.push({
                        label: c.label || c.modelOrAlias?.model || 'Model',
                        remainingPercent: rem,
                        resetTime: c.quotaInfo.resetTime || null,
                    });
                }
            }

            if (!email && models.length === 0) return { ok: false, error: usRes.error || sumRes.error || 'No data' };
            if (email) {
                const snap = readSnapshots();
                snap.accounts = snap.accounts || {};
                snap.accounts[email.toLowerCase()] = { email, updatedAt: new Date().toISOString(), models };
                writeSnapshots(snap);
            }
            return { ok: true, email, models };
        }

        setTimeout(() => { fetchCurrentQuotaFromLs(); }, 8000);
        setInterval(() => { fetchCurrentQuotaFromLs(); }, 60000);

        electron_1.ipcMain.handle('qq:get-quota-board', async () => {
            const live = await fetchCurrentQuotaFromLs();
            const snap = readSnapshots();
            return { live, snapshots: snap.accounts || {}, accountsConfig: CFG.accounts };
        });

        electron_1.ipcMain.handle('qq:switch-account', async (_ev, targetId) => {
            try { await fetchCurrentQuotaFromLs(); } catch {}
            const exe = process.execPath;
            const acc = CFG.accounts.find((a) => a.id === targetId);
            const esc = (s) => String(s).replace(/'/g, "''");
            const startCmd = acc && acc.userDataDir
                ? \`Start-Process -FilePath '\${esc(exe)}' -ArgumentList '--remote-debugging-port=0','--user-data-dir=\${esc(acc.userDataDir)}'\`
                : \`Start-Process -FilePath '\${esc(exe)}' -ArgumentList '--remote-debugging-port=0'\`;
            const psCmd = \`Start-Sleep -Milliseconds 1200; for ($i=0; $i -lt 15; $i++) { if (-not (Get-Process Antigravity -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 350 }; \${startCmd}\`;
            const encoded = Buffer.from(psCmd, 'utf16le').toString('base64');
            spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
                detached: true,
                stdio: 'ignore',
                windowsHide: true,
            }).unref();
            setTimeout(() => { electron_1.app.exit(0); }, 250);
            return { ok: true };
        });
    } catch {}
})();
${MARKER_END}
`;

const preloadPatch = `
${MARKER_START}
try {
    (() => {
        if (typeof window === 'undefined' || typeof document === 'undefined') return;
        const cache = new Map();
        const pendingTimers = new WeakMap();
        function hashText(str) {
            let h = 2166136261;
            for (let i = 0; i < str.length; i++) {
                h ^= str.charCodeAt(i);
                h = Math.imul(h, 16777619);
            }
            return (h >>> 0).toString(36) + '_' + str.length;
        }
        function hasMostlyEnglish(text) {
            const trimmed = text.trim();
            if (trimmed.length < 20 || trimmed.length > 12000) return false;
            const en = (trimmed.match(/[A-Za-z]/g) || []).length;
            const zh = (trimmed.match(/[\\u4e00-\\u9fff]/g) || []).length;
            return en > 15 && zh / Math.max(1, en + zh) < 0.25;
        }
        function extractOriginalText(container) {
            const parts = [];
            for (const node of container.childNodes) {
                if (node.nodeType === 1) {
                    if (node.classList && node.classList.contains('qingqing-zh-box')) continue;
                    parts.push(node.innerText || node.textContent || '');
                } else if (node.nodeType === 3) {
                    parts.push(node.textContent || '');
                }
            }
            return parts.join('\\n').trim();
        }
        function findThoughtContainerFromTrigger(el) {
            let cur = el;
            for (let depth = 0; depth < 8 && cur; depth++) {
                const ctrlId = cur.getAttribute && cur.getAttribute('aria-controls');
                if (ctrlId) {
                    const byId = document.getElementById(ctrlId);
                    if (byId && byId.offsetHeight > 0) return byId;
                }
                const sib = cur.nextElementSibling;
                if (sib && sib.offsetHeight > 0) {
                    const text = extractOriginalText(sib);
                    if (text.length >= 20 && text.length <= 12000 && hasMostlyEnglish(text)) return sib;
                }
                cur = cur.parentElement;
            }
            return null;
        }
        function hideOriginalChildren(container, hide) {
            for (const child of container.children) {
                if (child.classList && child.classList.contains('qingqing-zh-box')) continue;
                if (hide) {
                    if (child.dataset.qqOrigDisplay === undefined) child.dataset.qqOrigDisplay = child.style.display || '';
                    child.style.display = 'none';
                } else if (child.dataset.qqOrigDisplay !== undefined) {
                    child.style.display = child.dataset.qqOrigDisplay;
                    delete child.dataset.qqOrigDisplay;
                }
            }
        }
        function renderZhBox(container, text, isLoading) {
            let box = container.querySelector(':scope > .qingqing-zh-box');
            if (!box) {
                box = document.createElement('div');
                box.className = 'qingqing-zh-box';
                box.style.cssText = 'line-height: 1.65; word-break: break-word;';
                container.appendChild(box);
            }
            box.textContent = '';
            if (isLoading) {
                const p = document.createElement('p');
                p.style.cssText = 'margin: 0; opacity: 0.7;';
                p.textContent = text;
                box.appendChild(p);
                return;
            }
            const paras = text.split(/\\n+/).map((s) => s.trim()).filter(Boolean);
            for (let i = 0; i < paras.length; i++) {
                const p = document.createElement('p');
                p.style.margin = i === paras.length - 1 ? '0' : '0 0 8px 0';
                p.textContent = paras[i];
                box.appendChild(p);
            }
        }
        function processContainer(container) {
            const raw = extractOriginalText(container);
            if (!hasMostlyEnglish(raw)) return;
            const h = hashText(raw);
            if (container.dataset.qqHash === h && container.dataset.qqState === 'done') return;
            if (pendingTimers.has(container)) clearTimeout(pendingTimers.get(container));
            const timer = setTimeout(async () => {
                pendingTimers.delete(container);
                const latestRaw = extractOriginalText(container);
                if (!hasMostlyEnglish(latestRaw)) return;
                const latestHash = hashText(latestRaw);
                if (container.dataset.qqHash === latestHash && container.dataset.qqState === 'done') return;
                container.dataset.qqHash = latestHash;
                container.dataset.qqState = 'translating';
                hideOriginalChildren(container, true);
                renderZhBox(container, '正在用本地模型翻译思考内容...', true);
                try {
                    const zh = cache.has(latestRaw) ? cache.get(latestRaw) : await electron_1.ipcRenderer.invoke('qq:translate-thought', latestRaw);
                    cache.set(latestRaw, zh);
                    if (extractOriginalText(container) !== latestRaw) return;
                    container.dataset.qqState = 'done';
                    hideOriginalChildren(container, true);
                    renderZhBox(container, zh, false);
                } catch {
                    delete container.dataset.qqHash;
                    delete container.dataset.qqState;
                    hideOriginalChildren(container, false);
                    const box = container.querySelector(':scope > .qingqing-zh-box');
                    if (box) box.remove();
                }
            }, 650);
            pendingTimers.set(container, timer);
        }
        function scanThoughts() {
            if (!document.body) return;
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
                const txt = (node.nodeValue || '').trim();
                if (!txt || txt.length > 40) continue;
                if (/^(已思考|Thought\\s+for)\\s+\\d+/i.test(txt)) {
                    const el = node.parentElement;
                    if (!el) continue;
                    const container = findThoughtContainerFromTrigger(el);
                    if (container) processContainer(container);
                }
            }
        }
        function startObserver() {
            let scheduled = false;
            const schedule = () => {
                if (scheduled) return;
                scheduled = true;
                setTimeout(() => { scheduled = false; scanThoughts(); }, 300);
            };
            const obs = new MutationObserver(schedule);
            if (document.body) {
                obs.observe(document.body, { childList: true, subtree: true, characterData: true });
                scanThoughts();
            }
            setInterval(scanThoughts, 1500);
        }
        if (${enableThoughtTranslate ? "true" : "false"}) {
            if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', startObserver, { once: true });
            else startObserver();
        }

        function installQuotaPill() {
            if (window.innerWidth < 400 || document.getElementById('qq-quota-root')) return;
            const root = document.createElement('div');
            root.id = 'qq-quota-root';
            root.style.cssText = 'position:relative;display:inline-flex;align-items:center;margin-left:6px;z-index:999;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-size:12px;color:#e5e7eb;user-select:none;flex-shrink:0;';

            const pill = document.createElement('button');
            pill.type = 'button';
            pill.innerHTML = '<span style="font-size:11px;">🐱</span><span>额度</span>';
            pill.style.cssText = 'background:rgba(255,255,255,0.06);color:#d1d5db;border:1px solid rgba(255,255,255,0.12);border-radius:999px;padding:2px 9px;height:22px;font-size:11.5px;font-weight:500;cursor:pointer;display:inline-flex;align-items:center;gap:4px;white-space:nowrap;transition:all .15s;';
            pill.onmouseenter = () => { pill.style.background = 'rgba(139,92,246,0.22)'; pill.style.borderColor = 'rgba(167,139,250,0.5)'; pill.style.color = '#fff'; };
            pill.onmouseleave = () => { pill.style.background = 'rgba(255,255,255,0.06)'; pill.style.borderColor = 'rgba(255,255,255,0.12)'; pill.style.color = '#d1d5db'; };

            const panel = document.createElement('div');
            panel.style.cssText = 'display:none;position:fixed;width:340px;max-height:72vh;overflow-y:auto;background:#16161b;border:1px solid rgba(255,255,255,0.12);border-radius:12px;padding:12px;box-shadow:0 18px 42px rgba(0,0,0,0.75);z-index:999999;';

            root.appendChild(pill);
            document.body.appendChild(panel);

            function positionPanel() {
                const r = pill.getBoundingClientRect();
                const pw = 340;
                const left = Math.max(10, Math.min(window.innerWidth - pw - 10, r.left));
                if (r.top > window.innerHeight * 0.45) {
                    panel.style.top = 'auto';
                    panel.style.bottom = (window.innerHeight - r.top + 8) + 'px';
                } else {
                    panel.style.bottom = 'auto';
                    panel.style.top = (r.bottom + 8) + 'px';
                }
                panel.style.left = left + 'px';
            }

            function mountIntoToolbar() {
                if (document.body.contains(root) && root.parentElement && root.parentElement !== document.body) return true;
                const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                let node;
                while ((node = walker.nextNode())) {
                    const txt = (node.nodeValue || '').trim();
                    if (txt === '极速模式' || txt === '规划模式' || txt === 'Fast' || txt === 'Planning') {
                        const btn = node.parentElement && node.parentElement.closest('button, [role="button"]');
                        const bar = btn && btn.parentElement;
                        if (bar && bar.offsetHeight > 0 && bar.offsetHeight < 60) {
                            root.style.position = 'relative';
                            root.style.bottom = 'auto';
                            root.style.right = 'auto';
                            btn.insertAdjacentElement('afterend', root);
                            return true;
                        }
                    }
                }
                return false;
            }

            if (!mountIntoToolbar()) {
                root.style.position = 'fixed';
                root.style.bottom = '10px';
                root.style.right = '14px';
                document.body.appendChild(root);
            }
            setInterval(() => {
                if (!document.body.contains(root) || root.parentElement === document.body) {
                    if (!mountIntoToolbar() && !document.body.contains(root)) {
                        root.style.position = 'fixed';
                        root.style.bottom = '10px';
                        root.style.right = '14px';
                        document.body.appendChild(root);
                    }
                }
            }, 1200);

            function fmtReset(iso, isLive) {
                if (!iso) return '';
                const d = new Date(iso);
                if (isNaN(d.getTime())) return '';
                const pad = (n) => String(n).padStart(2, '0');
                const timeStr = \`\${d.getMonth() + 1}/\${d.getDate()} \${pad(d.getHours())}:\${pad(d.getMinutes())}\`;
                if (!isLive && d.getTime() <= Date.now()) return \`已重置 \${timeStr}\`;
                return timeStr;
            }

            function normalizeModelGroup(label) {
                const raw = String(label || '');
                const isClaude = /claude|gpt/i.test(raw);
                const isGemini = /gemini/i.test(raw);
                const isWeekly = /weekly|week|每周|周限/i.test(raw);
                const prefix = isClaude ? 'Claude/GPT' : (isGemini ? 'Gemini' : raw.replace(/\\s*[·\\-].*$/, '').trim());
                const suffix = isWeekly ? '周限' : '5H';
                return \`\${prefix} · \${suffix}\`;
            }

            async function refreshBoard() {
                panel.innerHTML = '<div style="opacity:.6;padding:14px 0;text-align:center;font-size:12px;">读取中...</div>';
                try {
                    const res = await electron_1.ipcRenderer.invoke('qq:get-quota-board');
                    const liveEmail = (res.live && res.live.ok && res.live.email || '').toLowerCase();
                    const snaps = res.snapshots || {};
                    const ACCOUNTS = (res.accountsConfig || []).map((a) => ({ ...a, email: String(a.email || '').toLowerCase() }));
                    panel.innerHTML = '';

                    const header = document.createElement('div');
                    header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;';
                    header.innerHTML = '<span style="font-weight:600;font-size:12.5px;color:#f3f4f6;">多账号额度</span>';
                    const refBtn = document.createElement('button');
                    refBtn.textContent = '↻ 刷新';
                    refBtn.style.cssText = 'background:transparent;color:#9ca3af;border:1px solid rgba(255,255,255,0.1);border-radius:5px;padding:2px 7px;cursor:pointer;font-size:11px;';
                    refBtn.onclick = (e) => { e.stopPropagation(); refreshBoard(); };
                    header.appendChild(refBtn);
                    panel.appendChild(header);

                    for (let idx = 0; idx < ACCOUNTS.length; idx++) {
                        const acc = ACCOUNTS[idx];
                        const isLive = liveEmail === acc.email;
                        const data = isLive ? res.live : snaps[acc.email];
                        const card = document.createElement('div');
                        card.style.cssText = \`background:rgba(255,255,255,0.035);border:1px solid \${isLive ? 'rgba(139,92,246,0.45)' : 'rgba(255,255,255,0.07)'};border-radius:9px;padding:10px;\${idx === 0 ? 'margin-bottom:8px;' : ''}\`;

                        const top = document.createElement('div');
                        top.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;';
                        const dot = isLive ? '<span style="width:6px;height:6px;border-radius:50%;background:#4ade80;display:inline-block;margin-right:5px;"></span>' : '';
                        const sub = isLive ? '在线' : (data ? '快照' : '未登录');
                        top.innerHTML = \`<div style="display:flex;align-items:center;gap:6px;"><span style="font-weight:600;font-size:12.5px;color:#f9fafb;">\${acc.title}</span><span style="font-size:10px;padding:1px 5px;border-radius:4px;background:rgba(255,255,255,0.07);color:#9ca3af;">\${acc.tag}</span><span style="font-size:10.5px;color:\${isLive ? '#4ade80' : '#6b7280'};display:inline-flex;align-items:center;">\${dot}\${sub}</span></div>\`;

                        const swBtn = document.createElement('button');
                        if (isLive) {
                            swBtn.textContent = '当前';
                            swBtn.disabled = true;
                            swBtn.style.cssText = 'background:rgba(74,222,128,0.12);color:#4ade80;border:none;border-radius:5px;padding:3px 8px;font-size:11px;';
                        } else {
                            swBtn.textContent = '切换';
                            swBtn.style.cssText = 'background:#7c3aed;color:#fff;border:none;border-radius:5px;padding:3px 9px;cursor:pointer;font-size:11px;';
                            swBtn.onclick = (e) => { e.stopPropagation(); renderConfirm(card, acc); };
                        }
                        top.appendChild(swBtn);
                        card.appendChild(top);

                        if (data && Array.isArray(data.models) && data.models.length > 0) {
                            const grouped = new Map();
                            for (const m of data.models) {
                                const name = normalizeModelGroup(m.label);
                                if (!name || grouped.has(name)) continue;
                                grouped.set(name, m);
                            }
                            for (const [name, m] of grouped.entries()) {
                                const pct = m.remainingPercent ?? 0;
                                const expired = !isLive && m.resetTime && new Date(m.resetTime).getTime() <= Date.now();
                                const showPct = expired ? 100 : pct;
                                const pctColor = showPct > 50 ? '#4ade80' : (showPct > 20 ? '#facc15' : '#f87171');
                                const row = document.createElement('div');
                                row.style.cssText = 'display:grid;grid-template-columns:102px 1fr 38px 74px;align-items:center;gap:8px;margin-top:7px;font-size:11.5px;font-variant-numeric:tabular-nums;';
                                row.innerHTML = \`<span style="color:#d1d5db;white-space:nowrap;">\${name}</span><div style="height:4px;background:rgba(255,255,255,0.08);border-radius:99px;overflow:hidden;"><div style="width:\${showPct}%;height:100%;background:\${pctColor};border-radius:99px;"></div></div><span style="text-align:right;font-weight:600;color:\${pctColor};white-space:nowrap;">\${showPct}%</span><span style="text-align:right;color:#9ca3af;font-size:11px;white-space:nowrap;">\${fmtReset(m.resetTime, isLive)}</span>\`;
                                card.appendChild(row);
                            }
                        } else {
                            const empty = document.createElement('div');
                            empty.style.cssText = 'font-size:11px;color:#6b7280;padding:2px 0;';
                            empty.textContent = isLive ? '暂无额度数据' : '切过去登一次后自动记录';
                            card.appendChild(empty);
                        }
                        panel.appendChild(card);
                    }
                } catch (e) {
                    panel.innerHTML = '<div style="color:#f87171;">读取失败: ' + String(e) + '</div>';
                }
            }

            function renderConfirm(card, acc) {
                const old = card.querySelector('.qq-confirm');
                if (old) old.remove();
                const box = document.createElement('div');
                box.className = 'qq-confirm';
                box.style.cssText = 'margin-top:8px;padding:8px;background:rgba(250,204,21,0.1);border:1px solid rgba(250,204,21,0.35);border-radius:6px;font-size:11px;';
                box.innerHTML = \`<div style="color:#fde047;margin-bottom:6px;">⚠️ 切前请先将梯子切到【<b>\${acc.node}</b>】节点！</div>\`;
                const ok = document.createElement('button');
                ok.textContent = '确认切换';
                ok.style.cssText = 'background:#dc2626;color:#fff;border:none;border-radius:4px;padding:3px 9px;cursor:pointer;margin-right:6px;font-size:11px;';
                ok.onclick = (e) => { e.stopPropagation(); electron_1.ipcRenderer.invoke('qq:switch-account', acc.id); };
                const cancel = document.createElement('button');
                cancel.textContent = '取消';
                cancel.style.cssText = 'background:rgba(255,255,255,0.1);color:#e5e7eb;border:none;border-radius:4px;padding:3px 9px;cursor:pointer;font-size:11px;';
                cancel.onclick = (e) => { e.stopPropagation(); box.remove(); };
                box.appendChild(ok);
                box.appendChild(cancel);
                card.appendChild(box);
            }

            panel.onclick = (e) => e.stopPropagation();
            pill.onclick = (e) => {
                e.stopPropagation();
                const open = panel.style.display === 'block';
                if (!open) {
                    positionPanel();
                    panel.style.display = 'block';
                    refreshBoard();
                } else {
                    panel.style.display = 'none';
                }
            };
            document.addEventListener('click', (e) => {
                if (!root.contains(e.target) && !panel.contains(e.target)) panel.style.display = 'none';
            });
        }

        if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', installQuotaPill, { once: true });
        else installQuotaPill();
    })();
}
catch { }
${MARKER_END}
`;

const mainFile = path.join(workDir, "dist", "main.js");
const preloadFile = path.join(workDir, "dist", "preload.js");

fs.writeFileSync(mainFile, stripOldPatch(fs.readFileSync(mainFile, "utf8")) + mainPatch, "utf8");
fs.writeFileSync(preloadFile, stripOldPatch(fs.readFileSync(preloadFile, "utf8")) + preloadPatch, "utf8");

console.log("Packing app.asar.patched...");
execSync(`npx --yes @electron/asar pack "${workDir}" "${patchedAsar}" --unpack "{*.node,icon.ico}" --unpack-dir "node_modules/chrome-devtools-mcp"`, {
  stdio: "inherit",
});
const patchedUnpacked = patchedAsar + ".unpacked";
if (fs.existsSync(patchedUnpacked)) {
  fs.rmSync(patchedUnpacked, { recursive: true, force: true });
}
fs.rmSync(workDir, { recursive: true, force: true });
console.log("All done! Run apply.bat to activate:", patchedAsar);

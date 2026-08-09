/**
 * WA Username & Text Censor Tool — app.js
 * Local-first, no server, no dependencies.
 */

// ─── Service Worker Registration ───────────────────────────────────────────
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// ─── DOM Refs ───────────────────────────────────────────────────────────────
const inputArea         = document.getElementById('input-area');
const usernamesSection  = document.getElementById('usernames-section');
const usernamesList     = document.getElementById('usernames-list');
const customRulesList   = document.getElementById('custom-rules-list');
const btnAddRule        = document.getElementById('btn-add-rule');
const detectInfo        = document.getElementById('detect-info');
const outputText        = document.getElementById('output-text');
const placeholderOut    = document.getElementById('placeholder-output');
const statsBar          = document.getElementById('stats-bar');
const toastEl           = document.getElementById('toast');
const chkAutoProcess    = document.getElementById('chk-auto-process');

// ─── State ──────────────────────────────────────────────────────────────────
let detectedUsers         = {};   // { "Name": { mode: 'censor'|'censor-all'|'remove'|'replace', alias: '' } }
let customRules           = [];   // [ { id, pattern, isRegex, isExactCase, mode, alias } ]
let lastOutput            = '';
let isAutoProcess         = false;
let confirmedReplacements = new Set(); // Tracks confirmed replacement signatures

// ─── Auto-Process Trigger ────────────────────────────────────────────────────
function triggerAutoProcess() {
  if (!isAutoProcess) return;
  const raw = inputArea.value;
  if (!raw.trim()) {
    showOutput('', 0);
    return;
  }
  const { text, replacements } = processText(raw);
  showOutput(text, replacements);
}

// ─── Confirmation Popup Modal Helper ────────────────────────────────────────
function askConfirmation(msg, onConfirm, onCancel) {
  const confirmModal = document.getElementById('confirm-modal');
  const msgEl        = document.getElementById('confirm-msg-text');
  const btnYes       = document.getElementById('btn-confirm-yes');
  const btnCancel    = document.getElementById('btn-confirm-cancel');
  const btnClose     = document.getElementById('btn-close-confirm');

  if (!confirmModal || !msgEl) return;

  msgEl.innerHTML = msg;
  confirmModal.style.display = 'flex';

  function cleanup() {
    confirmModal.style.display = 'none';
    btnYes.removeEventListener('click', handleYes);
    btnCancel.removeEventListener('click', handleCancel);
    btnClose.removeEventListener('click', handleCancel);
  }

  function handleYes() {
    cleanup();
    if (onConfirm) onConfirm();
  }

  function handleCancel() {
    cleanup();
    if (onCancel) onCancel();
  }

  btnYes.addEventListener('click', handleYes);
  btnCancel.addEventListener('click', handleCancel);
  btnClose.addEventListener('click', handleCancel);
}

// ─── WA Format Parser ───────────────────────────────────────────────────────

function isSystemNotification(text) {
  const sysTerms = [
    'messages and calls are end-to-end encrypted',
    'you created group',
    'added you',
    'changed the group description',
    'security code changed',
    'joined using this group\'s invite link'
  ];
  const lower = text.toLowerCase();
  return sysTerms.some(term => lower.includes(term));
}

/**
 * Parses any WhatsApp line format:
 * - [1:59 pm, 09/08/2026] Name: Message
 * - [09/08/2026, 13:59:00] Name: Message
 * - 09/08/2026, 13:59 - Name: Message
 */
function parseWaLine(line) {
  if (!line || !line.includes(':')) return null;

  // Bracketed timestamp -> [timestamp] Name: Message
  const bracketMatch = line.match(/^(\[[^\]]+\]\s*)([^:[\]]+?):\s*(.*)$/);
  if (bracketMatch) {
    const beforeName = bracketMatch[1];
    const name = bracketMatch[2].trim();
    const message = bracketMatch[3];
    if (name && name.length < 60 && !isSystemNotification(name)) {
      return { beforeName, name, message };
    }
  }

  // Hyphen-separated timestamp -> timestamp - Name: Message
  const hyphenMatch = line.match(/^([0-9A-Za-z\/\.\-,\s:]+?\s*[-–]\s*)([^:[\]]+?):\s*(.*)$/);
  if (hyphenMatch) {
    const beforeName = hyphenMatch[1];
    const name = hyphenMatch[2].trim();
    const message = hyphenMatch[3];
    if (name && name.length < 60 && !isSystemNotification(name)) {
      return { beforeName, name, message };
    }
  }

  return null;
}

function detectUsernames(raw) {
  const lines = raw.split('\n');
  const found = {};
  for (const line of lines) {
    const parsed = parseWaLine(line);
    if (parsed) {
      found[parsed.name] = true;
    }
  }
  return Object.keys(found);
}

// ─── Censor Helper ──────────────────────────────────────────────────────────
function censorText(str, includeSpaces) {
  return str.split('').map(c => {
    if (c === ' ' || c === '\t' || c === '\n') {
      return includeSpaces ? '*' : c;
    }
    return '*';
  }).join('');
}

// ─── Process Core ────────────────────────────────────────────────────────────
function processText(raw) {
  if (!raw.trim()) return { text: '', replacements: 0 };
  const lines = raw.split('\n');
  const result = [];
  let replacements = 0;

  // Step 1: Parse & process WhatsApp sender names
  for (const line of lines) {
    const parsed = parseWaLine(line);
    if (parsed) {
      const { beforeName, name, message } = parsed;
      const cfg = detectedUsers[name];

      if (!cfg) {
        result.push(line);
        continue;
      }

      replacements++;

      if (cfg.mode === 'remove') {
        result.push(`${beforeName}${message}`);
      } else if (cfg.mode === 'replace') {
        const alias = cfg.alias.trim() || '[User]';
        result.push(`${beforeName}${alias}: ${message}`);
      } else if (cfg.mode === 'censor-all') {
        const censored = censorText(name, true);
        result.push(`${beforeName}${censored}: ${message}`);
      } else {
        // default 'censor' (preserve spaces)
        const censored = censorText(name, false);
        result.push(`${beforeName}${censored}: ${message}`);
      }
    } else {
      result.push(line);
    }
  }

  let fullText = result.join('\n');

  // Step 2: Apply Custom Regex / Text Filter Rules
  for (const rule of customRules) {
    if (!rule.pattern || !rule.pattern.trim()) continue;

    try {
      let regexPattern = rule.pattern;
      if (!rule.isRegex) {
        regexPattern = regexPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }

      const flags = 'g' + (rule.isExactCase ? '' : 'i');
      const re = new RegExp(regexPattern, flags);

      fullText = fullText.replace(re, (match) => {
        replacements++;
        if (rule.mode === 'remove') {
          return '';
        } else if (rule.mode === 'replace') {
          return rule.alias.trim() || '[Redacted]';
        } else if (rule.mode === 'censor-all') {
          return censorText(match, true);
        } else {
          // default 'censor' (keep spaces)
          return censorText(match, false);
        }
      });
    } catch (_) {}
  }

  return { text: fullText, replacements };
}

// ─── UI: Render Username Rows ────────────────────────────────────────────────
function renderUsernameRows() {
  usernamesList.innerHTML = '';
  const names = Object.keys(detectedUsers);
  if (names.length === 0) {
    usernamesSection.style.display = 'none';
    return;
  }
  usernamesSection.style.display = 'block';

  names.forEach(name => {
    const cfg = detectedUsers[name];
    const row = document.createElement('div');
    row.className = 'username-row';

    const chip = document.createElement('div');
    chip.className = 'username-chip';
    chip.innerHTML = `<span>👤</span><span class="uname">${escHtml(name)}</span>`;

    const sel = document.createElement('select');
    sel.className = 'mode-select';
    sel.setAttribute('aria-label', `Mode for ${name}`);
    sel.innerHTML = `
      <option value="censor" ${cfg.mode==='censor'?'selected':''}>🔒 Censor (keep spaces)</option>
      <option value="censor-all" ${cfg.mode==='censor-all'?'selected':''}>✱ Censor ALL (*)</option>
      <option value="remove" ${cfg.mode==='remove'?'selected':''}>🗑️ Remove name</option>
      <option value="replace" ${cfg.mode==='replace'?'selected':''}>✏️ Replace with...</option>
    `;

    const aliasBox = document.createElement('input');
    aliasBox.type = 'text';
    aliasBox.className = 'alias-input';
    aliasBox.placeholder = 'Alias name...';
    aliasBox.value = cfg.alias || '';
    aliasBox.style.display = cfg.mode === 'replace' ? 'block' : 'none';
    aliasBox.setAttribute('aria-label', `Alias for ${name}`);

    sel.addEventListener('change', () => {
      const newMode = sel.value;
      if (newMode === 'replace') {
        const alias = cfg.alias.trim() || '[User]';
        const sig = `${name}->${alias}`;
        if (!confirmedReplacements.has(sig)) {
          askConfirmation(
            `Are you sure you want to replace <strong>"${escHtml(name)}"</strong> with <strong>"${escHtml(alias)}"</strong>?`,
            () => {
              confirmedReplacements.add(sig);
              detectedUsers[name].mode = 'replace';
              aliasBox.style.display = 'block';
              saveConfig();
              triggerAutoProcess();
            },
            () => {
              sel.value = cfg.mode;
            }
          );
          return;
        }
      }
      detectedUsers[name].mode = newMode;
      aliasBox.style.display = newMode === 'replace' ? 'block' : 'none';
      saveConfig();
      triggerAutoProcess();
    });

    aliasBox.addEventListener('input', () => {
      detectedUsers[name].alias = aliasBox.value;
      saveConfig();
      triggerAutoProcess();
    });

    row.appendChild(chip);
    row.appendChild(sel);
    row.appendChild(aliasBox);
    usernamesList.appendChild(row);
  });
}

// ─── UI: Render Custom Rules ─────────────────────────────────────────────────
function renderCustomRules() {
  customRulesList.innerHTML = '';

  customRules.forEach((rule, idx) => {
    const card = document.createElement('div');
    card.className = 'rule-card';

    card.innerHTML = `
      <div class="rule-top-row">
        <input
          type="text"
          class="rule-input"
          placeholder="Pattern or text... (e.g. https?://\\S+)"
          value="${escHtml(rule.pattern || '')}"
          aria-label="Rule pattern ${idx + 1}"
        />
        <select class="mode-select rule-mode-select" aria-label="Rule outcome mode ${idx + 1}">
          <option value="censor" ${rule.mode==='censor'?'selected':''}>🔒 Censor (keep spaces)</option>
          <option value="censor-all" ${rule.mode==='censor-all'?'selected':''}>✱ Censor ALL (*)</option>
          <option value="remove" ${rule.mode==='remove'?'selected':''}>🗑️ Remove</option>
          <option value="replace" ${rule.mode==='replace'?'selected':''}>✏️ Replace with...</option>
        </select>
        <button class="btn-del-rule" title="Delete rule" type="button">🗑️</button>
      </div>

      <div class="rule-options-row">
        <div class="rule-toggles">
          <button type="button" class="toggle-pill ${!rule.isRegex ? 'active' : ''} btn-toggle-text">
            Text
          </button>
          <button type="button" class="toggle-pill ${rule.isRegex ? 'active' : ''} btn-toggle-regex">
            Regex (.*)
          </button>
          <button type="button" class="toggle-pill ${rule.isExactCase ? 'active' : ''} btn-toggle-case">
            Aa Exact Case
          </button>
        </div>

        <input
          type="text"
          class="alias-input rule-alias-input"
          placeholder="Replace with..."
          value="${escHtml(rule.alias || '')}"
          style="display:${rule.mode === 'replace' ? 'block' : 'none'};"
          aria-label="Rule replacement alias ${idx + 1}"
        />
      </div>
    `;

    // Event listeners
    const patternIn    = card.querySelector('.rule-input');
    const modeSel      = card.querySelector('.rule-mode-select');
    const aliasIn      = card.querySelector('.rule-alias-input');
    const delBtn       = card.querySelector('.btn-del-rule');
    const btnToggleText  = card.querySelector('.btn-toggle-text');
    const btnToggleRegex = card.querySelector('.btn-toggle-regex');
    const btnToggleCase  = card.querySelector('.btn-toggle-case');

    patternIn.addEventListener('input', () => {
      rule.pattern = patternIn.value;
      saveConfig();
      triggerAutoProcess();
    });

    modeSel.addEventListener('change', () => {
      const newMode = modeSel.value;
      if (newMode === 'replace' && rule.pattern.trim()) {
        const alias = rule.alias.trim() || '[Redacted]';
        const sig = `${rule.pattern}->${alias}`;
        if (!confirmedReplacements.has(sig)) {
          askConfirmation(
            `Are you sure you want to replace matched pattern <strong>"${escHtml(rule.pattern)}"</strong> with <strong>"${escHtml(alias)}"</strong>?`,
            () => {
              confirmedReplacements.add(sig);
              rule.mode = 'replace';
              aliasIn.style.display = 'block';
              saveConfig();
              triggerAutoProcess();
            },
            () => {
              modeSel.value = rule.mode;
            }
          );
          return;
        }
      }
      rule.mode = newMode;
      aliasIn.style.display = newMode === 'replace' ? 'block' : 'none';
      saveConfig();
      triggerAutoProcess();
    });

    aliasIn.addEventListener('input', () => {
      rule.alias = aliasIn.value;
      saveConfig();
      triggerAutoProcess();
    });

    btnToggleText.addEventListener('click', () => {
      rule.isRegex = false;
      btnToggleText.classList.add('active');
      btnToggleRegex.classList.remove('active');
      saveConfig();
      triggerAutoProcess();
    });

    btnToggleRegex.addEventListener('click', () => {
      rule.isRegex = true;
      btnToggleRegex.classList.add('active');
      btnToggleText.classList.remove('active');
      saveConfig();
      triggerAutoProcess();
    });

    btnToggleCase.addEventListener('click', () => {
      rule.isExactCase = !rule.isExactCase;
      btnToggleCase.classList.toggle('active', rule.isExactCase);
      saveConfig();
      triggerAutoProcess();
    });

    delBtn.addEventListener('click', () => {
      customRules.splice(idx, 1);
      renderCustomRules();
      saveConfig();
      triggerAutoProcess();
    });

    customRulesList.appendChild(card);
  });
}

// Add a new custom rule
btnAddRule.addEventListener('click', () => {
  customRules.push({
    id: Date.now().toString(),
    pattern: '',
    isRegex: false,
    isExactCase: false,
    mode: 'censor',
    alias: ''
  });
  renderCustomRules();
  saveConfig();
});

// ─── UI: Show Output ─────────────────────────────────────────────────────────
function showOutput(text, replacements) {
  lastOutput = text;
  if (!text) {
    outputText.style.display = 'none';
    placeholderOut.style.display = 'flex';
    statsBar.innerHTML = '';
    return;
  }
  placeholderOut.style.display = 'none';
  outputText.style.display = 'block';
  outputText.textContent = text;

  const lines = text.split('\n').length;
  const words = text.split(/\s+/).filter(Boolean).length;
  statsBar.innerHTML = `
    <span class="stat-item"><strong>${replacements}</strong> items processed</span>
    <span class="stat-item"><strong>${lines}</strong> lines</span>
    <span class="stat-item"><strong>${words}</strong> words</span>
  `;
}

// ─── Detect on Input ─────────────────────────────────────────────────────────
inputArea.addEventListener('input', () => {
  const raw = inputArea.value;
  const names = detectUsernames(raw);

  const updated = {};
  names.forEach(n => {
    updated[n] = detectedUsers[n] || { mode: 'censor', alias: '' };
  });
  detectedUsers = updated;

  detectInfo.textContent = names.length
    ? `${names.length} username${names.length>1?'s':''} detected`
    : 'No WA usernames detected yet';

  renderUsernameRows();
  saveConfig();
  triggerAutoProcess();
});

// ─── Process Button ───────────────────────────────────────────────────────────
document.getElementById('btn-process').addEventListener('click', () => {
  const raw = inputArea.value;
  if (!raw.trim()) { showToast('⚠️ Paste some text first!'); return; }

  // If there are replace modes active, ask confirmation if not yet confirmed
  const replaceUsers = Object.keys(detectedUsers).filter(k => detectedUsers[k].mode === 'replace');
  const replaceRules = customRules.filter(r => r.mode === 'replace' && r.pattern.trim());

  if ((replaceUsers.length > 0 || replaceRules.length > 0) && confirmedReplacements.size === 0) {
    askConfirmation(
      `Are you sure you want to replace specified text & names?`,
      () => {
        replaceUsers.forEach(u => confirmedReplacements.add(`${u}->${detectedUsers[u].alias}`));
        replaceRules.forEach(r => confirmedReplacements.add(`${r.pattern}->${r.alias}`));
        const { text, replacements } = processText(raw);
        showOutput(text, replacements);
        showToast(`✅ Done! ${replacements} item(s) processed.`);
      }
    );
    return;
  }

  const { text, replacements } = processText(raw);
  showOutput(text, replacements);
  showToast(`✅ Done! ${replacements} item(s) processed.`);
});

// ─── Auto-Process Checkbox Listener ──────────────────────────────────────────
chkAutoProcess?.addEventListener('change', () => {
  if (chkAutoProcess.checked) {
    const hasReplaceUsers = Object.values(detectedUsers).some(u => u.mode === 'replace');
    const hasReplaceRules = customRules.some(r => r.mode === 'replace' && r.pattern.trim());

    if (hasReplaceUsers || hasReplaceRules) {
      askConfirmation(
        `Auto-Process is enabled. Are you sure you want to automatically replace matched text?`,
        () => {
          isAutoProcess = true;
          saveConfig();
          triggerAutoProcess();
        },
        () => {
          chkAutoProcess.checked = false;
          isAutoProcess = false;
          saveConfig();
        }
      );
      return;
    }
  }
  isAutoProcess = chkAutoProcess.checked;
  saveConfig();
  if (isAutoProcess) triggerAutoProcess();
});

// ─── Clear Button ─────────────────────────────────────────────────────────────
document.getElementById('btn-clear').addEventListener('click', () => {
  inputArea.value = '';
  detectedUsers = {};
  detectInfo.textContent = '';
  usernamesSection.style.display = 'none';
  usernamesList.innerHTML = '';
  showOutput('', 0);
  saveConfig();
});

// ─── Copy Button ──────────────────────────────────────────────────────────────
document.getElementById('btn-copy').addEventListener('click', () => {
  if (!lastOutput) { showToast('Nothing to copy yet!'); return; }
  navigator.clipboard.writeText(lastOutput).then(() => {
    const btn = document.getElementById('btn-copy');
    btn.textContent = '✅ Copied!';
    btn.classList.add('copied');
    setTimeout(() => {
      btn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg> Copy Text`;
      btn.classList.remove('copied');
    }, 2000);
    showToast('📋 Copied to clipboard!');
  });
});

// ─── Sample Chat Data Loader ──────────────────────────────────────────────────
const SAMPLE_WA_CHAT = `[1:59 pm, 09/08/2026] Fulan: Assalamualaikum Bude
Mau pesan
1. Kerupuk Peyek Kacang (2x) = Rp 12.000
2. Gado-gado (2x) tidak pedas = Rp 30.000

Total: Rp 42.000
[3:57 pm, 09/08/2026] Fulan: https://lotekorder.web.app/
[4:08 pm, 09/08/2026] Budi Santoso: Vendor details attached. Contact 08123456789.`;

function loadSampleChat() {
  inputArea.value = SAMPLE_WA_CHAT;
  inputArea.dispatchEvent(new Event('input'));
  showToast('⚡ Sample WhatsApp chat loaded!');
}

document.getElementById('btn-sample')?.addEventListener('click', loadSampleChat);
document.getElementById('btn-sample-inline')?.addEventListener('click', loadSampleChat);

// ─── Help Modal Popup ────────────────────────────────────────────────────────
const helpModal     = document.getElementById('help-modal');
const btnHelp       = document.getElementById('btn-help');
const btnCloseModal = document.getElementById('btn-close-modal');

function openHelpModal() {
  if (helpModal) helpModal.style.display = 'flex';
}
function closeHelpModal() {
  if (helpModal) helpModal.style.display = 'none';
}

btnHelp?.addEventListener('click', openHelpModal);
btnCloseModal?.addEventListener('click', closeHelpModal);

helpModal?.addEventListener('click', (e) => {
  if (e.target === helpModal) closeHelpModal();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeHelpModal();
});

// ─── Accordion ───────────────────────────────────────────────────────────────
document.querySelectorAll('.accordion-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const body  = btn.nextElementSibling;
    const arrow = btn.querySelector('.acc-arrow');
    const open  = body.classList.toggle('open');
    arrow.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', open);
  });
});

// ─── Smooth scroll CTA / Links ───────────────────────────────────────────────
document.querySelectorAll('[data-scroll]').forEach(el => {
  el.addEventListener('click', () => {
    const target = document.getElementById(el.dataset.scroll);
    if (target) target.scrollIntoView({ behavior: 'smooth' });
  });
});

// ─── Persist Config via localStorage ─────────────────────────────────────────
const CONFIG_KEY = 'wa-censor-config-v5';

function saveConfig() {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify({
      input: inputArea.value,
      users: detectedUsers,
      rules: customRules,
      autoProcess: isAutoProcess
    }));
  } catch (_) {}
}

function sanitizeOldData(str) {
  if (!str) return str;
  return str
    .replace(/Fadhli Shafhan Lubis/gi, 'Fulan')
    .replace(/Fadhli Shafhan/gi, 'Fulan')
    .replace(/Fadhli/gi, 'Fulan');
}

function loadConfig() {
  // Clear any legacy keys with old user names
  ['wa-censor-config', 'wa-censor-config-v1', 'wa-censor-config-v2', 'wa-censor-config-v3', 'wa-censor-config-v4'].forEach(k => {
    try {
      const raw = localStorage.getItem(k);
      if (raw && /Fadhli|Shafhan/i.test(raw)) {
        localStorage.removeItem(k);
      }
    } catch (_) {}
  });

  try {
    let rawSaved = localStorage.getItem(CONFIG_KEY);
    if (!rawSaved) {
      rawSaved = localStorage.getItem('wa-censor-config-v4');
    }
    if (rawSaved) {
      rawSaved = sanitizeOldData(rawSaved);
      const saved = JSON.parse(rawSaved || '{}');
      
      inputArea.value = saved.input || '';
      detectedUsers = saved.users || {};
      customRules   = saved.rules || [];
      isAutoProcess = !!saved.autoProcess;

      if (chkAutoProcess) chkAutoProcess.checked = isAutoProcess;

      // Sanitize detected users keys if any contains old names
      const cleanUsers = {};
      Object.keys(detectedUsers).forEach(key => {
        const cleanKey = key.replace(/Fadhli Shafhan Lubis/gi, 'Fulan')
                            .replace(/Fadhli Shafhan/gi, 'Fulan');
        cleanUsers[cleanKey] = detectedUsers[key];
      });
      detectedUsers = cleanUsers;

      const names = Object.keys(detectedUsers);
      detectInfo.textContent = names.length
        ? `${names.length} username${names.length>1?'s':''} detected`
        : '';

      renderUsernameRows();
      renderCustomRules();

      if (inputArea.value.trim()) {
        const { text, replacements } = processText(inputArea.value);
        showOutput(text, replacements);
      }
      return;
    }
  } catch (_) {}

  // Add default sample rules if brand new session
  customRules = [
    { id: '1', pattern: 'https?://\\S+', isRegex: true, isExactCase: false, mode: 'censor', alias: '' },
    { id: '2', pattern: 'Vendor', isRegex: false, isExactCase: true, mode: 'replace', alias: '[Supplier]' }
  ];
  renderCustomRules();
}

// ─── Toast Helper ────────────────────────────────────────────────────────────
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3000);
}

// ─── Escape HTML ─────────────────────────────────────────────────────────────
function escHtml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// ─── Offline Banner ───────────────────────────────────────────────────────────
function updateOfflineBadge() {
  const badge = document.getElementById('offline-badge');
  if (!badge) return;
  badge.style.display = navigator.onLine ? 'none' : 'flex';
}
window.addEventListener('online', updateOfflineBadge);
window.addEventListener('offline', updateOfflineBadge);
updateOfflineBadge();

// ─── Init ────────────────────────────────────────────────────────────────────
loadConfig();

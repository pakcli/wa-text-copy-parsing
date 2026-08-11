/**
 * WA Username & Text Censor Tool — app.js
 * Local-first, no server, no dependencies.
 */




// ─── Theme Switcher (Light ☀️ | Dark 🌙) ──────────────────────────────────
const btnThemeToggle   = document.getElementById('btn-theme-toggle');
const themeToggleIcon  = document.getElementById('theme-toggle-icon');
const themeToggleLabel = document.getElementById('theme-toggle-label');

let currentTheme = localStorage.getItem('igbg_theme') || 'light';

function applyTheme(theme) {
  currentTheme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('igbg_theme', theme);
  
  if (themeToggleIcon && themeToggleLabel) {
    if (theme === 'dark') {
      themeToggleIcon.textContent = '🌙';
      themeToggleLabel.textContent = 'Dark';
    } else {
      themeToggleIcon.textContent = '☀️';
      themeToggleLabel.textContent = 'Light';
    }
  }
}

// Initial theme application
applyTheme(currentTheme);

btnThemeToggle?.addEventListener('click', () => {
  const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
  applyTheme(newTheme);
  showToast(newTheme === 'dark' ? '🌙 Switched to Dark Theme!' : '☀️ Switched to Light Theme!');
});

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
let currentMode           = 'chat'; // 'chat' | 'image' | 'pdf'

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

// ─── Helper: File Download Trigger ───────────────────────────────────────────
function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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

// ═════════════════════════════════════════════════════════════════════════════
// ─── SUB-TAB MODE SWITCHER ───────────────────────────────────────────────────
// ═════════════════════════════════════════════════════════════════════════════
const tabBtnChat  = document.getElementById('tab-btn-chat');
const tabBtnImage = document.getElementById('tab-btn-image');
const tabBtnPdf   = document.getElementById('tab-btn-pdf');

const modeChat  = document.getElementById('mode-chat');
const modeImage = document.getElementById('mode-image');
const modePdf   = document.getElementById('mode-pdf');

function switchMode(activeTabBtn, activeModeView) {
  [tabBtnChat, tabBtnImage, tabBtnPdf].forEach(btn => {
    if (!btn) return;
    btn.classList.remove('active');
    btn.setAttribute('aria-selected', 'false');
  });
  [modeChat, modeImage, modePdf].forEach(view => {
    if (!view) return;
    view.style.display = 'none';
  });

  if (activeTabBtn) {
    activeTabBtn.classList.add('active');
    activeTabBtn.setAttribute('aria-selected', 'true');
  }
  if (activeModeView) {
    activeModeView.style.display = 'grid';
    if (activeModeView.id === 'mode-chat') currentMode = 'chat';
    else if (activeModeView.id === 'mode-image') currentMode = 'image';
    else if (activeModeView.id === 'mode-pdf') currentMode = 'pdf';
  }
}

tabBtnChat?.addEventListener('click', () => switchMode(tabBtnChat, modeChat));
tabBtnImage?.addEventListener('click', () => switchMode(tabBtnImage, modeImage));
tabBtnPdf?.addEventListener('click', () => switchMode(tabBtnPdf, modePdf));


// ═════════════════════════════════════════════════════════════════════════════
// ─── IMAGE REDACTOR ENGINE (SINGLE BIG PANEL LAYOUT) ────────────────────────
// ═════════════════════════════════════════════════════════════════════════════
const imgDropzone       = document.getElementById('img-dropzone');
const imgFileInput      = document.getElementById('img-file-input');
const btnBrowseImg      = document.getElementById('btn-browse-img');
const btnBrowseImgInline= document.getElementById('btn-browse-img-inline');
const imgCanvasContainer= document.getElementById('img-canvas-container');
const imgCanvasWrapper  = document.getElementById('img-canvas-wrapper');
const imgCanvas         = document.getElementById('img-canvas');
const btnDownloadImg    = document.getElementById('btn-download-img');
const btnClearImgBoxes  = document.getElementById('btn-clear-img-boxes');
const imgStyleSelector  = document.getElementById('img-style-selector');
const btnImgViewAfter   = document.getElementById('btn-img-view-after');
const btnImgViewBefore  = document.getElementById('btn-img-view-before');
const imgViewBadge      = document.getElementById('img-view-badge');

// PDF DOM Refs
const pdfDropzone       = document.getElementById('pdf-dropzone');
const pdfFileInput      = document.getElementById('pdf-file-input');
const btnBrowsePdf      = document.getElementById('btn-browse-pdf');
const btnBrowsePdfInline= document.getElementById('btn-browse-pdf-inline');
const pdfCanvasContainer= document.getElementById('pdf-canvas-container');
const pdfCanvasWrapper  = document.getElementById('pdf-canvas-wrapper');
const pdfCanvas         = document.getElementById('pdf-canvas');
const btnDownloadPdf    = document.getElementById('btn-download-pdf');
const pdfSearchInput    = document.getElementById('pdf-search-input');
const pdfSearchIsRegex  = document.getElementById('pdf-search-is-regex');
const pdfRedactAction   = document.getElementById('pdf-redact-action');
const btnPdfAutoRedact  = document.getElementById('btn-pdf-auto-redact');
const btnPdfPrevPage    = document.getElementById('btn-pdf-prev-page');
const btnPdfNextPage    = document.getElementById('btn-pdf-next-page');
const pdfPageNumSpan    = document.getElementById('pdf-page-num');
const btnClearPdfBoxes  = document.getElementById('btn-clear-pdf-page-boxes');
const btnPdfViewAfter   = document.getElementById('btn-pdf-view-after');
const btnPdfViewBefore  = document.getElementById('btn-pdf-view-before');
const pdfViewBadge      = document.getElementById('pdf-view-badge');

// Crop Tool Refs & State
const btnImgCropMode   = document.getElementById('btn-img-crop-mode');
const btnImgApplyCrop  = document.getElementById('btn-img-apply-crop');
const btnImgCancelCrop = document.getElementById('btn-img-cancel-crop');
const imgCropBadge     = document.getElementById('img-crop-badge');

let loadedImgElement = null;
let currentImgStyle = 'black'; // 'black' | 'blur' | 'white'
let imgViewMode = 'after'; // 'after' | 'before'
let imgBoxes = []; // [ { id, x, y, w, h, style } ]
let isDrawingImg = false;
let imgStartPos = { x: 0, y: 0 };
let currentTempImgBox = null;
let isImgCropMode = false;
let tempCropSelection = null; // { x, y, w, h }
let activeCropTransformHandle = null;
let cropTransformStartRect = null;

function setImgCropMode(active) {
  isImgCropMode = active;
  activeCropTransformHandle = null;
  cropTransformStartRect = null;

  if (btnImgCropMode) btnImgCropMode.classList.toggle('active', active);
  if (btnImgApplyCrop) btnImgApplyCrop.style.display = active ? 'inline-flex' : 'none';
  if (btnImgCancelCrop) btnImgCancelCrop.style.display = active ? 'inline-flex' : 'none';
  if (imgCropBadge) imgCropBadge.style.display = active ? 'block' : 'none';

  if (active && loadedImgElement) {
    const marginX = Math.round(imgCanvas.width * 0.08);
    const marginY = Math.round(imgCanvas.height * 0.08);
    tempCropSelection = {
      x: marginX,
      y: marginY,
      w: Math.max(20, imgCanvas.width - marginX * 2),
      h: Math.max(20, imgCanvas.height - marginY * 2)
    };
  } else {
    tempCropSelection = null;
  }
  renderImgCanvas();
}

btnImgCropMode?.addEventListener('click', () => {
  if (!loadedImgElement) { showToast('⚠️ Upload an image first!'); return; }
  setImgCropMode(!isImgCropMode);
});
btnImgCancelCrop?.addEventListener('click', () => {
  setImgCropMode(false);
});

btnImgApplyCrop?.addEventListener('click', () => {
  if (!tempCropSelection || tempCropSelection.w <= 10 || tempCropSelection.h <= 10) {
    showToast('⚠️ Drag on canvas to select a crop area first!');
    return;
  }
  const crop = tempCropSelection;
  const offscreen = document.createElement('canvas');
  offscreen.width = crop.w;
  offscreen.height = crop.h;
  const offCtx = offscreen.getContext('2d');
  offCtx.drawImage(loadedImgElement, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);

  const croppedImg = new Image();
  croppedImg.onload = () => {
    loadedImgElement = croppedImg;
    imgCanvas.width = croppedImg.width;
    imgCanvas.height = croppedImg.height;

    // Adjust existing redaction boxes for new cropped canvas origin
    imgBoxes = imgBoxes.map(b => ({
      ...b,
      x: b.x - crop.x,
      y: b.y - crop.y
    })).filter(b => (b.x + b.w > 0 && b.y + b.h > 0 && b.x < croppedImg.width && b.y < croppedImg.height));

    setImgCropMode(false);
    pushImgHistoryState();
    renderImgCanvas();
    showToast('✂️ Image cropped successfully!');
  };
  croppedImg.src = offscreen.toDataURL('image/png');
});

// Before / After View Toggle Handlers
btnImgViewAfter?.addEventListener('click', () => {
  imgViewMode = 'after';
  btnImgViewAfter.classList.add('active');
  btnImgViewBefore?.classList.remove('active');
  renderImgCanvas();
});
btnImgViewBefore?.addEventListener('click', () => {
  imgViewMode = 'before';
  btnImgViewBefore.classList.add('active');
  btnImgViewAfter?.classList.remove('active');
  renderImgCanvas();
});

// Style selector buttons
imgStyleSelector?.querySelectorAll('.seg-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    imgStyleSelector.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentImgStyle = btn.dataset.style || 'black';
  });
});

// ─── File Input Reset on Click (prevents same-file re-select issue) ──────────
imgFileInput?.addEventListener('click', () => { imgFileInput.value = ''; });

// ─── Dropzone click → open file picker (let native label handle itself natively) ─
imgDropzone?.addEventListener('click', (e) => {
  if (e.target.closest('label')) return;
  imgFileInput?.click();
});

// ═════════════════════════════════════════════════════════════════════════════
// ─── UNIVERSAL DRAG & DROP ENGINE ─────────────────────────────────────────────
// ═════════════════════════════════════════════════════════════════════════════
const isImageFile = (file) => file && ((file.type && file.type.startsWith('image/')) || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(file.name || ''));
const isPdfFile   = (file) => file && ((file.type === 'application/pdf') || /\.pdf$/i.test(file.name || ''));
const isTextFile  = (file) => file && ((file.type && file.type.startsWith('text/')) || /\.(txt|text|log)$/i.test(file.name || ''));

// Prevent browser from navigating to the dropped file
document.addEventListener('dragenter', (e) => { e.preventDefault(); e.stopPropagation(); }, false);
document.addEventListener('dragover',  (e) => { e.preventDefault(); e.stopPropagation(); }, false);

// Dropzone visual highlight
document.addEventListener('dragover', () => {
  imgDropzone?.classList.add('dragover');
  pdfDropzone?.classList.add('dragover');
}, false);

document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget || e.relatedTarget === document.documentElement) {
    imgDropzone?.classList.remove('dragover');
    pdfDropzone?.classList.remove('dragover');
  }
}, false);

// ─── THE ONE DROP HANDLER ─────────────────────────────────────────────────────
document.addEventListener('drop', (e) => {
  e.preventDefault();
  e.stopPropagation();
  imgDropzone?.classList.remove('dragover');
  pdfDropzone?.classList.remove('dragover');

  const files = e.dataTransfer?.files;
  if (!files || files.length === 0) return;
  const file = files[0];

  if (isImageFile(file)) {
    switchMode(tabBtnImage, modeImage);
    loadImgFile(file);
  } else if (isPdfFile(file)) {
    switchMode(tabBtnPdf, modePdf);
    loadPdfFile(file);
  } else if (isTextFile(file)) {
    switchMode(tabBtnChat, modeChat);
    loadChatTextFile(file);
  }
}, false);




// WhatsApp Chat File Import (.txt) Handler
const chatFileInput  = document.getElementById('chat-file-input');

chatFileInput?.addEventListener('click', () => {
  if (chatFileInput) chatFileInput.value = '';
});

chatFileInput?.addEventListener('change', (e) => {
  if (e.target.files && e.target.files[0]) {
    loadChatTextFile(e.target.files[0]);
  }
});

function loadChatTextFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (evt) => {
    if (inputArea) {
      inputArea.value = evt.target.result;
      processText();
      showToast(`📝 Loaded chat text file (${file.name})`);
    }
  };
  reader.onerror = () => {
    showToast('❌ Error reading text file from disk.');
  };
  reader.readAsText(file, 'UTF-8');
}

// Allow dragging & dropping .txt files onto Chat input area
const inputAreaEl = document.getElementById('input-area');
['dragenter', 'dragover'].forEach(name => {
  inputAreaEl?.addEventListener(name, (e) => { e.preventDefault(); e.stopPropagation(); });
});
inputAreaEl?.addEventListener('drop', (e) => {
  e.preventDefault();
  e.stopPropagation();
  const files = e.dataTransfer?.files;
  if (files && files[0]) {
    loadChatTextFile(files[0]);
  }
});

imgFileInput?.addEventListener('change', (e) => {
  if (e.target.files && e.target.files[0]) {
    loadImgFile(e.target.files[0]);
  }
});

function loadImgFile(file) {
  if (!file) return;
  // Use FileReader (works on file:// protocol — URL.createObjectURL is blocked by browser security on file://)
  const reader = new FileReader();
  reader.onload = (evt) => {
    const img = new Image();
    img.onload = () => {
      loadedImgElement = img;
      imgCanvas.width  = img.naturalWidth;
      imgCanvas.height = img.naturalHeight;
      imgBoxes = [];
      setImgCropMode(false);
      imgDropzone.style.display = 'none';
      imgCanvasContainer.style.display = 'flex';
      if (btnDownloadImg) btnDownloadImg.disabled = false;
      pushImgHistoryState();
      renderImgCanvas();
      showToast('🖼️ Image loaded! Drag on image to redact.');
    };
    img.onerror = () => showToast('❌ Cannot parse image — try JPG, PNG, or WebP.');
    img.src = evt.target.result;
  };
  reader.onerror = () => showToast('❌ Error reading image file.');
  reader.readAsDataURL(file);
}

// Undo / Redo History Engine (Max 32 States Each)
const MAX_HISTORY = 32;

let imgUndoStack = [];
let imgRedoStack = [];

let pdfUndoStack = [];
let pdfRedoStack = [];

const btnImgUndo = document.getElementById('btn-img-undo');
const btnImgRedo = document.getElementById('btn-img-redo');
const btnPdfUndo = document.getElementById('btn-pdf-undo');
const btnPdfRedo = document.getElementById('btn-pdf-redo');

function updateUndoRedoUI() {
  if (btnImgUndo) btnImgUndo.disabled = imgUndoStack.length <= 1;
  if (btnImgRedo) btnImgRedo.disabled = imgRedoStack.length === 0;

  if (btnPdfUndo) btnPdfUndo.disabled = pdfUndoStack.length <= 1;
  if (btnPdfRedo) btnPdfRedo.disabled = pdfRedoStack.length === 0;
}

function pushImgHistoryState() {
  const snapshot = JSON.stringify(imgBoxes);
  if (imgUndoStack.length > 0 && imgUndoStack[imgUndoStack.length - 1] === snapshot) return;

  imgUndoStack.push(snapshot);
  if (imgUndoStack.length > MAX_HISTORY) imgUndoStack.shift();
  imgRedoStack = [];
  updateUndoRedoUI();
}

function undoImg() {
  if (imgUndoStack.length <= 1) return;
  const current = imgUndoStack.pop();
  imgRedoStack.push(current);
  const previous = imgUndoStack[imgUndoStack.length - 1];
  imgBoxes = JSON.parse(previous);
  selectedImgBoxId = null;
  renderImgLayersList();
  renderImgCanvas();
  updateUndoRedoUI();
  showToast('↩️ Undo image action');
}

function redoImg() {
  if (imgRedoStack.length === 0) return;
  const next = imgRedoStack.pop();
  imgUndoStack.push(next);
  imgBoxes = JSON.parse(next);
  selectedImgBoxId = null;
  renderImgLayersList();
  renderImgCanvas();
  updateUndoRedoUI();
  showToast('↪️ Redo image action');
}

function pushPdfHistoryState() {
  const snapshot = JSON.stringify(pdfPageBoxes);
  if (pdfUndoStack.length > 0 && pdfUndoStack[pdfUndoStack.length - 1] === snapshot) return;

  pdfUndoStack.push(snapshot);
  if (pdfUndoStack.length > MAX_HISTORY) pdfUndoStack.shift();
  pdfRedoStack = [];
  updateUndoRedoUI();
}

function undoPdf() {
  if (pdfUndoStack.length <= 1) return;
  const current = pdfUndoStack.pop();
  pdfRedoStack.push(current);
  const previous = pdfUndoStack[pdfUndoStack.length - 1];
  pdfPageBoxes = JSON.parse(previous);
  selectedPdfBoxId = null;
  renderPdfLayersList();
  renderPdfPageBoxesOnCanvas();
  updateUndoRedoUI();
  showToast('↩️ Undo PDF action');
}

function redoPdf() {
  if (pdfRedoStack.length === 0) return;
  const next = pdfRedoStack.pop();
  pdfUndoStack.push(next);
  pdfPageBoxes = JSON.parse(next);
  selectedPdfBoxId = null;
  renderPdfLayersList();
  renderPdfPageBoxesOnCanvas();
  updateUndoRedoUI();
  showToast('↪️ Redo PDF action');
}

btnImgUndo?.addEventListener('click', undoImg);
btnImgRedo?.addEventListener('click', redoImg);

btnPdfUndo?.addEventListener('click', undoPdf);
btnPdfRedo?.addEventListener('click', redoPdf);

// Keyboard Shortcuts (Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z)
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) return;
  
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    if (e.shiftKey) {
      if (currentMode === 'image') redoImg();
      else if (currentMode === 'pdf') redoPdf();
    } else {
      if (currentMode === 'image') undoImg();
      else if (currentMode === 'pdf') undoPdf();
    }
    e.preventDefault();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    if (currentMode === 'image') redoImg();
    else if (currentMode === 'pdf') redoPdf();
    e.preventDefault();
  }
});

// Interaction Tools & Transform State
let imgToolMode = 'draw'; // 'draw' | 'select' | 'transform'
let pdfToolMode = 'draw'; // 'draw' | 'select' | 'transform'

let selectedImgBoxId = null;
let selectedPdfBoxId = null;

let activeImgTransformHandle = null;
let activePdfTransformHandle = null;

let transformStartRect = null;
let transformMouseStartPos = null;

// Bind Tool Mode Selector Buttons
document.querySelectorAll('#img-tool-mode-selector .seg-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#img-tool-mode-selector .seg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    imgToolMode = btn.dataset.mode || 'draw';
    renderImgCanvas();
  });
});

document.querySelectorAll('#pdf-tool-mode-selector .seg-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#pdf-tool-mode-selector .seg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    pdfToolMode = btn.dataset.mode || 'draw';
    renderPdfPageBoxesOnCanvas();
  });
});

// Handle Coordinates & Collision Helpers
function getHandleCoordinates(b) {
  if (!b) return {};
  return {
    tl:     { x: b.x, y: b.y },
    tr:     { x: b.x + b.w, y: b.y },
    bl:     { x: b.x, y: b.y + b.h },
    br:     { x: b.x + b.w, y: b.y + b.h },
    top:    { x: b.x + b.w / 2, y: b.y },
    bottom: { x: b.x + b.w / 2, y: b.y + b.h },
    left:   { x: b.x, y: b.y + b.h / 2 },
    right:  { x: b.x + b.w, y: b.y + b.h / 2 }
  };
}

function getHitHandle(pos, b) {
  if (!b) return null;
  const handles = getHandleCoordinates(b);
  const threshold = 14;
  for (const [key, h] of Object.entries(handles)) {
    if (Math.abs(pos.x - h.x) <= threshold && Math.abs(pos.y - h.y) <= threshold) {
      return key;
    }
  }
  return null;
}

function isPosInsideBox(pos, b) {
  if (!b) return false;
  return pos.x >= b.x && pos.x <= b.x + b.w && pos.y >= b.y && pos.y <= b.y + b.h;
}

function drawTransformHandles(ctx, b) {
  const handles = getHandleCoordinates(b);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#c2593f';
  ctx.lineWidth = 2;

  Object.values(handles).forEach(h => {
    ctx.fillRect(h.x - 5, h.y - 5, 10, 10);
    ctx.strokeRect(h.x - 5, h.y - 5, 10, 10);
  });
}

// Canvas Mouse Event Handlers for Image Box Drawing & Free Transform
function getCanvasPos(e, canvas) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return {
    x: Math.round((e.clientX - rect.left) * scaleX),
    y: Math.round((e.clientY - rect.top) * scaleY)
  };
}

imgCanvas?.addEventListener('mousedown', (e) => {
  if (!loadedImgElement || imgViewMode === 'before') return;
  const pos = getCanvasPos(e, imgCanvas);
  imgStartPos = pos;
  transformMouseStartPos = pos;

  if (isImgCropMode && tempCropSelection) {
    const handle = getHitHandle(pos, tempCropSelection);
    if (handle) {
      activeCropTransformHandle = handle;
      cropTransformStartRect = { ...tempCropSelection };
      return;
    }
    if (isPosInsideBox(pos, tempCropSelection)) {
      activeCropTransformHandle = 'move';
      cropTransformStartRect = { ...tempCropSelection };
      return;
    }
    isDrawingImg = true;
    tempCropSelection = { x: pos.x, y: pos.y, w: 0, h: 0 };
    return;
  }

  const selectedBox = imgBoxes.find(b => b.id === selectedImgBoxId);

  // Check if hitting a transform handle of selected box
  if (selectedBox && (imgToolMode === 'transform' || imgToolMode === 'select')) {
    const handle = getHitHandle(pos, selectedBox);
    if (handle) {
      activeImgTransformHandle = handle;
      transformStartRect = { ...selectedBox };
      return;
    }
  }

  // Check if clicking inside any box
  const clickedBox = [...imgBoxes].reverse().find(b => isPosInsideBox(pos, b));
  if (clickedBox && (imgToolMode === 'select' || imgToolMode === 'transform')) {
    selectedImgBoxId = clickedBox.id;
    activeImgTransformHandle = 'move';
    transformStartRect = { ...clickedBox };
    renderImgLayersList();
    renderImgCanvas();
    return;
  }

  if (imgToolMode === 'draw') {
    isDrawingImg = true;
    currentTempImgBox = { x: pos.x, y: pos.y, w: 0, h: 0, style: currentImgStyle };
  } else {
    selectedImgBoxId = null;
    renderImgLayersList();
    renderImgCanvas();
  }
});

imgCanvas?.addEventListener('mousemove', (e) => {
  if (!loadedImgElement || imgViewMode === 'before') return;
  const currentPos = getCanvasPos(e, imgCanvas);

  // Interactive Crop Box Resizing & Moving
  if (isImgCropMode && activeCropTransformHandle && cropTransformStartRect) {
    const dx = currentPos.x - transformMouseStartPos.x;
    const dy = currentPos.y - transformMouseStartPos.y;
    const start = cropTransformStartRect;
    const maxX = imgCanvas.width;
    const maxY = imgCanvas.height;

    if (activeCropTransformHandle === 'move') {
      const newX = Math.max(0, Math.min(maxX - start.w, start.x + dx));
      const newY = Math.max(0, Math.min(maxY - start.h, start.y + dy));
      tempCropSelection = { ...start, x: newX, y: newY };
    } else {
      let x1 = start.x;
      let y1 = start.y;
      let x2 = start.x + start.w;
      let y2 = start.y + start.h;

      if (activeCropTransformHandle.includes('r')) x2 = Math.min(maxX, Math.max(x1 + 20, start.x + start.w + dx));
      if (activeCropTransformHandle.includes('l')) x1 = Math.max(0, Math.min(x2 - 20, start.x + dx));
      if (activeCropTransformHandle.includes('b')) y2 = Math.min(maxY, Math.max(y1 + 20, start.y + start.h + dy));
      if (activeCropTransformHandle.includes('t')) y1 = Math.max(0, Math.min(y2 - 20, start.y + dy));

      tempCropSelection = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }
    renderImgCanvas();
    return;
  }

  // If transforming or moving selected box
  if (activeImgTransformHandle && selectedImgBoxId && transformStartRect) {
    const selectedBox = imgBoxes.find(b => b.id === selectedImgBoxId);
    if (selectedBox) {
      const dx = currentPos.x - transformMouseStartPos.x;
      const dy = currentPos.y - transformMouseStartPos.y;

      if (activeImgTransformHandle === 'move') {
        selectedBox.x = transformStartRect.x + dx;
        selectedBox.y = transformStartRect.y + dy;
      } else {
        if (activeImgTransformHandle.includes('r')) selectedBox.w = Math.max(10, transformStartRect.w + dx);
        if (activeImgTransformHandle.includes('l')) {
          const newW = Math.max(10, transformStartRect.w - dx);
          selectedBox.x = transformStartRect.x + (transformStartRect.w - newW);
          selectedBox.w = newW;
        }
        if (activeImgTransformHandle.includes('b')) selectedBox.h = Math.max(10, transformStartRect.h + dy);
        if (activeImgTransformHandle.includes('t')) {
          const newH = Math.max(10, transformStartRect.h - dy);
          selectedBox.y = transformStartRect.y + (transformStartRect.h - newH);
          selectedBox.h = newH;
        }
      }
      renderImgCanvas();
      return;
    }
  }

  if (!isDrawingImg) return;
  const x = Math.min(imgStartPos.x, currentPos.x);
  const y = Math.min(imgStartPos.y, currentPos.y);
  const w = Math.abs(currentPos.x - imgStartPos.x);
  const h = Math.abs(currentPos.y - imgStartPos.y);

  if (isImgCropMode) {
    tempCropSelection = { x, y, w, h };
  } else {
    currentTempImgBox = { x, y, w, h, style: currentImgStyle };
  }
  renderImgCanvas();
});

// Photoshop-Style Layers Panel for Image Redactor
const imgLayersListContainer = document.getElementById('img-layers-list');
const imgLayerCountSpan       = document.getElementById('img-layer-count');
let hoveredImgBoxId = null;

function renderImgLayersList() {
  if (!imgLayersListContainer) return;
  if (imgLayerCountSpan) imgLayerCountSpan.textContent = imgBoxes.length;

  imgLayersListContainer.innerHTML = '';
  if (imgBoxes.length === 0) {
    imgLayersListContainer.innerHTML = `
      <div style="font-size:0.68rem; color:var(--text-secondary); text-align:center; padding:8px;">
        No redaction layers drawn.<br>Drag on image to create a box.
      </div>
    `;
    return;
  }

  imgBoxes.forEach((b, idx) => {
    const isSelected = selectedImgBoxId === b.id;
    const row = document.createElement('div');
    row.className = `layer-item-row ${hoveredImgBoxId === b.id || isSelected ? 'active-layer' : ''}`;
    row.innerHTML = `
      <button type="button" class="btn-layer-vis" title="${b.hidden ? 'Show Layer' : 'Hide Layer'}">${b.hidden ? '🙈' : '👁️'}</button>
      <span class="layer-name">Layer #${idx + 1}</span>
      <select class="form-select form-select-xs layer-style-select">
        <option value="black" ${b.style === 'black' ? 'selected' : ''}>■ Black</option>
        <option value="blur" ${b.style === 'blur' ? 'selected' : ''}>░ Blur</option>
        <option value="white" ${b.style === 'white' ? 'selected' : ''}>□ White</option>
        <option value="color" ${b.style === 'color' ? 'selected' : ''}>🎨 Color</option>
      </select>
      ${b.style === 'color' ? `
        <input type="color" class="layer-color-picker" value="${b.color || '#C2593F'}" title="Pick custom color" />
      ` : ''}
      <button type="button" class="btn-del-layer" title="Delete Layer">🗑️</button>
    `;

    row.querySelector('.btn-layer-vis')?.addEventListener('click', (e) => {
      e.stopPropagation();
      b.hidden = !b.hidden;
      pushImgHistoryState();
      renderImgLayersList();
      renderImgCanvas();
    });

    const selectEl = row.querySelector('.layer-style-select');
    selectEl?.addEventListener('click', (e) => e.stopPropagation());
    selectEl?.addEventListener('mousedown', (e) => e.stopPropagation());
    selectEl?.addEventListener('change', (e) => {
      e.stopPropagation();
      b.style = e.target.value;
      if (b.style === 'color' && !b.color) b.color = '#C2593F';
      pushImgHistoryState();
      if (b.style === 'color') renderImgLayersList();
      renderImgCanvas();
    });

    const pickerEl = row.querySelector('.layer-color-picker');
    pickerEl?.addEventListener('click', (e) => e.stopPropagation());
    pickerEl?.addEventListener('mousedown', (e) => e.stopPropagation());
    pickerEl?.addEventListener('input', (e) => {
      e.stopPropagation();
      b.color = e.target.value;
      renderImgCanvas();
    });
    pickerEl?.addEventListener('change', (e) => {
      e.stopPropagation();
      b.color = e.target.value;
      pushImgHistoryState();
      renderImgCanvas();
    });

    row.querySelector('.btn-del-layer')?.addEventListener('click', (e) => {
      e.stopPropagation();
      imgBoxes = imgBoxes.filter(box => box.id !== b.id);
      if (selectedImgBoxId === b.id) selectedImgBoxId = null;
      pushImgHistoryState();
      renderImgLayersList();
      renderImgCanvas();
    });

    row.addEventListener('click', (e) => {
      if (e.target.closest('.layer-style-select') || e.target.closest('.layer-color-picker') || e.target.closest('.btn-layer-vis') || e.target.closest('.btn-del-layer')) return;
      selectedImgBoxId = b.id;
      document.querySelectorAll('#img-layers-list .layer-item-row').forEach(r => r.classList.remove('active-layer'));
      row.classList.add('active-layer');
      renderImgCanvas();
    });

    row.addEventListener('mouseenter', () => {
      hoveredImgBoxId = b.id;
      row.classList.add('active-layer');
      renderImgCanvas();
    });
    row.addEventListener('mouseleave', () => {
      hoveredImgBoxId = null;
      if (selectedImgBoxId !== b.id) row.classList.remove('active-layer');
      renderImgCanvas();
    });

    imgLayersListContainer.appendChild(row);
  });
}

imgCanvas?.addEventListener('mouseup', () => {
  const wasTransforming = !!activeImgTransformHandle;
  activeImgTransformHandle = null;
  transformStartRect = null;

  if (wasTransforming) {
    pushImgHistoryState();
  }

  if (!isDrawingImg || imgViewMode === 'before') return;
  isDrawingImg = false;
  if (!isImgCropMode && currentTempImgBox && currentTempImgBox.w > 5 && currentTempImgBox.h > 5) {
    const newBox = { ...currentTempImgBox, id: Date.now().toString() };
    imgBoxes.push(newBox);
    selectedImgBoxId = newBox.id;
    pushImgHistoryState();
  }
  if (!isImgCropMode) currentTempImgBox = null;
  renderImgLayersList();
  renderImgCanvas();
});

// Render Image Canvas with Redaction Boxes / Free Transform Handles
function renderImgCanvas(forExport = false) {
  if (!loadedImgElement) return;
  const ctx = imgCanvas.getContext('2d');
  ctx.drawImage(loadedImgElement, 0, 0);

  if (imgViewMode === 'before' && !forExport) {
    if (imgViewBadge) imgViewBadge.style.display = 'block';
    return;
  }
  if (imgViewBadge) imgViewBadge.style.display = 'none';

  function drawBox(b, isOutline = true) {
    if (b.w <= 0 || b.h <= 0) return;
    if (b.hidden && !forExport) return;

    if (b.style === 'black') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(b.x, b.y, b.w, b.h);
    } else if (b.style === 'white') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(b.x, b.y, b.w, b.h);
    } else if (b.style === 'color') {
      ctx.fillStyle = b.color || '#C2593F';
      ctx.fillRect(b.x, b.y, b.w, b.h);
    } else if (b.style === 'blur') {
      const boxData = ctx.getImageData(b.x, b.y, b.w, b.h);
      const blockSize = Math.max(8, Math.floor(Math.min(b.w, b.h) / 8));
      for (let py = 0; py < b.h; py += blockSize) {
        for (let px = 0; px < b.w; px += blockSize) {
          const i = ((py * b.w) + px) * 4;
          const r = boxData.data[i];
          const g = boxData.data[i + 1];
          const bColor = boxData.data[i + 2];
          ctx.fillStyle = `rgb(${r},${g},${bColor})`;
          ctx.fillRect(b.x + px, b.y + py, blockSize, blockSize);
        }
      }
    }

    if (isOutline && !forExport) {
      const isSelected = selectedImgBoxId === b.id;
      const isHovered  = hoveredImgBoxId === b.id;
      ctx.strokeStyle = isSelected || isHovered ? '#c2593f' : '#6e806b';
      ctx.lineWidth = isSelected || isHovered ? Math.max(3, Math.round(imgCanvas.width / 350)) : Math.max(2, Math.round(imgCanvas.width / 500));
      ctx.strokeRect(b.x, b.y, b.w, b.h);

      if (isSelected && (imgToolMode === 'transform' || imgToolMode === 'select')) {
        drawTransformHandles(ctx, b);
      }
    }
  }

  imgBoxes.forEach(b => drawBox(b, true));
  if (currentTempImgBox && !forExport && !isImgCropMode) {
    drawBox(currentTempImgBox, true);
  }

  // Draw Photo-Editor Style Interactive Crop Selection Overlay if in Crop Mode
  if (isImgCropMode && tempCropSelection && tempCropSelection.w > 0 && tempCropSelection.h > 0 && !forExport) {
    const c = tempCropSelection;

    // 1. Dim outside crop rectangle (Photo-Editor Mask)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillRect(0, 0, imgCanvas.width, c.y); // top
    ctx.fillRect(0, c.y + c.h, imgCanvas.width, Math.max(0, imgCanvas.height - (c.y + c.h))); // bottom
    ctx.fillRect(0, c.y, c.x, c.h); // left
    ctx.fillRect(c.x + c.w, c.y, Math.max(0, imgCanvas.width - (c.x + c.w)), c.h); // right

    // 2. Rule of Thirds Grid inside crop area
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(c.x + c.w / 3, c.y); ctx.lineTo(c.x + c.w / 3, c.y + c.h);
    ctx.moveTo(c.x + (c.w * 2) / 3, c.y); ctx.lineTo(c.x + (c.w * 2) / 3, c.y + c.h);
    ctx.moveTo(c.x, c.y + c.h / 3); ctx.lineTo(c.x + c.w, c.y + c.h / 3);
    ctx.moveTo(c.x, c.y + (c.h * 2) / 3); ctx.lineTo(c.x + c.w, c.y + (c.h * 2) / 3);
    ctx.stroke();

    // 3. Crisp White Border around crop area
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(2, Math.round(imgCanvas.width / 400));
    ctx.strokeRect(c.x, c.y, c.w, c.h);

    // 4. Draw 8 Interactive Resizing Grips
    drawCropHandles(ctx, c);
  }
}

function drawCropHandles(ctx, c) {
  const handles = getHandleCoordinates(c);
  const handleRadius = Math.max(6, Math.round(imgCanvas.width / 110));

  ctx.fillStyle = '#C2593F';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(2, Math.round(handleRadius / 3));

  Object.values(handles).forEach(h => {
    ctx.beginPath();
    ctx.arc(h.x, h.y, handleRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  });
}

btnClearImgBoxes?.addEventListener('click', () => {
  imgBoxes = [];
  pushImgHistoryState();
  renderImgCanvas();
  showToast('🗑️ Image redaction boxes cleared.');
});

btnClearPdfBoxes?.addEventListener('click', async () => {
  pdfPageBoxes[pdfCurrentPage] = [];
  pushPdfHistoryState();
  await renderPdfCurrentPage();
  showToast('🗑️ Current PDF page redaction boxes cleared.');
});

// PDF Multi-Condition Search & Auto-Redact Engine
btnPdfAutoRedact?.addEventListener('click', async () => {
  if (!pdfJsDoc) return;
  const activeRules = pdfRules.filter(r => r.pattern && r.pattern.trim());
  if (activeRules.length === 0) {
    showToast('⚠️ Add at least 1 valid search rule pattern first!');
    return;
  }

  const compiled = [];
  for (const rule of activeRules) {
    try {
      const pattern = rule.pattern.trim();
      const re = rule.isRegex ? new RegExp(pattern, 'gi') : new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      compiled.push({ rule, re });
    } catch (e) {
      showToast(`❌ Invalid regex in rule pattern "${rule.pattern}"!`);
      return;
    }
  }

  showToast('🔍 Searching PDF pages...');
  let totalMatches = 0;

  for (let p = 1; p <= pdfNumPages; p++) {
    const page = await pdfJsDoc.getPage(p);
    const viewport = page.getViewport({ scale: 1.5 });
    const textContent = await page.getTextContent();

    if (!pdfPageBoxes[p]) pdfPageBoxes[p] = [];

    textContent.items.forEach(item => {
      if (!item.str || !item.str.trim()) return;

      compiled.forEach(({ rule, re }) => {
        if (re.test(item.str)) {
          totalMatches++;
          const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
          const fontHeight = Math.abs(tx[3]) || (item.height ? item.height * viewport.scale : 14);
          const boxX = Math.round(tx[4]);
          const boxY = Math.round(tx[5] - fontHeight);
          const boxW = Math.round(Math.max(item.width * viewport.scale, 16));
          const boxH = Math.round(Math.max(fontHeight, 12));

          pdfPageBoxes[p].push({
            id: Date.now().toString() + Math.random(),
            x: boxX,
            y: boxY,
            w: boxW,
            h: boxH,
            style: rule.action,
            replaceText: rule.customText || '[REDACTED]'
          });
        }
        re.lastIndex = 0;
      });
    });
  }

  pushPdfHistoryState();
  showToast(`⚡ Auto-redacted ${totalMatches} match(es) across ${pdfNumPages} page(s)!`);
  await renderPdfCurrentPage();
});

btnDownloadImg?.addEventListener('click', () => {
  if (!loadedImgElement) return;
  renderImgCanvas(true); // render without outlines
  imgCanvas.toBlob((blob) => {
    triggerDownload(blob, 'redacted_image.png');
    showToast('💾 Redacted image downloaded!');
    renderImgCanvas(false);
  }, 'image/png');
});


// ═════════════════════════════════════════════════════════════════════════════
// ─── PDF REDACTOR ENGINE (SINGLE BIG PANEL LAYOUT) ───────────────────────────
// ═════════════════════════════════════════════════════════════════════════════

let pdfRawArrayBuffer = null;
let pdfJsDoc = null;
let pdfNumPages = 0;
let pdfCurrentPage = 1;
let pdfPageBoxes = {}; // { [pageNum]: [ { id, x, y, w, h, style } ] }
let pdfCurrentViewport = null;

let isDrawingPdf = false;
let pdfStartPos = { x: 0, y: 0 };
let currentTempPdfBox = null;
let pdfViewMode = 'after'; // 'after' | 'before'

// Initialize PDF.js worker URL if available
if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

// Before / After View Toggle Handlers
btnPdfViewAfter?.addEventListener('click', () => {
  pdfViewMode = 'after';
  btnPdfViewAfter.classList.add('active');
  btnPdfViewBefore?.classList.remove('active');
  renderPdfPageBoxesOnCanvas();
});
btnPdfViewBefore?.addEventListener('click', () => {
  pdfViewMode = 'before';
  btnPdfViewBefore.classList.add('active');
  btnPdfViewAfter?.classList.remove('active');
  renderPdfPageBoxesOnCanvas();
});

// PDF File Load & Dropzone Listeners
pdfFileInput?.addEventListener('click', () => {
  if (pdfFileInput) pdfFileInput.value = '';
});

// Dropzone click → open file picker (let native label handle itself natively)
pdfDropzone?.addEventListener('click', (e) => {
  if (e.target.closest('label')) return;
  if (pdfFileInput) { pdfFileInput.value = ''; pdfFileInput.click(); }
});

pdfFileInput?.addEventListener('change', (e) => {
  if (e.target.files && e.target.files[0]) {
    loadPdfFile(e.target.files[0]);
  }
});

function loadPdfFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (evt) => {
    try {
      pdfRawArrayBuffer = evt.target.result;
      const typedArray = new Uint8Array(pdfRawArrayBuffer);
      const loadingTask = pdfjsLib.getDocument({ data: typedArray });
      pdfJsDoc = await loadingTask.promise;
      pdfNumPages = pdfJsDoc.numPages;
      pdfCurrentPage = 1;
      pdfPageBoxes = {};

      pdfDropzone.style.display = 'none';
      pdfCanvasContainer.style.display = 'flex';
      btnDownloadPdf.disabled = false;

      pushPdfHistoryState();
      await renderPdfCurrentPage();
      showToast(`📑 PDF loaded! (${pdfNumPages} page${pdfNumPages > 1 ? 's' : ''})`);
    } catch (err) {
      console.error('PDF Load Error:', err);
      showToast('❌ Error parsing PDF file. Please ensure it is a valid, unencrypted PDF.');
    }
  };
  reader.onerror = () => {
    showToast('❌ Error reading PDF file from disk.');
  };
  reader.readAsArrayBuffer(file);
}

// PDF Multi-Condition Search & Redact Rules Engine
let pdfRules = [
  { id: 'rule_1', pattern: '', isRegex: false, action: 'blackout', customText: '[REDACTED]' }
];

const pdfRulesListContainer = document.getElementById('pdf-rules-list');
const btnAddPdfRule         = document.getElementById('btn-add-pdf-rule');

function renderPdfRulesList() {
  if (!pdfRulesListContainer) return;
  pdfRulesListContainer.innerHTML = '';

  if (pdfRules.length === 0) {
    pdfRulesListContainer.innerHTML = `
      <div style="font-size:0.7rem; color:var(--text-secondary); text-align:center; padding:12px; border:1px dashed var(--border-navy); border-radius:6px;">
        No redaction rules added.<br>Click <strong>+ Add Rule</strong> to search &amp; redact.
      </div>
    `;
    return;
  }

  pdfRules.forEach((rule, idx) => {
    const card = document.createElement('div');
    card.className = 'pdf-rule-card';
    card.innerHTML = `
      <div class="pdf-rule-header">
        <span class="pdf-rule-title">Condition #${idx + 1}</span>
        <button type="button" class="btn-del-box" data-id="${rule.id}" title="Remove Rule">✕</button>
      </div>
      <div class="pdf-rule-options">
        <input type="text" class="form-input form-input-sm pdf-rule-pattern" data-id="${rule.id}" value="${rule.pattern}" placeholder="Search pattern/regex..." />
        <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; margin-top:4px;">
          <label class="chk-inline" title="Treat as Regular Expression">
            <input type="checkbox" class="pdf-rule-regex" data-id="${rule.id}" ${rule.isRegex ? 'checked' : ''} /> Regex
          </label>
          <select class="form-select form-select-sm pdf-rule-action" data-id="${rule.id}">
            <option value="blackout" ${rule.action === 'blackout' ? 'selected' : ''}>■ Blank Black</option>
            <option value="whiteout" ${rule.action === 'whiteout' ? 'selected' : ''}>□ Blank White</option>
            <option value="blur" ${rule.action === 'blur' ? 'selected' : ''}>░ Sensor Blur</option>
            <option value="custom" ${rule.action === 'custom' ? 'selected' : ''}>✏️ Custom Text</option>
          </select>
        </div>
        ${rule.action === 'custom' ? `
          <input type="text" class="form-input form-input-sm pdf-rule-customtext" data-id="${rule.id}" value="${rule.customText || '[REDACTED]'}" placeholder="Custom replacement text..." style="margin-top:4px;" />
        ` : ''}
      </div>
    `;

    card.querySelector('.pdf-rule-pattern')?.addEventListener('input', (e) => {
      rule.pattern = e.target.value;
    });
    card.querySelector('.pdf-rule-regex')?.addEventListener('change', (e) => {
      rule.isRegex = e.target.checked;
    });
    card.querySelector('.pdf-rule-action')?.addEventListener('change', (e) => {
      rule.action = e.target.value;
      renderPdfRulesList();
    });
    card.querySelector('.pdf-rule-customtext')?.addEventListener('input', (e) => {
      rule.customText = e.target.value;
    });
    card.querySelector('.btn-del-box')?.addEventListener('click', () => {
      pdfRules = pdfRules.filter(r => r.id !== rule.id);
      renderPdfRulesList();
    });

    pdfRulesListContainer.appendChild(card);
  });
}

btnAddPdfRule?.addEventListener('click', () => {
  pdfRules.push({
    id: 'pdf_rule_' + Date.now() + Math.random().toString(36).substr(2, 4),
    pattern: '',
    isRegex: false,
    action: 'blackout',
    customText: '[REDACTED]'
  });
  renderPdfRulesList();
});

// Initial rules list render
renderPdfRulesList();

// Render PDF Page to Canvas
async function renderPdfCurrentPage() {
  if (!pdfJsDoc) return;
  const page = await pdfJsDoc.getPage(pdfCurrentPage);
  pdfCurrentViewport = page.getViewport({ scale: 1.5 });

  pdfCanvas.width = pdfCurrentViewport.width;
  pdfCanvas.height = pdfCurrentViewport.height;

  const ctx = pdfCanvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport: pdfCurrentViewport }).promise;

  updatePdfPageNavUI();
  renderPdfPageBoxesOnCanvas();
}

function updatePdfPageNavUI() {
  if (pdfPageNumSpan) pdfPageNumSpan.textContent = `Page ${pdfCurrentPage}/${pdfNumPages}`;
  if (btnPdfPrevPage) btnPdfPrevPage.disabled = pdfCurrentPage <= 1;
  if (btnPdfNextPage) btnPdfNextPage.disabled = pdfCurrentPage >= pdfNumPages;
}

btnPdfPrevPage?.addEventListener('click', async () => {
  if (pdfCurrentPage > 1) {
    pdfCurrentPage--;
    await renderPdfCurrentPage();
  }
});
btnPdfNextPage?.addEventListener('click', async () => {
  if (pdfCurrentPage < pdfNumPages) {
    pdfCurrentPage++;
    await renderPdfCurrentPage();
  }
});

// PDF Page Manual Box Drawing & Free Transform Handlers
pdfCanvas?.addEventListener('mousedown', (e) => {
  if (!pdfJsDoc || pdfViewMode === 'before') return;
  const pos = getCanvasPos(e, pdfCanvas);
  pdfStartPos = pos;
  transformMouseStartPos = pos;

  const pageBoxes = pdfPageBoxes[pdfCurrentPage] || [];
  const selectedBox = pageBoxes.find(b => b.id === selectedPdfBoxId);

  // Check if hitting a transform handle of selected box
  if (selectedBox && (pdfToolMode === 'transform' || pdfToolMode === 'select')) {
    const handle = getHitHandle(pos, selectedBox);
    if (handle) {
      activePdfTransformHandle = handle;
      transformStartRect = { ...selectedBox };
      return;
    }
  }

  // Check if clicking inside any box
  const clickedBox = [...pageBoxes].reverse().find(b => isPosInsideBox(pos, b));
  if (clickedBox && (pdfToolMode === 'select' || pdfToolMode === 'transform')) {
    selectedPdfBoxId = clickedBox.id;
    activePdfTransformHandle = 'move';
    transformStartRect = { ...clickedBox };
    renderPdfLayersList();
    renderPdfPageBoxesOnCanvas();
    return;
  }

  if (pdfToolMode === 'draw') {
    isDrawingPdf = true;
    currentTempPdfBox = { x: pos.x, y: pos.y, w: 0, h: 0, style: 'blackout' };
  } else {
    selectedPdfBoxId = null;
    renderPdfLayersList();
    renderPdfPageBoxesOnCanvas();
  }
});

pdfCanvas?.addEventListener('mousemove', (e) => {
  if (!pdfJsDoc || pdfViewMode === 'before') return;
  const currentPos = getCanvasPos(e, pdfCanvas);

  // If transforming or moving selected box
  if (activePdfTransformHandle && selectedPdfBoxId && transformStartRect) {
    const pageBoxes = pdfPageBoxes[pdfCurrentPage] || [];
    const selectedBox = pageBoxes.find(b => b.id === selectedPdfBoxId);
    if (selectedBox) {
      const dx = currentPos.x - transformMouseStartPos.x;
      const dy = currentPos.y - transformMouseStartPos.y;

      if (activePdfTransformHandle === 'move') {
        selectedBox.x = transformStartRect.x + dx;
        selectedBox.y = transformStartRect.y + dy;
      } else {
        if (activePdfTransformHandle.includes('r')) selectedBox.w = Math.max(10, transformStartRect.w + dx);
        if (activePdfTransformHandle.includes('l')) {
          const newW = Math.max(10, transformStartRect.w - dx);
          selectedBox.x = transformStartRect.x + (transformStartRect.w - newW);
          selectedBox.w = newW;
        }
        if (activePdfTransformHandle.includes('b')) selectedBox.h = Math.max(10, transformStartRect.h + dy);
        if (activePdfTransformHandle.includes('t')) {
          const newH = Math.max(10, transformStartRect.h - dy);
          selectedBox.y = transformStartRect.y + (transformStartRect.h - newH);
          selectedBox.h = newH;
        }
      }
      renderPdfPageBoxesOnCanvas();
      return;
    }
  }

  if (!isDrawingPdf || !currentTempPdfBox) return;
  const x = Math.min(pdfStartPos.x, currentPos.x);
  const y = Math.min(pdfStartPos.y, currentPos.y);
  const w = Math.abs(currentPos.x - pdfStartPos.x);
  const h = Math.abs(currentPos.y - pdfStartPos.y);

  currentTempPdfBox = { x, y, w, h, style: 'blackout' };
  renderPdfPageBoxesOnCanvas();
});

// Photoshop-Style Page Layers Panel for PDF Redactor
const pdfLayersListContainer = document.getElementById('pdf-layers-list');
const pdfLayerCountSpan       = document.getElementById('pdf-layer-count');
let hoveredPdfBoxId = null;

function renderPdfLayersList() {
  if (!pdfLayersListContainer) return;
  const boxes = pdfPageBoxes[pdfCurrentPage] || [];
  if (pdfLayerCountSpan) pdfLayerCountSpan.textContent = boxes.length;

  pdfLayersListContainer.innerHTML = '';
  if (boxes.length === 0) {
    pdfLayersListContainer.innerHTML = `
      <div style="font-size:0.68rem; color:var(--text-secondary); text-align:center; padding:8px;">
        No box layers on page ${pdfCurrentPage}.
      </div>
    `;
    return;
  }

  boxes.forEach((b, idx) => {
    const isSelected = selectedPdfBoxId === b.id;
    const row = document.createElement('div');
    row.className = `layer-item-row ${hoveredPdfBoxId === b.id || isSelected ? 'active-layer' : ''}`;
    row.innerHTML = `
      <button type="button" class="btn-layer-vis" title="${b.hidden ? 'Show Layer' : 'Hide Layer'}">${b.hidden ? '🙈' : '👁️'}</button>
      <span class="layer-name">Box #${idx + 1}</span>
      <select class="form-select form-select-xs layer-style-select">
        <option value="blackout" ${b.style === 'blackout' ? 'selected' : ''}>■ Black</option>
        <option value="whiteout" ${b.style === 'whiteout' ? 'selected' : ''}>□ White</option>
        <option value="blur" ${b.style === 'blur' ? 'selected' : ''}>░ Sensor Blur</option>
        <option value="custom" ${b.style === 'custom' ? 'selected' : ''}>✏️ Text</option>
        <option value="color" ${b.style === 'color' ? 'selected' : ''}>🎨 Color</option>
      </select>
      ${b.style === 'color' ? `
        <input type="color" class="layer-color-picker" value="${b.color || '#C2593F'}" title="Pick custom color" />
      ` : ''}
      <button type="button" class="btn-del-layer" title="Delete Layer">🗑️</button>
    `;

    row.querySelector('.btn-layer-vis')?.addEventListener('click', (e) => {
      e.stopPropagation();
      b.hidden = !b.hidden;
      pushPdfHistoryState();
      renderPdfLayersList();
      renderPdfPageBoxesOnCanvas();
    });

    const selectEl = row.querySelector('.layer-style-select');
    selectEl?.addEventListener('click', (e) => e.stopPropagation());
    selectEl?.addEventListener('mousedown', (e) => e.stopPropagation());
    selectEl?.addEventListener('change', (e) => {
      e.stopPropagation();
      b.style = e.target.value;
      if (b.style === 'color' && !b.color) b.color = '#C2593F';
      pushPdfHistoryState();
      if (b.style === 'color') renderPdfLayersList();
      renderPdfPageBoxesOnCanvas();
    });

    const pickerEl = row.querySelector('.layer-color-picker');
    pickerEl?.addEventListener('click', (e) => e.stopPropagation());
    pickerEl?.addEventListener('mousedown', (e) => e.stopPropagation());
    pickerEl?.addEventListener('input', (e) => {
      e.stopPropagation();
      b.color = e.target.value;
      renderPdfPageBoxesOnCanvas();
    });
    pickerEl?.addEventListener('change', (e) => {
      e.stopPropagation();
      b.color = e.target.value;
      pushPdfHistoryState();
      renderPdfPageBoxesOnCanvas();
    });

    row.querySelector('.btn-del-layer')?.addEventListener('click', (e) => {
      e.stopPropagation();
      pdfPageBoxes[pdfCurrentPage] = pdfPageBoxes[pdfCurrentPage].filter(box => box.id !== b.id);
      if (selectedPdfBoxId === b.id) selectedPdfBoxId = null;
      pushPdfHistoryState();
      renderPdfLayersList();
      renderPdfPageBoxesOnCanvas();
    });

    row.addEventListener('click', (e) => {
      if (e.target.closest('.layer-style-select') || e.target.closest('.layer-color-picker') || e.target.closest('.btn-layer-vis') || e.target.closest('.btn-del-layer')) return;
      selectedPdfBoxId = b.id;
      document.querySelectorAll('#pdf-layers-list .layer-item-row').forEach(r => r.classList.remove('active-layer'));
      row.classList.add('active-layer');
      renderPdfPageBoxesOnCanvas();
    });

    row.addEventListener('mouseenter', () => {
      hoveredPdfBoxId = b.id;
      row.classList.add('active-layer');
      renderPdfPageBoxesOnCanvas();
    });
    row.addEventListener('mouseleave', () => {
      hoveredPdfBoxId = null;
      if (selectedPdfBoxId !== b.id) row.classList.remove('active-layer');
      renderPdfPageBoxesOnCanvas();
    });

    pdfLayersListContainer.appendChild(row);
  });
}

pdfCanvas?.addEventListener('mouseup', () => {
  const wasTransforming = !!activePdfTransformHandle;
  activePdfTransformHandle = null;
  transformStartRect = null;

  if (wasTransforming) {
    pushPdfHistoryState();
  }

  if (!isDrawingPdf || !currentTempPdfBox || pdfViewMode === 'before') return;
  isDrawingPdf = false;
  if (currentTempPdfBox.w > 5 && currentTempPdfBox.h > 5) {
    if (!pdfPageBoxes[pdfCurrentPage]) pdfPageBoxes[pdfCurrentPage] = [];
    const newBox = { ...currentTempPdfBox, id: Date.now().toString() };
    pdfPageBoxes[pdfCurrentPage].push(newBox);
    selectedPdfBoxId = newBox.id;
    pushPdfHistoryState();
  }
  currentTempPdfBox = null;
  renderPdfLayersList();
  renderPdfPageBoxesOnCanvas();
});

function renderPdfPageBoxesOnCanvas() {
  if (!pdfJsDoc) return;
  const ctx = pdfCanvas.getContext('2d');
  
  pdfJsDoc.getPage(pdfCurrentPage).then(page => {
    page.render({ canvasContext: ctx, viewport: pdfCurrentViewport }).promise.then(() => {
      if (pdfViewMode === 'before') {
        if (pdfViewBadge) pdfViewBadge.style.display = 'block';
        return;
      }
      if (pdfViewBadge) pdfViewBadge.style.display = 'none';

      const boxes = pdfPageBoxes[pdfCurrentPage] || [];

      function drawPdfBox(b) {
        if (b.w <= 0 || b.h <= 0) return;
        if (b.hidden) return;

        if (b.style === 'whiteout') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(b.x, b.y, b.w, b.h);
        } else if (b.style === 'color') {
          ctx.fillStyle = b.color || '#C2593F';
          ctx.fillRect(b.x, b.y, b.w, b.h);
        } else if (b.style === 'blur') {
          // Pixelate / Sensor Blur region
          const boxData = ctx.getImageData(b.x, b.y, b.w, b.h);
          const blockSize = Math.max(6, Math.floor(Math.min(b.w, b.h) / 6));
          for (let py = 0; py < b.h; py += blockSize) {
            for (let px = 0; px < b.w; px += blockSize) {
              const i = ((py * b.w) + px) * 4;
              const r = boxData.data[i];
              const g = boxData.data[i + 1];
              const bColor = boxData.data[i + 2];
              ctx.fillStyle = `rgb(${r},${g},${bColor})`;
              ctx.fillRect(b.x + px, b.y + py, blockSize, blockSize);
            }
          }
        } else if (b.style === 'custom') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(b.x, b.y, b.w, b.h);
          ctx.fillStyle = '#c2593f';
          ctx.font = `bold ${Math.max(9, Math.floor(b.h * 0.7))}px sans-serif`;
          ctx.textBaseline = 'middle';
          ctx.fillText(b.replaceText || '[REDACTED]', b.x + 2, b.y + b.h / 2);
        } else {
          // Default blackout ■
          ctx.fillStyle = '#000000';
          ctx.fillRect(b.x, b.y, b.w, b.h);
        }

        const isSelected = selectedPdfBoxId === b.id;
        const isHovered  = hoveredPdfBoxId === b.id;
        ctx.strokeStyle = isSelected || isHovered ? '#c2593f' : '#6e806b';
        ctx.lineWidth = isSelected || isHovered ? 3 : 2;
        ctx.strokeRect(b.x, b.y, b.w, b.h);

        if (isSelected && (pdfToolMode === 'transform' || pdfToolMode === 'select')) {
          drawTransformHandles(ctx, b);
        }
      }

      boxes.forEach(b => drawPdfBox(b));
      if (currentTempPdfBox) drawPdfBox(currentTempPdfBox);
    });
  });
}

btnClearPdfBoxes?.addEventListener('click', async () => {
  pdfPageBoxes[pdfCurrentPage] = [];
  await renderPdfCurrentPage();
  showToast('🗑️ Current PDF page redaction boxes cleared.');
});

// PDF Multi-Condition Search & Auto-Redact Engine
btnPdfAutoRedact?.addEventListener('click', async () => {
  if (!pdfJsDoc) return;
  const activeRules = pdfRules.filter(r => r.pattern && r.pattern.trim());
  if (activeRules.length === 0) {
    showToast('⚠️ Add at least 1 valid search rule pattern first!');
    return;
  }

  // Compile regular expressions for all active rules
  const compiled = [];
  for (const rule of activeRules) {
    try {
      const pattern = rule.pattern.trim();
      const re = rule.isRegex ? new RegExp(pattern, 'gi') : new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      compiled.push({ rule, re });
    } catch (e) {
      showToast(`❌ Invalid regex in rule pattern "${rule.pattern}"!`);
      return;
    }
  }

  showToast('🔍 Searching PDF pages...');
  let totalMatches = 0;

  for (let p = 1; p <= pdfNumPages; p++) {
    const page = await pdfJsDoc.getPage(p);
    const viewport = page.getViewport({ scale: 1.5 });
    const textContent = await page.getTextContent();

    if (!pdfPageBoxes[p]) pdfPageBoxes[p] = [];

    textContent.items.forEach(item => {
      if (!item.str || !item.str.trim()) return;

      compiled.forEach(({ rule, re }) => {
        if (re.test(item.str)) {
          totalMatches++;
          const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
          const fontHeight = Math.abs(tx[3]) || (item.height ? item.height * viewport.scale : 14);
          const boxX = Math.round(tx[4]);
          const boxY = Math.round(tx[5] - fontHeight);
          const boxW = Math.round(Math.max(item.width * viewport.scale, 16));
          const boxH = Math.round(Math.max(fontHeight, 12));

          pdfPageBoxes[p].push({
            id: Date.now().toString() + Math.random(),
            x: boxX,
            y: boxY,
            w: boxW,
            h: boxH,
            style: rule.action,
            replaceText: rule.customText || '[REDACTED]'
          });
        }
        re.lastIndex = 0;
      });
    });
  }

  showToast(`⚡ Auto-redacted ${totalMatches} match(es) across ${pdfNumPages} page(s)!`);
  await renderPdfCurrentPage();
});

// PDF Download Binary Generator via pdf-lib
btnDownloadPdf?.addEventListener('click', async () => {
  if (!pdfRawArrayBuffer || !window.PDFLib) return;
  try {
    const { PDFDocument, rgb } = window.PDFLib;
    const pdfDoc = await PDFDocument.load(pdfRawArrayBuffer);

    for (let p = 1; p <= pdfNumPages; p++) {
      const boxes = pdfPageBoxes[p] || [];
      if (boxes.length === 0) continue;

      const page = pdfDoc.getPage(p - 1);
      const { width: pdfWidth, height: pdfHeight } = page.getSize();

      // Get page viewport to map canvas pixel coords back to PDF points
      const jsPage = await pdfJsDoc.getPage(p);
      const viewport = jsPage.getViewport({ scale: 1.5 });
      const scaleX = pdfWidth / viewport.width;
      const scaleY = pdfHeight / viewport.height;

      boxes.forEach(b => {
        const pdfX = b.x * scaleX;
        const pdfY = pdfHeight - ((b.y + b.h) * scaleY);
        const pdfW = b.w * scaleX;
        const pdfH = b.h * scaleY;

        const color = b.style === 'whiteout' ? rgb(1, 1, 1) : rgb(0, 0, 0);

        page.drawRectangle({
          x: pdfX,
          y: pdfY,
          width: pdfW,
          height: pdfH,
          color: color
        });
      });
    }

    const modifiedPdfBytes = await pdfDoc.save();
    const blob = new Blob([modifiedPdfBytes], { type: 'application/pdf' });
    triggerDownload(blob, 'redacted_document.pdf');
    showToast('💾 Redacted PDF exported successfully!');
  } catch (err) {
    showToast('❌ Error generating redacted PDF file.');
  }
});


// ─── Init ────────────────────────────────────────────────────────────────────
loadConfig();


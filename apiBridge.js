/**
 * IGBG Headless WhatsApp Public API Bridge (Option 2)
 * Focused EXCLUSIVELY on WhatsApp Text Chat Parsing & Anonymization.
 * Note: Image & PDF attachments are intentionally excluded from Headless API (UI only).
 * 
 * Supports:
 * 1. WhatsApp Text Chat Export format ([1:59 pm, 09/08/2026] Fulan: message)
 * 2. Official WhatsApp Cloud API / Webhook JSON Payloads (entry[0].changes[0].value.messages)
 * 3. Array of WhatsApp message objects ([{ from, name, text }])
 * 
 * 100% Client-Side & Static Host Friendly.
 */

(function () {
  'use strict';

  const API_VERSION = '0.2-whatsapp-headless';

  /**
   * Helper to detect if a string is a JSON payload
   */
  function isJSON(str) {
    if (typeof str !== 'string') return false;
    const trimmed = str.trim();
    return (trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'));
  }

  /**
   * Process WhatsApp Cloud API / Webhook JSON Structure
   */
  function anonymizeWhatsAppCloudAPI(jsonObj, options = {}) {
    const userMap = options.customReplacements || {};
    const detectedUsers = {};
    let replacementCount = 0;

    const anonymizedObj = JSON.parse(JSON.stringify(jsonObj)); // Deep clone

    // Function to sanitize user identity
    function getAlias(name, phone) {
      const key = name || phone || 'Unknown';
      if (userMap[key]) return userMap[key];
      if (!detectedUsers[key]) {
        const idx = Object.keys(detectedUsers).length + 1;
        detectedUsers[key] = `User_${idx}`;
      }
      return detectedUsers[key];
    }

    // Standard WhatsApp Business Cloud API Webhook schema
    if (anonymizedObj.entry && Array.isArray(anonymizedObj.entry)) {
      anonymizedObj.entry.forEach(entry => {
        entry.changes?.forEach(change => {
          const val = change.value;
          if (val) {
            // Anonymize Contacts Profile
            val.contacts?.forEach(contact => {
              const origName = contact.profile?.name;
              const origPhone = contact.wa_id;
              const alias = getAlias(origName, origPhone);
              if (contact.profile) contact.profile.name = alias;
              contact.wa_id = `anon_${alias.toLowerCase()}`;
              replacementCount++;
            });

            // Anonymize Messages
            val.messages?.forEach(msg => {
              const alias = getAlias(null, msg.from);
              msg.from = `anon_${alias.toLowerCase()}`;
              if (msg.text?.body && options.anonymizePhones) {
                msg.text.body = msg.text.body.replace(/(\+?\d{1,3}[\s-]?)?\(?\d{2,4}\)?[\s-]?\d{3,4}[\s-]?\d{3,4}/g, '[REDACTED_PHONE]');
              }
              replacementCount++;
            });
          }
        });
      });
    } else if (Array.isArray(anonymizedObj)) {
      // Array of message objects [{ from, name, text }]
      anonymizedObj.forEach(msg => {
        const alias = getAlias(msg.name || msg.from, msg.from);
        if (msg.name) msg.name = alias;
        if (msg.from) msg.from = `anon_${alias.toLowerCase()}`;
        replacementCount++;
      });
    }

    return {
      status: 'success',
      format: 'whatsapp_cloud_api_json',
      meta: {
        version: API_VERSION,
        timestamp: Date.now(),
        replacementsCount: replacementCount
      },
      data: {
        anonymizedJSON: anonymizedObj,
        userMappings: detectedUsers
      }
    };
  }

  /**
   * Process WhatsApp Export Raw Text Format
   */
  function anonymizeWhatsAppText(rawText, options = {}) {
    const mode = options.preset || 'strict';
    const aliasMap = options.customReplacements || {};
    const defaultReplacement = options.replacement || '[REDACTED]';

    const lines = rawText.split('\n');
    const detectedUsers = {};
    const processedLines = [];
    let replacementCount = 0;

    // Detect WhatsApp line format: [1:59 pm, 09/08/2026] Sender: message
    const waLineRegex = /^(\[?\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?|AM|PM)?,?\s*\d{1,2}[\/\.-]\d{1,2}[\/\.-]\d{2,4}\]?\s*);?\s*([^:]+):\s*(.*)$/i;

    lines.forEach((line) => {
      const match = line.match(waLineRegex);
      if (match) {
        const [, timeStamp, sender, message] = match;
        const cleanName = sender.trim();

        let replacement = aliasMap[cleanName];
        if (!replacement) {
          if (!detectedUsers[cleanName]) {
            const userIndex = Object.keys(detectedUsers).length + 1;
            detectedUsers[cleanName] = mode === 'preserve_initials'
              ? cleanName.split(' ').map(n => n[0]).join('')
              : `User_${userIndex}`;
          }
          replacement = detectedUsers[cleanName];
        }

        replacementCount++;
        processedLines.push(`${timeStamp} ${replacement}: ${message}`);
      } else {
        processedLines.push(line);
      }
    });

    let anonymizedResult = processedLines.join('\n');

    if (options.anonymizePhones) {
      anonymizedResult = anonymizedResult.replace(/(\+?\d{1,3}[\s-]?)?\(?\d{2,4}\)?[\s-]?\d{3,4}[\s-]?\d{3,4}/g, defaultReplacement);
    }

    return {
      status: 'success',
      format: 'whatsapp_export_text',
      meta: {
        version: API_VERSION,
        timestamp: Date.now(),
        lineCount: lines.length,
        replacementsCount: replacementCount
      },
      data: {
        rawText,
        anonymizedText: anonymizedResult,
        userMappings: detectedUsers
      }
    };
  }

  /**
   * Main Router Function: Auto-detects Text vs Cloud API JSON
   */
  function anonymizeWhatsApp(input, options = {}) {
    if (!input) {
      return { status: 'error', message: 'Input cannot be empty' };
    }

    // Handle JSON object or string
    if (typeof input === 'object') {
      return anonymizeWhatsAppCloudAPI(input, options);
    }

    if (typeof input === 'string' && isJSON(input)) {
      try {
        const parsed = JSON.parse(input);
        return anonymizeWhatsAppCloudAPI(parsed, options);
      } catch (e) {
        // Fall back to text parsing if JSON parse fails
      }
    }

    return anonymizeWhatsAppText(input, options);
  }

  /**
   * Global Public JS API Expose
   */
  window.IGBGAPI = {
    version: API_VERSION,
    scope: 'whatsapp_text_headless',
    anonymize: anonymizeWhatsApp,
    anonymizeText: anonymizeWhatsAppText,
    anonymizeCloudAPI: anonymizeWhatsAppCloudAPI,
    detectUsers: function (input) {
      return anonymizeWhatsApp(input).data.userMappings;
    }
  };

  /**
   * Protocol 1: postMessage API Bridge (Cross-Window / Iframe / Extensions)
   */
  window.addEventListener('message', (event) => {
    if (!event.data || event.data.target !== 'IGBG_API') return;

    const { action, requestId, payload } = event.data;

    if (action === 'ANONYMIZE_WHATSAPP' || action === 'ANONYMIZE_TEXT' || action === 'ANONYMIZE') {
      const result = anonymizeWhatsApp(payload?.input || payload?.text || payload?.rawText, payload?.options);
      event.source.postMessage({
        target: 'IGBG_API_RESPONSE',
        requestId: requestId || null,
        result
      }, '*');
    }
  });

  /**
   * Protocol 2: BroadcastChannel API (Same-Origin Inter-tab IPC)
   */
  if ('BroadcastChannel' in window) {
    const channel = new BroadcastChannel('igbg-whatsapp-api');
    channel.onmessage = (event) => {
      if (!event.data || !event.data.action) return;

      if (event.data.action === 'ANONYMIZE') {
        const result = anonymizeWhatsApp(event.data.input || event.data.text, event.data.options);
        channel.postMessage({
          target: 'IGBG_API_RESPONSE',
          requestId: event.data.requestId || null,
          result
        });
      }
    };
  }

  /**
   * Protocol 3: Direct URL Command Handler (#api?action=anonymize&data=...)
   */
  function handleUrlCommands() {
    const hash = window.location.hash;
    if (!hash || !hash.includes('#api')) return;

    try {
      const queryStr = hash.substring(hash.indexOf('?') + 1);
      const params = new URLSearchParams(queryStr);
      const action = params.get('action');
      const rawData = params.get('data');

      if ((action === 'anonymize' || action === 'process') && rawData) {
        let decoded = rawData;
        try {
          decoded = atob(rawData);
        } catch (e) {
          decoded = decodeURIComponent(rawData);
        }

        const inputEl = document.getElementById('input-area');
        if (inputEl) {
          inputEl.value = decoded;
          inputEl.dispatchEvent(new Event('input', { bubbles: true }));

          if (params.get('autocopy') === 'true') {
            const res = anonymizeWhatsApp(decoded);
            const outText = res.data.anonymizedText || JSON.stringify(res.data.anonymizedJSON, null, 2);
            if (navigator.clipboard) {
              navigator.clipboard.writeText(outText);
              console.log('[IGBG Headless API] Copied to clipboard.');
            }
          }
        }
      }
    } catch (err) {
      console.error('[IGBG Headless API] Failed to parse URL command:', err);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', handleUrlCommands);
  } else {
    handleUrlCommands();
  }

  console.log(`[IGBG] WhatsApp Headless Public API initialized (v${API_VERSION}). Supporting Export Text & Cloud API JSON payloads.`);
})();

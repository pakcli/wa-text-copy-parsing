# 🔌 IGBG Headless WhatsApp Public API Brief (`v02_publicapi`)

**Version:** 0.2  
**Target:** IGBG WhatsApp Text Chat Headless Anonymizer  
**Host Compatibility:** 100% Static-Host Friendly (GitHub Pages, Cloudflare Pages, Vercel, Netlify, Offline Local PWA)  
**Scope Boundary:**  
* ✅ **WhatsApp Text Chat Parsing:** Headless Option 2 API Enabled  
* ❌ **Image & PDF Redaction Attachments:** Explicitly excluded from Headless API (UI Manual Only)

---

## 1. Executive Summary

The **IGBG Headless WhatsApp API** is optimized specifically for processing, anonymizing, and redacting **WhatsApp Text Chats** without needing a backend server or UI interaction.

It supports two distinct input/output formats:
1. **WhatsApp Chat Export Text (`.txt`):** Standard export format (`[1:59 pm, 09/08/2026] Fulan: Message`).
2. **Official WhatsApp Business Cloud API Payloads (`JSON`):** Webhook payloads (`entry[0].changes[0].value.messages`) or array of message objects.

---

## 2. Supported Payload Formats & Contracts

### Format 1: WhatsApp Export Text
* **Input:** Raw text block from exported WhatsApp chat.
* **Output:** Redacted text with names mapped to `User_1`, `User_2`, etc.

### Format 2: Official WhatsApp Business Cloud API JSON
* **Input Payload:**
```json
{
  "object": "whatsapp_business_account",
  "entry": [{
    "changes": [{
      "value": {
        "messaging_product": "whatsapp",
        "contacts": [{ "profile": { "name": "Fulan Lubis" }, "wa_id": "62812345678" }],
        "messages": [{
          "from": "62812345678",
          "id": "wamid.HBgL...",
          "timestamp": "1723554000",
          "text": { "body": "Assalamualaikum Bude" },
          "type": "text"
        }]
      }
    }]
  }]
}
```

* **Output Payload (Anonymized Cloud API JSON):**
```json
{
  "status": "success",
  "format": "whatsapp_cloud_api_json",
  "data": {
    "anonymizedJSON": {
      "object": "whatsapp_business_account",
      "entry": [{
        "changes": [{
          "value": {
            "messaging_product": "whatsapp",
            "contacts": [{ "profile": { "name": "User_1" }, "wa_id": "anon_user_1" }],
            "messages": [{
              "from": "anon_user_1",
              "id": "wamid.HBgL...",
              "timestamp": "1723554000",
              "text": { "body": "Assalamualaikum Bude" },
              "type": "text"
            }]
          }
        }]
      }]
    },
    "userMappings": { "Fulan Lubis": "User_1" }
  }
}
```

---

## 3. Client-Side Transport Protocols (Static Host Friendly)

1. **`window.IGBGAPI.anonymize(input, options)`:** Direct JS function. Automatically detects whether `input` is raw text or WhatsApp Cloud API JSON.
2. **`postMessage` Bridge (`target: 'IGBG_API'`):** Send `{ action: 'ANONYMIZE_WHATSAPP', payload: { input } }`.
3. **`BroadcastChannel` (`igbg-whatsapp-api`):** Inter-tab channel for local micro-frontends on the same origin.
4. **URL Hash API (`#api?action=anonymize&data=<base64>`):** Headless URL parameter execution.

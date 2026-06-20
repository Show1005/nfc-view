'use strict';

/*
 * NFC View — static viewer for NFC Setup tags.
 *
 * All data lives in the URL fragment (after `#`). Fragments are never sent to
 * the server, so everything below runs locally in the browser.
 *
 * The pure functions (base64UrlDecode / parseHash / parseVCard) avoid touching
 * the DOM so they stay testable in isolation. DOM wiring is guarded at the
 * bottom of the file behind a `typeof document` check.
 */

/* ------------------------------------------------------------------ */
/* Base64URL                                                          */
/* ------------------------------------------------------------------ */

// Decode a Base64URL string into a UTF-8 JavaScript string.
// Throws on malformed input so callers can show a friendly error.
function base64UrlDecode(input) {
  if (typeof input !== 'string' || input.length === 0) {
    throw new Error('empty input');
  }

  // Base64URL -> Base64
  let b64 = input.replace(/-/g, '+').replace(/_/g, '/');

  // atob is lenient in some engines; reject anything outside the alphabet.
  if (/[^A-Za-z0-9+/=]/.test(b64)) {
    throw new Error('invalid base64url characters');
  }

  // Restore padding.
  const remainder = b64.length % 4;
  if (remainder === 1) {
    throw new Error('invalid base64url length');
  }
  if (remainder === 2) {
    b64 += '==';
  } else if (remainder === 3) {
    b64 += '=';
  }

  const binary = atob(b64); // throws on malformed input
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  // fatal: true rejects invalid UTF-8 instead of inserting replacement chars.
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/* ------------------------------------------------------------------ */
/* Hash parsing                                                       */
/* ------------------------------------------------------------------ */

// Parse an "&"-separated key=value query taken from a URL fragment.
// Unlike URLSearchParams, this does NOT turn "+" into a space: a URL fragment
// is percent-encoded per RFC 3986, where "+" is a literal character (and a
// common one in Wi-Fi passwords). Each key/value is percent-decoded with
// decodeURIComponent, falling back to the raw token if the escapes are
// malformed.
function parseQuery(query) {
  const out = {};
  if (!query) {
    return out;
  }
  query.split('&').forEach(function (pair) {
    if (!pair) {
      return;
    }
    const eq = pair.indexOf('=');
    const rawKey = eq === -1 ? pair : pair.slice(0, eq);
    const rawVal = eq === -1 ? '' : pair.slice(eq + 1);
    let key;
    let val;
    try {
      key = decodeURIComponent(rawKey);
    } catch (e) {
      key = rawKey;
    }
    try {
      val = decodeURIComponent(rawVal);
    } catch (e) {
      val = rawVal;
    }
    if (!(key in out)) {
      out[key] = val; // first value wins, matching URLSearchParams.get
    }
  });
  return out;
}

// Classify the URL fragment into a typed payload descriptor.
// Decoding of text / vCard payloads is deferred to the caller so decode
// failures can be caught and surfaced gracefully.
function parseHash(rawHash) {
  let h = rawHash || '';
  if (h.charAt(0) === '#') {
    h = h.slice(1);
  }

  if (h.length === 0) {
    return { type: 'empty' };
  }

  // Wi-Fi: "w?s=...&p=...&t=..." (also tolerate a bare "w").
  if (h === 'w' || h.startsWith('w?') || h.startsWith('w&')) {
    const params = parseQuery(h.replace(/^w[?&]?/, ''));
    return {
      type: 'wifi',
      ssid: 's' in params ? params.s : null,
      password: 'p' in params ? params.p : null,
      security: 't' in params ? params.t : null,
    };
  }

  // Text: "t=BASE64URL"
  if (h.startsWith('t=')) {
    return { type: 'text', encoded: h.slice(2) };
  }

  // vCard compact: "v?n=...&p=...&e=...&o=...&u=..."
  if (h === 'v' || h.startsWith('v?') || h.startsWith('v&')) {
    const params = parseQuery(h.replace(/^v[?&]?/, ''));
    return {
      type: 'vcard-compact',
      n: 'n' in params ? params.n : null,
      p: 'p' in params ? params.p : null,
      e: 'e' in params ? params.e : null,
      o: 'o' in params ? params.o : null,
      u: 'u' in params ? params.u : null,
    };
  }

  // vCard legacy: "v=BASE64URL"
  if (h.startsWith('v=')) {
    return { type: 'vcard', encoded: h.slice(2) };
  }

  return { type: 'unsupported' };
}

/* ------------------------------------------------------------------ */
/* vCard parsing                                                      */
/* ------------------------------------------------------------------ */

// RFC 6350 line unfolding: a line break followed by space/tab continues the
// previous line.
function unfoldVCard(text) {
  return text.replace(/\r\n[ \t]/g, '').replace(/[\r\n][ \t]/g, '');
}

// Unescape vCard property values (\n \, \; \\) in a single pass.
function unescapeVCardValue(value) {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const c = value.charAt(i);
    if (c === '\\' && i + 1 < value.length) {
      const next = value.charAt(i + 1);
      if (next === 'n' || next === 'N') {
        out += '\n';
      } else {
        out += next; // covers \, \; \\ and any other escaped char
      }
      i++;
    } else {
      out += c;
    }
  }
  return out;
}

// Extract a human-friendly summary from vCard text. Tolerant of missing or
// malformed properties — it never throws.
function parseVCard(text) {
  const lines = unfoldVCard(text).split(/\r\n|\r|\n/);
  const result = { name: '', phones: [], emails: [], org: '' };
  let structuredName = '';

  for (const line of lines) {
    if (!line) {
      continue;
    }
    const colon = line.indexOf(':');
    if (colon === -1) {
      continue;
    }

    const prop = line.slice(0, colon).split(';')[0].trim().toUpperCase();
    const value = line.slice(colon + 1);

    switch (prop) {
      case 'FN':
        if (!result.name) {
          result.name = unescapeVCardValue(value).trim();
        }
        break;
      case 'N':
        if (!structuredName) {
          // Family;Given;Additional;Prefix;Suffix
          const parts = value.split(';').map(function (p) {
            return unescapeVCardValue(p).trim();
          });
          const family = parts[0] || '';
          const given = parts[1] || '';
          structuredName = [given, family].filter(Boolean).join(' ').trim();
        }
        break;
      case 'TEL': {
        const tel = unescapeVCardValue(value).trim();
        if (tel) {
          result.phones.push(tel);
        }
        break;
      }
      case 'EMAIL': {
        const email = unescapeVCardValue(value).trim();
        if (email) {
          result.emails.push(email);
        }
        break;
      }
      case 'ORG':
        if (!result.org) {
          result.org = value
            .split(';')
            .map(function (p) {
              return unescapeVCardValue(p).trim();
            })
            .filter(Boolean)
            .join(' / ');
        }
        break;
      default:
        break;
    }
  }

  if (!result.name && structuredName) {
    result.name = structuredName;
  }
  return result;
}

// Escape special characters in a vCard property value per RFC 6350.
function escapeVCardValue(value) {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

// Build a minimal vCard 3.0 string from compact query parameters.
// Only includes lines for fields that are non-empty.
function buildVCard(name, phone, email, org, url) {
  const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
  if (name) {
    lines.push('FN:' + escapeVCardValue(name));
    lines.push('N:' + escapeVCardValue(name) + ';;;;');
  }
  if (phone) { lines.push('TEL:' + escapeVCardValue(phone)); }
  if (email) { lines.push('EMAIL:' + escapeVCardValue(email)); }
  if (org)   { lines.push('ORG:' + escapeVCardValue(org)); }
  if (url)   { lines.push('URL:' + escapeVCardValue(url)); }
  lines.push('END:VCARD');
  return lines.join('\r\n') + '\r\n';
}

// Map a Wi-Fi security token to a display label.
function securityLabel(t) {
  if (!t) {
    return 'WPA/WPA2';
  }
  switch (t.toUpperCase()) {
    case 'OPEN':
    case 'NOPASS':
      return 'オープン';
    case 'WEP':
      return 'WEP';
    case 'WPA':
      return 'WPA';
    case 'WPA2':
      return 'WPA2';
    case 'WPA3':
      return 'WPA3';
    default:
      return t;
  }
}

function isOpenNetwork(security) {
  const up = (security || '').toUpperCase();
  return up === 'OPEN' || up === 'NOPASS';
}

/* ------------------------------------------------------------------ */
/* DOM helpers (browser only)                                         */
/* ------------------------------------------------------------------ */

// Small element factory. All text goes through textContent, never innerHTML,
// so tag-supplied content can never inject markup.
function el(tag, opts, children) {
  const node = document.createElement(tag);
  opts = opts || {};
  if (opts.class) {
    node.className = opts.class;
  }
  if (opts.text != null) {
    node.textContent = opts.text;
  }
  if (opts.attrs) {
    Object.keys(opts.attrs).forEach(function (k) {
      node.setAttribute(k, opts.attrs[k]);
    });
  }
  (children || []).forEach(function (c) {
    if (c) {
      node.appendChild(c);
    }
  });
  return node;
}

// Copy text to the clipboard, falling back to execCommand on non-secure
// contexts (e.g. file://). Returns a promise of success boolean.
async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {
    // fall through to the legacy fallback
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (e) {
    return false;
  }
}

function makeCopyButton(getText, label) {
  const original = label || 'コピー';
  const btn = el('button', {
    class: 'copy-btn',
    text: original,
    attrs: { type: 'button' },
  });
  let resetTimer = null;
  btn.addEventListener('click', async function () {
    const ok = await copyText(getText());
    btn.textContent = ok ? 'コピーしました' : 'コピーできません';
    btn.classList.toggle('is-copied', ok);
    btn.classList.toggle('is-failed', !ok);
    if (resetTimer) {
      clearTimeout(resetTimer);
    }
    resetTimer = setTimeout(function () {
      btn.textContent = original;
      btn.classList.remove('is-copied', 'is-failed');
      resetTimer = null;
    }, 1500);
  });
  return btn;
}

// One labelled field row, optionally with a copy button.
function field(label, value, opts) {
  opts = opts || {};
  const valueEl = el('div', {
    class: opts.muted ? 'field-value is-muted' : 'field-value',
    text: value,
  });
  const valueWrap = el('div', { class: 'field-value-wrap' }, [valueEl]);
  if (opts.copy) {
    valueWrap.appendChild(makeCopyButton(function () {
      return value;
    }, 'コピー'));
  }
  return el('div', { class: 'field' }, [
    el('div', { class: 'field-label', text: label }),
    valueWrap,
  ]);
}

function card(typeLabel, children) {
  return el('div', { class: 'card' }, [
    el('div', { class: 'card-type', text: typeLabel }),
  ].concat(children || []));
}

/* ------------------------------------------------------------------ */
/* Renderers                                                          */
/* ------------------------------------------------------------------ */

function renderWifi(data) {
  const open = isOpenNetwork(data.security);
  const children = [];

  children.push(
    data.ssid
      ? field('ネットワーク名 (SSID)', data.ssid, { copy: true })
      : field('ネットワーク名 (SSID)', '（情報なし）', { muted: true })
  );

  if (open) {
    children.push(field('パスワード', 'なし（オープンネットワーク）', { muted: true }));
  } else if (data.password) {
    children.push(field('パスワード', data.password, { copy: true }));
  } else {
    children.push(field('パスワード', '（情報なし）', { muted: true }));
  }

  children.push(field('セキュリティ', securityLabel(data.security), { muted: true }));

  children.push(
    el('p', {
      class: 'note',
      text: 'iPhoneではNFCからWi-Fiへ自動接続できません。SSIDとパスワードをコピーして、Wi-Fi設定から接続してください。',
    })
  );

  return card('Wi-Fi', children);
}

function renderText(decoded) {
  return card('テキスト', [
    el('div', { class: 'text-content', text: decoded }),
    makeCopyButton(function () {
      return decoded;
    }, 'テキストをコピー'),
  ]);
}

function renderVCard(rawVCard, parsed) {
  const children = [];

  if (parsed.name) {
    children.push(field('名前', parsed.name, { copy: true }));
  }
  parsed.phones.forEach(function (p) {
    children.push(field('電話番号', p, { copy: true }));
  });
  parsed.emails.forEach(function (e) {
    children.push(field('メール', e, { copy: true }));
  });
  if (parsed.org) {
    children.push(field('組織', parsed.org, { copy: true }));
  }

  const hasSummary =
    parsed.name || parsed.phones.length || parsed.emails.length || parsed.org;
  if (!hasSummary) {
    children.push(
      el('p', {
        class: 'note',
        text: '連絡先の概要を読み取れませんでしたが、ファイルとして追加できます。',
      })
    );
  }

  const blob = new Blob([rawVCard], { type: 'text/vcard;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  activeObjectUrls.push(url);
  children.push(
    el('a', {
      class: 'primary-btn',
      text: '連絡先に追加',
      attrs: { href: url, download: 'contact.vcf' },
    })
  );
  children.push(
    el('p', {
      class: 'note',
      text: 'iPhoneでは「連絡先に追加」をタップした後、表示される画面から手動で追加してください。端末やOSのバージョンによって動作が異なる場合があります。',
    })
  );

  return card('連絡先 (vCard)', children);
}

function renderCompactVCard(data) {
  const name  = (data.n || '').trim();
  const phone = (data.p || '').trim();
  const email = (data.e || '').trim();
  const org   = (data.o || '').trim();
  const url   = (data.u || '').trim();

  if (!name) {
    return renderMessage('連絡先の名前が見つかりません。', 'error');
  }

  const children = [];
  children.push(field('名前', name, { copy: true }));
  if (phone) { children.push(field('電話番号', phone, { copy: true })); }
  if (email) { children.push(field('メール',   email, { copy: true })); }
  if (org)   { children.push(field('組織',     org,   { copy: true })); }
  if (url)   { children.push(field('URL',      url,   { copy: true })); }

  if (!phone && !email && !org && !url) {
    children.push(
      el('p', {
        class: 'note',
        text: '電話番号・メール・組織などの連絡先情報は含まれていません。',
      })
    );
  }

  const vcfText = buildVCard(name, phone, email, org, url);
  const blob = new Blob([vcfText], { type: 'text/vcard;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  activeObjectUrls.push(blobUrl);
  children.push(
    el('a', {
      class: 'primary-btn',
      text: '連絡先に追加',
      attrs: { href: blobUrl, download: 'contact.vcf' },
    })
  );
  children.push(
    el('p', {
      class: 'note',
      text: 'iPhoneでは「連絡先に追加」をタップした後、表示される画面から手動で追加してください。端末やOSのバージョンによって動作が異なる場合があります。',
    })
  );

  return card('連絡先 (vCard)', children);
}

function renderMessage(text, kind) {
  return el('div', { class: 'card card-' + (kind || 'info') }, [
    el('p', { class: 'message', text: text }),
  ]);
}

/* ------------------------------------------------------------------ */
/* Main render                                                        */
/* ------------------------------------------------------------------ */

let activeObjectUrls = [];

function render() {
  // Release blob URLs from the previous render.
  activeObjectUrls.forEach(function (u) {
    try {
      URL.revokeObjectURL(u);
    } catch (e) {
      /* ignore */
    }
  });
  activeObjectUrls = [];

  const content = document.getElementById('content');
  if (!content) {
    return;
  }
  content.textContent = '';

  const parsed = parseHash(location.hash);
  let node;

  switch (parsed.type) {
    case 'empty':
      node = renderMessage(
        'NFC Setupで作成したタグを読み取ると、ここに内容が表示されます。',
        'info'
      );
      break;

    case 'wifi':
      node = renderWifi(parsed);
      break;

    case 'text':
      try {
        node = renderText(base64UrlDecode(parsed.encoded));
      } catch (e) {
        node = renderMessage(
          'テキストを読み取れませんでした。タグのデータが壊れている可能性があります。',
          'error'
        );
      }
      break;

    case 'vcard-compact':
      node = renderCompactVCard(parsed);
      break;

    case 'vcard':
      try {
        const raw = base64UrlDecode(parsed.encoded);
        node = renderVCard(raw, parseVCard(raw));
      } catch (e) {
        node = renderMessage(
          '連絡先を読み取れませんでした。タグのデータが壊れている可能性があります。',
          'error'
        );
      }
      break;

    case 'unsupported':
    default:
      node = renderMessage('このNFCタグの形式には対応していません。', 'error');
      break;
  }

  content.appendChild(node);
}

/* ------------------------------------------------------------------ */
/* Bootstrap (browser only)                                           */
/* ------------------------------------------------------------------ */

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', render);
  } else {
    render();
  }
  window.addEventListener('hashchange', render);
  // Release any outstanding blob URLs (e.g. the generated .vcf) when the page
  // goes away, rather than holding them for the whole session.
  window.addEventListener('pagehide', function () {
    activeObjectUrls.forEach(function (u) {
      try {
        URL.revokeObjectURL(u);
      } catch (e) {
        /* ignore */
      }
    });
    activeObjectUrls = [];
  });
}

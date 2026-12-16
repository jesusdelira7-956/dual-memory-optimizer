/**
 * content_injector.js
 * ===================
 * In-page floating assistant for web AI chatboxes (ChatGPT, Claude, Gemini)
 * and GitHub code pages. Injects one-click token optimizer badge and handles
 * framework-safe prompt injection & GitHub DOM scanning without `scripting` permission.
 */

(() => {
  if (window.__DualMemoryOptimizerInjected) return;
  window.__DualMemoryOptimizerInjected = true;

  console.log('[Dual-Memory Optimizer] Content assistant active.');

  let floatingBadge = null;
  let activeInputElement = null;
  let lastOriginalText = null;
  let currentHref = window.location.href;

  let settings = {
    floatingButtonEnabled: true,
    autoCondenseOnPaste: false,
    autoScrubSecretsOnPaste: true,
    defaultMode: 'smart',
  };

  // Priority-ordered selectors from most specific semantic hook to structural fallback
  const INPUT_SELECTORS = [
    '#prompt-textarea',
    '[data-testid*="chat-input"]',
    'div.ProseMirror[contenteditable="true"]',
    'div.ql-editor[contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"]',
    'textarea[placeholder*="Ask"]',
    'textarea[placeholder*="Message"]',
    'textarea.form-control',
  ];

  // Hydrate settings and listen for live popup/sidepanel changes
  try {
    chrome.storage.local.get(['settings'], (data) => {
      if (data && data.settings) {
        settings = { ...settings, ...data.settings };
      }
      updateBadgePosition();
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.settings && changes.settings.newValue) {
        settings = { ...settings, ...changes.settings.newValue };
        updateBadgePosition();
      }
    });
  } catch (_) {}

  function isVisibleElement(el) {
    if (!el || !el.isConnected) return false;
    if (el.offsetParent !== null) return true;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden';
  }

  function matchInputFromNode(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
    for (const sel of INPUT_SELECTORS) {
      try {
        if (node.matches && node.matches(sel) && isVisibleElement(node)) return node;
        if (node.closest) {
          const ancestor = node.closest(sel);
          if (ancestor && isVisibleElement(ancestor)) return ancestor;
        }
      } catch (_) {}
    }
    return null;
  }

  function getActiveInput() {
    return matchInputFromNode(document.activeElement);
  }

  function findBestChatInput() {
    if (activeInputElement && activeInputElement.isConnected && isVisibleElement(activeInputElement)) {
      return activeInputElement;
    }
    const focused = getActiveInput();
    if (focused) return focused;

    for (const sel of INPUT_SELECTORS) {
      try {
        const candidates = document.querySelectorAll(sel);
        for (const el of candidates) {
          if (isVisibleElement(el)) return el;
        }
      } catch (_) {}
    }
    return null;
  }

  function getInputText(el) {
    if (!el) return '';
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      return el.value || '';
    }
    return el.innerText || el.textContent || '';
  }

  /**
   * Sets input text using native descriptors (React) or Selection/Range + execCommand
   * (ProseMirror / TipTap / Quill) so frameworks enable their Submit button reliably.
   */
  function setInputText(el, newText) {
    if (!el) return;
    el.focus();

    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const proto =
        el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      if (descriptor && descriptor.set) {
        descriptor.set.call(el, newText);
      } else {
        el.value = newText;
      }
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertReplacementText',
          data: newText,
        })
      );
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }

    if (el.isContentEditable) {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);

      let inserted = false;
      try {
        inserted = document.execCommand('insertText', false, newText);
      } catch (_) {
        inserted = false;
      }
      if (!inserted) {
        el.textContent = newText;
      }
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertReplacementText',
        })
      );
    }
  }

  function hasSensitiveSecret(text) {
    if (!text || text.length < 12) return false;
    return (
      /\bAKIA[0-9A-Z]{16}\b/.test(text) ||
      /\bsk-(?:proj-|ant-[A-Za-z0-9_-]*-)?[A-Za-z0-9_-]{20,}\b/.test(text) ||
      /\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/.test(text) ||
      /\bAIza[0-9A-Za-z_-]{35}\b/.test(text) ||
      /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/.test(text) ||
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(text) ||
      /^[A-Z0-9_]*(?:API_KEY|SECRET|PASSWORD|PASSWD|TOKEN|PRIVATE_KEY)[A-Z0-9_]*\s*=\s*[^\s#]{6,}/m.test(text) ||
      /\b(?:ssh-(?:rsa|ed25519|dss)|ecdsa-sha2-nistp(?:256|384|521))\s+[A-Za-z0-9+/]{30,}/.test(text) ||
      /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps):\/\/[^:\s/@]*:[^@\s"'<>]+@/i.test(text) ||
      /\bhf_[A-Za-z0-9]{20,}\b/.test(text) ||
      /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{20,}\b/.test(text) ||
      /"private_key_id"\s*:\s*"[a-f0-9]{20,}"/i.test(text)
    );
  }

  function createFloatingBadge() {
    if (floatingBadge && floatingBadge.isConnected) return;

    floatingBadge = document.createElement('div');
    floatingBadge.id = 'dual-memory-optimizer-pill';

    const content = document.createElement('div');
    content.className = 'dmo-pill-content';

    const icon = document.createElement('span');
    icon.className = 'dmo-icon';
    icon.textContent = '⚡';

    const text = document.createElement('span');
    text.className = 'dmo-text';
    text.textContent = 'Condense';

    const badge = document.createElement('span');
    badge.className = 'dmo-badge';
    badge.textContent = settings.defaultMode === 'signatures' ? 'SIG' : 'SMART';

    content.append(icon, text, badge);
    floatingBadge.appendChild(content);

    floatingBadge.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handleCondenseClick();
    });

    (document.body || document.documentElement).appendChild(floatingBadge);
  }

  function updateBadgePosition() {
    if (!floatingBadge) return;

    if (settings.floatingButtonEnabled === false || !activeInputElement || !activeInputElement.isConnected) {
      floatingBadge.style.display = 'none';
      return;
    }

    const text = getInputText(activeInputElement);
    const secretFound = hasSensitiveSecret(text);
    if (!secretFound && text.length < 120) {
      floatingBadge.style.display = 'none';
      return;
    }

    const badgeSpan = floatingBadge.querySelector('.dmo-badge');
    const textSpan = floatingBadge.querySelector('.dmo-text');
    if (secretFound) {
      floatingBadge.classList.add('dmo-pill-secret');
      if (textSpan) textSpan.textContent = '🔒 Secret Detected';
      if (badgeSpan) {
        badgeSpan.classList.add('dmo-badge-secret');
        badgeSpan.textContent = 'REDACT';
      }
    } else {
      floatingBadge.classList.remove('dmo-pill-secret');
      if (textSpan) textSpan.textContent = 'Condense';
      if (badgeSpan) {
        badgeSpan.classList.remove('dmo-badge-secret');
        badgeSpan.textContent = settings.defaultMode === 'signatures' ? 'SIG' : 'SMART';
      }
    }

    const rect = activeInputElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      floatingBadge.style.display = 'none';
      return;
    }

    floatingBadge.style.display = 'flex';
    floatingBadge.style.top = `${Math.max(10, window.scrollY + rect.top - 42)}px`;
    floatingBadge.style.left = `${Math.max(10, window.scrollX + rect.right - 205)}px`;
  }

  function showToast(message, onUndo = null) {
    const existing = document.querySelectorAll('.dmo-toast-notification');
    existing.forEach((n) => n.remove());

    const toast = document.createElement('div');
    toast.className = 'dmo-toast-notification';

    const msgSpan = document.createElement('span');
    msgSpan.textContent = message;
    toast.appendChild(msgSpan);

    let timer = null;
    if (typeof onUndo === 'function') {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'dmo-toast-undo';
      undoBtn.textContent = 'Undo';
      undoBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (timer) clearTimeout(timer);
        onUndo();
        toast.remove();
      });
      toast.appendChild(undoBtn);
    }

    (document.body || document.documentElement).appendChild(toast);
    timer = setTimeout(() => {
      toast.classList.add('dmo-fade-out');
      setTimeout(() => toast.remove(), 400);
    }, typeof onUndo === 'function' ? 5000 : 2500);
  }

  function handleCondenseClick() {
    const target = findBestChatInput();
    if (!target) return;

    const rawText = getInputText(target);
    const secretDetected = hasSensitiveSecret(rawText);
    if (!rawText || (!secretDetected && rawText.length < 50)) return;

    const mode = secretDetected ? 'redact' : (settings.defaultMode || 'smart');
    lastOriginalText = rawText;

    chrome.runtime.sendMessage({ type: 'OPTIMIZE_TEXT', text: rawText, mode }, (response) => {
      if (chrome.runtime.lastError || !response || !response.success || !response.result) return;
      const res = response.result;
      if (res.secretsRedacted > 0 || res.savedTokens > 0) {
        const snapshotBeforeCondense = rawText;
        setInputText(target, res.optimizedText);
        updateBadgePosition();
        const msg =
          res.secretsRedacted > 0
            ? `🔒 Redacted ${res.secretsRedacted} secret(s) safely`
            : `✨ Saved ${res.savedTokens} tokens (${res.percentSaved}% reduction)`;
        showToast(msg, () => setInputText(target, snapshotBeforeCondense));
      } else {
        showToast('ℹ️ Text is already compact.');
      }
    });
  }

  function scanGitHubDOM() {
    const files = new Set();
    const rowSelectors = [
      'tr.react-directory-row',
      'td.content a',
      '[data-testid="file-name-id-wide"]',
      '.js-navigation-item .js-navigation-open',
    ];

    for (const sel of rowSelectors) {
      document.querySelectorAll(sel).forEach((row) => {
        const line = (row.innerText || row.textContent || '').trim().split('\n')[0].trim();
        if (line && !line.includes('..') && line !== 'History') {
          files.add(line);
        }
      });
    }

    const symbols = [];
    const codeLines = document.querySelectorAll('.blob-code-inner');
    if (codeLines.length > 0) {
      codeLines.forEach((lineEl) => {
        const txt = (lineEl.textContent || '').trim();
        if (/^(?:export\s+)?(?:async\s+)?(?:function|class|def|interface|type|func|fn|struct|impl)\b/.test(txt)) {
          symbols.push(txt.slice(0, 120));
        }
      });
    } else {
      const roArea = document.querySelector('textarea#read-only-cursor-text-area');
      if (roArea && roArea.value) {
        for (const line of roArea.value.split('\n')) {
          const txt = line.trim();
          if (/^(?:export\s+)?(?:async\s+)?(?:function|class|def|interface|type|func|fn|struct|impl)\b/.test(txt)) {
            symbols.push(txt.slice(0, 120));
          }
        }
      }
    }

    return {
      url: window.location.href,
      title: document.title,
      files: Array.from(files),
      symbols: symbols.slice(0, 80),
    };
  }

  // Handle Side Panel -> Content Script commands without needing `scripting` permission
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || !message.type) return;

      if (message.type === 'INJECT_PROMPT') {
        const target = findBestChatInput();
        if (!target) {
          sendResponse({ success: false, error: 'No visible AI chat box found. Click inside the prompt input first.' });
          return;
        }
        const previous = getInputText(target);
        setInputText(target, message.text || '');
        activeInputElement = target;
        updateBadgePosition();
        showToast('✨ Prompt injected!', previous ? () => setInputText(target, previous) : null);
        sendResponse({ success: true });
        return;
      }

      if (message.type === 'SCAN_GITHUB_PAGE') {
        if (!window.location.hostname.includes('github.com')) {
          sendResponse({ success: false, error: 'Active tab is not GitHub.' });
          return;
        }
        sendResponse({ success: true, data: scanGitHubDOM() });
        return;
      }
    });
  }

  // Intercept pastes: auto-scrub secrets (any length) and/or auto-condense large pastes (> 1500 chars)
  document.addEventListener('paste', (e) => {
    const target = matchInputFromNode(e.target);
    if (!target) return;

    const pasted = e.clipboardData?.getData('text/plain') || '';
    if (!pasted) return;

    const shouldScrub = settings.autoScrubSecretsOnPaste !== false && hasSensitiveSecret(pasted);
    const shouldCondense = Boolean(settings.autoCondenseOnPaste) && pasted.length > 1500;
    if (!shouldScrub && !shouldCondense) return;

    e.preventDefault();
    const existingText = getInputText(target);
    const combinedRaw = existingText ? `${existingText}\n${pasted}` : pasted;

    if (shouldScrub) {
      chrome.runtime.sendMessage({ type: 'OPTIMIZE_TEXT', text: pasted, mode: 'redact' }, (redactResp) => {
        const scrubbedText =
          !chrome.runtime.lastError && redactResp && redactResp.success && redactResp.result
            ? redactResp.result.optimizedText
            : pasted;
        const scrubbedCount = redactResp?.result?.secretsRedacted || 0;

        if (shouldCondense) {
          chrome.runtime.sendMessage({ type: 'OPTIMIZE_TEXT', text: scrubbedText, mode: 'smart' }, (condResp) => {
            const finalPart =
              !chrome.runtime.lastError && condResp && condResp.success && condResp.result && condResp.result.savedTokens > 0
                ? condResp.result.optimizedText
                : scrubbedText;
            const finalText = existingText ? `${existingText}\n${finalPart}` : finalPart;
            setInputText(target, finalText);
            const saved = condResp?.result?.savedTokens || 0;
            const msg = scrubbedCount > 0 && saved > 0
              ? `🔒 Scrubbed ${scrubbedCount} secret(s) & saved ${saved} tokens`
              : scrubbedCount > 0
                ? `🔒 Auto-scrubbed ${scrubbedCount} secret(s) on paste`
                : `✨ Auto-condensed paste: saved ${saved} tokens`;
            showToast(msg, () => setInputText(target, combinedRaw));
            updateBadgePosition();
          });
        } else {
          const finalText = existingText ? `${existingText}\n${scrubbedText}` : scrubbedText;
          setInputText(target, finalText);
          if (scrubbedCount > 0) {
            showToast(`🔒 Auto-scrubbed ${scrubbedCount} secret(s) on paste`, () => setInputText(target, combinedRaw));
          }
          updateBadgePosition();
        }
      });
      return;
    }

    chrome.runtime.sendMessage({ type: 'OPTIMIZE_TEXT', text: pasted, mode: 'smart' }, (response) => {
      if (!chrome.runtime.lastError && response && response.success && response.result && response.result.savedTokens > 0) {
        const condensed = existingText
          ? `${existingText}\n${response.result.optimizedText}`
          : response.result.optimizedText;
        setInputText(target, condensed);
        showToast(
          `✨ Auto-condensed paste: saved ${response.result.savedTokens} tokens (${response.result.percentSaved}%)`,
          () => setInputText(target, combinedRaw)
        );
      } else {
        setInputText(target, combinedRaw);
      }
      updateBadgePosition();
    });
  });

  // Focus, input, scroll & resize listeners
  document.addEventListener('focusin', (e) => {
    const input = matchInputFromNode(e.target) || getActiveInput();
    if (input) {
      activeInputElement = input;
      createFloatingBadge();
      updateBadgePosition();
    }
  });

  document.addEventListener('input', () => {
    updateBadgePosition();
  });

  window.addEventListener('resize', () => {
    updateBadgePosition();
  });

  window.addEventListener(
    'scroll',
    () => {
      updateBadgePosition();
    },
    { passive: true }
  );

  // SPA navigation watcher (ChatGPT / Claude / Gemini / GitHub Turbo)
  let navDebounce = null;
  function checkRouteChange() {
    if (window.location.href !== currentHref) {
      currentHref = window.location.href;
      activeInputElement = findBestChatInput();
      updateBadgePosition();
    }
  }

  window.addEventListener('popstate', checkRouteChange);

  const navObserver = new MutationObserver(() => {
    if (navDebounce) return;
    navDebounce = setTimeout(() => {
      navDebounce = null;
      checkRouteChange();
    }, 250);
  });

  // Inline '//' Micro-Context Shortcut Menu (v2.2.0)
  let slashMenuEl = null;

  function closeSlashMenu() {
    if (slashMenuEl && slashMenuEl.parentNode) {
      slashMenuEl.parentNode.removeChild(slashMenuEl);
    }
    slashMenuEl = null;
  }

  function showSlashMenu(targetEl) {
    closeSlashMenu();
    chrome.storage.local.get(['persistentDirectives', 'projectDirectives', 'savedDirectives'], (data) => {
      const items = [];
      const today = new Date().toISOString().slice(0, 10);
      if (Array.isArray(data.persistentDirectives)) {
        data.persistentDirectives
          .filter((d) => d && d.enabled !== false && d.content && String(d.content).trim())
          .slice(0, 6)
          .forEach((d, idx) => {
            const rendered = String(d.content).trim().replace(/\{\{date\}\}/g, today);
            items.push({ label: d.title || `Directive #${idx + 1}`, text: rendered });
          });
      }
      if (items.length === 0 && data.projectDirectives && String(data.projectDirectives).trim()) {
        items.push({ label: 'Active Project Directives', text: String(data.projectDirectives).trim() });
      }
      if (items.length === 0 && Array.isArray(data.savedDirectives)) {
        data.savedDirectives.slice(0, 5).forEach((d, idx) => {
          const content = typeof d === 'string' ? d : (d && d.content ? d.content : '');
          const title = (d && d.title) ? d.title : `Directive #${idx + 1}`;
          if (content.trim()) items.push({ label: title, text: content.trim() });
        });
      }
      if (items.length === 0) {
        items.push({ label: 'Default: Concise & Verified', text: 'Be concise, verify edge cases, and avoid placeholders.' });
      }

      const rect = targetEl.getBoundingClientRect();
      const menu = document.createElement('div');
      menu.setAttribute('role', 'listbox');
      menu.style.cssText = `position:fixed;z-index:2147483647;left:${Math.max(12, rect.left)}px;bottom:${Math.max(12, window.innerHeight - rect.top + 8)}px;min-width:260px;max-width:380px;background:#0d1117;color:#f0f6fc;border:1px solid #30363d;border-radius:10px;padding:6px;box-shadow:0 12px 32px rgba(0,0,0,0.45);font-family:system-ui,-apple-system,sans-serif;font-size:13px;`;

      const header = document.createElement('div');
      header.textContent = 'Dual-Memory // Shortcuts';
      header.style.cssText = 'padding:4px 8px 6px;font-size:11px;font-weight:600;color:#58a6ff;border-bottom:1px solid #21262d;margin-bottom:4px;';
      menu.appendChild(header);

      items.forEach((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = item.label;
        btn.style.cssText = 'display:block;width:100%;text-align:left;background:transparent;color:#c9d1d9;border:none;border-radius:6px;padding:7px 10px;cursor:pointer;font-size:13px;';
        btn.addEventListener('mouseenter', () => { btn.style.background = '#1f6feb'; btn.style.color = '#ffffff'; });
        btn.addEventListener('mouseleave', () => { btn.style.background = 'transparent'; btn.style.color = '#c9d1d9'; });
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const current = getInputText(targetEl) || '';
          const updated = current.replace(/\/\/\s*$/, '') + item.text + '\n';
          setInputText(targetEl, updated);
          closeSlashMenu();
        });
        menu.appendChild(btn);
      });

      document.body.appendChild(menu);
      slashMenuEl = menu;
    });
  }

  document.addEventListener('input', (e) => {
    const target = e.target;
    if (!target || (target.tagName !== 'TEXTAREA' && !target.isContentEditable)) return;
    const val = getInputText(target) || '';
    if (/\/\/$/.test(val)) {
      showSlashMenu(target);
    } else if (slashMenuEl) {
      closeSlashMenu();
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && slashMenuEl) closeSlashMenu();
  }, true);

  if (document.body) {
    navObserver.observe(document.body, { childList: true, subtree: true });
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      if (document.body) navObserver.observe(document.body, { childList: true, subtree: true });
    });
  }
})();

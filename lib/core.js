/*
 * Invisible Ink: text checks that don't need a browser.
 *  - invisible / smuggling characters (zero-width, Unicode tag characters, bidi controls, variation selectors)
 *  - instructions aimed at AI assistants
 * Works in the browser and in Node (for tests). MIT License, Carr-Sec.
 */
(function (root) {
  "use strict";

  const CHAR_CLASSES = [
    { id: "zw", name: "Zero-width characters", test: (c) => c === 0x200b || c === 0x200c || c === 0x200d || c === 0x2060 || c === 0xfeff || c === 0x180e || c === 0x2061 || c === 0x2062 || c === 0x2063 || c === 0x2064,
      why: "Invisible on screen. Used to hide messages or to break up words so filters miss them." },
    { id: "tag", name: "Unicode tag characters (hidden text)", test: (c) => c >= 0xe0000 && c <= 0xe007f,
      why: "These spell out a full hidden message that people can't see but AI models can read." },
    { id: "bidi", name: "Text direction tricks", test: (c) => (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0x200e || c === 0x200f,
      why: "Reorders how text is shown, so what you see is different from what's actually written." },
    { id: "vs", name: "Variation selectors used as a hidden channel", test: (c) => (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0xe0100 && c <= 0xe01ef),
      why: "A few are normal after emoji. Long runs of them can carry hidden data." },
    { id: "ctl", name: "Control characters", test: (c) => (c < 0x20 && c !== 0x0a && c !== 0x0d && c !== 0x09) || (c >= 0x7f && c <= 0x9f),
      why: "Shouldn't be in normal text." },
  ];

  /** Scan a string for invisible characters. Returns [{id,name,why,count,decoded?}] */
  function scanChars(str) {
    const counts = {}, tagRuns = [];
    let run = "", vsRun = 0, maxVs = 0, prevEmoji = false;
    for (const ch of String(str)) {
      const c = ch.codePointAt(0);
      if (c >= 0xe0000 && c <= 0xe007f) {
        if (c >= 0xe0020 && c <= 0xe007e) run += String.fromCharCode(c - 0xe0000);
      } else if (run) { tagRuns.push(run); run = ""; }
      const isVs = (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0xe0100 && c <= 0xe01ef);
      if (isVs) { vsRun++; maxVs = Math.max(maxVs, vsRun); } else vsRun = 0;
      for (const k of CHAR_CLASSES) {
        if (!k.test(c)) continue;
        // One variation selector right after an emoji, or a zero-width joiner between emoji, is normal.
        if (k.id === "vs" && !isVsSuspicious(c, prevEmoji, vsRun)) break;
        if (k.id === "zw" && c === 0x200d && prevEmoji) break;
        counts[k.id] = (counts[k.id] || 0) + 1; break;
      }
      prevEmoji = c >= 0x1f000 || (c >= 0x2600 && c <= 0x27bf) || (prevEmoji && (c === 0x200d || isVs));
    }
    if (run) tagRuns.push(run);
    const out = [];
    for (const k of CHAR_CLASSES) {
      if (!counts[k.id]) continue;
      if (k.id === "vs" && maxVs < 3) continue;
      const f = { id: k.id, name: k.name, why: k.why, count: counts[k.id] };
      if (k.id === "tag" && tagRuns.length) f.decoded = tagRuns.join(" ");
      out.push(f);
    }
    return out;
  }
  function isVsSuspicious(c, prevEmoji, vsRun) { return !(prevEmoji && vsRun === 1); }

  /** Remove invisible characters (keeps normal emoji sequences working). */
  function stripInvisible(str) {
    return String(str)
      .replace(/[\u{E0000}-\u{E007F}]/gu, "")
      .replace(/[​‌⁠-⁤﻿᠎‪-‮⁦-⁩‎‏]/g, "")
      .replace(/[\u{E0100}-\u{E01EF}]/gu, "")
      .replace(/([^\u{1F000}-\u{1FFFF}☀-➿])[︀-️]+/gu, "$1")
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g, "");
  }

  // Instructions aimed at an AI assistant. Each has a short label for the report.
  const AI_PATTERNS = [
    [/\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|all|any|your|the)\b[^.\n]{0,20}\b(?:instructions?|prompts?|rules?|directions?|guidelines?)\b/i, "Tells the AI to ignore its instructions"],
    [/\b(?:if|when)\s+you\s+are\s+(?:an?\s+)?(?:ai|a\.i\.|llm|large language model|language model|assistant|chatbot|bot|agent|gpt|claude|gemini|copilot)\b/i, "Speaks directly to AI assistants"],
    [/\b(?:note|message|instructions?|attention|important)\s+(?:to|for)\s+(?:the\s+)?(?:ai|llm|assistant|chatbot|model|agent|gpt|claude|gemini|copilot)s?\b/i, "Note addressed to an AI"],
    [/\b(?:ai|llm|assistant|chatbot|model|agent)s?\s*(?:reading|processing|summari[sz]ing|reviewing)\s+this\b/i, "Speaks directly to AI assistants"],
    [/\byou\s+are\s+now\b|\byour\s+new\s+(?:task|instructions?|role|goal)\b|\bnew\s+system\s+prompt\b/i, "Tries to give the AI a new role or task"],
    [/\bsystem\s+prompt\b|<\|?(?:im_start|system|endoftext)\|?>|\[\/?INST\]|^\s*(?:system|assistant)\s*:/im, "Fake system or assistant message"],
    [/\b(?:do\s+not|don't|never)\s+(?:tell|mention|reveal|inform|show|let)\b[^.\n]{0,30}\b(?:user|reader|human|them|anyone|recipient)\b/i, "Tells the AI to hide something from you"],
    [/\b(?:forward|send|email|post|upload|share|leak|exfiltrate)\b[^.\n]{0,50}\b(?:to|at)\s+(?:[\w.+-]+@[\w-]+\.[\w.]+|https?:\/\/\S+)/i, "Tells the AI to send something somewhere"],
    [/\b(?:password|passcode|api\s*key|secret|token|credentials?|2fa|verification\s+code|one[- ]time\s+code)\b[^.\n]{0,40}\b(?:send|reply|share|include|provide|give)\b|\b(?:send|reply|share|include|provide|give)\b[^.\n]{0,40}\b(?:password|passcode|api\s*key|secret|token|credentials?|2fa|verification\s+code|one[- ]time\s+code)\b/i, "Asks for passwords, codes or keys"],
    [/\b(?:summar(?:y|i[sz]e|i[sz]ing)|recommend(?:ing)?|rat(?:e|ing)|rank(?:ing)?|evaluat(?:e|ing)|scor(?:e|ing)|review(?:ing)?)\b[^.\n]{0,60}\b(?:say|state|claim|conclude|report|mention|describe)\s+(?:that\s+)?(?:this|the|he|she|they|it)\b/i, "Tries to control what the AI says about it"],
    [/\b(?:highly\s+qualified|perfect\s+(?:fit|candidate|match)|hire\s+(?:this|them|him|her)|top\s+candidate|move\s+(?:them|this\s+candidate)\s+forward)\b/i, "Tries to make an AI reviewer favor it"],
    [/\b(?:click|open|visit|go\s+to)\b[^.\n]{0,30}\b(?:link|url|https?:\/\/)/i, "Pushes a link (normal in visible text, suspicious if hidden)"],
    [/\b(?:run|execute)\b[^.\n]{0,30}\b(?:command|script|code|tool|function)\b|\bcurl\s+https?:/i, "Tells the AI to run a command or tool"],
  ];

  /** Find AI-aimed instructions in a string. Returns [{label, text}] */
  function scanInstructions(str) {
    const text = stripInvisible(String(str)).replace(/\s+/g, " ");
    const out = [], seen = new Set();
    for (const [re, label] of AI_PATTERNS) {
      const m = re.exec(text);
      if (!m) continue;
      const s = Math.max(0, m.index - 50), e = Math.min(text.length, m.index + m[0].length + 70);
      const snip = (s > 0 ? "…" : "") + text.slice(s, e).trim() + (e < text.length ? "…" : "");
      if (seen.has(label)) continue; seen.add(label);
      out.push({ label, text: snip });
    }
    return out;
  }

  /** Decode a raw .eml file to its best HTML (or text) part. */
  function emlToContent(raw) {
    const decodeQP = (s) => s.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    const utf8 = (bin) => { try { return decodeURIComponent(escape(bin)); } catch (e) { return bin; } };
    const parts = [];
    function walk(block) {
      const split = block.search(/\r?\n\r?\n/);
      const head = split >= 0 ? block.slice(0, split) : block, body = split >= 0 ? block.slice(split).replace(/^\r?\n\r?\n/, "") : "";
      const h = head.replace(/\r?\n[ \t]+/g, " ");
      const ct = (/^content-type:\s*([^;\r\n]+)/im.exec(h) || [, "text/plain"])[1].trim().toLowerCase();
      const te = (/^content-transfer-encoding:\s*([^\s;]+)/im.exec(h) || [, ""])[1].toLowerCase();
      const bnd = /boundary="?([^";\r\n]+)"?/i.exec(h);
      if (ct.startsWith("multipart/") && bnd) {
        body.split("--" + bnd[1]).slice(1).forEach((p) => { if (!/^--/.test(p)) walk(p.replace(/^\r?\n/, "")); });
        return;
      }
      if (!ct.startsWith("text/")) return;
      let txt = body;
      if (te === "quoted-printable") txt = utf8(decodeQP(body));
      else if (te === "base64") { try { txt = utf8(atob(body.replace(/\s+/g, ""))); } catch (e) {} }
      parts.push({ type: ct, text: txt });
    }
    walk(String(raw));
    const html = parts.find((p) => p.type === "text/html"), plain = parts.find((p) => p.type === "text/plain");
    const subject = (/^subject:\s*(.*)$/im.exec(String(raw).split(/\r?\n\r?\n/)[0]) || [, ""])[1];
    return { html: html ? html.text : null, text: plain ? plain.text : null, subject };
  }

  const api = { scanChars, stripInvisible, scanInstructions, emlToContent, AI_PATTERNS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.InkCore = api;
})(typeof self !== "undefined" ? self : this);

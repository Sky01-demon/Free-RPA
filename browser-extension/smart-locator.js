"use strict";
(() => {
  // electron/smart-locator.ts
  function __rpaSmartLocators(el) {
    const doc = el.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!el || el.nodeType !== 1 || !doc) return null;
    function xpLit(v) {
      const s = String(v);
      if (s.indexOf("'") === -1) return "'" + s + "'";
      if (s.indexOf('"') === -1) return '"' + s + '"';
      return "concat('" + s.split("'").join(`', "'", '`) + "')";
    }
    function cssEsc(s) {
      return String(s).replace(/([^a-zA-Z0-9_-])/g, "\\$1");
    }
    function countCss(sel) {
      try {
        return doc.querySelectorAll(sel).length;
      } catch (e) {
        return -1;
      }
    }
    function countXp(sel) {
      try {
        return doc.evaluate("count(" + sel + ")", doc, null, XPathResult.NUMBER_TYPE, null).numberValue;
      } catch (e) {
        return -1;
      }
    }
    const out = [];
    function push(list, label, selector, type, confidence) {
      if (!selector) return;
      selector = String(selector).trim();
      if (!selector) return;
      for (let i = 0; i < list.length; i++) {
        if (list[i].selector === selector && list[i].type === type) return;
      }
      list.push({
        label,
        selector,
        type,
        confidence,
        matchCount: type === "xpath" ? countXp(selector) : countCss(selector)
      });
    }
    const tag = el.tagName ? el.tagName.toLowerCase() : "";
    if (!tag) return null;
    const id = el.id || "";
    const stableCls = [];
    if (el.classList) {
      for (let ci = 0; ci < el.classList.length && stableCls.length < 3; ci++) {
        const c = el.classList[ci];
        if (!/^[a-f0-9]{6,}$/i.test(c) && !/\d{5,}/.test(c) && c.length <= 40) stableCls.push(c);
      }
    }
    let similarGroup = 0;
    if (el.parentElement) {
      const sibs = el.parentElement.children;
      let sameTag = 0;
      for (let si = 0; si < sibs.length; si++) {
        if (sibs[si].tagName === el.tagName) sameTag++;
      }
      if (sameTag > 1) similarGroup = sameTag;
    }
    function buildGroup() {
      if (!similarGroup || similarGroup < 2 || !el.parentElement) return null;
      const parent2 = el.parentElement;
      const tagName = el.tagName.toLowerCase();
      const parentId = parent2.id && /^[A-Za-z][\w-:.]*$/.test(parent2.id) ? parent2.id : "";
      const parentCls = [];
      if (parent2.classList) {
        for (let ci = 0; ci < parent2.classList.length && parentCls.length < 2; ci++) {
          const c = parent2.classList[ci];
          if (!/^[a-f0-9]{6,}$/i.test(c) && !/\d{5,}/.test(c) && c.length <= 40) parentCls.push(c);
        }
      }
      const attempts = [];
      if (parentId) {
        attempts.push({ label: "\u76F8\u4F3C\u5143\u7D20\u7EC4\uFF08\u7236 ID\uFF09", selector: "#" + cssEsc(parentId) + " > " + tagName, type: "css", confidence: 90 });
      }
      if (parentCls.length) {
        attempts.push({ label: "\u76F8\u4F3C\u5143\u7D20\u7EC4\uFF08\u7236\u7C7B\uFF09", selector: parent2.tagName.toLowerCase() + "." + parentCls.map(cssEsc).join(".") + " > " + tagName, type: "css", confidence: 80 });
      }
      if (parentId) {
        attempts.push({ label: "\u76F8\u4F3C\u5143\u7D20\u7EC4\uFF08\u7236 ID \xB7 XPath\uFF09", selector: "//*[@id=" + xpLit(parentId) + "]/" + tagName, type: "xpath", confidence: 85 });
      } else if (parentCls.length) {
        attempts.push({ label: "\u76F8\u4F3C\u5143\u7D20\u7EC4\uFF08\u7236\u7C7B \xB7 XPath\uFF09", selector: "//*[contains(@class, " + xpLit(parentCls[0]) + ")]/" + tagName, type: "xpath", confidence: 75 });
      }
      for (let ai = 0; ai < attempts.length; ai++) {
        const a = attempts[ai];
        const count = a.type === "xpath" ? countXp(a.selector) : countCss(a.selector);
        if (count < 2) continue;
        let contains = false;
        try {
          const list = [];
          if (a.type === "xpath") {
            const r = doc.evaluate(a.selector, doc, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
            for (let i = 0; i < r.snapshotLength; i++) list.push(r.snapshotItem(i));
          } else {
            const nodes = doc.querySelectorAll(a.selector);
            for (let i = 0; i < nodes.length; i++) list.push(nodes[i]);
          }
          contains = list.indexOf(el) !== -1;
        } catch (e) {
          contains = false;
        }
        if (!contains) continue;
        return { label: a.label, selector: a.selector, type: a.type, confidence: a.confidence, matchCount: count };
      }
      return null;
    }
    const group = buildGroup();
    if (id && /^[A-Za-z][\w-:.]*$/.test(id)) push(out, "ID", "#" + cssEsc(id), "css", 95);
    const nm = el.getAttribute("name");
    if (nm) push(out, "Name", tag + '[name="' + nm.replace(/"/g, '\\"') + '"]', "css", 90);
    const cssAttrs = ["data-testid", "data-test", "data-qa", "aria-label", "placeholder", "title"];
    for (let ai = 0; ai < cssAttrs.length; ai++) {
      const av = el.getAttribute(cssAttrs[ai]);
      if (av) {
        push(
          out,
          cssAttrs[ai],
          tag + "[" + cssAttrs[ai] + '="' + av.replace(/"/g, '\\"') + '"]',
          "css",
          cssAttrs[ai] === "data-testid" ? 95 : 85
        );
      }
    }
    if (stableCls.length) push(out, "Class", tag + "." + stableCls.map(cssEsc).join("."), "css", 80);
    (function() {
      const parts = [];
      let cur = el, depth = 0;
      while (cur && cur.nodeType === 1 && depth < 6) {
        let part = cur.tagName.toLowerCase();
        if (cur.id && /^[A-Za-z][\w-:.]*$/.test(cur.id)) {
          parts.unshift("#" + cssEsc(cur.id));
          break;
        }
        const par = cur.parentElement;
        if (par) {
          let tot = 0, idx = 1;
          for (let q = 0; q < par.children.length; q++) {
            if (par.children[q].tagName === cur.tagName) {
              if (par.children[q] === cur) idx = tot + 1;
              tot++;
            }
          }
          if (tot > 1) part += ":nth-of-type(" + idx + ")";
        }
        parts.unshift(part);
        cur = cur.parentElement;
        depth++;
      }
      if (parts.length) push(out, "CSS \u8DEF\u5F84", parts.join(" > "), "css", 50);
    })();
    if (id) {
      const raw = String(id).trim();
      let dyn = null;
      if (/^(?:id-|_)?\d+$/.test(raw)) {
        dyn = null;
      } else {
        const m1 = raw.match(/^(.*?)[-_:](\d{2,})$/);
        if (m1 && m1[1] && m1[1].length >= 3 && /[a-z]/i.test(m1[1])) dyn = m1[1];
        else {
          const m2 = raw.match(/^(.*?)(\d{4,})$/);
          if (m2 && m2[1] && m2[1].length >= 3 && /[a-z]/i.test(m2[1])) dyn = m2[1];
          else if (/\d{4,}/.test(raw)) {
            const pre = raw.split(/\d{4,}/)[0];
            dyn = pre && pre.length >= 3 && /[a-z]/i.test(pre) ? pre : null;
          }
        }
      }
      if (dyn) {
        push(out, "ID \u524D\u7F00 [starts-with\xB7\u52A8\u6001]", "//" + tag + "[starts-with(@id, " + xpLit(dyn) + ")]", "xpath", 92);
        push(out, "ID \u5305\u542B [contains\xB7\u52A8\u6001]", "//" + tag + "[contains(@id, " + xpLit(dyn) + ")]", "xpath", 90);
        push(out, "ID [\u53EF\u80FD\u52A8\u6001]", "//" + tag + "[@id=" + xpLit(raw) + "]", "xpath", 75);
      } else {
        push(out, "ID [\u552F\u4E00]", "//" + tag + "[@id=" + xpLit(raw) + "]", "xpath", 95);
      }
    }
    const xpAttrs = [
      ["data-testid", 95],
      ["name", 90],
      ["aria-label", 85],
      ["placeholder", 85],
      ["alt", 90],
      ["href", 85],
      ["title", 80],
      ["src", 80],
      ["role", 75],
      ["type", 70],
      ["value", 70]
    ];
    for (let xi = 0; xi < xpAttrs.length; xi++) {
      const an = xpAttrs[xi][0], ac = xpAttrs[xi][1];
      const av = el.getAttribute(an);
      if (av && av.length <= 120) {
        push(out, an + " [\u5C5E\u6027]", "//" + tag + "[@" + an + "=" + xpLit(av) + "]", "xpath", ac);
      }
    }
    let directText = "";
    if (el.childNodes) {
      const dt = [];
      for (let di = 0; di < el.childNodes.length; di++) {
        if (el.childNodes[di].nodeType === 3) {
          const t = (el.childNodes[di].textContent || "").trim();
          if (t) dt.push(t);
        }
      }
      directText = dt.join(" ").trim();
    }
    const fullText = (el.textContent || "").trim().replace(/\s+/g, " ");
    if (directText && directText.length <= 50) {
      push(out, "\u6587\u672C [\u7CBE\u786E]", "//" + tag + "[text()=" + xpLit(directText) + "]", "xpath", 85);
      push(out, "\u6587\u672C [normalize-space]", "//" + tag + "[normalize-space(text())=" + xpLit(directText) + "]", "xpath", 80);
      if (directText.length > 10) {
        push(out, "\u6587\u672C [contains]", "//" + tag + "[contains(text(), " + xpLit(directText.substring(0, 20)) + ")]", "xpath", 70);
      }
      if (directText.length > 5) {
        push(out, "\u6587\u672C [starts-with]", "//" + tag + "[starts-with(text(), " + xpLit(directText.substring(0, 15)) + ")]", "xpath", 75);
      }
    } else if (!directText && fullText && fullText.length <= 50) {
      push(out, "\u5168\u6587 [normalize-space]", "//" + tag + "[normalize-space()=" + xpLit(fullText) + "]", "xpath", 65);
    }
    let parent = el.parentElement;
    while (parent && parent !== doc.body) {
      if (parent.id) {
        push(out, "\u7236 ID \u4E0A\u4E0B\u6587", "//*[@id=" + xpLit(parent.id) + "]//" + tag, "xpath", 85);
        push(out, "\u7236 ID \u76F4\u63A5\u5B50\u7EA7", "//*[@id=" + xpLit(parent.id) + "]/" + tag, "xpath", 80);
        break;
      }
      const tid = parent.getAttribute ? parent.getAttribute("data-testid") : null;
      if (tid) {
        push(out, "\u7236 testid \u4E0A\u4E0B\u6587", "//*[@data-testid=" + xpLit(tid) + "]//" + tag, "xpath", 90);
        break;
      }
      parent = parent.parentElement;
    }
    const landmarks = ["nav", "main", "aside", "header", "footer", "form", "section", "article"];
    parent = el.parentElement;
    while (parent && parent !== doc.body) {
      const pt = parent.tagName ? parent.tagName.toLowerCase() : "";
      if (landmarks.indexOf(pt) !== -1) {
        push(out, "\u8BED\u4E49\u5730\u6807\u4E0A\u4E0B\u6587", "//" + pt + "//" + tag, "xpath", 80);
        if (parent.classList && parent.classList.length) {
          for (let li = 0; li < parent.classList.length; li++) {
            const lc = parent.classList[li];
            if (!/^[a-f0-9]{6,}$/i.test(lc) && !/\d{5,}/.test(lc)) {
              push(out, "\u5730\u6807+\u7C7B\u4E0A\u4E0B\u6587", "//" + pt + "[contains(@class, " + xpLit(lc) + ")]//" + tag, "xpath", 85);
              break;
            }
          }
        }
        break;
      }
      parent = parent.parentElement;
    }
    parent = el.parentElement;
    if (parent && parent.classList && parent.classList.length) {
      for (let pi = 0; pi < parent.classList.length; pi++) {
        const pc = parent.classList[pi];
        if (!/^[a-f0-9]{6,}$/i.test(pc) && !/\d{5,}/.test(pc)) {
          push(out, "\u7236\u7C7B\u4E0A\u4E0B\u6587", "//*[contains(@class, " + xpLit(pc) + ")]//" + tag, "xpath", 75);
          break;
        }
      }
    }
    let best = null;
    for (let bi = 0; bi < out.length; bi++) {
      if (out[bi].matchCount === 1 && (!best || out[bi].confidence > best.confidence)) best = out[bi];
    }
    if (!best) {
      for (let bj = 0; bj < out.length; bj++) {
        if (out[bj].matchCount > 1 && (!best || out[bj].confidence > best.confidence)) best = out[bj];
      }
    }
    if (!best && out.length) best = out[0];
    out.sort(function(a, b) {
      const ua = a.matchCount === 1 ? 1 : 0, ub = b.matchCount === 1 ? 1 : 0;
      if (ua !== ub) return ub - ua;
      const ca = a.matchCount > 0 ? a.matchCount : 9999;
      const cb = b.matchCount > 0 ? b.matchCount : 9999;
      if (ca !== cb) return ca - cb;
      return b.confidence - a.confidence;
    });
    const attrsObj = {};
    if (el.attributes) {
      for (let k = 0; k < el.attributes.length; k++) {
        attrsObj[el.attributes[k].name] = el.attributes[k].value;
      }
    }
    return {
      candidates: out,
      best: best ? { selector: best.selector, type: best.type, matchCount: best.matchCount, label: best.label } : null,
      /** 相似元素组定位器（拾取列表项时给得出，否则 null） */
      group,
      similarGroup,
      tag,
      id,
      name: el.getAttribute("name") || "",
      classes: stableCls,
      text: fullText.substring(0, 80),
      attrs: attrsObj,
      pageUrl: doc.defaultView && doc.defaultView.location ? doc.defaultView.location.href : ""
    };
  }
  if (typeof window !== "undefined") {
    window.__rpaSmartLocators = __rpaSmartLocators;
  }
  if (typeof module !== "undefined" && module.exports !== void 0) {
    module.exports = __rpaSmartLocators;
  }
})();

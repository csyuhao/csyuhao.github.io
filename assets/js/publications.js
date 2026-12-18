(function () {
  "use strict";

  function parseBibtex(source) {
    var cursor = 0;
    var entries = [];
    var macros = {};

    function skipSpace() {
      while (cursor < source.length) {
        if (/\s/.test(source[cursor])) cursor++;
        else if (source[cursor] === "%") {
          while (cursor < source.length && source[cursor] !== "\n") cursor++;
        } else break;
      }
    }

    function identifier() {
      var start = cursor;
      while (cursor < source.length && /[\w:-]/.test(source[cursor])) cursor++;
      return source.slice(start, cursor);
    }

    function braced() {
      var start = ++cursor;
      var depth = 1;
      while (cursor < source.length && depth) {
        if (source[cursor] === "\\") cursor += 2;
        else if (source[cursor] === "{") { depth++; cursor++; }
        else if (source[cursor] === "}") { depth--; cursor++; }
        else cursor++;
      }
      if (depth) throw new Error("Unclosed BibTeX value near character " + start);
      return source.slice(start, cursor - 1);
    }

    function quoted() {
      var start = ++cursor;
      while (cursor < source.length) {
        if (source[cursor] === "\\") cursor += 2;
        else if (source[cursor++] === '"') return source.slice(start, cursor - 1);
      }
      throw new Error("Unclosed quoted BibTeX value near character " + start);
    }

    function value(end) {
      var parts = [];
      do {
        skipSpace();
        var part;
        if (source[cursor] === "{") part = braced();
        else if (source[cursor] === '"') part = quoted();
        else {
          var start = cursor;
          while (cursor < source.length && ![",", "#", end].includes(source[cursor])) cursor++;
          part = source.slice(start, cursor).trim();
          part = macros[part.toLowerCase()] || part;
        }
        parts.push(part);
        skipSpace();
        if (source[cursor] !== "#") break;
        cursor++;
      } while (true);
      return parts.join("");
    }

    function skipBlock(open, end) {
      var depth = 1;
      while (cursor < source.length && depth) {
        if (source[cursor] === "\\") cursor += 2;
        else if (source[cursor] === open) { depth++; cursor++; }
        else if (source[cursor] === end) { depth--; cursor++; }
        else cursor++;
      }
      if (depth) throw new Error("Unclosed BibTeX block");
    }

    while (cursor < source.length) {
      skipSpace();
      if (source[cursor] !== "@") { cursor++; continue; }
      cursor++;
      skipSpace();
      var type = identifier().toLowerCase();
      skipSpace();
      var open = source[cursor++];
      var end = open === "{" ? "}" : open === "(" ? ")" : null;
      if (!type || !end) throw new Error("Invalid BibTeX entry near character " + cursor);
      if (type === "comment" || type === "preamble") { skipBlock(open, end); continue; }

      skipSpace();
      var key = "";
      if (type !== "string") {
        var keyStart = cursor;
        while (cursor < source.length && source[cursor] !== "," && source[cursor] !== end) cursor++;
        key = source.slice(keyStart, cursor).trim();
        if (!key) throw new Error("BibTeX entry is missing a citation key");
        if (source[cursor] === ",") cursor++;
      }

      var fields = {};
      var closed = false;
      while (cursor < source.length) {
        skipSpace();
        if (source[cursor] === ",") { cursor++; continue; }
        if (source[cursor] === end) { cursor++; closed = true; break; }
        var name = identifier().toLowerCase();
        skipSpace();
        if (!name || source[cursor++] !== "=") {
          throw new Error("Invalid BibTeX field in " + (key || "@string"));
        }
        fields[name] = value(end);
      }
      if (!closed) throw new Error("Unclosed BibTeX entry " + key);
      if (type === "string") Object.assign(macros, fields);
      else entries.push({ type: type, key: key, fields: fields });
    }
    return entries;
  }

  function displayText(value) {
    var accents = { "'": "\u0301", "`": "\u0300", '"': "\u0308", "^": "\u0302", "~": "\u0303" };
    return String(value || "")
      .replace(/\\textsuperscript\s*\{([^{}]*)\}/g, function (_, text) { return text === "2" ? "²" : text; })
      .replace(/\\(?:emph|textit|textbf)\s*\{([^{}]*)\}/g, "$1")
      .replace(/\\(['`"^~])\s*\{?([A-Za-z])\}?/g, function (_, mark, letter) {
        return (letter + accents[mark]).normalize("NFC");
      })
      .replace(/\\([&%_$#{}])/g, "$1")
      .replace(/[{}]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function splitAuthors(value) {
    var authors = [];
    var depth = 0;
    var start = 0;
    for (var i = 0; i < value.length; i++) {
      if (value[i] === "{" && value[i - 1] !== "\\") depth++;
      else if (value[i] === "}" && value[i - 1] !== "\\") depth--;
      else if (depth === 0 && /^\s+and\s+/i.test(value.slice(i))) {
        var separator = value.slice(i).match(/^\s+and\s+/i)[0];
        authors.push(value.slice(start, i));
        i += separator.length - 1;
        start = i + 1;
      }
    }
    authors.push(value.slice(start));
    return authors.map(function (author) {
      var name = displayText(author);
      var parts = name.split(/,\s*/);
      return parts.length === 2 ? parts[1] + " " + parts[0] : name;
    }).filter(Boolean);
  }

  function isHaoYu(name) {
    return /^(hao yu|yu hao|于灏)$/.test(name.toLowerCase().replace(/[.,]/g, "").replace(/\s+/g, " ").trim());
  }

  function groupPublications(entries) {
    var groups = { conference: [], journal: [], other: [] };
    entries.forEach(function (entry, index) {
      var fields = entry.fields;
      if (!fields.title || !fields.author || !fields.year) {
        throw new Error("Missing title, author, or year in " + entry.key);
      }
      var group = entry.type === "article" ? "journal" :
        /^(inproceedings|conference|proceedings)$/.test(entry.type) ? "conference" : "other";
      groups[group].push({ type: entry.type, key: entry.key, fields: fields, index: index, group: group });
    });
    Object.keys(groups).forEach(function (group) {
      groups[group].sort(function (a, b) {
        return (parseInt(b.fields.year, 10) || 0) - (parseInt(a.fields.year, 10) || 0) || a.index - b.index;
      });
    });
    return groups;
  }

  function parseVenueBadge(shortvenue) {
    var text = displayText(shortvenue || "");
    if (!text) return { venue: "", honor: "" };
    var match = text.match(/^(.*?)\s+(Oral|Spotlight|Best\s+(?:Student\s+)?Paper(?:\s+Award)?|Honorable\s+Mention)$/i);
    if (match) {
      return { venue: match[1].trim(), honor: match[2].trim() };
    }
    return { venue: text, honor: "" };
  }

  function formatBibtex(publication) {
    var fields = publication.fields;
    var order = ["title", "author", "booktitle", "journal", "school", "year", "volume", "number", "pages", "publisher", "doi", "url"];
    var lines = ["@" + (publication.type || "misc") + "{" + publication.key + ","];
    var present = order.filter(function (name) { return fields[name] && String(fields[name]).trim(); });
    present.forEach(function (name, idx) {
      var val = String(fields[name]).trim();
      var suffix = idx === present.length - 1 ? "" : ",";
      lines.push("  " + name + " = {" + val + "}" + suffix);
    });
    lines.push("}");
    return lines.join("\n");
  }

  function element(tag, className, content) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function svgIcon(pathMarkup, viewBox) {
    var span = document.createElement("span");
    span.innerHTML = '<svg aria-hidden="true" viewBox="' + (viewBox || "0 0 24 24") + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + pathMarkup + "</svg>";
    return span.firstChild;
  }

  function copyToClipboard(text, onSuccess) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(onSuccess).catch(function () {});
      return;
    }
    var area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand("copy");
      onSuccess();
    } catch (err) {}
    document.body.removeChild(area);
  }

  function createCard(publication) {
    var fields = publication.fields;
    var card = element("article", "publication");
    card.setAttribute("itemscope", "");
    card.setAttribute("itemtype", "https://schema.org/ScholarlyArticle");

    var badgeInfo = parseVenueBadge(fields.shortvenue);
    var badgesRow = element("div", "publication__badges");
    if (badgeInfo.venue) {
      badgesRow.appendChild(element("span", "publication__venue-badge", badgeInfo.venue));
    }
    if (badgeInfo.honor) {
      var honorBadge = element("span", "publication__honor-badge");
      honorBadge.appendChild(svgIcon('<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>'));
      honorBadge.appendChild(document.createTextNode(badgeInfo.honor));
      badgesRow.appendChild(honorBadge);
    }
    badgesRow.appendChild(element("span", "publication__year", displayText(fields.year)));
    card.appendChild(badgesRow);

    var title = element("h3", "publication__title", displayText(fields.title));
    title.setAttribute("itemprop", "headline");
    card.appendChild(title);

    var authors = element("p", "publication__authors");
    authors.setAttribute("itemprop", "author");
    var authorNames = splitAuthors(fields.author);
    var corresponding = splitAuthors(fields.corresponding || "").map(function (name) { return name.toLowerCase(); });
    authorNames.forEach(function (name, index) {
      if (index) {
        authors.appendChild(document.createTextNode(
          index === authorNames.length - 1 ? (authorNames.length === 2 ? " and " : ", and ") : ", "
        ));
      }
      authors.appendChild(element(isHaoYu(name) ? "strong" : "span", "", name));
      if (corresponding.includes(name.toLowerCase())) authors.appendChild(element("sup", "", "*"));
    });
    card.appendChild(authors);

    var venueName = displayText(fields.journal || fields.booktitle || fields.school || "");
    if (venueName) {
      card.appendChild(element("p", "publication__venue", venueName));
    }

    var actions = element("div", "publication__actions");
    var linkDefs = [
      ["Paper", fields.url],
      ["DOI", fields.doi && (/^https?:\/\//i.test(fields.doi) ? fields.doi : "https://doi.org/" + fields.doi)],
      ["PDF", fields.pdf],
      ["Code", fields.code]
    ];
    linkDefs.forEach(function (item) {
      var url = (item[1] || "").trim();
      if (/^https?:\/\//i.test(url) || /^(?!\/|\.\.\/)[\w./-]+$/i.test(url)) {
        var link = element("a", "pub-action-btn");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.appendChild(svgIcon('<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>'));
        link.appendChild(document.createTextNode(item[0]));
        actions.appendChild(link);
      }
    });

    var bibString = formatBibtex(publication);
    var bibBtn = element("button", "pub-action-btn");
    bibBtn.type = "button";
    bibBtn.setAttribute("aria-expanded", "false");
    bibBtn.appendChild(svgIcon('<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>'));
    bibBtn.appendChild(document.createTextNode("BibTeX"));
    actions.appendChild(bibBtn);
    card.appendChild(actions);

    var bibDrawer = element("div", "publication__bibtex");
    bibDrawer.hidden = true;
    var bibBar = element("div", "publication__bibtex-bar");
    bibBar.appendChild(element("span", "", publication.key + ".bib"));
    var copyBtn = element("button", "publication__bibtex-copy", "Copy BibTeX");
    copyBtn.type = "button";
    var copyTimer = null;
    copyBtn.addEventListener("click", function () {
      copyToClipboard(bibString, function () {
        copyBtn.textContent = "Copied \u2713";
        copyBtn.classList.add("is-copied");
        clearTimeout(copyTimer);
        copyTimer = setTimeout(function () {
          copyBtn.textContent = "Copy BibTeX";
          copyBtn.classList.remove("is-copied");
        }, 1800);
      });
    });
    bibBar.appendChild(copyBtn);
    bibDrawer.appendChild(bibBar);
    bibDrawer.appendChild(element("pre", "", bibString));
    card.appendChild(bibDrawer);

    bibBtn.addEventListener("click", function () {
      var open = bibDrawer.hidden;
      bibDrawer.hidden = !open;
      bibBtn.setAttribute("aria-expanded", String(open));
    });

    return card;
  }

  function renderSummary(root, groups) {
    var summary = root.querySelector("[data-pub-summary]");
    if (!summary) return;
    var total = groups.conference.length + groups.journal.length + groups.other.length;
    summary.replaceChildren();
    var parts = [
      [total, total === 1 ? "publication" : "publications"],
      [groups.conference.length, "conference"],
      [groups.journal.length, "journal"]
    ];
    if (groups.other.length) parts.push([groups.other.length, "other"]);
    parts.forEach(function (part, idx) {
      if (idx) summary.appendChild(element("span", "publication-summary__sep", "\u00b7"));
      var wrap = element("span");
      wrap.appendChild(element("strong", "", String(part[0])));
      wrap.appendChild(document.createTextNode(" " + part[1]));
      summary.appendChild(wrap);
    });
  }

  function matchesFilter(pub, state) {
    if (state.type !== "all" && pub.group !== state.type) return false;
    if (state.year !== "all" && displayText(pub.fields.year) !== state.year) return false;
    if (state.query) {
      var haystack = [
        displayText(pub.fields.title),
        splitAuthors(pub.fields.author).join(" "),
        displayText(pub.fields.journal || pub.fields.booktitle || pub.fields.school || ""),
        displayText(pub.fields.shortvenue || ""),
        displayText(pub.fields.year)
      ].join(" ").toLowerCase();
      if (haystack.indexOf(state.query) === -1) return false;
    }
    return true;
  }

  function renderPublications(root, entries) {
    var mount = root.querySelector("[data-publications]");
    if (!mount) return;
    var groups = groupPublications(entries);
    renderSummary(root, groups);

    var state = { type: "all", year: "all", query: "" };
    var allPapers = groups.conference.concat(groups.journal, groups.other);
    var yearSet = {};
    allPapers.forEach(function (p) {
      var y = displayText(p.fields.year);
      if (y) yearSet[y] = true;
    });
    var years = Object.keys(yearSet).sort(function (a, b) {
      return (parseInt(b, 10) || 0) - (parseInt(a, 10) || 0);
    });

    function paintList() {
      mount.replaceChildren();
      var sections = [
        ["conference", "Conference Papers"],
        ["journal", "Journal Papers"],
        ["other", "Other Publications"]
      ];
      var renderedCount = 0;
      sections.forEach(function (spec) {
        var papers = groups[spec[0]].filter(function (paper) {
          return matchesFilter(paper, state);
        });
        if (!papers.length) return;
        renderedCount += papers.length;
        var section = element("section", "publication-section");
        var heading = element("div", "publication-section__heading");
        heading.appendChild(element("h2", "", spec[1]));
        heading.appendChild(element("span", "publication-section__count",
          papers.length + (papers.length === 1 ? " paper" : " papers")));
        section.appendChild(heading);
        var list = element("div", "publication-list");
        papers.forEach(function (paper) { list.appendChild(createCard(paper)); });
        section.appendChild(list);
        mount.appendChild(section);
      });

      if (!renderedCount) {
        var empty = element("div", "publication-empty");
        empty.appendChild(element("p", "", "No publications match the current filter criteria."));
        var resetBtn = element("button", "pub-action-btn", "Reset filters");
        resetBtn.type = "button";
        resetBtn.addEventListener("click", function () {
          state.type = "all";
          state.year = "all";
          state.query = "";
          syncToolbar();
          paintList();
        });
        empty.appendChild(resetBtn);
        mount.appendChild(empty);
      }
    }

    var toolbar = root.querySelector("[data-pub-toolbar]");
    var pillButtons = [];
    var yearSelect = null;
    var searchInput = null;
    var searchClear = null;

    function syncToolbar() {
      pillButtons.forEach(function (item) {
        var active = item.key === state.type;
        item.btn.classList.toggle("is-active", active);
        item.btn.setAttribute("aria-pressed", String(active));
      });
      if (yearSelect) yearSelect.value = state.year;
      if (searchInput) searchInput.value = state.query;
      if (searchClear) searchClear.hidden = !state.query;
    }

    if (toolbar) {
      toolbar.replaceChildren();
      toolbar.hidden = false;

      var pillsWrap = element("div", "pub-filter-pills");
      pillsWrap.setAttribute("role", "group");
      pillsWrap.setAttribute("aria-label", "Filter publications by category");
      var categories = [
        ["all", "All", allPapers.length],
        ["conference", "Conference", groups.conference.length],
        ["journal", "Journal", groups.journal.length]
      ];
      if (groups.other.length) categories.push(["other", "Other", groups.other.length]);

      categories.forEach(function (cat) {
        var btn = element("button", "pub-pill" + (cat[0] === "all" ? " is-active" : ""));
        btn.type = "button";
        btn.setAttribute("aria-pressed", String(cat[0] === "all"));
        btn.appendChild(document.createTextNode(cat[1]));
        btn.appendChild(element("span", "pub-pill__count", String(cat[2])));
        btn.addEventListener("click", function () {
          state.type = cat[0];
          syncToolbar();
          paintList();
        });
        pillsWrap.appendChild(btn);
        pillButtons.push({ key: cat[0], btn: btn });
      });
      toolbar.appendChild(pillsWrap);

      var controls = element("div", "pub-toolbar__controls");

      yearSelect = element("select", "pub-year-select");
      yearSelect.setAttribute("aria-label", "Filter publications by year");
      var allOpt = element("option", "", "All years");
      allOpt.value = "all";
      yearSelect.appendChild(allOpt);
      years.forEach(function (yr) {
        var opt = element("option", "", yr);
        opt.value = yr;
        yearSelect.appendChild(opt);
      });
      yearSelect.addEventListener("change", function () {
        state.year = yearSelect.value;
        paintList();
      });
      controls.appendChild(yearSelect);

      var searchBox = element("div", "pub-search-box");
      var searchIcon = svgIcon('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>');
      searchIcon.setAttribute("class", "pub-search-box__icon");
      searchBox.appendChild(searchIcon);

      searchInput = element("input", "pub-search-input");
      searchInput.type = "search";
      searchInput.placeholder = "Search papers, venue\u2026";
      searchInput.setAttribute("aria-label", "Search publications");
      searchBox.appendChild(searchInput);

      searchClear = element("button", "pub-search-clear", "\u00d7");
      searchClear.type = "button";
      searchClear.hidden = true;
      searchClear.setAttribute("aria-label", "Clear search");
      searchClear.addEventListener("click", function () {
        state.query = "";
        searchInput.value = "";
        searchClear.hidden = true;
        searchInput.focus();
        paintList();
      });
      searchBox.appendChild(searchClear);

      searchInput.addEventListener("input", function () {
        state.query = searchInput.value.trim().toLowerCase();
        searchClear.hidden = !state.query;
        paintList();
      });

      controls.appendChild(searchBox);
      toolbar.appendChild(controls);
    }

    paintList();
  }

  function loadPublications(root) {
    var page = root && root.classList && root.classList.contains("publications-page") ? root :
      (root || document).querySelector(".publications-page");
    if (!page) return Promise.resolve();
    var mount = page.querySelector("[data-publications]");
    return fetch(new URL("publications.bib", document.baseURI), { cache: "no-cache" })
      .then(function (response) {
        if (!response.ok) throw new Error("HTTP " + response.status);
        return response.text();
      })
      .then(function (text) { renderPublications(page, parseBibtex(text)); })
      .catch(function (error) {
        console.error("Could not load publications.bib:", error);
        if (mount) mount.replaceChildren(element("p", "publication-status",
          "Could not load publications. Please refresh the page or check publications.bib."));
      });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      parseBibtex: parseBibtex,
      displayText: displayText,
      splitAuthors: splitAuthors,
      isHaoYu: isHaoYu,
      groupPublications: groupPublications,
      parseVenueBadge: parseVenueBadge,
      formatBibtex: formatBibtex
    };
  }
  if (typeof document !== "undefined") {
    window.loadPublications = loadPublications;
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () { loadPublications(document); });
    } else {
      loadPublications(document);
    }
  }
}());

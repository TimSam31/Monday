(function () {
  "use strict";

  var STORAGE_KEY = "mandarinWordList.entries";
  var PHRASES_STORAGE_KEY = "mandarinWordList.phrases";
  var TRIVIA_STORAGE_KEY = "mandarinWordList.trivia";
  var CJK_RE = /[一-鿿]/;

  var TONE_MARKS = {
    a: ["a", "ā", "á", "ǎ", "à"],
    e: ["e", "ē", "é", "ě", "è"],
    i: ["i", "ī", "í", "ǐ", "ì"],
    o: ["o", "ō", "ó", "ǒ", "ò"],
    u: ["u", "ū", "ú", "ǔ", "ù"],
    "ü": ["ü", "ǖ", "ǘ", "ǚ", "ǜ"]
  };

  // Converts one numeric-tone syllable (e.g. "ni3", "lv3", "hao3") into
  // its diacritic form (e.g. "nǐ", "lǔ", "hǎo"). Tokens that
  // don't match "letters + digit 1-5" are returned unchanged, so already
  // pasted diacritics or plain text pass through untouched.
  function convertSyllable(token) {
    var match = token.match(/^([a-zA-ZüÜvV:]+)([1-5])$/);
    if (!match) return token;

    var letters = match[1];
    var tone = parseInt(match[2], 10);
    var base = letters.replace(/v/g, "ü").replace(/V/g, "Ü").replace(/:/g, "");

    if (tone === 5) return base;

    var lower = base.toLowerCase();
    var vowelIndex = -1;

    if (lower.indexOf("a") !== -1) {
      vowelIndex = lower.indexOf("a");
    } else if (lower.indexOf("e") !== -1) {
      vowelIndex = lower.indexOf("e");
    } else if (lower.indexOf("ou") !== -1) {
      vowelIndex = lower.indexOf("o");
    } else {
      for (var i = lower.length - 1; i >= 0; i--) {
        if ("iouü".indexOf(lower[i]) !== -1) {
          vowelIndex = i;
          break;
        }
      }
    }

    if (vowelIndex === -1) return base;

    var vowelChar = base[vowelIndex];
    var isUpper = vowelChar !== vowelChar.toLowerCase();
    var marks = TONE_MARKS[vowelChar.toLowerCase()];
    if (!marks) return base;

    var marked = marks[tone];
    if (isUpper) marked = marked.toUpperCase();

    return base.slice(0, vowelIndex) + marked + base.slice(vowelIndex + 1);
  }

  function convertPinyin(text) {
    return text
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map(convertSyllable)
      .join(" ");
  }

  function containsCjk(text) {
    return CJK_RE.test(text || "");
  }

  // Strips tone marks (and ü's umlaut) so pinyin search/filter can match
  // plain-typed queries like "hao" against stored diacritic pinyin "hǎo".
  function stripDiacritics(text) {
    return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }

  // Splits a candidate's English definition (e.g. "good, excellent, fine;
  // proper, suitable; well") into individual tag-sized fragments.
  function splitDefinitionIntoTags(definition) {
    return (definition || "")
      .split(/[,;]/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
  }

  function makeId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function formatDate(iso) {
    var d = new Date(iso);
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  function csvEscape(value) {
    var str = String(value == null ? "" : value);
    if (/[",\n]/.test(str)) {
      str = '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function parseCsv(text) {
    var rows = [];
    var row = [];
    var field = "";
    var inQuotes = false;

    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (inQuotes) {
        if (c === '"' && text[i + 1] === '"') {
          field += '"';
          i++;
        } else if (c === '"') {
          inQuotes = false;
        } else {
          field += c;
        }
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === ",") {
        row.push(field);
        field = "";
      } else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += c;
      }
    }
    if (field.length || row.length) {
      row.push(field);
      rows.push(row);
    }
    return rows.filter(function (r) { return r.length > 1 || r[0] !== ""; });
  }

  function download(filename, content, mime) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ---- words storage ----

  // Meaning is stored as an array of tags. Accepts a legacy single-string
  // meaning (from data saved before tags existed) and wraps it as one tag.
  function normalizeMeaning(raw) {
    if (Array.isArray(raw)) {
      return raw.map(function (t) { return String(t).trim(); }).filter(Boolean);
    }
    if (typeof raw === "string" && raw.trim()) {
      return [raw.trim()];
    }
    return [];
  }

  function normalizeEntry(e) {
    return {
      id: e.id || makeId(),
      hanzi: e.hanzi,
      pinyin: e.pinyin,
      meaning: normalizeMeaning(e.meaning),
      createdAt: e.createdAt || new Date().toISOString()
    };
  }

  function loadEntries() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(normalizeEntry) : [];
    } catch (e) {
      return [];
    }
  }

  function saveEntries(entries) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  }

  var entries = loadEntries();

  // ---- phrases storage ----

  // Phrase meaning is a single plain string (Latin alphabet), display-only.
  // Tags are never stored -- they're derived from the current word list
  // every time a phrase is rendered, so editing/deleting a word instantly
  // updates every phrase's tags with nothing to keep in sync.
  function normalizePhrase(p) {
    return {
      id: p.id || makeId(),
      hanzi: p.hanzi,
      pinyin: p.pinyin || "",
      meaning: typeof p.meaning === "string" ? p.meaning.trim() : "",
      createdAt: p.createdAt || new Date().toISOString()
    };
  }

  function loadPhrases() {
    try {
      var raw = localStorage.getItem(PHRASES_STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(normalizePhrase) : [];
    } catch (e) {
      return [];
    }
  }

  function savePhrases(phrases) {
    localStorage.setItem(PHRASES_STORAGE_KEY, JSON.stringify(phrases));
  }

  var phrases = loadPhrases();

  // ---- trivia storage ----
  //
  // A trivia article is free-text that can be bound to any number of
  // words/phrases (many-to-many). The body may contain inline mention
  // tokens, "{{word:<id>}}" or "{{phrase:<id>}}", resolved at render time
  // -- never resolved/expanded in storage, so editing or deleting a
  // mentioned entry is instantly reflected wherever it's mentioned, with
  // nothing to keep in sync.
  //
  // Migrates the older one-subject shape ({entryType, entryId}, from
  // before trivia supported multiple bindings) into entries: [{type, id}].
  function normalizeTrivia(t) {
    var boundEntries;
    if (Array.isArray(t.entries)) {
      boundEntries = t.entries
        .map(function (e) { return { type: e.type === "phrase" ? "phrase" : "word", id: e.id || "" }; })
        .filter(function (e) { return e.id; });
    } else if (t.entryId) {
      boundEntries = [{ type: t.entryType === "phrase" ? "phrase" : "word", id: t.entryId }];
    } else {
      boundEntries = [];
    }
    return {
      id: t.id || makeId(),
      entries: boundEntries,
      body: typeof t.body === "string" ? t.body : "",
      createdAt: t.createdAt || new Date().toISOString(),
      updatedAt: t.updatedAt || t.createdAt || new Date().toISOString()
    };
  }

  function loadTrivia() {
    try {
      var raw = localStorage.getItem(TRIVIA_STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.map(normalizeTrivia).filter(function (t) { return t.entries.length && t.body.trim(); })
        : [];
    } catch (e) {
      return [];
    }
  }

  function saveTrivia(trivia) {
    localStorage.setItem(TRIVIA_STORAGE_KEY, JSON.stringify(trivia));
  }

  var trivia = loadTrivia();

  // ---- pinyin candidate data + reverse lookup ----

  // Pinyin -> [[hanzi, definition], ...] lookup, loaded from data/pinyin-hanzi.js.
  var PINYIN_HANZI_DATA = window.PINYIN_HANZI_DATA || {};

  // hanzi -> a single best-guess pinyin reading, inverted from the above.
  // Used only as a last-resort fallback when auto-filling pinyin for a
  // pasted phrase; a saved word's own pinyin is always preferred when a
  // character run matches one.
  var HANZI_TO_PINYIN = (function () {
    var map = {};
    Object.keys(PINYIN_HANZI_DATA).forEach(function (py) {
      PINYIN_HANZI_DATA[py].forEach(function (pair) {
        var ch = pair[0];
        if (!(ch in map)) map[ch] = py;
      });
    });
    return map;
  })();

  // Flattened { hanzi, pinyin, definition } list for reverse meaning ->
  // hanzi/pinyin lookup (single characters only; multi-character words come
  // from the separately lazy-loaded CC-CEDICT data instead).
  var SINGLE_CHAR_MEANING_INDEX = (function () {
    var list = [];
    Object.keys(PINYIN_HANZI_DATA).forEach(function (py) {
      PINYIN_HANZI_DATA[py].forEach(function (pair) {
        list.push({ hanzi: pair[0], pinyin: py, definition: pair[1] });
      });
    });
    return list;
  })();

  // Scores how well a query matches a definition: 0 = exact atomic-gloss
  // match, 1 = an atomic gloss starts with the query, 2 = substring anywhere,
  // -1 = no match at all. Lower is better.
  function scoreMeaningMatch(fragments, fullDefLower, qLower) {
    for (var i = 0; i < fragments.length; i++) {
      if (fragments[i] === qLower) return 0;
    }
    for (var i = 0; i < fragments.length; i++) {
      if (fragments[i].indexOf(qLower) === 0) return 1;
    }
    if (fullDefLower.indexOf(qLower) !== -1) return 2;
    return -1;
  }

  // ---- word/phrase matching + derived tags ----

  function matchWordsInPhrase(phraseHanzi, wordList) {
    if (!phraseHanzi) return [];
    return wordList.filter(function (w) {
      return w.hanzi && phraseHanzi.indexOf(w.hanzi) !== -1;
    });
  }

  function derivePhraseTags(phraseHanzi, wordList) {
    var matched = matchWordsInPhrase(phraseHanzi, wordList);
    var seen = {};
    var tags = [];
    matched.forEach(function (w) {
      w.meaning.forEach(function (t) {
        var key = t.toLowerCase();
        if (!seen[key]) {
          seen[key] = true;
          tags.push(t);
        }
      });
    });
    return { matchedWords: matched, tags: tags };
  }

  // All phrases containing this exact word (matched by id, not just hanzi
  // text, so it can't accidentally pick up a different word entry that
  // happens to share the same hanzi). Used both to decide whether a word's
  // card needs a "view more" link and to populate that detail list.
  function phrasesContainingWord(word, phraseList, wordList) {
    return phraseList.filter(function (p) {
      var info = derivePhraseTags(p.hanzi, wordList);
      return info.matchedWords.some(function (w) { return w.id === word.id; });
    });
  }

  // Ranks phrases containing `word` by how much the *rest* of the phrase's
  // vocabulary echoes that word's own tags (a rough relevance signal),
  // tie-broken by most recently added.
  function topPhrasesForWord(word, phraseList, wordList, limit) {
    var scored = [];
    phraseList.forEach(function (p) {
      var info = derivePhraseTags(p.hanzi, wordList);
      var containsWord = info.matchedWords.some(function (w) { return w.id === word.id; });
      if (!containsWord) return;

      var otherTags = {};
      info.matchedWords.forEach(function (w) {
        if (w.id === word.id) return;
        w.meaning.forEach(function (t) { otherTags[t.toLowerCase()] = true; });
      });
      var score = word.meaning.reduce(function (acc, t) {
        return acc + (otherTags[t.toLowerCase()] ? 1 : 0);
      }, 0);

      scored.push({ phrase: p, score: score, tags: info.tags });
    });

    scored.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return new Date(b.phrase.createdAt) - new Date(a.phrase.createdAt);
    });

    return scored.slice(0, limit || 2);
  }

  // Best-effort pinyin for a hanzi string with no pinyin of its own: scan
  // left to right, preferring the longest run that matches a saved word's
  // exact hanzi (so we reuse its known-correct pinyin), falling back to the
  // single most common reading per character for anything else.
  function autoFillPinyinForHanzi(hanziText, wordList) {
    var chars = Array.from(hanziText);
    var byLength = wordList
      .filter(function (w) { return w.hanzi; })
      .slice()
      .sort(function (a, b) { return Array.from(b.hanzi).length - Array.from(a.hanzi).length; });
    var maxWordLen = byLength.length ? Array.from(byLength[0].hanzi).length : 0;

    var result = [];
    var i = 0;
    while (i < chars.length) {
      var matchedWord = null;
      for (var len = Math.min(maxWordLen, chars.length - i); len >= 1; len--) {
        var candidate = chars.slice(i, i + len).join("");
        var found = byLength.find(function (w) { return w.hanzi === candidate; });
        if (found) { matchedWord = found; break; }
      }
      if (matchedWord) {
        result.push(matchedWord.pinyin);
        i += Array.from(matchedWord.hanzi).length;
      } else {
        result.push(HANZI_TO_PINYIN[chars[i]] || "?");
        i += 1;
      }
    }
    return result.join(" ");
  }

  // ---- shared pagination ----

  var PAGE_SIZE_OPTIONS = [20, 50, 100, 200];

  function clampPage(page, pageCount) {
    return Math.min(Math.max(1, page), Math.max(1, pageCount));
  }

  function paginate(items, state) {
    var start = (state.page - 1) * state.pageSize;
    return items.slice(start, start + state.pageSize);
  }

  function renderPaginationControls(container, state, totalItems, onChange) {
    container.innerHTML = "";
    var pageCount = Math.max(1, Math.ceil(totalItems / state.pageSize));
    state.page = clampPage(state.page, pageCount);

    var sizeGroup = document.createElement("div");
    sizeGroup.className = "page-size-group";
    var label = document.createElement("label");
    label.textContent = "Show";
    var select = document.createElement("select");
    select.setAttribute("aria-label", "Items per page");
    PAGE_SIZE_OPTIONS.forEach(function (size) {
      var opt = document.createElement("option");
      opt.value = String(size);
      opt.textContent = String(size);
      if (size === state.pageSize) opt.selected = true;
      select.appendChild(opt);
    });
    select.addEventListener("change", function () {
      state.pageSize = parseInt(select.value, 10);
      state.page = 1;
      onChange();
    });
    sizeGroup.appendChild(label);
    sizeGroup.appendChild(select);

    var nav = document.createElement("div");
    nav.className = "page-nav";

    var prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.textContent = "Prev";
    prevBtn.disabled = state.page <= 1;
    prevBtn.addEventListener("click", function () { state.page -= 1; onChange(); });

    var indicator = document.createElement("span");
    indicator.textContent = "Page " + state.page + " of " + pageCount;

    var nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.textContent = "Next";
    nextBtn.disabled = state.page >= pageCount;
    nextBtn.addEventListener("click", function () { state.page += 1; onChange(); });

    nav.appendChild(prevBtn);
    nav.appendChild(indicator);
    nav.appendChild(nextBtn);

    if (totalItems > 0) {
      container.appendChild(sizeGroup);
      container.appendChild(nav);
    }
  }

  // ---- word browse table ----

  var wordTable = document.getElementById("word-table");
  var wordTableBody = document.getElementById("word-table-body");
  var wordEmptyState = document.getElementById("word-empty-state");
  var wordCountLabel = document.getElementById("word-count-label");
  var wordFilterInput = document.getElementById("word-filter-input");
  var wordPagination = document.getElementById("word-pagination");
  var wordPageState = { page: 1, pageSize: 20 };

  // ---- inline editing (word tags / phrase meaning) ----
  //
  // A word or phrase can be "opened" for editing from either the browse
  // table or a search result card -- both read the same editingWordId /
  // editingPhraseId, so there's only ever one item of each type being
  // edited at a time, wherever it's rendered.

  var editingWordId = null;
  var editingPhraseId = null;

  function buildEditTrigger(onClick, ariaLabel) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "edit-btn";
    btn.textContent = "Edit";
    if (ariaLabel) btn.setAttribute("aria-label", ariaLabel);
    btn.addEventListener("click", onClick);
    return btn;
  }

  // Editable tag-chip control for a word's meaning tags, reused by the
  // Words browse table and word search-result cards. Edits a working copy
  // until Save, so Cancel discards cleanly.
  function buildWordTagsEditor(word) {
    var wrapper = document.createElement("div");
    wrapper.className = "inline-editor";

    var tagBox = document.createElement("div");
    tagBox.className = "tag-input";

    var workingTags = word.meaning.slice();
    var input = document.createElement("input");
    input.type = "text";
    input.placeholder = "add tag";

    function renderChips() {
      Array.prototype.slice.call(tagBox.querySelectorAll(".tag-chip")).forEach(function (el) { el.remove(); });
      workingTags.forEach(function (tag, index) {
        var chip = document.createElement("span");
        chip.className = "tag-chip";
        var text = document.createElement("span");
        text.textContent = tag;
        var removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "tag-remove";
        removeBtn.textContent = "×";
        removeBtn.setAttribute("aria-label", "Remove tag " + tag);
        removeBtn.addEventListener("click", function () {
          workingTags.splice(index, 1);
          renderChips();
        });
        chip.appendChild(text);
        chip.appendChild(removeBtn);
        tagBox.insertBefore(chip, input);
      });
    }

    function commitTypedTag() {
      var tag = input.value.trim();
      input.value = "";
      if (!tag) return;
      var exists = workingTags.some(function (t) { return t.toLowerCase() === tag.toLowerCase(); });
      if (!exists) workingTags.push(tag);
      renderChips();
    }

    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === ",") {
        event.preventDefault();
        commitTypedTag();
      } else if (event.key === "Backspace" && input.value === "" && workingTags.length) {
        workingTags.pop();
        renderChips();
      }
    });

    tagBox.appendChild(input);
    renderChips();

    var error = document.createElement("span");
    error.className = "error";

    var actions = document.createElement("div");
    actions.className = "inline-edit-actions";

    var saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.textContent = "Save";
    saveBtn.addEventListener("click", function () {
      commitTypedTag();
      if (workingTags.length === 0) {
        error.textContent = "At least one tag is required.";
        return;
      }
      word.meaning = workingTags;
      editingWordId = null;
      persistEntries();
      renderAll();
    });

    var cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "secondary-btn";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", function () {
      editingWordId = null;
      renderAll();
    });

    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);

    wrapper.appendChild(tagBox);
    wrapper.appendChild(actions);
    wrapper.appendChild(error);
    return wrapper;
  }

  // Editable plain-text control for a phrase's meaning, reused by the
  // Phrases browse table and phrase search-result cards. Tags are never
  // editable here since they're always derived from the word list.
  function buildPhraseMeaningEditor(phrase) {
    var wrapper = document.createElement("div");
    wrapper.className = "inline-editor";

    var input = document.createElement("input");
    input.type = "text";
    input.className = "inline-meaning-input";
    input.value = phrase.meaning;
    input.placeholder = "meaning";

    var actions = document.createElement("div");
    actions.className = "inline-edit-actions";

    var saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.textContent = "Save";
    saveBtn.addEventListener("click", function () {
      phrase.meaning = input.value.trim();
      editingPhraseId = null;
      persistEntries();
      renderAll();
    });

    var cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "secondary-btn";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", function () {
      editingPhraseId = null;
      renderAll();
    });

    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);

    wrapper.appendChild(input);
    wrapper.appendChild(actions);
    return wrapper;
  }

  function renderWordTable() {
    var query = wordFilterInput.value.trim().toLowerCase();
    var queryPlain = stripDiacritics(query);
    var filtered = entries.filter(function (e) {
      if (!query) return true;
      return (
        e.hanzi.toLowerCase().indexOf(query) !== -1 ||
        stripDiacritics(e.pinyin.toLowerCase()).indexOf(queryPlain) !== -1 ||
        e.meaning.some(function (tag) { return tag.toLowerCase().indexOf(query) !== -1; })
      );
    });

    var sorted = filtered.slice().reverse();
    var pageItems = paginate(sorted, wordPageState);

    wordTableBody.innerHTML = "";
    pageItems.forEach(function (entry) {
      var tr = document.createElement("tr");

      var hanziTd = document.createElement("td");
      hanziTd.className = "hanzi";
      hanziTd.textContent = entry.hanzi;
      var wordBadge = buildTriviaBadge("word", entry.id);
      if (wordBadge) hanziTd.appendChild(wordBadge);

      var pinyinTd = document.createElement("td");
      pinyinTd.className = "pinyin";
      pinyinTd.textContent = entry.pinyin;

      var meaningTd = document.createElement("td");
      meaningTd.className = "meaning-cell";
      var isEditingWord = editingWordId === entry.id;
      if (isEditingWord) {
        meaningTd.appendChild(buildWordTagsEditor(entry));
      } else {
        entry.meaning.forEach(function (tag) {
          var pill = document.createElement("span");
          pill.className = "meaning-pill";
          pill.textContent = tag;
          meaningTd.appendChild(pill);
        });
      }

      var dateTd = document.createElement("td");
      dateTd.className = "date";
      dateTd.textContent = formatDate(entry.createdAt);

      var actionTd = document.createElement("td");
      if (!isEditingWord) {
        actionTd.appendChild(buildEditTrigger(function () {
          editingWordId = entry.id;
          renderAll();
        }, "Edit tags for " + entry.hanzi));

        var deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "delete-btn";
        deleteBtn.textContent = "×";
        deleteBtn.setAttribute("aria-label", "Delete entry " + entry.hanzi);
        deleteBtn.addEventListener("click", function () {
          entries = entries.filter(function (e) { return e.id !== entry.id; });
          removeEntryFromAllTrivia("word", entry.id);
          persistEntries();
          renderAll();
        });
        actionTd.appendChild(deleteBtn);
      }

      tr.appendChild(hanziTd);
      tr.appendChild(pinyinTd);
      tr.appendChild(meaningTd);
      tr.appendChild(dateTd);
      tr.appendChild(actionTd);
      wordTableBody.appendChild(tr);
    });

    wordCountLabel.textContent = entries.length + (entries.length === 1 ? " word" : " words");
    wordEmptyState.style.display = entries.length === 0 ? "block" : "none";
    wordTable.style.display = entries.length === 0 ? "none" : "table";
    renderPaginationControls(wordPagination, wordPageState, filtered.length, renderWordTable);
  }

  wordFilterInput.addEventListener("input", function () {
    wordPageState.page = 1;
    renderWordTable();
  });

  // ---- phrase browse table ----

  var phraseTable = document.getElementById("phrase-table");
  var phraseTableBody = document.getElementById("phrase-table-body");
  var phraseEmptyState = document.getElementById("phrase-empty-state");
  var phraseCountLabel = document.getElementById("phrase-count-label");
  var phraseFilterInput = document.getElementById("phrase-filter-input");
  var phrasePagination = document.getElementById("phrase-pagination");
  var phrasePageState = { page: 1, pageSize: 20 };

  // Tags are derived, not entered, and can get noisy on longer phrases --
  // hidden by default (already reflected in the "tags-hidden" class in the
  // markup), with a small toggle to reveal them for whoever wants to see.
  var phraseTagsVisible = false;
  var toggleTagsBtn = document.getElementById("toggle-phrase-tags-btn");
  toggleTagsBtn.addEventListener("click", function () {
    phraseTagsVisible = !phraseTagsVisible;
    phraseTable.classList.toggle("tags-hidden", !phraseTagsVisible);
    toggleTagsBtn.textContent = phraseTagsVisible ? "Hide Tags" : "Show Tags";
  });

  function renderPhraseTable() {
    var query = phraseFilterInput.value.trim().toLowerCase();
    var filtered = phrases.filter(function (p) {
      if (!query) return true;
      var info = derivePhraseTags(p.hanzi, entries);
      return (
        p.hanzi.toLowerCase().indexOf(query) !== -1 ||
        (p.meaning || "").toLowerCase().indexOf(query) !== -1 ||
        info.tags.some(function (t) { return t.toLowerCase().indexOf(query) !== -1; })
      );
    });

    var sorted = filtered.slice().reverse();
    var pageItems = paginate(sorted, phrasePageState);

    phraseTableBody.innerHTML = "";
    pageItems.forEach(function (phrase) {
      var info = derivePhraseTags(phrase.hanzi, entries);
      var tr = document.createElement("tr");

      var hanziTd = document.createElement("td");
      hanziTd.className = "hanzi";
      hanziTd.textContent = phrase.hanzi;
      var phraseBadge = buildTriviaBadge("phrase", phrase.id);
      if (phraseBadge) hanziTd.appendChild(phraseBadge);

      var pinyinTd = document.createElement("td");
      pinyinTd.className = "pinyin";
      pinyinTd.textContent = phrase.pinyin;

      var isEditingPhrase = editingPhraseId === phrase.id;
      var meaningTd = document.createElement("td");
      if (isEditingPhrase) {
        meaningTd.appendChild(buildPhraseMeaningEditor(phrase));
      } else {
        meaningTd.className = "phrase-meaning-cell";
        meaningTd.textContent = phrase.meaning;
      }

      var tagsTd = document.createElement("td");
      tagsTd.className = "meaning-cell";
      info.tags.forEach(function (tag) {
        var pill = document.createElement("span");
        pill.className = "meaning-pill";
        pill.textContent = tag;
        tagsTd.appendChild(pill);
      });

      var dateTd = document.createElement("td");
      dateTd.className = "date";
      dateTd.textContent = formatDate(phrase.createdAt);

      var actionTd = document.createElement("td");
      if (!isEditingPhrase) {
        actionTd.appendChild(buildEditTrigger(function () {
          editingPhraseId = phrase.id;
          renderAll();
        }, "Edit meaning for " + phrase.hanzi));

        var deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "delete-btn";
        deleteBtn.textContent = "×";
        deleteBtn.setAttribute("aria-label", "Delete phrase " + phrase.hanzi);
        deleteBtn.addEventListener("click", function () {
          phrases = phrases.filter(function (p) { return p.id !== phrase.id; });
          removeEntryFromAllTrivia("phrase", phrase.id);
          persistEntries();
          renderAll();
        });
        actionTd.appendChild(deleteBtn);
      }

      tr.appendChild(hanziTd);
      tr.appendChild(pinyinTd);
      tr.appendChild(meaningTd);
      tr.appendChild(tagsTd);
      tr.appendChild(dateTd);
      tr.appendChild(actionTd);
      phraseTableBody.appendChild(tr);
    });

    phraseCountLabel.textContent = phrases.length + (phrases.length === 1 ? " phrase" : " phrases");
    phraseEmptyState.style.display = phrases.length === 0 ? "block" : "none";
    phraseTable.style.display = phrases.length === 0 ? "none" : "table";
    renderPaginationControls(phrasePagination, phrasePageState, filtered.length, renderPhraseTable);
  }

  phraseFilterInput.addEventListener("input", function () {
    phrasePageState.page = 1;
    renderPhraseTable();
  });

  // ---- tabs ----

  function wireTabs(wordsBtn, phrasesBtn, wordsPanel, phrasesPanel, onSelect) {
    function select(isWords) {
      wordsBtn.classList.toggle("is-active", isWords);
      wordsBtn.setAttribute("aria-selected", String(isWords));
      phrasesBtn.classList.toggle("is-active", !isWords);
      phrasesBtn.setAttribute("aria-selected", String(!isWords));
      wordsPanel.hidden = !isWords;
      phrasesPanel.hidden = isWords;
      if (onSelect) onSelect(isWords ? "words" : "phrases");
    }
    wordsBtn.addEventListener("click", function () { select(true); });
    phrasesBtn.addEventListener("click", function () { select(false); });
  }

  wireTabs(
    document.getElementById("input-tab-words"),
    document.getElementById("input-tab-phrases"),
    document.getElementById("input-panel-words"),
    document.getElementById("input-panel-phrases")
  );

  wireTabs(
    document.getElementById("browse-tab-words"),
    document.getElementById("browse-tab-phrases"),
    document.getElementById("browse-panel-words"),
    document.getElementById("browse-panel-phrases")
  );

  // ---- word entry form ----

  var form = document.getElementById("word-form");
  var pinyinInput = document.getElementById("pinyin-input");
  var pinyinPreview = document.getElementById("pinyin-preview");
  var hanziInput = document.getElementById("hanzi-input");
  var meaningInput = document.getElementById("meaning-input");
  var meaningTagContainer = document.getElementById("meaning-tag-input");
  var formError = document.getElementById("form-error");
  var candidatesPanel = document.getElementById("candidates-panel");
  var meaningCandidatesPanel = document.getElementById("meaning-candidates-panel");

  // ---- meaning tags (word form) ----

  var meaningTags = [];

  function renderMeaningTags() {
    Array.prototype.slice
      .call(meaningTagContainer.querySelectorAll(".tag-chip"))
      .forEach(function (el) { el.remove(); });

    meaningTags.forEach(function (tag, index) {
      var chip = document.createElement("span");
      chip.className = "tag-chip";

      var text = document.createElement("span");
      text.textContent = tag;

      var removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "tag-remove";
      removeBtn.textContent = "×";
      removeBtn.setAttribute("aria-label", "Remove tag " + tag);
      removeBtn.addEventListener("click", function () {
        meaningTags.splice(index, 1);
        renderMeaningTags();
      });

      chip.appendChild(text);
      chip.appendChild(removeBtn);
      meaningTagContainer.insertBefore(chip, meaningInput);
    });
  }

  function addMeaningTag(raw) {
    var tag = raw.trim();
    meaningInput.value = "";
    meaningCandidatesPanel.innerHTML = "";
    if (!tag) return;
    var exists = meaningTags.some(function (t) { return t.toLowerCase() === tag.toLowerCase(); });
    if (!exists) meaningTags.push(tag);
    renderMeaningTags();
  }

  function resetMeaningTags() {
    meaningTags = [];
    meaningInput.value = "";
    meaningCandidatesPanel.innerHTML = "";
    renderMeaningTags();
  }

  meaningInput.addEventListener("keydown", function (event) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      addMeaningTag(meaningInput.value);
    } else if (event.key === "Backspace" && meaningInput.value === "" && meaningTags.length) {
      meaningTags.pop();
      renderMeaningTags();
    }
  });

  meaningInput.addEventListener("blur", function () {
    if (meaningInput.value.trim()) addMeaningTag(meaningInput.value);
  });

  // ---- reverse lookup: meaning -> hanzi/pinyin suggestions ----
  //
  // As you type a meaning, suggest matching hanzi + pinyin below the field
  // (single characters from the always-loaded candidate data, plus
  // multi-character words from CC-CEDICT once it's lazy-loaded on first
  // use here). Picking one fills in Hanzi/Pinyin and adds tags derived from
  // that entry's own definition, same as picking a pinyin candidate does.

  var MEANING_CANDIDATES_CAP = 8;

  function computeMeaningMatches(query) {
    var q = query.trim().toLowerCase();
    if (q.length < 2) return [];

    var results = [];

    SINGLE_CHAR_MEANING_INDEX.forEach(function (item) {
      var fragments = splitDefinitionIntoTags(item.definition).map(function (s) { return s.toLowerCase(); });
      var score = scoreMeaningMatch(fragments, item.definition.toLowerCase(), q);
      if (score !== -1) {
        results.push({ hanzi: item.hanzi, pinyin: item.pinyin, definition: item.definition, score: score });
      }
    });

    if (cedictData) {
      cedictData.forEach(function (entry) {
        var defs = entry[3];
        var fragments = defs.map(function (d) { return d.toLowerCase(); });
        var fullDef = fragments.join("; ");
        var score = scoreMeaningMatch(fragments, fullDef, q);
        if (score !== -1) {
          results.push({
            hanzi: entry[1],
            pinyin: cedictPinyinToDisplay(entry[2]),
            definition: defs.join("; "),
            score: score
          });
        }
      });
    }

    results.sort(function (a, b) { return a.score - b.score; });

    var seen = {};
    var deduped = [];
    results.forEach(function (r) {
      if (seen[r.hanzi]) return;
      seen[r.hanzi] = true;
      deduped.push(r);
    });

    return deduped.slice(0, MEANING_CANDIDATES_CAP);
  }

  function renderMeaningCandidates() {
    var query = meaningInput.value;
    meaningCandidatesPanel.innerHTML = "";
    if (!query.trim()) return;

    if (!cedictData) {
      loadCedict().then(function () {
        if (meaningInput.value.trim() === query.trim()) renderMeaningCandidates();
      }).catch(function () { /* offline/blocked: single-character suggestions still work */ });
    }

    computeMeaningMatches(query).forEach(function (item) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "candidate-btn";
      btn.title = item.definition;

      var charSpan = document.createElement("span");
      charSpan.className = "cb-char";
      charSpan.textContent = item.hanzi;

      var pinyinSpan = document.createElement("span");
      pinyinSpan.className = "cb-pinyin";
      pinyinSpan.textContent = item.pinyin;

      var defSpan = document.createElement("span");
      defSpan.className = "cb-def";
      defSpan.textContent = item.definition;

      btn.appendChild(charSpan);
      btn.appendChild(pinyinSpan);
      btn.appendChild(defSpan);

      // Prevent the mousedown's default focus shift: without this, clicking
      // the button first blurs #meaning-input, whose blur handler commits
      // the in-progress query text as a tag AND (since addMeaningTag clears
      // this very panel) removes the button from the DOM before its own
      // click ever fires.
      btn.addEventListener("mousedown", function (event) {
        event.preventDefault();
      });

      btn.addEventListener("click", function () {
        hanziInput.value = item.hanzi;
        pinyinInput.value = item.pinyin;
        pinyinPreview.textContent = item.pinyin;
        splitDefinitionIntoTags(item.definition).forEach(addMeaningTag);
        meaningInput.focus();
      });

      meaningCandidatesPanel.appendChild(btn);
    });
  }

  meaningInput.addEventListener("input", renderMeaningCandidates);

  // The syllable currently being typed: the last whitespace-separated token,
  // as long as the caret hasn't moved past it with a trailing space.
  function lastSyllableToken(inputEl) {
    var value = inputEl.value;
    if (value === "" || /\s$/.test(value)) return "";
    var tokens = value.trim().split(/\s+/);
    return tokens[tokens.length - 1];
  }

  function clearCandidates() {
    candidatesPanel.innerHTML = "";
  }

  function renderCandidates() {
    clearCandidates();
    var token = lastSyllableToken(pinyinInput);
    if (!/[1-5]$/.test(token)) return; // only once the tone number is typed

    var converted = convertSyllable(token);
    var candidates = PINYIN_HANZI_DATA[converted];
    if (!candidates || !candidates.length) return;

    candidates.forEach(function (pair) {
      var hanzi = pair[0];
      var definition = pair[1];

      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "candidate-btn";
      btn.title = definition;

      var charSpan = document.createElement("span");
      charSpan.className = "cb-char";
      charSpan.textContent = hanzi;

      var defSpan = document.createElement("span");
      defSpan.className = "cb-def";
      defSpan.textContent = definition;

      btn.appendChild(charSpan);
      btn.appendChild(defSpan);

      btn.addEventListener("click", function () {
        hanziInput.value += hanzi;
        // commit the syllable (numeral -> diacritic) and start the next one
        pinyinInput.value = pinyinInput.value.replace(/\S+$/, converted) + " ";
        pinyinPreview.textContent = convertPinyin(pinyinInput.value) || " ";
        // Pre-fill meaning tags from the candidate's dictionary definition;
        // the user can still remove any of them before saving the word.
        splitDefinitionIntoTags(definition).forEach(addMeaningTag);
        clearCandidates();
        pinyinInput.focus();
      });

      candidatesPanel.appendChild(btn);
    });
  }

  pinyinInput.addEventListener("input", function () {
    var converted = convertPinyin(pinyinInput.value);
    pinyinPreview.textContent = converted || " ";
    renderCandidates();
  });

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    formError.textContent = "";

    var hanzi = hanziInput.value.trim();
    var pinyinRaw = pinyinInput.value.trim();
    if (meaningInput.value.trim()) addMeaningTag(meaningInput.value);
    var meaning = meaningTags.slice();

    if (!hanzi || !pinyinRaw || meaning.length === 0) {
      formError.textContent = "Hanzi, pinyin, and at least one meaning tag are all required.";
      return;
    }

    var pinyin = convertPinyin(pinyinRaw);

    entries.push({
      id: makeId(),
      hanzi: hanzi,
      pinyin: pinyin,
      meaning: meaning,
      createdAt: new Date().toISOString()
    });

    persistEntries();
    renderAll();

    form.reset();
    pinyinPreview.textContent = " ";
    clearCandidates();
    resetMeaningTags();
    hanziInput.focus();
  });

  // ---- phrase entry form ----

  var phraseForm = document.getElementById("phrase-form");
  var phraseInput = document.getElementById("phrase-input");
  var phraseHanziPreview = document.getElementById("phrase-hanzi-preview");
  var phraseCandidatesPanel = document.getElementById("phrase-candidates-panel");
  var phraseWordInsertSearchInput = document.getElementById("phrase-word-insert-search");
  var phraseWordInsertResultsEl = document.getElementById("phrase-word-insert-results");
  var phrasePinyinInput = document.getElementById("phrase-pinyin-input");
  var phraseMeaningInput = document.getElementById("phrase-meaning-input");
  var phraseTagsPreview = document.getElementById("phrase-tags-preview");
  var phraseFormError = document.getElementById("phrase-form-error");

  var phraseHanziBuffer = ""; // accumulated via candidate clicks, pinyin-typing mode only

  function phraseInputHasCjk() {
    return containsCjk(phraseInput.value);
  }

  function getPhraseFinalHanzi() {
    return (phraseInputHasCjk() ? phraseInput.value : phraseHanziBuffer).trim();
  }

  // Like getPhraseFinalHanzi(), but for the live reference rows only: while
  // typing pinyin, the confirmed buffer only grows once a candidate is
  // actually clicked, so the reference rows would otherwise sit frozen on
  // whatever was last confirmed while the current syllable is being typed.
  // This appends a best-guess hanzi (the top candidate, same source as the
  // candidates panel) for the in-progress syllable once it has a tone
  // digit, exactly mirroring when the candidates panel itself goes live --
  // never used for the actual saved hanzi, the Tags preview, or anything
  // else that must reflect only confirmed content.
  function getPhraseLiveReferenceHanzi() {
    if (phraseInputHasCjk()) return phraseInput.value.trim();
    var token = lastSyllableToken(phraseInput);
    var guess = "";
    if (/[1-5]$/.test(token)) {
      var converted = convertSyllable(token);
      var candidates = PINYIN_HANZI_DATA[converted];
      if (candidates && candidates.length) guess = candidates[0][0];
    }
    return (phraseHanziBuffer + guess).trim();
  }

  function updatePhrasePreview() {
    var text = phraseInputHasCjk() ? phraseInput.value : phraseHanziBuffer;
    phraseHanziPreview.textContent = text || " ";
  }

  function updatePhraseTagsPreview() {
    var hanzi = getPhraseFinalHanzi();
    phraseTagsPreview.innerHTML = "";
    var info = hanzi ? derivePhraseTags(hanzi, entries) : { tags: [] };
    if (!info.tags.length) {
      var hint = document.createElement("span");
      hint.className = "hint";
      hint.textContent = "No matching words yet.";
      phraseTagsPreview.appendChild(hint);
      return;
    }
    info.tags.forEach(function (tag) {
      var pill = document.createElement("span");
      pill.className = "meaning-pill";
      pill.textContent = tag;
      phraseTagsPreview.appendChild(pill);
    });
  }

  function clearPhraseCandidates() {
    phraseCandidatesPanel.innerHTML = "";
  }

  // ---- live reference while building a phrase: known vocabulary + CC-CEDICT ----
  //
  // Two read-only rows below the phrase input showing which of your own
  // saved words, and which CC-CEDICT entries, are found as substrings of
  // the hanzi built so far -- separate from (and richer than) the derived
  // Tags preview, which only lists the meaning tags themselves.

  var phraseReferenceEl = document.getElementById("phrase-reference");
  var phraseVocabChipsEl = document.getElementById("phrase-vocab-chips");
  var phraseCedictChipsEl = document.getElementById("phrase-cedict-chips");
  var PHRASE_REFERENCE_CAP = 5;
  var phraseVocabExpanded = false;
  var phraseCedictExpanded = false;

  function computePhraseVocabMatches(phraseHanzi) {
    return matchWordsInPhrase(phraseHanzi, entries).slice().sort(function (a, b) {
      return b.hanzi.length - a.hanzi.length || new Date(b.createdAt) - new Date(a.createdAt);
    });
  }

  function computePhraseCedictMatches(phraseHanzi) {
    if (!cedictData) return [];
    return cedictData
      .filter(function (entry) { return phraseHanzi.indexOf(entry[1]) !== -1; })
      .sort(function (a, b) { return b[1].length - a[1].length; });
  }

  function buildRefChip(hanzi, pinyin, def) {
    var chip = document.createElement("div");
    chip.className = "ref-chip";
    if (def) chip.title = def;

    var hanziEl = document.createElement("span");
    hanziEl.className = "chip-hanzi";
    hanziEl.textContent = hanzi;
    chip.appendChild(hanziEl);

    var pinyinEl = document.createElement("span");
    pinyinEl.className = "chip-pinyin";
    pinyinEl.textContent = pinyin;
    chip.appendChild(pinyinEl);

    if (def) {
      var defEl = document.createElement("span");
      defEl.className = "chip-def";
      defEl.textContent = def;
      chip.appendChild(defEl);
    }

    return chip;
  }

  // Renders items as chips into container, capped with a "Show N more"
  // chip-row button (wraps alongside the chips) until expanded is true.
  function renderChipRow(container, items, expanded, buildChip, onExpand) {
    container.innerHTML = "";
    if (!items.length) {
      var none = document.createElement("span");
      none.className = "hint";
      none.textContent = "No matches yet.";
      container.appendChild(none);
      return;
    }

    var visible = expanded ? items : items.slice(0, PHRASE_REFERENCE_CAP);
    visible.forEach(function (item) { container.appendChild(buildChip(item)); });

    if (!expanded && items.length > PHRASE_REFERENCE_CAP) {
      var remaining = items.length - PHRASE_REFERENCE_CAP;
      var moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "tiny-btn secondary-btn";
      moreBtn.textContent = "Show " + remaining + " more";
      moreBtn.addEventListener("click", onExpand);
      container.appendChild(moreBtn);
    }
  }

  function renderPhraseVocabRow(hanzi) {
    renderChipRow(phraseVocabChipsEl, computePhraseVocabMatches(hanzi), phraseVocabExpanded, function (word) {
      return buildRefChip(word.hanzi, word.pinyin, word.meaning.join(", "));
    }, function () {
      phraseVocabExpanded = true;
      renderPhraseVocabRow(hanzi);
    });
  }

  function renderPhraseCedictRow(hanzi) {
    if (!cedictData) {
      phraseCedictChipsEl.innerHTML = "";
      var loading = document.createElement("span");
      loading.className = "hint";
      loading.textContent = "Loading dictionary reference…";
      phraseCedictChipsEl.appendChild(loading);

      loadCedict().then(function () {
        if (getPhraseLiveReferenceHanzi() === hanzi) renderPhraseCedictRow(hanzi);
      }).catch(function () {
        if (getPhraseLiveReferenceHanzi() !== hanzi) return;
        phraseCedictChipsEl.innerHTML = "";
        var err = document.createElement("span");
        err.className = "hint";
        err.textContent = "Couldn't load the dictionary reference (offline or blocked).";
        phraseCedictChipsEl.appendChild(err);
      });
      return;
    }

    renderChipRow(phraseCedictChipsEl, computePhraseCedictMatches(hanzi), phraseCedictExpanded, function (entry) {
      return buildRefChip(entry[1], cedictPinyinToDisplay(entry[2]), entry[3].join("; "));
    }, function () {
      phraseCedictExpanded = true;
      renderPhraseCedictRow(hanzi);
    });
  }

  function renderPhraseReference() {
    var hanzi = getPhraseLiveReferenceHanzi();
    if (!hanzi) {
      phraseReferenceEl.hidden = true;
      phraseVocabChipsEl.innerHTML = "";
      phraseCedictChipsEl.innerHTML = "";
      return;
    }
    phraseReferenceEl.hidden = false;
    renderPhraseVocabRow(hanzi);
    renderPhraseCedictRow(hanzi);
  }

  function renderPhraseCandidates() {
    clearPhraseCandidates();
    var token = lastSyllableToken(phraseInput);
    if (!/[1-5]$/.test(token)) return;

    var converted = convertSyllable(token);
    var candidates = PINYIN_HANZI_DATA[converted];
    if (!candidates || !candidates.length) return;

    candidates.forEach(function (pair) {
      var hanzi = pair[0];
      var definition = pair[1];

      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "candidate-btn";
      btn.title = definition;

      var charSpan = document.createElement("span");
      charSpan.className = "cb-char";
      charSpan.textContent = hanzi;

      var defSpan = document.createElement("span");
      defSpan.className = "cb-def";
      defSpan.textContent = definition;

      btn.appendChild(charSpan);
      btn.appendChild(defSpan);

      btn.addEventListener("click", function () {
        phraseHanziBuffer += hanzi;
        phraseInput.value = phraseInput.value.replace(/\S+$/, converted) + " ";
        phrasePinyinInput.value = convertPinyin(phraseInput.value);
        updatePhrasePreview();
        updatePhraseTagsPreview();
        phraseVocabExpanded = false;
        phraseCedictExpanded = false;
        renderPhraseReference();
        clearPhraseCandidates();
        phraseInput.focus();
      });

      phraseCandidatesPanel.appendChild(btn);
    });
  }

  // ---- insert a saved word directly, bypassing the pinyin-candidate list ----
  //
  // The pinyin candidates above only ever draw from the bundled single-
  // character frequency data, which doesn't cover every word someone
  // might have registered. Searching your own vocabulary here instead
  // guarantees any word you've already saved can go into a phrase.

  function insertWordIntoPhrase(word) {
    if (phraseInputHasCjk()) {
      phraseInput.value += word.hanzi;
    } else {
      phraseHanziBuffer += word.hanzi;
      var hasTrailingToken = phraseInput.value.trim() !== "" && !/\s$/.test(phraseInput.value);
      phraseInput.value = (hasTrailingToken
        ? phraseInput.value.replace(/\S+$/, word.pinyin)
        : phraseInput.value + word.pinyin) + " ";
      phrasePinyinInput.value = convertPinyin(phraseInput.value);
    }
    updatePhrasePreview();
    updatePhraseTagsPreview();
    phraseVocabExpanded = false;
    phraseCedictExpanded = false;
    renderPhraseReference();
    clearPhraseCandidates();
    phraseInput.focus();
  }

  function computePhraseWordInsertCandidates(query) {
    var q = query.trim().toLowerCase();
    var qPlain = stripDiacritics(q);
    if (!q) return entries.slice().sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); }).slice(0, 20);
    return entries.filter(function (w) {
      return w.hanzi.toLowerCase().indexOf(q) !== -1 ||
        stripDiacritics(w.pinyin.toLowerCase()).indexOf(qPlain) !== -1 ||
        w.meaning.some(function (t) { return t.toLowerCase().indexOf(q) !== -1; });
    });
  }

  function renderPhraseWordInsertResults() {
    var candidates = computePhraseWordInsertCandidates(phraseWordInsertSearchInput.value);
    phraseWordInsertResultsEl.innerHTML = "";
    if (!candidates.length) {
      var none = document.createElement("span");
      none.className = "hint";
      none.textContent = "No matching words.";
      phraseWordInsertResultsEl.appendChild(none);
      return;
    }

    candidates.slice(0, 20).forEach(function (word) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "candidate-btn";
      btn.title = "Insert " + word.hanzi + " into the phrase";

      var charSpan = document.createElement("span");
      charSpan.className = "cb-char";
      charSpan.textContent = word.hanzi;
      var pinyinSpan = document.createElement("span");
      pinyinSpan.className = "cb-pinyin";
      pinyinSpan.textContent = word.pinyin;
      var defSpan = document.createElement("span");
      defSpan.className = "cb-def";
      defSpan.textContent = word.meaning.join(", ");

      btn.appendChild(charSpan);
      btn.appendChild(pinyinSpan);
      btn.appendChild(defSpan);
      btn.addEventListener("click", function () { insertWordIntoPhrase(word); });
      phraseWordInsertResultsEl.appendChild(btn);
    });
  }

  phraseWordInsertSearchInput.addEventListener("input", renderPhraseWordInsertResults);

  phraseInput.addEventListener("input", function () {
    if (phraseInputHasCjk()) {
      phraseHanziBuffer = "";
      clearPhraseCandidates();
    } else {
      phrasePinyinInput.value = convertPinyin(phraseInput.value);
      renderPhraseCandidates();
    }
    updatePhrasePreview();
    updatePhraseTagsPreview();
    phraseVocabExpanded = false;
    phraseCedictExpanded = false;
    renderPhraseReference();
  });

  phraseForm.addEventListener("submit", function (event) {
    event.preventDefault();
    phraseFormError.textContent = "";

    var hanzi = getPhraseFinalHanzi();
    if (!hanzi) {
      phraseFormError.textContent = "Hanzi is required — type pinyin to build it, or paste Hanzi directly.";
      return;
    }

    var pinyin = phrasePinyinInput.value.trim();
    if (!pinyin) {
      pinyin = autoFillPinyinForHanzi(hanzi, entries);
    }

    phrases.push({
      id: makeId(),
      hanzi: hanzi,
      pinyin: pinyin,
      meaning: phraseMeaningInput.value.trim(),
      createdAt: new Date().toISOString()
    });

    persistEntries();
    renderAll();

    phraseForm.reset();
    phraseHanziBuffer = "";
    clearPhraseCandidates();
    updatePhrasePreview();
    updatePhraseTagsPreview();
    phraseVocabExpanded = false;
    phraseCedictExpanded = false;
    renderPhraseReference();
    phraseInput.focus();
  });

  var phraseClearBtn = document.getElementById("phrase-clear-btn");
  phraseClearBtn.addEventListener("click", function () {
    phraseInput.value = "";
    phraseHanziBuffer = "";
    phrasePinyinInput.value = "";
    clearPhraseCandidates();
    phraseVocabExpanded = false;
    phraseCedictExpanded = false;
    updatePhrasePreview();
    updatePhraseTagsPreview();
    renderPhraseReference();
    phraseInput.focus();
  });

  updatePhraseTagsPreview();

  // ---- search ----

  var searchInput = document.getElementById("search-input");
  var searchResults = document.getElementById("search-results");
  var SEARCH_INLINE_CAP = 6;
  var searchPageState = { page: 1, pageSize: 20 };
  var searchExpanded = false;

  // Search only ever matches saved Words directly. Phrases surface as the
  // "top 2 related phrases" nested under whichever word matched, not as
  // their own standalone search results.
  function computeSearchMatches(query) {
    var q = query.trim().toLowerCase();
    if (!q) return [];
    var qPlain = stripDiacritics(q);

    return entries.filter(function (w) {
      return (
        w.hanzi.toLowerCase().indexOf(q) !== -1 ||
        stripDiacritics(w.pinyin.toLowerCase()).indexOf(qPlain) !== -1 ||
        w.meaning.some(function (t) { return t.toLowerCase().indexOf(q) !== -1; })
      );
    });
  }

  function buildTagsRow(tags) {
    var tagsEl = document.createElement("div");
    tagsEl.className = "rc-tags";
    tags.forEach(function (tag) {
      var pill = document.createElement("span");
      pill.className = "meaning-pill";
      pill.textContent = tag;
      tagsEl.appendChild(pill);
    });
    return tagsEl;
  }

  function buildHeadword(kindLabel, hanzi, pinyin, badge) {
    var head = document.createElement("div");
    head.className = "rc-headword";
    var kind = document.createElement("div");
    kind.className = "rc-kind";
    kind.textContent = kindLabel;
    var hanziEl = document.createElement("div");
    hanziEl.className = "rc-hanzi";
    hanziEl.textContent = hanzi;
    if (badge) hanziEl.appendChild(badge);
    var pinyinEl = document.createElement("div");
    pinyinEl.className = "rc-pinyin";
    pinyinEl.textContent = pinyin;
    head.appendChild(kind);
    head.appendChild(hanziEl);
    head.appendChild(pinyinEl);
    return head;
  }

  function buildWordCard(word) {
    var card = document.createElement("div");
    card.className = "result-card";

    var phrasesEl = document.createElement("div");
    phrasesEl.className = "rc-phrases";
    var allMatching = phrasesContainingWord(word, phrases, entries);
    var top = topPhrasesForWord(word, phrases, entries, 2);
    if (!top.length) {
      var none = document.createElement("div");
      none.className = "rc-phrase-meaning rc-none";
      none.textContent = "No example sentences yet.";
      phrasesEl.appendChild(none);
    } else {
      top.forEach(function (item) {
        var line = document.createElement("div");
        line.className = "rc-phrase-hanzi";
        line.textContent = item.phrase.hanzi;
        var lineBadge = buildTriviaBadge("phrase", item.phrase.id);
        if (lineBadge) line.appendChild(lineBadge);
        var pinyinLine = document.createElement("div");
        pinyinLine.className = "rc-phrase-pinyin";
        pinyinLine.textContent = item.phrase.pinyin;
        var meaningLine = document.createElement("div");
        meaningLine.className = "rc-phrase-meaning";
        meaningLine.textContent = item.phrase.meaning || "(no meaning yet)";
        phrasesEl.appendChild(line);
        phrasesEl.appendChild(pinyinLine);
        phrasesEl.appendChild(meaningLine);
      });
      if (allMatching.length > top.length) {
        var viewMoreBtn = document.createElement("button");
        viewMoreBtn.type = "button";
        viewMoreBtn.className = "secondary-btn tiny-btn rc-view-more";
        viewMoreBtn.textContent = "View all " + allMatching.length + " phrases";
        viewMoreBtn.addEventListener("click", function () {
          wordPhraseDetailFor = word.id;
          wordPhraseDetailPageState = { page: 1, pageSize: 20 };
          renderSearch();
        });
        phrasesEl.appendChild(viewMoreBtn);
      }
    }

    card.appendChild(buildHeadword("Word", word.hanzi, word.pinyin, buildTriviaBadge("word", word.id)));

    if (editingWordId === word.id) {
      var editingTagsEl = document.createElement("div");
      editingTagsEl.className = "rc-tags";
      editingTagsEl.appendChild(buildWordTagsEditor(word));
      card.appendChild(editingTagsEl);
    } else {
      var tagsEl = buildTagsRow(word.meaning);
      tagsEl.appendChild(buildEditTrigger(function () {
        editingWordId = word.id;
        renderAll();
      }, "Edit tags for " + word.hanzi));
      card.appendChild(tagsEl);
    }

    card.appendChild(phrasesEl);
    return card;
  }

  // ---- per-word phrase detail view ("View all N phrases with X") ----
  //
  // Distinct from the general search "Show more": this filters to phrases
  // containing this *exact* word (same id, i.e. same hanzi and pinyin),
  // not the broader set of words the query happens to also match (e.g.
  // homophones with different hanzi).

  var wordPhraseDetailFor = null;
  var wordPhraseDetailPageState = { page: 1, pageSize: 20 };

  function buildPhraseDetailItem(phrase) {
    var item = document.createElement("div");
    item.className = "result-card phrase-detail-item";

    var hanziEl = document.createElement("div");
    hanziEl.className = "rc-phrase-hanzi";
    hanziEl.textContent = phrase.hanzi;
    var detailBadge = buildTriviaBadge("phrase", phrase.id);
    if (detailBadge) hanziEl.appendChild(detailBadge);
    item.appendChild(hanziEl);

    var pinyinEl = document.createElement("div");
    pinyinEl.className = "rc-phrase-pinyin";
    pinyinEl.textContent = phrase.pinyin;
    item.appendChild(pinyinEl);

    if (editingPhraseId === phrase.id) {
      item.appendChild(buildPhraseMeaningEditor(phrase));
    } else {
      var meaningLine = document.createElement("div");
      meaningLine.className = "rc-phrase-meaning";
      meaningLine.textContent = phrase.meaning || "(no meaning yet)";
      item.appendChild(meaningLine);
      item.appendChild(buildEditTrigger(function () {
        editingPhraseId = phrase.id;
        renderAll();
      }, "Edit meaning for " + phrase.hanzi));
    }

    return item;
  }

  function renderWordPhraseDetail() {
    var word = entries.find(function (w) { return w.id === wordPhraseDetailFor; });
    if (!word) {
      wordPhraseDetailFor = null;
      renderSearch();
      return;
    }

    searchResults.hidden = false;
    searchResults.innerHTML = "";

    var backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "secondary-btn back-btn";
    backBtn.textContent = "← Back to search results";
    backBtn.addEventListener("click", function () {
      wordPhraseDetailFor = null;
      renderSearch();
    });
    searchResults.appendChild(backBtn);

    var heading = document.createElement("h3");
    heading.className = "detail-heading";
    heading.textContent = "Phrases with " + word.hanzi + " (" + word.pinyin + ")";
    searchResults.appendChild(heading);

    var matching = phrasesContainingWord(word, phrases, entries).slice().reverse();
    var list = document.createElement("div");
    list.className = "phrase-detail-list";

    if (!matching.length) {
      var none = document.createElement("p");
      none.className = "empty-state";
      none.textContent = "No phrases yet.";
      list.appendChild(none);
    } else {
      paginate(matching, wordPhraseDetailPageState).forEach(function (phrase) {
        list.appendChild(buildPhraseDetailItem(phrase));
      });
    }
    searchResults.appendChild(list);

    var paginationEl = document.createElement("div");
    paginationEl.className = "pagination";
    searchResults.appendChild(paginationEl);
    renderPaginationControls(paginationEl, wordPhraseDetailPageState, matching.length, renderWordPhraseDetail);
  }

  function renderSearch() {
    var query = searchInput.value;
    if (!query.trim()) {
      searchResults.hidden = true;
      searchResults.innerHTML = "";
      searchExpanded = false;
      wordPhraseDetailFor = null;
      return;
    }

    if (wordPhraseDetailFor) {
      renderWordPhraseDetail();
      return;
    }

    var matchedWords = computeSearchMatches(query);
    var sorted = matchedWords.slice().sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });

    searchResults.hidden = false;
    searchResults.innerHTML = "";

    if (!sorted.length) {
      var noneMsg = document.createElement("p");
      noneMsg.className = "empty-state";
      noneMsg.textContent = "No matching words saved.";
      searchResults.appendChild(noneMsg);
      return;
    }

    var visibleItems = searchExpanded ? paginate(sorted, searchPageState) : sorted.slice(0, SEARCH_INLINE_CAP);

    visibleItems.forEach(function (word) {
      searchResults.appendChild(buildWordCard(word));
    });

    if (!searchExpanded && sorted.length > SEARCH_INLINE_CAP) {
      var remaining = sorted.length - SEARCH_INLINE_CAP;
      var showMoreBtn = document.createElement("button");
      showMoreBtn.type = "button";
      showMoreBtn.className = "search-show-more";
      showMoreBtn.textContent = "Show " + remaining + " more result" + (remaining === 1 ? "" : "s");
      showMoreBtn.addEventListener("click", function () {
        searchExpanded = true;
        searchPageState.page = 1;
        renderSearch();
      });
      searchResults.appendChild(showMoreBtn);
    } else if (searchExpanded) {
      var paginationContainer = document.createElement("div");
      paginationContainer.className = "pagination";
      searchResults.appendChild(paginationContainer);
      renderPaginationControls(paginationContainer, searchPageState, sorted.length, renderSearch);
    }
  }

  // ---- CC-CEDICT reference lookup ----
  //
  // A secondary, read-only panel beneath your own search results: a lookup
  // against the open CC-CEDICT dictionary (hanzi or pinyin), never mixed
  // into your saved Words/Phrases data or storage. The ~8MB dataset is
  // only fetched the first time it's actually needed (lazy-loaded via a
  // dynamically injected <script>), not on page load.

  var cedictPanel = document.getElementById("cedict-panel");
  var cedictResultsEl = document.getElementById("cedict-results");
  var CEDICT_INLINE_CAP = 8;
  var cedictExpanded = false;
  var cedictPageState = { page: 1, pageSize: 20 };
  var cedictData = null;
  var cedictLoadPromise = null;

  function loadCedict() {
    if (cedictData) return Promise.resolve(cedictData);
    if (cedictLoadPromise) return cedictLoadPromise;
    cedictLoadPromise = new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = "data/cedict.js";
      script.onload = function () {
        cedictData = window.CEDICT_DATA || [];
        resolve(cedictData);
      };
      script.onerror = function () {
        cedictLoadPromise = null;
        reject(new Error("Failed to load CC-CEDICT reference data."));
      };
      document.body.appendChild(script);
    });
    return cedictLoadPromise;
  }

  // CC-CEDICT's raw pinyin field uses "u:" for ü (its own long-standing
  // convention), distinct from this app's "v" convention used elsewhere
  // (see convertSyllable) — translate before reusing convertPinyin/matching.
  function normalizeForPinyinMatch(text) {
    return stripDiacritics((text || "").toLowerCase())
      .replace(/u:/g, "v")
      .replace(/[^a-z]/g, "");
  }

  function cedictPinyinToDisplay(py) {
    return convertPinyin(py.replace(/u:/g, "v"));
  }

  function computeCedictMatches(query) {
    var q = query.trim();
    if (!q || !cedictData) return [];

    if (containsCjk(q)) {
      return cedictData.filter(function (entry) {
        return entry[1].indexOf(q) !== -1 || (entry[0] && entry[0].indexOf(q) !== -1);
      });
    }

    var qPlain = normalizeForPinyinMatch(q);
    if (!qPlain) return [];
    return cedictData.filter(function (entry) {
      return normalizeForPinyinMatch(entry[2]).indexOf(qPlain) !== -1;
    });
  }

  function buildCedictEntry(entry) {
    var trad = entry[0], simp = entry[1], py = entry[2], defs = entry[3];

    var card = document.createElement("div");
    card.className = "cedict-entry";

    var head = document.createElement("div");
    head.className = "ce-headword";

    var hanziEl = document.createElement("span");
    hanziEl.className = "ce-hanzi";
    hanziEl.textContent = simp;
    head.appendChild(hanziEl);

    if (trad) {
      var tradEl = document.createElement("span");
      tradEl.className = "ce-traditional";
      tradEl.textContent = "(" + trad + ")";
      head.appendChild(tradEl);
    }

    var pinyinEl = document.createElement("span");
    pinyinEl.className = "ce-pinyin";
    pinyinEl.textContent = cedictPinyinToDisplay(py);
    head.appendChild(pinyinEl);

    card.appendChild(head);

    var defsEl = document.createElement("p");
    defsEl.className = "ce-defs";
    defsEl.textContent = defs.join("; ");
    card.appendChild(defsEl);

    return card;
  }

  function renderCedictPanel(query) {
    var q = query.trim();
    if (!q) {
      cedictPanel.hidden = true;
      cedictResultsEl.innerHTML = "";
      cedictExpanded = false;
      return;
    }

    if (!cedictData) {
      cedictPanel.hidden = false;
      cedictResultsEl.innerHTML = "";
      var loading = document.createElement("p");
      loading.className = "cedict-loading";
      loading.textContent = "Loading dictionary reference\u2026";
      cedictResultsEl.appendChild(loading);

      loadCedict().then(function () {
        if (searchInput.value.trim() === q) renderCedictPanel(searchInput.value);
      }).catch(function () {
        if (searchInput.value.trim() !== q) return;
        cedictResultsEl.innerHTML = "";
        var err = document.createElement("p");
        err.className = "cedict-empty";
        err.textContent = "Couldn't load the dictionary reference (offline or blocked).";
        cedictResultsEl.appendChild(err);
      });
      return;
    }

    var matches = computeCedictMatches(q);
    cedictPanel.hidden = false;
    cedictResultsEl.innerHTML = "";

    if (!matches.length) {
      var none = document.createElement("p");
      none.className = "cedict-empty";
      none.textContent = "No dictionary matches.";
      cedictResultsEl.appendChild(none);
      return;
    }

    var visible = cedictExpanded ? paginate(matches, cedictPageState) : matches.slice(0, CEDICT_INLINE_CAP);
    visible.forEach(function (entry) {
      cedictResultsEl.appendChild(buildCedictEntry(entry));
    });

    if (!cedictExpanded && matches.length > CEDICT_INLINE_CAP) {
      var remaining = matches.length - CEDICT_INLINE_CAP;
      var moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "cedict-more-btn";
      moreBtn.textContent = "Show " + remaining + " more dictionary result" + (remaining === 1 ? "" : "s");
      moreBtn.addEventListener("click", function () {
        cedictExpanded = true;
        cedictPageState.page = 1;
        renderCedictPanel(searchInput.value);
      });
      cedictResultsEl.appendChild(moreBtn);
    } else if (cedictExpanded) {
      var paginationContainer = document.createElement("div");
      paginationContainer.className = "pagination";
      cedictResultsEl.appendChild(paginationContainer);
      renderPaginationControls(paginationContainer, cedictPageState, matches.length, function () {
        renderCedictPanel(searchInput.value);
      });
    }
  }

  searchInput.addEventListener("input", function () {
    searchExpanded = false;
    searchPageState.page = 1;
    wordPhraseDetailFor = null;
    renderSearch();

    cedictExpanded = false;
    cedictPageState.page = 1;
    renderCedictPanel(searchInput.value);
  });

  function renderAll() {
    renderWordTable();
    renderPhraseTable();
    renderSearch();
    renderPhraseWordInsertResults();
    if (quizSectionEl && !quizSectionEl.hidden) renderQuizCard();
    if (triviaSectionEl && !triviaSectionEl.hidden) renderTriviaMode();
  }

  // ---- word key / merge (dedup by hanzi + pinyin + meaning set) ----

  function entryKey(e) {
    var meaningKey = e.meaning.slice().sort().join("");
    return e.hanzi + "" + e.pinyin + "" + meaningKey;
  }

  function mergeEntries(newOnes) {
    var existingKeys = {};
    entries.forEach(function (e) { existingKeys[entryKey(e)] = true; });

    var added = 0;
    (newOnes || []).forEach(function (raw) {
      var hanzi = (raw.hanzi || "").trim();
      var pinyin = (raw.pinyin || "").trim();
      var meaning = normalizeMeaning(raw.meaning);
      if (!hanzi || !pinyin || meaning.length === 0) return;

      var candidate = { hanzi: hanzi, pinyin: pinyin, meaning: meaning };
      var key = entryKey(candidate);
      if (existingKeys[key]) return;
      existingKeys[key] = true;

      entries.push({
        id: raw.id || makeId(),
        hanzi: hanzi,
        pinyin: pinyin,
        meaning: meaning,
        createdAt: raw.createdAt || new Date().toISOString()
      });
      added++;
    });
    return added;
  }

  // ---- phrase key / merge (dedup by exact hanzi text) ----

  function mergePhrases(newOnes) {
    var existingKeys = {};
    phrases.forEach(function (p) { existingKeys[p.hanzi] = true; });

    var added = 0;
    (newOnes || []).forEach(function (raw) {
      var hanzi = (raw.hanzi || "").trim();
      if (!hanzi || existingKeys[hanzi]) return;
      existingKeys[hanzi] = true;

      phrases.push({
        id: raw.id || makeId(),
        hanzi: hanzi,
        pinyin: (raw.pinyin || "").trim(),
        meaning: (raw.meaning || "").trim(),
        createdAt: raw.createdAt || new Date().toISOString()
      });
      added++;
    });
    return added;
  }

  // ---- trivia merge (dedup by the trivia's own id; newest updatedAt wins) ----
  //
  // Many-to-many now: a trivia can be bound to several entries, so dedup
  // is by the article's own id rather than by a single binding. Preserving
  // incoming ids for words/phrases (mergeEntries above, mergePhrases
  // already did) is what keeps a trivia's entries bindings valid across
  // devices -- a word merged onto a fresh device keeps the same id it had
  // on the device that wrote trivia about it.

  function mergeTrivia(newOnes) {
    var byId = {};
    trivia.forEach(function (t) { byId[t.id] = t; });

    var added = 0;
    (newOnes || []).forEach(function (raw) {
      var normalized = normalizeTrivia(raw);
      if (!normalized.entries.length || !normalized.body.trim()) return;

      var existing = byId[normalized.id];
      if (!existing) {
        trivia.push(normalized);
        byId[normalized.id] = normalized;
        added++;
      } else if (new Date(normalized.updatedAt) > new Date(existing.updatedAt || 0)) {
        existing.entries = normalized.entries;
        existing.body = normalized.body;
        existing.updatedAt = normalized.updatedAt;
      }
    });
    return added;
  }

  // Removes one entry (word or phrase) from every trivia's bindings --
  // called when that word/phrase is deleted. A trivia left with zero
  // bindings as a result is dropped entirely, since it has nothing left
  // to be about.
  function removeEntryFromAllTrivia(entryType, entryId) {
    trivia.forEach(function (t) {
      t.entries = t.entries.filter(function (e) { return !(e.type === entryType && e.id === entryId); });
    });
    trivia = trivia.filter(function (t) { return t.entries.length > 0; });
  }

  // ---- JSON export/import (words + phrases together) ----

  var ioStatus = document.getElementById("io-status");

  document.getElementById("export-json-btn").addEventListener("click", function () {
    download(
      "mandarin-word-list.json",
      JSON.stringify({ words: entries, phrases: phrases, trivia: trivia }, null, 2),
      "application/json"
    );
  });

  document.getElementById("import-json-input").addEventListener("change", function (event) {
    var file = event.target.files[0];
    if (!file) return;

    var reader = new FileReader();
    reader.onload = function () {
      try {
        var parsed = JSON.parse(String(reader.result));
        var wordsIn, phrasesIn, triviaIn;
        if (Array.isArray(parsed)) {
          wordsIn = parsed; // legacy words-only export
          phrasesIn = [];
          triviaIn = [];
        } else if (parsed && typeof parsed === "object") {
          wordsIn = Array.isArray(parsed.words) ? parsed.words : [];
          phrasesIn = Array.isArray(parsed.phrases) ? parsed.phrases : [];
          triviaIn = Array.isArray(parsed.trivia) ? parsed.trivia : [];
        } else {
          throw new Error("Unrecognized JSON shape.");
        }

        var addedWords = mergeEntries(wordsIn);
        var addedPhrases = mergePhrases(phrasesIn);
        var addedTrivia = mergeTrivia(triviaIn);
        persistEntries();
        renderAll();
        ioStatus.textContent =
          "Imported " + addedWords + " word" + (addedWords === 1 ? "" : "s") +
          ", " + addedPhrases + " phrase" + (addedPhrases === 1 ? "" : "s") +
          ", and " + addedTrivia + " trivia article" + (addedTrivia === 1 ? "" : "s") + ".";
      } catch (err) {
        ioStatus.textContent = "Import failed: " + err.message;
      }
      event.target.value = "";
    };
    reader.readAsText(file);
  });

  // ---- word CSV export/import (scoped to Words browse tab) ----

  var wordCsvStatus = document.getElementById("word-csv-status");

  document.getElementById("export-words-csv-btn").addEventListener("click", function () {
    var rows = [["hanzi", "pinyin", "meaning", "createdAt"]];
    entries.forEach(function (e) {
      rows.push([e.hanzi, e.pinyin, e.meaning.join("; "), e.createdAt]);
    });
    var csv = rows.map(function (row) { return row.map(csvEscape).join(","); }).join("\n");
    download("mandarin-word-list-words.csv", csv, "text/csv");
  });

  document.getElementById("import-words-csv-input").addEventListener("change", function (event) {
    var file = event.target.files[0];
    if (!file) return;

    var reader = new FileReader();
    reader.onload = function () {
      try {
        var rows = parseCsv(String(reader.result));
        if (!rows.length) throw new Error("CSV file is empty.");
        var header = rows[0].map(function (h) { return h.trim().toLowerCase(); });
        var hIdx = header.indexOf("hanzi");
        var pIdx = header.indexOf("pinyin");
        var mIdx = header.indexOf("meaning");
        if (hIdx === -1 || pIdx === -1 || mIdx === -1) {
          throw new Error("CSV header must include hanzi, pinyin, meaning columns.");
        }
        var objs = rows.slice(1).map(function (r) {
          var tags = (r[mIdx] || "").split(/\s*;\s*/).filter(Boolean);
          return { hanzi: r[hIdx], pinyin: r[pIdx], meaning: tags };
        });
        var added = mergeEntries(objs);
        persistEntries();
        renderAll();
        wordCsvStatus.textContent = "Imported " + added + " new word" + (added === 1 ? "" : "s") + ".";
      } catch (err) {
        wordCsvStatus.textContent = "Import failed: " + err.message;
      }
      event.target.value = "";
    };
    reader.readAsText(file);
  });

  // ---- phrase CSV export/import (scoped to Phrases browse tab) ----

  var phraseCsvStatus = document.getElementById("phrase-csv-status");

  document.getElementById("export-phrases-csv-btn").addEventListener("click", function () {
    var rows = [["hanzi", "pinyin", "meaning", "tags", "createdAt"]];
    phrases.forEach(function (p) {
      var info = derivePhraseTags(p.hanzi, entries);
      rows.push([p.hanzi, p.pinyin, p.meaning, info.tags.join("; "), p.createdAt]);
    });
    var csv = rows.map(function (row) { return row.map(csvEscape).join(","); }).join("\n");
    download("mandarin-word-list-phrases.csv", csv, "text/csv");
  });

  document.getElementById("import-phrases-csv-input").addEventListener("change", function (event) {
    var file = event.target.files[0];
    if (!file) return;

    var reader = new FileReader();
    reader.onload = function () {
      try {
        var rows = parseCsv(String(reader.result));
        if (!rows.length) throw new Error("CSV file is empty.");
        var header = rows[0].map(function (h) { return h.trim().toLowerCase(); });
        var hIdx = header.indexOf("hanzi");
        var pIdx = header.indexOf("pinyin");
        var mIdx = header.indexOf("meaning");
        if (hIdx === -1) throw new Error("CSV header must include a hanzi column.");
        // "tags" column, if present, is ignored on import -- tags are always
        // derived dynamically from the current word list, never stored.
        var objs = rows.slice(1).map(function (r) {
          return {
            hanzi: r[hIdx],
            pinyin: pIdx !== -1 ? r[pIdx] : "",
            meaning: mIdx !== -1 ? r[mIdx] : ""
          };
        });
        var added = mergePhrases(objs);
        persistEntries();
        renderAll();
        phraseCsvStatus.textContent = "Imported " + added + " new phrase" + (added === 1 ? "" : "s") + ".";
      } catch (err) {
        phraseCsvStatus.textContent = "Import failed: " + err.message;
      }
      event.target.value = "";
    };
    reader.readAsText(file);
  });

  // ---- internal browser storage (Origin Private File System) ----
  //
  // A real file, managed entirely by the browser, that autosaves with no
  // folder picker and no permission prompt -- the "predetermined internal
  // folder" default. It's sandboxed per-origin and isn't visible in a normal
  // file browser; that's what makes it permission-free. Supported in Chrome
  // and Edge when the page is served over http(s); NOT available when the
  // page is opened directly as a file:// URL, so this silently does nothing
  // in that case and localStorage (always active) remains the baseline.

  var OPFS_SAVE_FILENAME = "mandarin-word-list.json";
  var opfsSupported = !!(navigator.storage && typeof navigator.storage.getDirectory === "function");
  var opfsRootPromise = null;
  var opfsStatus = document.getElementById("opfs-status");

  function getOpfsRoot() {
    if (!opfsSupported) return Promise.resolve(null);
    if (!opfsRootPromise) {
      opfsRootPromise = navigator.storage.getDirectory().catch(function () { return null; });
    }
    return opfsRootPromise;
  }

  function snapshotPayload() {
    return JSON.stringify({ words: entries, phrases: phrases, trivia: trivia }, null, 2);
  }

  function parseSnapshotPayload(text) {
    if (!text.trim()) return { words: [], phrases: [], trivia: [] };
    var parsed = JSON.parse(text);
    if (Array.isArray(parsed)) return { words: parsed, phrases: [], trivia: [] };
    return {
      words: Array.isArray(parsed.words) ? parsed.words : [],
      phrases: Array.isArray(parsed.phrases) ? parsed.phrases : [],
      trivia: Array.isArray(parsed.trivia) ? parsed.trivia : []
    };
  }

  function writeSnapshotToOpfs() {
    return getOpfsRoot().then(function (root) {
      if (!root) return;
      return root.getFileHandle(OPFS_SAVE_FILENAME, { create: true })
        .then(function (fileHandle) { return fileHandle.createWritable(); })
        .then(function (writable) {
          return writable.write(snapshotPayload()).then(function () {
            return writable.close();
          });
        })
        .catch(function () { /* best-effort; localStorage is still the source of truth */ });
    });
  }

  function readOpfsData() {
    return getOpfsRoot().then(function (root) {
      if (!root) return null;
      return root.getFileHandle(OPFS_SAVE_FILENAME)
        .then(function (fileHandle) { return fileHandle.getFile(); })
        .then(function (file) { return file.text(); })
        .then(parseSnapshotPayload)
        .catch(function () { return null; });
    });
  }

  if (opfsSupported) {
    // getDirectory() exists in Chrome/Edge even when the page can't actually
    // use it (e.g. opened as a file:// URL, where it throws SecurityError).
    // Only announce/rely on it once we've confirmed it really works here.
    getOpfsRoot().then(function (root) {
      if (!root) return;
      opfsStatus.textContent = "+ browser-internal backup (automatic)";
      // Merge in anything already saved to internal storage (e.g. from a
      // previous visit before localStorage existed, or after it was
      // cleared), then make sure internal storage has today's list too.
      return readOpfsData().then(function (data) {
        if (data === null) {
          return writeSnapshotToOpfs();
        }
        var addedWords = mergeEntries(data.words);
        var addedPhrases = mergePhrases(data.phrases);
        var addedTrivia = mergeTrivia(data.trivia);
        if (addedWords > 0 || addedPhrases > 0 || addedTrivia > 0) {
          saveEntries(entries);
          savePhrases(phrases);
          saveTrivia(trivia);
          renderAll();
        }
        return writeSnapshotToOpfs();
      });
    });
  }

  // ---- local folder sync (File System Access API: Chrome, Edge) ----

  var FOLDER_SAVE_FILENAME = "mandarin-word-list.json";
  var FOLDER_HANDLE_DB = "mandarinWordList.folderHandle";
  var FOLDER_HANDLE_STORE = "handles";
  var FOLDER_HANDLE_KEY = "lastFolder";

  var folderSyncSupported = typeof window.showDirectoryPicker === "function" && "indexedDB" in window;
  var connectedDirHandle = null;
  var pendingReconnectHandle = null;

  var connectFolderBtn = document.getElementById("connect-folder-btn");
  var disconnectFolderBtn = document.getElementById("disconnect-folder-btn");
  var folderStatus = document.getElementById("folder-status");

  function setFolderStatus(text) {
    folderStatus.textContent = text || "";
  }

  function setConnectedUi(dirHandle) {
    pendingReconnectHandle = null;
    connectFolderBtn.hidden = true;
    disconnectFolderBtn.hidden = false;
    setFolderStatus("Connected: “" + dirHandle.name + "” (autosaving)");
  }

  function setDisconnectedUi(message) {
    pendingReconnectHandle = null;
    connectFolderBtn.hidden = false;
    connectFolderBtn.textContent = "Connect Local Folder";
    disconnectFolderBtn.hidden = true;
    setFolderStatus(message);
  }

  // Minimal IndexedDB key-value wrapper, just to persist the directory handle
  // itself (FileSystemDirectoryHandle objects are structured-cloneable) so the
  // app can offer to resume the same folder on the next visit.
  function openHandleDb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(FOLDER_HANDLE_DB, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore(FOLDER_HANDLE_STORE); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function idbGet(key) {
    return openHandleDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var req = db.transaction(FOLDER_HANDLE_STORE, "readonly").objectStore(FOLDER_HANDLE_STORE).get(key);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function idbSet(key, value) {
    return openHandleDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(FOLDER_HANDLE_STORE, "readwrite");
        tx.objectStore(FOLDER_HANDLE_STORE).put(value, key);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function idbDelete(key) {
    return openHandleDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(FOLDER_HANDLE_STORE, "readwrite");
        tx.objectStore(FOLDER_HANDLE_STORE).delete(key);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function writeSnapshotToFolder() {
    if (!connectedDirHandle) return Promise.resolve();
    return connectedDirHandle.getFileHandle(FOLDER_SAVE_FILENAME, { create: true })
      .then(function (fileHandle) { return fileHandle.createWritable(); })
      .then(function (writable) {
        return writable.write(snapshotPayload()).then(function () {
          return writable.close();
        });
      })
      .catch(function (err) {
        setFolderStatus("Autosave to folder failed: " + err.message);
      });
  }

  // Saves to localStorage (always), internal browser storage (if supported),
  // the explicitly connected folder (if any), and Google Drive (if
  // connected) -- words and phrases both.
  function persistEntries() {
    saveEntries(entries);
    savePhrases(phrases);
    saveTrivia(trivia);
    writeSnapshotToOpfs();
    writeSnapshotToFolder();
    writeDriveFile();
  }

  // Reads the save file from a folder. Resolves null if the folder doesn't
  // have one yet (first time connecting this folder).
  function readFolderData(dirHandle) {
    return dirHandle.getFileHandle(FOLDER_SAVE_FILENAME)
      .then(function (fileHandle) { return fileHandle.getFile(); })
      .then(function (file) { return file.text(); })
      .then(parseSnapshotPayload)
      .catch(function (err) {
        if (err && err.name === "NotFoundError") return null;
        throw err;
      });
  }

  function connectToFolder(dirHandle) {
    connectedDirHandle = dirHandle;
    return readFolderData(dirHandle)
      .then(function (data) {
        if (data === null) {
          return writeSnapshotToFolder().then(function () { return { words: 0, phrases: 0, trivia: 0 }; });
        }
        var addedWords = mergeEntries(data.words);
        var addedPhrases = mergePhrases(data.phrases);
        var addedTrivia = mergeTrivia(data.trivia);
        saveEntries(entries);
        savePhrases(phrases);
        saveTrivia(trivia);
        renderAll();
        return writeSnapshotToFolder().then(function () { return { words: addedWords, phrases: addedPhrases, trivia: addedTrivia }; });
      })
      .then(function (added) {
        setConnectedUi(dirHandle);
        if (added.words > 0 || added.phrases > 0 || added.trivia > 0) {
          var parts = [];
          if (added.words > 0) parts.push(added.words + " word" + (added.words === 1 ? "" : "s"));
          if (added.phrases > 0) parts.push(added.phrases + " phrase" + (added.phrases === 1 ? "" : "s"));
          if (added.trivia > 0) parts.push(added.trivia + " trivia article" + (added.trivia === 1 ? "" : "s"));
          setFolderStatus(
            "Connected: “" + dirHandle.name + "” (autosaving) — merged " + parts.join(", ") + " from folder."
          );
        }
      })
      .catch(function (err) {
        connectedDirHandle = null;
        setDisconnectedUi("Couldn't read “" + dirHandle.name + "”: " + err.message);
      });
  }

  if (!folderSyncSupported) {
    connectFolderBtn.disabled = true;
    setFolderStatus("Local folder sync needs Chrome or Edge (File System Access API).");
  } else {
    connectFolderBtn.addEventListener("click", function () {
      if (pendingReconnectHandle) {
        var handle = pendingReconnectHandle;
        handle.requestPermission({ mode: "readwrite" }).then(function (result) {
          if (result === "granted") {
            connectToFolder(handle);
          } else {
            idbDelete(FOLDER_HANDLE_KEY).catch(function () {});
            setDisconnectedUi("Permission denied for “" + handle.name + "”.");
          }
        });
        return;
      }

      window.showDirectoryPicker({ mode: "readwrite" })
        .then(function (dirHandle) {
          return idbSet(FOLDER_HANDLE_KEY, dirHandle).then(function () {
            return connectToFolder(dirHandle);
          });
        })
        .catch(function (err) {
          if (err && err.name === "AbortError") return; // user closed the picker
          setFolderStatus("Couldn't connect: " + err.message);
        });
    });

    disconnectFolderBtn.addEventListener("click", function () {
      connectedDirHandle = null;
      idbDelete(FOLDER_HANDLE_KEY).catch(function () {});
      setDisconnectedUi("Disconnected. Entries stay saved in this browser.");
    });

    // Resume the last-connected folder automatically when possible. Browsers
    // only let queryPermission() run without a user gesture, so a silent
    // resume only happens if permission is still granted from this session;
    // otherwise we surface a one-click "Reconnect" instead of the full
    // folder picker, since requestPermission() needs a user gesture.
    idbGet(FOLDER_HANDLE_KEY)
      .then(function (dirHandle) {
        if (!dirHandle) return;
        return dirHandle.queryPermission({ mode: "readwrite" }).then(function (permission) {
          if (permission === "granted") {
            return connectToFolder(dirHandle);
          }
          pendingReconnectHandle = dirHandle;
          connectFolderBtn.hidden = false;
          connectFolderBtn.textContent = "Reconnect to “" + dirHandle.name + "”";
          disconnectFolderBtn.hidden = false;
          setFolderStatus("Click to resume autosaving to this folder.");
        });
      })
      .catch(function () { /* no previous folder, or it's no longer accessible */ });
  }

  // ---- Google Drive sync (Google Identity Services + Drive REST API) ----
  //
  // Unlike Local Folder (Chrome/Edge only, needs an OS-level sync client
  // already holding the file) or OPFS (invisible, per-browser), this talks
  // straight to Google's servers over plain HTTPS -- it works in any
  // browser, including Safari/iOS, and a second device can pick up the
  // same file the very first time it connects, no prior device required.
  // Trade-off: the access token this grants is short-lived (~1 hour) and,
  // with no backend to hold a client secret, can't be silently refreshed --
  // reconnecting periodically (a click + Google's consent screen) is
  // expected, not a bug.

  var GOOGLE_CLIENT_ID = "40984349574-0q0oiaq9tf2rrr9jss6kqb94ualglbgj.apps.googleusercontent.com";
  var DRIVE_FOLDER_NAME = "Monday";
  var DRIVE_FILE_NAME = "mandarin-word-list.json";
  var DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

  var driveAccessToken = null;
  var driveFolderId = null;
  var driveFileId = null;
  var driveTokenClient = null;

  var connectDriveBtn = document.getElementById("connect-drive-btn");
  var disconnectDriveBtn = document.getElementById("disconnect-drive-btn");
  var driveStatus = document.getElementById("drive-status");

  function setDriveStatus(text) {
    driveStatus.textContent = text || "";
  }

  function setDriveConnectedUi(message) {
    connectDriveBtn.hidden = true;
    disconnectDriveBtn.hidden = false;
    setDriveStatus(message);
  }

  function setDriveDisconnectedUi(message) {
    connectDriveBtn.hidden = false;
    connectDriveBtn.textContent = "Connect Google Drive";
    disconnectDriveBtn.hidden = true;
    setDriveStatus(message);
  }

  // Wraps fetch() with the bearer token and treats an expired/revoked token
  // as a disconnect -- there's no refresh-token flow available client-side,
  // so the recovery is just "click Connect again."
  function driveApiFetch(url, options) {
    options = options || {};
    options.headers = options.headers || {};
    options.headers["Authorization"] = "Bearer " + driveAccessToken;
    return fetch(url, options).then(function (res) {
      if (res.status === 401) {
        driveAccessToken = null;
        driveFolderId = null;
        driveFileId = null;
        setDriveDisconnectedUi("Google Drive session expired — click Connect to resume.");
        throw new Error("Drive session expired");
      }
      if (!res.ok) {
        throw new Error("Drive API error (" + res.status + ")");
      }
      return res;
    });
  }

  // drive.file scope only ever surfaces files/folders this app created (or
  // the user explicitly opened with it via a picker, which this app doesn't
  // use), so a plain name search here reliably finds a folder or file this
  // same app created on any device, for this Google account -- that's what
  // makes a fresh device able to find existing data with no prior setup.
  function findDriveFolder() {
    var q = encodeURIComponent(
      "name='" + DRIVE_FOLDER_NAME + "' and mimeType='application/vnd.google-apps.folder' and trashed=false"
    );
    return driveApiFetch("https://www.googleapis.com/drive/v3/files?q=" + q + "&fields=files(id,modifiedTime)&spaces=drive")
      .then(function (res) { return res.json(); })
      .then(function (data) {
        var folders = data.files || [];
        if (!folders.length) return null;
        folders.sort(function (a, b) { return new Date(b.modifiedTime) - new Date(a.modifiedTime); });
        return folders[0].id;
      });
  }

  function createDriveFolder() {
    return driveApiFetch("https://www.googleapis.com/drive/v3/files", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" })
    })
      .then(function (res) { return res.json(); })
      .then(function (data) { return data.id; });
  }

  function findOrCreateDriveFolder() {
    return findDriveFolder().then(function (folderId) {
      return folderId || createDriveFolder();
    });
  }

  function findDriveFile(folderId) {
    var q = encodeURIComponent(
      "name='" + DRIVE_FILE_NAME + "' and trashed=false and '" + folderId + "' in parents"
    );
    return driveApiFetch("https://www.googleapis.com/drive/v3/files?q=" + q + "&fields=files(id,modifiedTime)&spaces=drive")
      .then(function (res) { return res.json(); })
      .then(function (data) {
        var files = data.files || [];
        if (!files.length) return null;
        files.sort(function (a, b) { return new Date(b.modifiedTime) - new Date(a.modifiedTime); });
        return files[0].id;
      });
  }

  function readDriveFile(fileId) {
    return driveApiFetch("https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media")
      .then(function (res) { return res.text(); })
      .then(parseSnapshotPayload);
  }

  function createDriveFile(folderId) {
    var boundary = "monday-" + makeId();
    var body =
      "--" + boundary + "\r\n" +
      "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
      JSON.stringify({ name: DRIVE_FILE_NAME, mimeType: "application/json", parents: [folderId] }) + "\r\n" +
      "--" + boundary + "\r\n" +
      "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
      snapshotPayload() + "\r\n" +
      "--" + boundary + "--";

    return driveApiFetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart", {
      method: "POST",
      headers: { "Content-Type": "multipart/related; boundary=" + boundary },
      body: body
    })
      .then(function (res) { return res.json(); })
      .then(function (data) { return data.id; });
  }

  function writeDriveFile() {
    if (!driveAccessToken || !driveFileId) return Promise.resolve();
    return driveApiFetch("https://www.googleapis.com/upload/drive/v3/files/" + driveFileId + "?uploadType=media", {
      method: "PATCH",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: snapshotPayload()
    }).catch(function (err) {
      // A 401 already cleared driveAccessToken and set its own clearer
      // "session expired" message via setDriveDisconnectedUi -- don't
      // stomp on that with a generic failure message here.
      if (driveAccessToken) {
        setDriveStatus("Drive autosave failed: " + err.message);
      }
    });
  }

  function connectToDrive() {
    return findOrCreateDriveFolder()
      .then(function (folderId) {
        driveFolderId = folderId;
        return findDriveFile(folderId);
      })
      .then(function (fileId) {
        if (fileId) {
          driveFileId = fileId;
          return readDriveFile(fileId).then(function (data) {
            if (!data) return { words: 0, phrases: 0, trivia: 0 };
            var addedWords = mergeEntries(data.words);
            var addedPhrases = mergePhrases(data.phrases);
            var addedTrivia = mergeTrivia(data.trivia);
            saveEntries(entries);
            savePhrases(phrases);
            saveTrivia(trivia);
            renderAll();
            return writeDriveFile().then(function () { return { words: addedWords, phrases: addedPhrases, trivia: addedTrivia }; });
          });
        }
        return createDriveFile(driveFolderId).then(function (newFileId) {
          driveFileId = newFileId;
          return { words: 0, phrases: 0, trivia: 0 };
        });
      })
      .then(function (added) {
        var msg = "Connected to Google Drive (in “" + DRIVE_FOLDER_NAME + "” folder, autosaving)";
        if (added.words > 0 || added.phrases > 0 || added.trivia > 0) {
          var parts = [];
          if (added.words > 0) parts.push(added.words + " word" + (added.words === 1 ? "" : "s"));
          if (added.phrases > 0) parts.push(added.phrases + " phrase" + (added.phrases === 1 ? "" : "s"));
          if (added.trivia > 0) parts.push(added.trivia + " trivia article" + (added.trivia === 1 ? "" : "s"));
          msg += " — merged " + parts.join(", ") + " from Drive.";
        }
        setDriveConnectedUi(msg);
      })
      .catch(function (err) {
        driveAccessToken = null;
        driveFolderId = null;
        driveFileId = null;
        setDriveDisconnectedUi("Couldn't connect to Drive: " + err.message);
      });
  }

  connectDriveBtn.addEventListener("click", function () {
    if (typeof google === "undefined" || !google.accounts || !google.accounts.oauth2) {
      setDriveStatus("Google sign-in hasn't loaded (check your connection) — try again in a moment.");
      return;
    }
    if (!driveTokenClient) {
      driveTokenClient = google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: DRIVE_SCOPE,
        callback: function (response) {
          if (response.error) {
            setDriveDisconnectedUi("Google sign-in failed: " + response.error);
            return;
          }
          driveAccessToken = response.access_token;
          connectToDrive();
        }
      });
    }
    driveTokenClient.requestAccessToken();
  });

  disconnectDriveBtn.addEventListener("click", function () {
    if (driveAccessToken && typeof google !== "undefined" && google.accounts && google.accounts.oauth2) {
      google.accounts.oauth2.revoke(driveAccessToken, function () {});
    }
    driveAccessToken = null;
    driveFolderId = null;
    driveFileId = null;
    setDriveDisconnectedUi("Disconnected. Entries stay saved in this browser.");
  });

  // ---- app mode: Vocabulary <-> Quiz ----

  var APP_MODES = [
    { mode: "vocab", btn: document.getElementById("mode-tab-vocab"), els: document.querySelectorAll(".mode-vocab") },
    { mode: "quiz", btn: document.getElementById("mode-tab-quiz"), els: document.querySelectorAll(".mode-quiz") },
    { mode: "trivia", btn: document.getElementById("mode-tab-trivia"), els: document.querySelectorAll(".mode-trivia") }
  ];

  function setAppMode(mode) {
    APP_MODES.forEach(function (m) {
      var isActive = m.mode === mode;
      m.els.forEach(function (el) { el.hidden = !isActive; });
      m.btn.classList.toggle("is-active", isActive);
      m.btn.setAttribute("aria-selected", String(isActive));
    });
    if (mode === "quiz") renderQuizCard();
    if (mode === "trivia") renderTriviaMode();
  }

  APP_MODES.forEach(function (m) {
    m.btn.addEventListener("click", function () { setAppMode(m.mode); });
  });

  // ---- Quiz mode ----
  //
  // Draws random words/phrases as flashcards (hanzi or meaning shown,
  // pinyin + the other side hidden until revealed). The "no repeats until
  // you've seen everything" behavior is a shuffle-bag: each full pass
  // through the current pool is shuffled once and drawn front-to-back;
  // only once the bag is exhausted does it reshuffle and start a new pass.

  var quizSectionEl = document.getElementById("quiz-section");
  var quizEmptyEl = document.getElementById("quiz-empty");
  var quizCardEl = document.getElementById("quiz-card");
  var quizKindEl = document.getElementById("quiz-kind");
  var quizHanziEl = document.getElementById("quiz-hanzi");
  var quizPinyinEl = document.getElementById("quiz-pinyin");
  var quizMeaningEl = document.getElementById("quiz-meaning");
  var quizPrevBtn = document.getElementById("quiz-prev-btn");
  var quizNextBtn = document.getElementById("quiz-next-btn");
  var quizProgressEl = document.getElementById("quiz-progress");
  var quizTriviaListEl = document.getElementById("quiz-trivia-list");
  var quizSourceBtns = document.querySelectorAll("[data-quiz-source]");
  var quizPromptBtns = document.querySelectorAll("[data-quiz-prompt]");
  var quizDateBtns = document.querySelectorAll("[data-quiz-date]");

  var quizSource = "words"; // "words" | "phrases" | "both"
  var quizPromptSetting = "hanzi"; // "hanzi" | "meaning" | "random"
  var quizDateFilter = "all"; // "1" | "3" | "7" | "30" | "90" | "all" (days since added)
  var quizBag = []; // shuffled {type, id} refs for the current pass
  var quizBagIndex = -1; // index of the currently-drawn card within quizBag
  var quizHistory = []; // sequence of cards shown this pass: {ref, side}
  var quizHistoryIndex = -1; // position within quizHistory currently on screen
  var quizCurrentRef = null;
  var quizCurrentItem = null;
  var quizCurrentSide = "hanzi"; // resolved prompt side for the current card
  var quizRevealed = false;

  // Null means "all time" (no cutoff); otherwise the earliest createdAt
  // still included, as of the moment this is called.
  function quizDateCutoff() {
    if (quizDateFilter === "all") return null;
    var cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - Number(quizDateFilter));
    return cutoff;
  }

  function getQuizPool() {
    var pool = [];
    var cutoff = quizDateCutoff();
    function withinDateFilter(item) {
      return !cutoff || new Date(item.createdAt) >= cutoff;
    }
    if (quizSource === "words" || quizSource === "both") {
      entries.forEach(function (w) { if (withinDateFilter(w)) pool.push({ type: "word", id: w.id }); });
    }
    if (quizSource === "phrases" || quizSource === "both") {
      phrases.forEach(function (p) { if (withinDateFilter(p)) pool.push({ type: "phrase", id: p.id }); });
    }
    return pool;
  }

  // Whether the *unfiltered* source pool (ignoring the date filter) has
  // anything at all -- used to tell "nothing saved yet" apart from "nothing
  // saved recently enough" in the empty-state message.
  function quizSourceHasAnyEntries() {
    if (quizSource === "words") return entries.length > 0;
    if (quizSource === "phrases") return phrases.length > 0;
    return entries.length > 0 || phrases.length > 0;
  }

  function resolveQuizItem(ref) {
    var list = ref.type === "word" ? entries : phrases;
    return list.find(function (e) { return e.id === ref.id; }) || null;
  }

  function shuffled(array) {
    var arr = array.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    }
    return arr;
  }

  function pickPromptSide() {
    if (quizPromptSetting === "random") return Math.random() < 0.5 ? "hanzi" : "meaning";
    return quizPromptSetting;
  }

  // Advances to the next card in the shuffle bag, reshuffling a fresh pass
  // once exhausted. Drops any stale refs (item deleted since the bag was
  // built) instead of showing them.
  function drawNextQuizCard() {
    var pool = getQuizPool();
    if (!pool.length) {
      quizBag = [];
      quizBagIndex = -1;
      return null;
    }

    var guard = pool.length + quizBag.length + 2;
    while (guard-- > 0) {
      quizBagIndex++;
      if (quizBagIndex >= quizBag.length) {
        quizBag = shuffled(pool);
        quizBagIndex = 0;
      }
      var ref = quizBag[quizBagIndex];
      var item = resolveQuizItem(ref);
      if (item) return { ref: ref, item: item };
      quizBag.splice(quizBagIndex, 1);
      quizBagIndex--;
    }
    return null;
  }

  // Mirrors the card at quizHistory[quizHistoryIndex] into the "current"
  // vars the rest of renderQuizCard reads.
  function syncCurrentFromHistory() {
    var h = quizHistory[quizHistoryIndex];
    quizCurrentRef = h ? h.ref : null;
    quizCurrentItem = h ? resolveQuizItem(h.ref) : null;
    quizCurrentSide = h ? h.side : "hanzi";
  }

  // Moves forward: replays a card you'd stepped back from (if any), or
  // draws a fresh one from the shuffle bag and appends it to history.
  function goToNextQuizCard() {
    if (quizHistoryIndex < quizHistory.length - 1) {
      quizHistoryIndex++;
    } else {
      var drawn = drawNextQuizCard();
      if (!drawn) {
        quizHistory = [];
        quizHistoryIndex = -1;
        quizCurrentRef = null;
        quizCurrentItem = null;
        return;
      }
      quizHistory.push({ ref: drawn.ref, side: pickPromptSide() });
      quizHistoryIndex = quizHistory.length - 1;
    }
    quizRevealed = false;
    syncCurrentFromHistory();
  }

  // Moves back to the previous card already seen this pass, answer
  // hidden -- never draws a new card.
  function goToPreviousQuizCard() {
    if (quizHistoryIndex <= 0) return;
    quizHistoryIndex--;
    quizRevealed = false;
    syncCurrentFromHistory();
  }

  function startNewQuizCard() {
    quizHistory = [];
    quizHistoryIndex = -1;
    goToNextQuizCard();
  }

  // Trivia bound to the card on screen, shown only once the answer is
  // revealed -- reuses the Trivia mode's own lookup/snippet/full-view
  // helpers (defined further down this file; function declarations are
  // hoisted, so calling them here is safe).
  function renderQuizTriviaList() {
    var matches = quizCurrentRef ? triviaForEntry(quizCurrentRef.type, quizCurrentRef.id) : [];
    if (!quizRevealed || !matches.length) {
      quizTriviaListEl.hidden = true;
      quizTriviaListEl.innerHTML = "";
      return;
    }

    quizTriviaListEl.innerHTML = "";
    var heading = document.createElement("div");
    heading.className = "quiz-trivia-heading";
    heading.textContent = matches.length > 1 ? "Trivia (" + matches.length + ")" : "Trivia";
    quizTriviaListEl.appendChild(heading);

    matches.forEach(function (t) {
      var item = document.createElement("div");
      item.className = "quiz-trivia-item";

      var snippet = document.createElement("p");
      snippet.className = "quiz-trivia-snippet";
      snippet.textContent = triviaSnippet(t.body, 220);

      var viewBtn = document.createElement("button");
      viewBtn.type = "button";
      viewBtn.className = "secondary-btn tiny-btn";
      viewBtn.textContent = "View full trivia";
      viewBtn.addEventListener("click", function () { openTriviaFullView(t.id); });

      item.appendChild(snippet);
      item.appendChild(viewBtn);
      quizTriviaListEl.appendChild(item);
    });

    quizTriviaListEl.hidden = false;
  }

  function renderQuizCard() {
    if (!getQuizPool().length) {
      quizEmptyEl.textContent = (quizDateFilter !== "all" && quizSourceHasAnyEntries())
        ? "Nothing added in that timeframe yet -- try a wider range, or All time."
        : "Add some words or phrases first to quiz yourself.";
      quizEmptyEl.hidden = false;
      quizCardEl.hidden = true;
      quizProgressEl.textContent = "";
      quizPrevBtn.disabled = true;
      quizTriviaListEl.hidden = true;
      return;
    }
    quizEmptyEl.hidden = true;

    if (quizCurrentRef) quizCurrentItem = resolveQuizItem(quizCurrentRef);
    if (!quizCurrentRef || !quizCurrentItem) startNewQuizCard();

    if (!quizCurrentItem) {
      quizCardEl.hidden = true;
      quizTriviaListEl.hidden = true;
      return;
    }

    quizCardEl.hidden = false;

    var isWord = quizCurrentRef.type === "word";
    quizKindEl.textContent = isWord ? "Word" : "Phrase";
    quizHanziEl.textContent = quizCurrentItem.hanzi;
    quizPinyinEl.textContent = quizCurrentItem.pinyin;
    quizMeaningEl.textContent = isWord
      ? quizCurrentItem.meaning.join(", ")
      : (quizCurrentItem.meaning || "(no meaning yet)");

    var showHanzi = quizCurrentSide === "hanzi" || quizRevealed;
    var showMeaning = quizCurrentSide === "meaning" || quizRevealed;

    quizHanziEl.hidden = !showHanzi;
    quizMeaningEl.hidden = !showMeaning;
    quizPinyinEl.hidden = !quizRevealed;

    quizPrevBtn.disabled = quizHistoryIndex <= 0;

    renderQuizTriviaList();

    quizProgressEl.textContent = quizBag.length
      ? "Card " + (quizBagIndex + 1) + " of " + quizBag.length + " this round (no repeats until it reshuffles)"
      : "";
  }

  quizPrevBtn.addEventListener("click", function () {
    goToPreviousQuizCard();
    renderQuizCard();
  });

  // First press reveals the answer; once revealed, the next press moves
  // forward to a new card (with the answer hidden again).
  quizNextBtn.addEventListener("click", function () {
    if (!quizRevealed && quizCurrentItem) {
      quizRevealed = true;
    } else {
      goToNextQuizCard();
    }
    renderQuizCard();
  });

  quizSourceBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      quizSource = btn.dataset.quizSource;
      quizSourceBtns.forEach(function (b) { b.classList.toggle("is-active", b === btn); });
      quizBag = [];
      quizBagIndex = -1;
      startNewQuizCard();
      renderQuizCard();
    });
  });

  quizDateBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      quizDateFilter = btn.dataset.quizDate;
      quizDateBtns.forEach(function (b) { b.classList.toggle("is-active", b === btn); });
      quizBag = [];
      quizBagIndex = -1;
      startNewQuizCard();
      renderQuizCard();
    });
  });

  quizPromptBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      quizPromptSetting = btn.dataset.quizPrompt;
      quizPromptBtns.forEach(function (b) { b.classList.toggle("is-active", b === btn); });
      if (quizCurrentRef) {
        quizCurrentSide = pickPromptSide();
        quizRevealed = false;
        if (quizHistory[quizHistoryIndex]) quizHistory[quizHistoryIndex].side = quizCurrentSide;
      }
      renderQuizCard();
    });
  });

  // ---- Trivia mode ----
  //
  // A trivia article is free-text that can be bound to any number of
  // words/phrases (many-to-many: one article can tag several entries, and
  // one entry can have several articles). Three sub-views inside the
  // Trivia section: a list of everything with trivia, an editor (add/
  // edit), and a full-article reader. Word/phrase mentions inside a body
  // are stored as literal "{{word:<id>}}" / "{{phrase:<id>}}" tokens and
  // only resolved into rich two-line (hanzi + pinyin) chips at render
  // time, so editing/deleting a mentioned entry is reflected everywhere
  // instantly, with nothing to keep in sync.

  function recencyDesc(a, b) { return new Date(b.createdAt) - new Date(a.createdAt); }

  // Every trivia article that includes this entry among its bindings.
  function triviaForEntry(entryType, entryId) {
    return trivia.filter(function (t) {
      return t.entries.some(function (e) { return e.type === entryType && e.id === entryId; });
    });
  }

  function resolveEntryRef(ref) {
    if (ref.type === "word") {
      var w = entries.find(function (e) { return e.id === ref.id; });
      return w ? { type: "word", kindLabel: "Word", hanzi: w.hanzi, pinyin: w.pinyin, meaning: w.meaning.join(", ") } : null;
    }
    var p = phrases.find(function (ph) { return ph.id === ref.id; });
    return p ? { type: "phrase", kindLabel: "Phrase", hanzi: p.hanzi, pinyin: p.pinyin, meaning: p.meaning || "" } : null;
  }

  function resolveEntryRefs(refs) {
    return refs.map(resolveEntryRef).filter(Boolean);
  }

  var TRIVIA_TOKEN_RE = /\{\{(word|phrase):([^}]+)\}\}/g;

  function triviaBodyToPlainText(body) {
    return body.replace(TRIVIA_TOKEN_RE, function (_, type, id) {
      var subject = resolveEntryRef({ type: type, id: id });
      return subject ? subject.hanzi : "[deleted " + type + "]";
    });
  }

  function triviaSnippet(body, maxChars) {
    var plain = triviaBodyToPlainText(body).replace(/\s+/g, " ").trim();
    if (plain.length <= maxChars) return plain;
    return plain.slice(0, maxChars).trim() + "…";
  }

  function renderTriviaBodyInto(container, body) {
    container.innerHTML = "";
    body.split(/\n{2,}/).forEach(function (para) {
      if (!para.trim()) return;
      var p = document.createElement("p");
      p.className = "trivia-paragraph";

      var lastIndex = 0;
      var re = new RegExp(TRIVIA_TOKEN_RE.source, "g");
      var match;
      while ((match = re.exec(para))) {
        if (match.index > lastIndex) {
          p.appendChild(document.createTextNode(para.slice(lastIndex, match.index)));
        }
        var subject = resolveEntryRef({ type: match[1], id: match[2] });
        var mention = document.createElement("span");
        mention.className = "trivia-mention";
        if (subject) {
          var hanziEl = document.createElement("span");
          hanziEl.className = "tm-hanzi";
          hanziEl.textContent = subject.hanzi;
          var pinyinEl = document.createElement("span");
          pinyinEl.className = "tm-pinyin";
          pinyinEl.textContent = subject.pinyin;
          mention.appendChild(hanziEl);
          mention.appendChild(pinyinEl);
          mention.title = subject.meaning;
        } else {
          mention.classList.add("trivia-mention-missing");
          mention.textContent = "[deleted " + match[1] + "]";
        }
        p.appendChild(mention);
        lastIndex = match.index + match[0].length;
      }
      if (lastIndex < para.length) p.appendChild(document.createTextNode(para.slice(lastIndex)));

      container.appendChild(p);
    });
  }

  // Union of words relevant to a set of bindings -- used to rank the
  // insert-picker's search results and build its default suggestions: a
  // word binding contributes itself; a phrase binding contributes every
  // word matched inside that phrase (its own derived-tags vocabulary).
  function boundWordsForEntries(entryRefs) {
    var byId = {};
    entryRefs.forEach(function (ref) {
      if (ref.type === "word") {
        var w = entries.find(function (e) { return e.id === ref.id; });
        if (w) byId[w.id] = w;
      } else {
        var p = phrases.find(function (ph) { return ph.id === ref.id; });
        if (p) derivePhraseTags(p.hanzi, entries).matchedWords.forEach(function (mw) { byId[mw.id] = mw; });
      }
    });
    return Object.keys(byId).map(function (id) { return byId[id]; });
  }

  function computeTriviaInsertCandidates(query, insertType, boundEntryRefs) {
    var boundWords = boundWordsForEntries(boundEntryRefs);
    var pool = insertType === "word" ? entries : phrases;
    var q = query.trim();

    if (!q) {
      if (insertType === "word" && boundWords.length) return boundWords.slice().sort(recencyDesc);
      if (insertType === "phrase" && boundWords.length) {
        var containing = phrases.filter(function (p) {
          return boundWords.some(function (w) { return p.hanzi.indexOf(w.hanzi) !== -1; });
        });
        if (containing.length) return containing.slice().sort(recencyDesc);
      }
      return pool.slice().sort(recencyDesc).slice(0, 20);
    }

    var isHanziQuery = containsCjk(q);
    var qPlain = stripDiacritics(q.toLowerCase());
    var matches = pool.filter(function (item) {
      return isHanziQuery
        ? item.hanzi.indexOf(q) !== -1
        : stripDiacritics(item.pinyin.toLowerCase()).indexOf(qPlain) !== -1;
    });

    matches.sort(function (a, b) {
      var aBoost = boundWords.some(function (w) { return a.hanzi.indexOf(w.hanzi) !== -1; });
      var bBoost = boundWords.some(function (w) { return b.hanzi.indexOf(w.hanzi) !== -1; });
      if (aBoost !== bBoost) return aBoost ? -1 : 1;
      return recencyDesc(a, b);
    });
    return matches;
  }

  function computeBindCandidates(type, query) {
    var q = query.trim().toLowerCase();
    var qPlain = stripDiacritics(q);
    if (type === "word") {
      if (!q) return entries.slice().sort(recencyDesc).slice(0, 20);
      return entries.filter(function (w) {
        return w.hanzi.toLowerCase().indexOf(q) !== -1 ||
          stripDiacritics(w.pinyin.toLowerCase()).indexOf(qPlain) !== -1 ||
          w.meaning.some(function (t) { return t.toLowerCase().indexOf(q) !== -1; });
      });
    }
    if (!q) return phrases.slice().sort(recencyDesc).slice(0, 20);
    return phrases.filter(function (p) {
      var info = derivePhraseTags(p.hanzi, entries);
      return p.hanzi.toLowerCase().indexOf(q) !== -1 ||
        (p.meaning || "").toLowerCase().indexOf(q) !== -1 ||
        info.tags.some(function (t) { return t.toLowerCase().indexOf(q) !== -1; });
    });
  }

  function insertAtCursor(textarea, text) {
    var start = textarea.selectionStart != null ? textarea.selectionStart : textarea.value.length;
    var end = textarea.selectionEnd != null ? textarea.selectionEnd : textarea.value.length;
    var value = textarea.value;
    textarea.value = value.slice(0, start) + text + value.slice(end);
    var newPos = start + text.length;
    textarea.focus();
    textarea.setSelectionRange(newPos, newPos);
  }

  function buildEntryPill(subject) {
    var pill = document.createElement("span");
    pill.className = "trivia-entry-pill";
    pill.title = subject.pinyin;
    var kind = document.createElement("span");
    kind.className = "tep-kind";
    kind.textContent = subject.kindLabel;
    var hanzi = document.createElement("span");
    hanzi.className = "tep-hanzi";
    hanzi.textContent = subject.hanzi;
    pill.appendChild(kind);
    pill.appendChild(hanzi);
    return pill;
  }

  // A small badge shown next to a word/phrase that has trivia, anywhere
  // one is displayed (browse tables, search cards, phrase detail list).
  // Hovering/focusing reveals a short preview of each matching article
  // (there can be more than one) with a button that jumps straight to its
  // full article (switching to Trivia mode).
  function buildTriviaBadge(entryType, entryId) {
    var matches = triviaForEntry(entryType, entryId);
    if (!matches.length) return null;

    var wrap = document.createElement("span");
    wrap.className = "trivia-badge-wrap";

    var badge = document.createElement("button");
    badge.type = "button";
    badge.className = "trivia-badge";
    badge.textContent = matches.length > 1 ? "Trivia (" + matches.length + ")" : "Trivia";
    badge.addEventListener("click", function () { openTriviaFullView(matches[0].id); });

    var popover = document.createElement("div");
    popover.className = "trivia-popover";
    matches.forEach(function (t, i) {
      if (i > 0) popover.appendChild(document.createElement("hr")).className = "trivia-popover-divider";
      var preview = document.createElement("p");
      preview.textContent = triviaSnippet(t.body, 140);
      var viewBtn = document.createElement("button");
      viewBtn.type = "button";
      viewBtn.className = "secondary-btn tiny-btn";
      viewBtn.textContent = matches.length > 1 ? "View full trivia #" + (i + 1) : "View full trivia";
      viewBtn.addEventListener("click", function () { openTriviaFullView(t.id); });
      popover.appendChild(preview);
      popover.appendChild(viewBtn);
    });

    wrap.appendChild(badge);
    wrap.appendChild(popover);
    return wrap;
  }

  // ---- element refs ----

  var triviaSectionEl = document.getElementById("trivia-section");
  var triviaListViewEl = document.getElementById("trivia-list-view");
  var triviaEditorViewEl = document.getElementById("trivia-editor-view");
  var triviaFullViewEl = document.getElementById("trivia-full-view");

  var triviaCountLabel = document.getElementById("trivia-count-label");
  var triviaAddBtn = document.getElementById("trivia-add-btn");
  var triviaListItemsEl = document.getElementById("trivia-list-items");
  var triviaEmptyState = document.getElementById("trivia-empty-state");
  var triviaPaginationEl = document.getElementById("trivia-pagination");

  var triviaEditorBackBtn = document.getElementById("trivia-editor-back-btn");
  var triviaEditorHeading = document.getElementById("trivia-editor-heading");
  var triviaBoundChipsEl = document.getElementById("trivia-bound-chips");
  var triviaBindTabWordBtn = document.getElementById("trivia-bind-tab-word");
  var triviaBindTabPhraseBtn = document.getElementById("trivia-bind-tab-phrase");
  var triviaBindSearchInput = document.getElementById("trivia-bind-search");
  var triviaBindResultsEl = document.getElementById("trivia-bind-results");
  var triviaBodyInput = document.getElementById("trivia-body-input");
  var triviaInsertTabWordBtn = document.getElementById("trivia-insert-tab-word");
  var triviaInsertTabPhraseBtn = document.getElementById("trivia-insert-tab-phrase");
  var triviaInsertSearchInput = document.getElementById("trivia-insert-search");
  var triviaInsertResultsEl = document.getElementById("trivia-insert-results");
  var triviaSaveBtn = document.getElementById("trivia-save-btn");
  var triviaCancelBtn = document.getElementById("trivia-cancel-btn");
  var triviaEditorError = document.getElementById("trivia-editor-error");

  var triviaFullBackBtn = document.getElementById("trivia-full-back-btn");
  var triviaFullEntriesEl = document.getElementById("trivia-full-entries");
  var triviaFullBodyEl = document.getElementById("trivia-full-body");
  var triviaFullEditBtn = document.getElementById("trivia-full-edit-btn");
  var triviaFullDeleteBtn = document.getElementById("trivia-full-delete-btn");

  // ---- state ----

  var triviaView = "list"; // "list" | "editor" | "full"
  var triviaListPageState = { page: 1, pageSize: 20 };
  var triviaEditingId = null; // trivia id being edited; null = creating new
  var triviaBindType = "word"; // which tab is active in the "bind to" picker
  var triviaBoundEntries = []; // [{ type, id }, ...] -- every entry this draft is bound to
  var triviaInsertType = "phrase"; // which tab is active in the "insert" picker
  var triviaViewingId = null; // trivia id shown in the full-article view

  function showTriviaView(view) {
    triviaView = view;
    triviaListViewEl.hidden = view !== "list";
    triviaEditorViewEl.hidden = view !== "editor";
    triviaFullViewEl.hidden = view !== "full";
  }

  function renderTriviaMode() {
    if (triviaView === "list") renderTriviaList();
    else if (triviaView === "full") renderTriviaFullView();
    // "editor" manages its own sub-renders and is left alone here so an
    // in-progress edit survives switching away from Trivia mode and back.
  }

  // ---- list view ----

  function renderTriviaList() {
    var sorted = trivia.slice().sort(function (a, b) { return new Date(b.updatedAt) - new Date(a.updatedAt); });
    triviaCountLabel.textContent = trivia.length + (trivia.length === 1 ? " trivia article" : " trivia articles");
    triviaEmptyState.hidden = trivia.length !== 0;

    var pageItems = paginate(sorted, triviaListPageState);
    triviaListItemsEl.innerHTML = "";

    pageItems.forEach(function (t) {
      var subjects = resolveEntryRefs(t.entries);
      if (!subjects.length) return; // orphaned (shouldn't normally happen; delete cascades)

      var row = document.createElement("div");
      row.className = "trivia-list-item";

      var pills = document.createElement("div");
      pills.className = "trivia-entry-pills";
      subjects.forEach(function (s) { pills.appendChild(buildEntryPill(s)); });

      var snippet = document.createElement("div");
      snippet.className = "tli-snippet";
      snippet.textContent = triviaSnippet(t.body, 140);

      var actions = document.createElement("div");
      actions.className = "tli-actions";
      var viewBtn = document.createElement("button");
      viewBtn.type = "button";
      viewBtn.className = "secondary-btn tiny-btn";
      viewBtn.textContent = "View";
      viewBtn.addEventListener("click", function () { openTriviaFullView(t.id); });
      var editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "secondary-btn tiny-btn";
      editBtn.textContent = "Edit";
      editBtn.addEventListener("click", function () { openTriviaEditor(t.id); });
      var deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "secondary-btn tiny-btn";
      deleteBtn.textContent = "Delete";
      deleteBtn.addEventListener("click", function () { deleteTrivia(t.id); });
      actions.appendChild(viewBtn);
      actions.appendChild(editBtn);
      actions.appendChild(deleteBtn);

      row.appendChild(pills);
      row.appendChild(snippet);
      row.appendChild(actions);
      triviaListItemsEl.appendChild(row);
    });

    renderPaginationControls(triviaPaginationEl, triviaListPageState, sorted.length, renderTriviaList);
  }

  function deleteTrivia(id) {
    trivia = trivia.filter(function (t) { return t.id !== id; });
    persistEntries();
    renderAll();
    triviaViewingId = null;
    showTriviaView("list");
    renderTriviaList();
  }

  triviaAddBtn.addEventListener("click", function () { openTriviaEditor(null); });

  // ---- full article view ----

  function openTriviaFullView(triviaId) {
    triviaViewingId = triviaId;
    showTriviaView("full");
    setAppMode("trivia");
  }

  function renderTriviaFullView() {
    var t = triviaViewingId && trivia.find(function (x) { return x.id === triviaViewingId; });
    var subjects = t && resolveEntryRefs(t.entries);

    if (!t || !subjects || !subjects.length) {
      triviaViewingId = null;
      showTriviaView("list");
      renderTriviaList();
      return;
    }

    triviaFullEntriesEl.innerHTML = "";
    subjects.forEach(function (s) { triviaFullEntriesEl.appendChild(buildEntryPill(s)); });
    renderTriviaBodyInto(triviaFullBodyEl, t.body);

    triviaFullEditBtn.onclick = function () { openTriviaEditor(t.id); };
    triviaFullDeleteBtn.onclick = function () { deleteTrivia(t.id); };
  }

  triviaFullBackBtn.addEventListener("click", function () {
    triviaViewingId = null;
    showTriviaView("list");
    renderTriviaList();
  });

  // ---- editor view (add / edit) ----

  function updateBindTabsUi() {
    triviaBindTabWordBtn.classList.toggle("is-active", triviaBindType === "word");
    triviaBindTabWordBtn.setAttribute("aria-selected", String(triviaBindType === "word"));
    triviaBindTabPhraseBtn.classList.toggle("is-active", triviaBindType === "phrase");
    triviaBindTabPhraseBtn.setAttribute("aria-selected", String(triviaBindType === "phrase"));
  }

  function updateInsertTabsUi() {
    triviaInsertTabWordBtn.classList.toggle("is-active", triviaInsertType === "word");
    triviaInsertTabWordBtn.setAttribute("aria-selected", String(triviaInsertType === "word"));
    triviaInsertTabPhraseBtn.classList.toggle("is-active", triviaInsertType === "phrase");
    triviaInsertTabPhraseBtn.setAttribute("aria-selected", String(triviaInsertType === "phrase"));
  }

  function renderBindResults() {
    var candidates = computeBindCandidates(triviaBindType, triviaBindSearchInput.value);
    triviaBindResultsEl.innerHTML = "";
    candidates.slice(0, 20).forEach(function (item) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "candidate-btn";

      var charSpan = document.createElement("span");
      charSpan.className = "cb-char";
      charSpan.textContent = item.hanzi;
      var pinyinSpan = document.createElement("span");
      pinyinSpan.className = "cb-pinyin";
      pinyinSpan.textContent = item.pinyin;
      var defSpan = document.createElement("span");
      defSpan.className = "cb-def";
      defSpan.textContent = triviaBindType === "word" ? item.meaning.join(", ") : (item.meaning || "(no meaning yet)");

      btn.appendChild(charSpan);
      btn.appendChild(pinyinSpan);
      btn.appendChild(defSpan);
      btn.addEventListener("click", function () {
        var already = triviaBoundEntries.some(function (e) { return e.type === triviaBindType && e.id === item.id; });
        if (!already) {
          triviaBoundEntries.push({ type: triviaBindType, id: item.id });
          renderBoundChips();
        }
      });
      triviaBindResultsEl.appendChild(btn);
    });
  }

  function renderBoundChips() {
    triviaBoundChipsEl.innerHTML = "";
    if (!triviaBoundEntries.length) {
      var hint = document.createElement("span");
      hint.className = "hint";
      hint.textContent = "No words/phrases chosen yet.";
      triviaBoundChipsEl.appendChild(hint);
    }
    resolveEntryRefs(triviaBoundEntries).forEach(function (subject, idx) {
      var chip = document.createElement("span");
      chip.className = "tag-chip";
      var label = document.createElement("span");
      label.textContent = subject.kindLabel + ": " + subject.hanzi + " (" + subject.pinyin + ")";
      var removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "tag-remove";
      removeBtn.textContent = "×";
      removeBtn.setAttribute("aria-label", "Remove " + subject.hanzi + " from this trivia");
      removeBtn.addEventListener("click", function () {
        triviaBoundEntries.splice(idx, 1);
        renderBoundChips();
      });
      chip.appendChild(label);
      chip.appendChild(removeBtn);
      triviaBoundChipsEl.appendChild(chip);
    });
    renderInsertResults();
  }

  function renderInsertResults() {
    triviaInsertResultsEl.innerHTML = "";
    var candidates = computeTriviaInsertCandidates(triviaInsertSearchInput.value, triviaInsertType, triviaBoundEntries);
    if (!candidates.length) {
      var none = document.createElement("span");
      none.className = "hint";
      none.textContent = "No matches.";
      triviaInsertResultsEl.appendChild(none);
      return;
    }

    candidates.slice(0, 10).forEach(function (item) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "candidate-btn";
      btn.title = "Insert " + item.hanzi + " into the trivia text";

      var charSpan = document.createElement("span");
      charSpan.className = "cb-char";
      charSpan.textContent = item.hanzi;
      var pinyinSpan = document.createElement("span");
      pinyinSpan.className = "cb-pinyin";
      pinyinSpan.textContent = item.pinyin;
      var defSpan = document.createElement("span");
      defSpan.className = "cb-def";
      defSpan.textContent = triviaInsertType === "word" ? item.meaning.join(", ") : (item.meaning || "(no meaning yet)");

      btn.appendChild(charSpan);
      btn.appendChild(pinyinSpan);
      btn.appendChild(defSpan);
      btn.addEventListener("click", function () {
        insertAtCursor(triviaBodyInput, "{{" + triviaInsertType + ":" + item.id + "}}");
      });
      triviaInsertResultsEl.appendChild(btn);
    });
  }

  triviaBindTabWordBtn.addEventListener("click", function () {
    triviaBindType = "word";
    updateBindTabsUi();
    renderBindResults();
  });
  triviaBindTabPhraseBtn.addEventListener("click", function () {
    triviaBindType = "phrase";
    updateBindTabsUi();
    renderBindResults();
  });
  triviaBindSearchInput.addEventListener("input", renderBindResults);

  triviaInsertTabWordBtn.addEventListener("click", function () {
    triviaInsertType = "word";
    updateInsertTabsUi();
    renderInsertResults();
  });
  triviaInsertTabPhraseBtn.addEventListener("click", function () {
    triviaInsertType = "phrase";
    updateInsertTabsUi();
    renderInsertResults();
  });
  triviaInsertSearchInput.addEventListener("input", renderInsertResults);

  function openTriviaEditor(existingId) {
    triviaEditingId = existingId || null;
    var existing = triviaEditingId ? trivia.find(function (t) { return t.id === triviaEditingId; }) : null;

    triviaEditorError.textContent = "";
    triviaEditorHeading.textContent = existing ? "Edit trivia" : "Add trivia";

    triviaBoundEntries = existing ? existing.entries.slice() : [];
    triviaBodyInput.value = existing ? existing.body : "";
    triviaBindType = "word";
    triviaBindSearchInput.value = "";
    triviaInsertType = "phrase";
    triviaInsertSearchInput.value = "";

    updateBindTabsUi();
    updateInsertTabsUi();
    renderBindResults();
    renderBoundChips(); // also renders the insert-picker's default suggestions

    showTriviaView("editor");
    setAppMode("trivia");
  }

  triviaEditorBackBtn.addEventListener("click", function () {
    showTriviaView("list");
    renderTriviaList();
  });
  triviaCancelBtn.addEventListener("click", function () {
    showTriviaView("list");
    renderTriviaList();
  });

  triviaSaveBtn.addEventListener("click", function () {
    triviaEditorError.textContent = "";
    if (!triviaBoundEntries.length) {
      triviaEditorError.textContent = "Choose at least one word or phrase to bind this trivia to.";
      return;
    }
    var body = triviaBodyInput.value.trim();
    if (!body) {
      triviaEditorError.textContent = "Trivia text is required.";
      return;
    }

    var now = new Date().toISOString();
    if (triviaEditingId) {
      var existing = trivia.find(function (t) { return t.id === triviaEditingId; });
      if (existing) {
        existing.entries = triviaBoundEntries.slice();
        existing.body = body;
        existing.updatedAt = now;
      }
    } else {
      trivia.push({
        id: makeId(),
        entries: triviaBoundEntries.slice(),
        body: body,
        createdAt: now,
        updatedAt: now
      });
    }

    persistEntries();
    renderAll();
    showTriviaView("list");
    renderTriviaList();
  });

  renderAll();
})();

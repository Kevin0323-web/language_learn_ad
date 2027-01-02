const LANG_CONFIG = {
  es: {
    code: "es",
    label: "🇪🇸 스페인어",
    short: "스페인어",
    ttsLang: "es-ES",
    voiceNames: /monica|mónica|jorge|paulina|diego|carlos|lucia|lucía|marisol|helena/i,
    dataFile: "data/lessons.json"
  },
  ja: {
    code: "ja",
    label: "🇯🇵 일본어",
    short: "일본어",
    ttsLang: "ja-JP",
    voiceNames: /kyoko|otoya|hattori|o-ren|haruka|ayumi|ichiro|sayaka|nanami|keita/i,
    dataFile: "data/lessons_ja.json"
  },
  zh: {
    code: "zh",
    label: "🇨🇳 중국어",
    short: "중국어",
    ttsLang: "zh-CN",
    voiceNames: /ting-ting|tingting|sin-ji|mei-jia|yaoyao|kangkang|xiaoxiao|yunxi|huihui/i,
    dataFile: "data/lessons_zh.json"
  }
};

const LANG_STORAGE_KEY = "adlingua_lang";
const LEGACY_STORAGE_KEY = "anuncio_espanol_archive_v2";
const GEMINI_KEY_STORAGE = "anuncio_espanol_gemini_key";

let currentLang = localStorage.getItem(LANG_STORAGE_KEY) || "es";
if (!LANG_CONFIG[currentLang]) currentLang = "es";

function getStorageKeys(lang = currentLang) {
  if (lang === "es") {
    return {
      archive: "anuncio_espanol_archive_v3",
      completed: "anuncio_espanol_completed_v2",
      bookmarks: "anuncio_espanol_bookmarks_v3",
      sync: "anuncio_espanol_sync_v3"
    };
  }
  return {
    archive: `adlingua_archive_${lang}_v2`,
    completed: `adlingua_completed_${lang}_v1`,
    bookmarks: `adlingua_bookmarks_${lang}_v1`,
    sync: `adlingua_sync_${lang}_v1`
  };
}

let archiveData = {};
let extraDailyPacks = [];
let completedMap = {};
let bookmarks = { words: [], sentences: [] };
let syncOffsets = {};

let availableDates = [];
let currentDate = "";
let currentLessonIndex = 0;

let showEs = true;
let showKo = true;

let ytPlayer = null;
let ytApiReady = false;
let subtitleTimer = null;
let activeSentenceIdx = -1;
let activeVocabTab = "words";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatSecondsToTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const mins = String(Math.floor(s / 60)).padStart(2, "0");
  const secs = String(s % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function parseYouTubeId(input) {
  const trimmed = (input || "").trim();
  if (!trimmed) return "";
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;

  try {
    const url = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
    if (url.hostname.includes("youtu.be")) {
      const id = url.pathname.split("/").filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : "";
    }
    const vParam = url.searchParams.get("v");
    if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;

    const parts = url.pathname.split("/").filter(Boolean);
    const markerIdx = parts.findIndex(p => p === "embed" || p === "shorts" || p === "live");
    if (markerIdx !== -1 && parts[markerIdx + 1] && /^[a-zA-Z0-9_-]{11}$/.test(parts[markerIdx + 1])) {
      return parts[markerIdx + 1];
    }
  } catch {
    return "";
  }
  return "";
}

async function loadLanguageData(langCode) {
  currentLang = LANG_CONFIG[langCode] ? langCode : "es";
  localStorage.setItem(LANG_STORAGE_KEY, currentLang);
  cachedSpanishVoice = null;

  const keys = getStorageKeys(currentLang);
  completedMap = JSON.parse(localStorage.getItem(keys.completed)) || {};
  bookmarks = JSON.parse(localStorage.getItem(keys.bookmarks)) || { words: [], sentences: [] };
  syncOffsets = JSON.parse(localStorage.getItem(keys.sync)) || {};

  const cfg = LANG_CONFIG[currentLang];
  try {
    const res = await fetch(cfg.dataFile);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    extraDailyPacks = data.extraDailyPacks || [];

    const savedArchive = localStorage.getItem(keys.archive);
    const savedV2 = currentLang === "es" ? localStorage.getItem(LEGACY_STORAGE_KEY) : null;
    if (savedArchive) {
      archiveData = JSON.parse(savedArchive);
    } else if (savedV2) {
      archiveData = JSON.parse(savedV2);
      localStorage.setItem(keys.archive, JSON.stringify(archiveData));
    } else {
      archiveData = data.archiveData || data.initialDailyArchive || {};
    }
  } catch (err) {
    console.error(`Failed to load ${cfg.dataFile}:`, err);
    const savedArchive = localStorage.getItem(keys.archive);
    archiveData = savedArchive ? JSON.parse(savedArchive) : {};
  }

  availableDates = Object.keys(archiveData).sort().reverse();
  currentDate = availableDates[0] || "";
  currentLessonIndex = 0;

  document.querySelectorAll("#lang-switcher .lang-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.lang === currentLang);
  });
  const toggleEsBtn = document.getElementById("toggle-es");
  if (toggleEsBtn) {
    toggleEsBtn.textContent = `${cfg.short} 자막 ${showEs ? "ON" : "OFF"}`;
  }
}

async function initApp() {
  await loadLanguageData(currentLang);
  bindEvents();
  loadYouTubeApi();
  renderAll();
}

function loadYouTubeApi() {
  if (window.YT && window.YT.Player) {
    ytApiReady = true;
    return;
  }
  const tag = document.createElement("script");
  tag.src = "https://www.youtube.com/iframe_api";
  document.head.appendChild(tag);
}

window.onYouTubeIframeAPIReady = function () {
  ytApiReady = true;
  const lesson = getCurrentLesson();
  if (lesson) mountYouTubePlayer(lesson.youtubeId);
};

function hideYouTubeError() {
  document.getElementById("yt-error-banner").classList.add("hidden");
}

function showYouTubeError(code) {
  const banner = document.getElementById("yt-error-banner");
  const reason = document.getElementById("yt-error-reason");
  if (window.location.protocol === "file:") {
    reason.textContent = "file:// 경로에서는 YouTube 보안 정책(오류 153)으로 재생이 차단됩니다. 로컬 서버 또는 https:// 호스팅에서 열어주세요.";
  } else if (code === 101 || code === 150 || code === 153) {
    reason.textContent = `영상 소유자가 외부 임베드를 제한했거나 Referer 확인에 실패했습니다 (오류 ${code}). 아래 버튼으로 YouTube에서 보거나 발음 연습을 이용하세요.`;
  } else {
    reason.textContent = `영상을 불러오는 중 오류가 발생했습니다 (코드: ${code}).`;
  }
  banner.classList.remove("hidden");
}

function mountYouTubePlayer(videoId) {
  if (!ytApiReady || !videoId) return;
  hideYouTubeError();

  if (ytPlayer && typeof ytPlayer.loadVideoById === "function") {
    ytPlayer.loadVideoById(videoId);
    return;
  }

  const playerVars = {
    rel: 0,
    modestbranding: 1,
    playsinline: 1
  };
  if (window.location.protocol.startsWith("http")) {
    playerVars.origin = window.location.origin;
  }

  ytPlayer = new YT.Player("yt-player-slot", {
    videoId,
    playerVars,
    events: {
      onReady: startSubtitleSyncLoop,
      onStateChange: startSubtitleSyncLoop,
      onError: (e) => showYouTubeError(e.data)
    }
  });
}

function startSubtitleSyncLoop() {
  if (subtitleTimer) clearInterval(subtitleTimer);
  subtitleTimer = setInterval(() => {
    if (!ytPlayer || typeof ytPlayer.getCurrentTime !== "function") return;
    const now = ytPlayer.getCurrentTime();
    updateLiveSubtitleByTime(now);
  }, 200);
}

function getCurrentOffset() {
  const lesson = getCurrentLesson();
  if (!lesson) return 0;
  return Number(syncOffsets[lesson.id] || 0);
}

function adjustSyncOffset(delta) {
  const lesson = getCurrentLesson();
  if (!lesson) return;
  const next = delta === 0 ? 0 : Math.round((getCurrentOffset() + delta) * 10) / 10;
  syncOffsets[lesson.id] = Math.max(-5, Math.min(5, next));
  localStorage.setItem(getStorageKeys().sync, JSON.stringify(syncOffsets));
  renderSyncOffset();
  if (ytPlayer && typeof ytPlayer.getCurrentTime === "function") {
    updateLiveSubtitleByTime(ytPlayer.getCurrentTime(), true);
  }
}

function renderSyncOffset() {
  const offset = getCurrentOffset();
  const formatted = offset > 0 ? `+${offset.toFixed(1)}s` : `${offset.toFixed(1)}s`;
  document.getElementById("sync-offset-display").textContent = formatted;
}

function updateLiveSubtitleByTime(currentTimeSec, forceRender = false) {
  const lesson = getCurrentLesson();
  if (!lesson) return;
  const sentences = lesson.sentences || [];
  const adjustedTime = Math.max(0, currentTimeSec + getCurrentOffset());
  let foundIdx = -1;

  for (let i = 0; i < sentences.length; i++) {
    if (adjustedTime >= sentences[i].start && adjustedTime < sentences[i].end) {
      foundIdx = i;
      break;
    }
  }
  if (foundIdx === -1 && sentences.length > 0 && adjustedTime >= sentences[sentences.length - 1].start) {
    foundIdx = sentences.length - 1;
  }

  if (foundIdx !== activeSentenceIdx || forceRender) {
    activeSentenceIdx = foundIdx;
    renderLiveSubtitleBar();
    highlightActiveSentenceCard();
  }
}

function renderLiveSubtitleBar() {
  const lesson = getCurrentLesson();
  const esEl = document.getElementById("live-sub-es");
  const koEl = document.getElementById("live-sub-ko");

  if (!lesson || !lesson.sentences.length) {
    esEl.textContent = "등록된 자막 문장이 없습니다.";
    koEl.textContent = "";
    return;
  }

  const targetSentence = activeSentenceIdx >= 0
    ? lesson.sentences[activeSentenceIdx]
    : lesson.sentences[0];

  esEl.textContent = targetSentence ? targetSentence.es : "";
  koEl.textContent = targetSentence ? targetSentence.ko : "";

  esEl.classList.toggle("sub-hidden", !showEs);
  koEl.classList.toggle("sub-hidden", !showKo);

  const bar = document.getElementById("live-subtitle-bar");
  let placeholder = document.getElementById("sub-both-off-msg");
  if (!showEs && !showKo) {
    if (!placeholder) {
      placeholder = document.createElement("div");
      placeholder.id = "sub-both-off-msg";
      placeholder.className = "sub-placeholder";
      placeholder.textContent = "🎧 자막이 모두 꺼져 있습니다 (리스닝 집중 모드)";
      bar.appendChild(placeholder);
    }
  } else if (placeholder) {
    placeholder.remove();
  }
}

function highlightActiveSentenceCard() {
  const cards = document.querySelectorAll(".sentence-card");
  cards.forEach((card, idx) => {
    card.classList.toggle("active-line", idx === activeSentenceIdx);
  });
}

function seekVideoTo(seconds, idx) {
  activeSentenceIdx = idx;
  renderLiveSubtitleBar();
  highlightActiveSentenceCard();
  const targetSec = Math.max(0, seconds - getCurrentOffset());
  if (ytPlayer && typeof ytPlayer.seekTo === "function") {
    ytPlayer.seekTo(targetSec, true);
    ytPlayer.playVideo();
  }
}

function getCurrentLesson() {
  if (!currentDate || !archiveData[currentDate]) return null;
  return archiveData[currentDate][currentLessonIndex] || null;
}

function saveArchiveData() {
  localStorage.setItem(getStorageKeys().archive, JSON.stringify(archiveData));
}

function renderDateDropdown() {
  availableDates = Object.keys(archiveData).sort().reverse();
  if (!availableDates.includes(currentDate)) {
    currentDate = availableDates[0] || "";
    currentLessonIndex = 0;
  }

  const selectEl = document.getElementById("date-select");
  if (!availableDates.length) {
    selectEl.innerHTML = `<option value="">등록된 날짜 없음</option>`;
    document.getElementById("day-progress").textContent = "완료 0 / 0편";
    return;
  }

  selectEl.innerHTML = availableDates.map((dateStr, idx) => {
    const list = archiveData[dateStr] || [];
    const doneCount = list.filter(item => completedMap[item.id]).length;
    const tag = idx === 0 ? "최신 · " : "";
    return `<option value="${escapeHtml(dateStr)}" ${dateStr === currentDate ? "selected" : ""}>
      ${tag}${escapeHtml(dateStr)} (${list.length}편 · 완료 ${doneCount}/${list.length})
    </option>`;
  }).join("");

  const currentList = archiveData[currentDate] || [];
  const doneNow = currentList.filter(item => completedMap[item.id]).length;
  document.getElementById("day-progress").textContent = `완료 ${doneNow} / ${currentList.length}편`;
}

function onDateChange(newDate) {
  currentDate = newDate;
  currentLessonIndex = 0;
  activeSentenceIdx = -1;
  renderAll();
}

let extraPackCursor = 0;

function unlockNextDailyPack() {
  if (!extraDailyPacks.length) {
    alert("추가할 수 있는 기본 광고 세트가 없습니다. '➕ 새 광고 추가' 버튼으로 직접 등록해보세요!");
    return;
  }
  const targetDate = currentDate || new Date().toISOString().slice(0, 10);
  if (!archiveData[targetDate]) archiveData[targetDate] = [];

  const existingIds = new Set(archiveData[targetDate].map(item => item.youtubeId));
  let chosenPack = null;

  for (let offset = 0; offset < extraDailyPacks.length; offset++) {
    const idx = (extraPackCursor + offset) % extraDailyPacks.length;
    const candidate = extraDailyPacks[idx];
    const hasNew = candidate.some(item => !existingIds.has(item.youtubeId));
    if (hasNew) {
      chosenPack = candidate;
      extraPackCursor = (idx + 1) % extraDailyPacks.length;
      break;
    }
  }

  if (!chosenPack) {
    chosenPack = extraDailyPacks[extraPackCursor % extraDailyPacks.length];
    extraPackCursor = (extraPackCursor + 1) % extraDailyPacks.length;
  }

  const newItems = chosenPack
    .filter(item => !existingIds.has(item.youtubeId))
    .map((item, i) => ({
      ...item,
      id: `${targetDate}-${Date.now()}-${i + 1}`
    }));

  if (!newItems.length) {
    alert("준비된 추가 광고 세트가 이 날짜에 모두 추가되어 있습니다. '➕ 새 광고 추가'로 새 영상을 등록해보세요!");
    return;
  }

  archiveData[targetDate].push(...newItems);
  saveArchiveData();

  currentDate = targetDate;
  currentLessonIndex = archiveData[targetDate].length - newItems.length;
  activeSentenceIdx = -1;
  renderAll();
  alert(`🎉 ${targetDate} 날짜에 새로운 스페인 광고 ${newItems.length}편이 추가되었습니다!`);
}

function renderTabs() {
  const list = archiveData[currentDate] || [];
  const tabsEl = document.getElementById("lesson-tabs");
  tabsEl.innerHTML = list.map((lesson, idx) => {
    const isDone = !!completedMap[lesson.id];
    const subtitlePart = lesson.title.includes("—") ? lesson.title.split("—")[1] : lesson.title;
    return `
      <div class="tab-btn-wrap ${idx === currentLessonIndex ? "active" : ""}">
        <button type="button" class="tab-btn ${idx === currentLessonIndex ? "active" : ""}" data-lesson-idx="${idx}">
          <div class="tab-top-row">
            <span class="tab-badge">${escapeHtml(lesson.level)}</span>
            ${isDone ? '<span class="done-mark">✅ 학습완료</span>' : ""}
          </div>
          <span class="tab-title">${escapeHtml(lesson.brand)}</span>
          <span class="tab-meta">${escapeHtml(subtitlePart)}</span>
        </button>
        <button type="button" class="tab-delete-x" data-delete-idx="${idx}" title="이 광고 삭제">✕</button>
      </div>
    `;
  }).join("");
}

function toggleComplete() {
  const lesson = getCurrentLesson();
  if (!lesson) return;
  completedMap[lesson.id] = !completedMap[lesson.id];
  localStorage.setItem(getStorageKeys().completed, JSON.stringify(completedMap));
  renderDateDropdown();
  renderTabs();
  updateCompleteButton();
}

function updateCompleteButton() {
  const lesson = getCurrentLesson();
  const isDone = lesson ? !!completedMap[lesson.id] : false;
  const btn = document.getElementById("complete-btn");
  btn.classList.toggle("completed", isDone);
  btn.textContent = isDone ? "✅ 학습 완료됨" : "○ 학습 완료 체크";
}

function toggleSubtitle(type) {
  if (type === "es") {
    showEs = !showEs;
    const btn = document.getElementById("toggle-es");
    btn.textContent = `${LANG_CONFIG[currentLang].short} 자막 ${showEs ? "ON" : "OFF"}`;
    btn.classList.toggle("on", showEs);
  } else {
    showKo = !showKo;
    const btn = document.getElementById("toggle-ko");
    btn.textContent = showKo ? "한국어 해석 ON" : "한국어 해석 OFF";
    btn.classList.toggle("on", showKo);
  }
  renderLiveSubtitleBar();
  renderSentencesList();
}

function isSentenceSaved(esText) {
  return bookmarks.sentences.some(s => s.key === esText);
}

function isWordSaved(wordText) {
  const key = wordText.trim().toLowerCase();
  return bookmarks.words.some(w => w.key === key);
}

function toggleSaveSentence(idx) {
  const lesson = getCurrentLesson();
  if (!lesson) return;
  const s = lesson.sentences[idx];
  if (!s) return;

  const existingIdx = bookmarks.sentences.findIndex(item => item.key === s.es);
  if (existingIdx >= 0) {
    bookmarks.sentences.splice(existingIdx, 1);
  } else {
    bookmarks.sentences.unshift({
      key: s.es,
      es: s.es,
      pron: s.pron,
      ko: s.ko,
      lessonTitle: lesson.title,
      date: currentDate
    });
  }
  saveBookmarks();
  renderSentencesList();
  updateVocabCountBadge();
}

function toggleSaveWord(rawVocabEntry) {
  const lesson = getCurrentLesson();
  const colonIdx = rawVocabEntry.indexOf(":");
  const word = (colonIdx >= 0 ? rawVocabEntry.slice(0, colonIdx) : rawVocabEntry).trim();
  const meaning = (colonIdx >= 0 ? rawVocabEntry.slice(colonIdx + 1) : "").trim();
  const key = word.toLowerCase();

  const existingIdx = bookmarks.words.findIndex(item => item.key === key);
  if (existingIdx >= 0) {
    bookmarks.words.splice(existingIdx, 1);
  } else {
    bookmarks.words.unshift({
      key,
      word,
      meaning,
      lessonTitle: lesson ? lesson.title : "",
      date: currentDate
    });
  }
  saveBookmarks();
  renderSentencesList();
  updateVocabCountBadge();
}

function saveBookmarks() {
  localStorage.setItem(getStorageKeys().bookmarks, JSON.stringify(bookmarks));
}

function updateVocabCountBadge() {
  const total = bookmarks.words.length + bookmarks.sentences.length;
  document.getElementById("vocab-count").textContent = total;
  document.getElementById("saved-words-count").textContent = bookmarks.words.length;
  document.getElementById("saved-sentences-count").textContent = bookmarks.sentences.length;
}

const autoSyncAttemptedIds = new Set();
const autoSyncInProgressIds = new Set();

async function autoSyncLessonIfNeeded(lesson) {
  if (!lesson || !lesson.youtubeId) return;
  if (lesson._aiSynced) return;
  if (autoSyncAttemptedIds.has(lesson.id) || autoSyncInProgressIds.has(lesson.id)) return;

  const apiKey = localStorage.getItem(GEMINI_KEY_STORAGE) || "";
  if (!apiKey) return;

  autoSyncAttemptedIds.add(lesson.id);
  autoSyncInProgressIds.add(lesson.id);
  renderSentencesList();

  try {
    const parsed = await fetchLessonAnalysisFromGemini(lesson.youtubeId, apiKey);
    if (parsed.brand) lesson.brand = parsed.brand;
    if (parsed.level) lesson.level = parsed.level;
    if (parsed.title) lesson.title = parsed.title;
    if (parsed.culture) lesson.culture = parsed.culture;
    if (Array.isArray(parsed.sentences) && parsed.sentences.length) {
      lesson.sentences = parsed.sentences.map(s => ({
        ...s,
        time: formatSecondsToTime(s.start)
      }));
    }
    if (parsed.quiz) lesson.quiz = parsed.quiz;
    lesson._aiSynced = true;
    saveArchiveData();
    activeSentenceIdx = -1;
  } catch (err) {
    console.warn("Auto AI sync failed:", err);
  } finally {
    autoSyncInProgressIds.delete(lesson.id);
    renderAll();
  }
}

const wordLookupCache = {};

function renderClickableSentenceWords(text, sentenceIdx) {
  if (!text) return "";
  const speechLang = LANG_CONFIG[currentLang]?.speechLang || "es-ES";
  if (typeof Intl !== "undefined" && Intl.Segmenter) {
    const segmenter = new Intl.Segmenter(speechLang, { granularity: "word" });
    return Array.from(segmenter.segment(text)).map(seg => {
      if (seg.isWordLike) {
        return `<span class="clickable-word" data-word="${escapeHtml(seg.segment)}" data-sentence-idx="${sentenceIdx}" title="클릭해서 단어 뜻 보기">${escapeHtml(seg.segment)}</span>`;
      }
      return escapeHtml(seg.segment);
    }).join("");
  }
  return text.split(/(\s+)/).map(part => {
    const clean = part.replace(/[¿?¡!.,:;"'()「」『』、。，！？]/g, "");
    if (!clean.trim()) return escapeHtml(part);
    return `<span class="clickable-word" data-word="${escapeHtml(clean)}" data-sentence-idx="${sentenceIdx}" title="클릭해서 단어 뜻 보기">${escapeHtml(part)}</span>`;
  }).join("");
}

async function handleWordClick(word, sentenceIdx, cardEl) {
  const lesson = getCurrentLesson();
  const sentence = lesson?.sentences?.[sentenceIdx];
  if (!sentence || !cardEl) return;

  let box = cardEl.querySelector(".word-lookup-box");
  if (!box) {
    box = document.createElement("div");
    box.className = "word-lookup-box";
    const esEl = cardEl.querySelector(".es-text");
    esEl.insertAdjacentElement("afterend", box);
  }

  const cleanWord = word.trim();
  const lowerWord = cleanWord.toLowerCase();

  // 1) 문장의 vocab에서 먼저 찾기
  const matchedVocab = (sentence.vocab || []).find(v => {
    const [term] = v.split(":");
    return term && term.trim().toLowerCase() === lowerWord;
  });

  if (matchedVocab) {
    const [term, ...rest] = matchedVocab.split(":");
    const meaning = rest.join(":").trim();
    renderWordLookupBox(box, term.trim(), meaning, "");
    return;
  }

  // 2) 캐시 확인
  const cacheKey = `${currentLang}:${lowerWord}`;
  if (wordLookupCache[cacheKey]) {
    const cached = wordLookupCache[cacheKey];
    renderWordLookupBox(box, cleanWord, cached.meaning, cached.info);
    return;
  }

  // 3) Gemini API로 문맥 기반 단어 뜻 조회
  const apiKey = localStorage.getItem(GEMINI_KEY_STORAGE) || "";
  if (!apiKey) {
    box.innerHTML = `<span class="word-lookup-msg">🔑 Gemini API 키를 등록하면 문장 속 모든 단어 뜻을 바로 볼 수 있습니다.</span>`;
    return;
  }

  box.innerHTML = `<span class="word-lookup-msg">⏳ <strong>${escapeHtml(cleanWord)}</strong> 뜻 찾는 중...</span>`;

  try {
    const langName = LANG_CONFIG[currentLang].short;
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: `${langName} 문장 "${sentence.es}" 에서 단어 "${cleanWord}"의 한국어 뜻, 품사, 한국어 발음을 JSON으로만 답하세요.\n{"meaning":"한국어 뜻","info":"품사 · [발음]"}`
            }]
          }],
          generationConfig: { responseMimeType: "application/json", maxOutputTokens: 256 }
        })
      }
    );
    const data = await res.json();
    const rawText = (data?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought && p.text).map(p => p.text).join("");
    const firstBrace = rawText.indexOf("{");
    const lastBrace = rawText.lastIndexOf("}");
    const parsed = JSON.parse(firstBrace !== -1 && lastBrace !== -1 ? rawText.slice(firstBrace, lastBrace + 1) : rawText);
    const result = {
      meaning: parsed.meaning || "뜻을 찾지 못했습니다.",
      info: parsed.info || ""
    };
    wordLookupCache[cacheKey] = result;
    renderWordLookupBox(box, cleanWord, result.meaning, result.info);
  } catch (err) {
    box.innerHTML = `<span class="word-lookup-msg">⚠️ 단어 뜻을 불러오지 못했습니다.</span>`;
  }
}

function renderWordLookupBox(box, word, meaning, info) {
  const entry = `${word}: ${meaning}`;
  const saved = isWordSaved(entry);
  box.innerHTML = `
    <div class="word-lookup-content">
      <div>
        <strong class="word-lookup-term">${escapeHtml(word)}</strong>
        ${info ? `<span class="word-lookup-info">${escapeHtml(info)}</span>` : ""}
        <span class="word-lookup-meaning">${escapeHtml(meaning)}</span>
      </div>
      <div class="word-lookup-actions">
        <button type="button" class="word-tts-mini-btn" onclick="speakSpanish('${escapeHtml(word).replace(/'/g, "\\'")}', this)" title="발음 듣기">🔊</button>
        <button type="button" class="bookmark-btn ${saved ? "saved" : ""}" onclick="toggleWordBookmark('${escapeHtml(entry).replace(/'/g, "\\'")}', this)">${saved ? "★" : "☆"}</button>
        <button type="button" class="word-lookup-close" onclick="this.closest('.word-lookup-box').remove()" title="닫기">✕</button>
      </div>
    </div>
  `;
}

function toggleWordBookmark(entry, btn) {
  const idx = bookmarks.words.indexOf(entry);
  if (idx >= 0) {
    bookmarks.words.splice(idx, 1);
    btn.classList.remove("saved");
    btn.textContent = "☆";
  } else {
    bookmarks.words.push(entry);
    btn.classList.add("saved");
    btn.textContent = "★";
  }
  saveBookmarks();
  updateVocabCountBadge();
}

function renderSentencesList() {
  const lesson = getCurrentLesson();
  const sentencesEl = document.getElementById("sentences-container");
  if (!lesson || !lesson.sentences.length) {
    sentencesEl.innerHTML = `<div class="empty-state">등록된 문장이 없습니다. '✏️ 수정' 버튼에서 문장을 추가해보세요.</div>`;
    return;
  }

  const hasApiKey = Boolean(localStorage.getItem(GEMINI_KEY_STORAGE));
  if (hasApiKey && !lesson._aiSynced) {
    autoSyncLessonIfNeeded(lesson);
  }

  let noticeHtml = "";
  if (autoSyncInProgressIds.has(lesson.id)) {
    noticeHtml = `
      <div style="background:#e8f4fd;border:1px solid #90caf9;border-radius:10px;padding:12px 14px;margin-bottom:14px;display:flex;align-items:center;gap:10px;">
        <span style="font-size:0.9rem;color:#0d47a1;">⏳ AI가 이 광고 영상의 모든 문장을 자동으로 불러오는 중입니다... (잠시만 기다려 주세요)</span>
      </div>
    `;
  } else if (!lesson._aiSynced && !hasApiKey) {
    noticeHtml = `
      <div style="background:#fff8e1;border:1px solid #ffe082;border-radius:10px;padding:12px 14px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <span style="font-size:0.9rem;color:#7a5a00;">🔑 Gemini API 키를 한 번만 등록하면 앞으로 모든 광고의 전체 문장을 자동으로 불러옵니다.</span>
        <button type="button" class="icon-action-btn" onclick="quickSyncCurrentLessonWithAI()">🔑 API 키 등록하기</button>
      </div>
    `;
  } else if (!lesson._aiSynced) {
    noticeHtml = `
      <div style="background:#fff8e1;border:1px solid #ffe082;border-radius:10px;padding:12px 14px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <span style="font-size:0.9rem;color:#7a5a00;">💡 아직 이 영상의 전체 대사를 불러오지 않았습니다.</span>
        <button type="button" class="icon-action-btn" onclick="quickSyncCurrentLessonWithAI()">🤖 AI로 전체 문장 불러오기</button>
      </div>
    `;
  }

  sentencesEl.innerHTML = noticeHtml + lesson.sentences.map((s, idx) => {
    const saved = isSentenceSaved(s.es);
    return `
      <div class="sentence-card ${idx === activeSentenceIdx ? "active-line" : ""}">
        <div class="sentence-top">
          <div class="sentence-actions">
            <button type="button" class="time-pill" data-seek-idx="${idx}" data-seek-sec="${s.start}" title="클릭하면 영상이 이 구간으로 이동합니다">⏱ ${escapeHtml(s.time || formatSecondsToTime(s.start))} 구간 재생</button>
          </div>
          <div class="sentence-actions">
            <button type="button" class="bookmark-btn ${saved ? "saved" : ""}" data-save-sentence="${idx}">${saved ? "★ 저장됨" : "☆ 문장 저장"}</button>
            <button type="button" class="tts-btn" data-tts-idx="${idx}">🔊 원어민 발음 듣기</button>
          </div>
        </div>
        <div class="es-text ${showEs ? "" : "masked-text"}">${renderClickableSentenceWords(s.es, idx)}</div>
        <div class="pronunciation ${showEs ? "" : "sub-hidden"}">[발음] ${escapeHtml(s.pron)}</div>
        <div class="ko-text ${showKo ? "" : "masked-text"}">${escapeHtml(s.ko)}</div>
        <div class="breakdown-grid">
          <div class="box-mini">
            <h4>📚 핵심 단어 · 숙어</h4>
            <ul class="vocab-list">
              ${(s.vocab || []).map((v, vIdx) => {
                const colonIdx = v.indexOf(":");
                const w = colonIdx >= 0 ? v.slice(0, colonIdx) : v;
                const d = colonIdx >= 0 ? v.slice(colonIdx + 1) : "";
                const wSaved = isWordSaved(w);
                return `
                  <li>
                    <span><span class="vocab-word">${escapeHtml(w)}</span>${d ? `: ${escapeHtml(d)}` : ""}</span>
                    <span class="vocab-actions">
                      <button type="button" class="word-tts-btn" data-word-tts="${escapeHtml(w)}" title="발음 듣기">🔊</button>
                      <button type="button" class="word-star-btn ${wSaved ? "saved" : ""}" data-save-word="${idx}:${vIdx}" title="단어장에 저장">${wSaved ? "★" : "☆"}</button>
                    </span>
                  </li>
                `;
              }).join("")}
            </ul>
          </div>
          <div class="box-mini">
            <h4>🧩 왕초보 문법 포인트</h4>
            <p>${s.grammar || ""}</p>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

function renderLessonContent() {
  const lesson = getCurrentLesson();
  const workspace = document.getElementById("workspace");
  if (!lesson) {
    workspace.classList.add("hidden");
    return;
  }
  workspace.classList.remove("hidden");

  document.getElementById("current-level").textContent = lesson.level;
  document.getElementById("current-title").textContent = lesson.title;

  const ytUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(lesson.youtubeId)}`;
  document.getElementById("yt-direct-link").href = ytUrl;
  document.getElementById("yt-error-direct-link").href = ytUrl;

  if (ytApiReady) {
    mountYouTubePlayer(lesson.youtubeId);
  }

  renderSyncOffset();
  updateCompleteButton();
  renderLiveSubtitleBar();
  renderSentencesList();

  document.getElementById("culture-tip").innerHTML = lesson.culture || "등록된 문화 팁이 없습니다.";

  const quiz = lesson.quiz || { question: "", options: [], answer: 0, explanation: "" };
  document.getElementById("quiz-question").textContent = quiz.question || "등록된 복습 퀴즈가 없습니다.";
  document.getElementById("quiz-feedback").textContent = "";
  const optionsEl = document.getElementById("quiz-options");
  optionsEl.innerHTML = (quiz.options || []).map((opt, idx) => `
    <button type="button" class="quiz-option" data-quiz-idx="${idx}">${idx + 1}. ${escapeHtml(opt)}</button>
  `).join("");
}

function renderAll() {
  renderDateDropdown();
  renderTabs();
  renderLessonContent();
  updateVocabCountBadge();
}

let cachedSpanishVoice = null;

function getSpanishVoice() {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  if (!voices.length) return cachedSpanishVoice;

  const cfg = LANG_CONFIG[currentLang];
  const langPrefix = cfg.code;
  const matchingVoices = voices.filter(v => (v.lang || "").toLowerCase().startsWith(langPrefix));
  if (!matchingVoices.length) return null;

  const preferred =
    matchingVoices.find(v => v.lang.toLowerCase() === cfg.ttsLang.toLowerCase() && cfg.voiceNames.test(v.name)) ||
    matchingVoices.find(v => v.lang.toLowerCase() === cfg.ttsLang.toLowerCase()) ||
    matchingVoices.find(v => /google/i.test(v.name)) ||
    matchingVoices[0];

  cachedSpanishVoice = preferred;
  return preferred;
}

if ("speechSynthesis" in window && typeof window.speechSynthesis.addEventListener === "function") {
  window.speechSynthesis.addEventListener("voiceschanged", () => {
    getSpanishVoice();
  });
}

let currentAudio = null;

function playFallbackTtsAudio(text) {
  try {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio = null;
    }
    const tl = LANG_CONFIG[currentLang].ttsLang;
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=${encodeURIComponent(tl)}&client=tw-ob&q=${encodeURIComponent(text)}`;
    currentAudio = new Audio(url);
    currentAudio.play().catch(err => {
      console.warn("Fallback audio play failed:", err);
      alert("음성 재생에 실패했습니다. 브라우저 설정이나 네트워크 상태를 확인해 주세요.");
    });
  } catch (err) {
    console.warn("Fallback audio error:", err);
  }
}

function speakSpanish(text) {
  if (!("speechSynthesis" in window)) {
    playFallbackTtsAudio(text);
    return;
  }

  try {
    if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
      window.speechSynthesis.cancel();
    }
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = getSpanishVoice();
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = LANG_CONFIG[currentLang].ttsLang;
    }
    utterance.rate = 0.9;
    utterance.pitch = 1.0;
    utterance.onerror = () => playFallbackTtsAudio(text);
    window.speechSynthesis.speak(utterance);
  } catch {
    playFallbackTtsAudio(text);
  }
}

function checkQuiz(btn, selectedIdx) {
  const lesson = getCurrentLesson();
  if (!lesson || !lesson.quiz) return;
  const quiz = lesson.quiz;
  const buttons = document.querySelectorAll(".quiz-option");
  buttons.forEach(b => { b.disabled = true; });

  const feedback = document.getElementById("quiz-feedback");
  if (selectedIdx === quiz.answer) {
    btn.classList.add("correct");
    feedback.style.color = "#155724";
    feedback.textContent = "✅ " + quiz.explanation;
  } else {
    btn.classList.add("wrong");
    if (buttons[quiz.answer]) buttons[quiz.answer].classList.add("correct");
    feedback.style.color = "#721c24";
    feedback.textContent = "❌ 아쉽네요! " + quiz.explanation;
  }
}

/* 나만의 단어장 모달 */
function openVocabModal() {
  updateVocabCountBadge();
  renderVocabModalBody();
  document.getElementById("vocab-modal").classList.remove("hidden");
}

function closeVocabModal() {
  document.getElementById("vocab-modal").classList.add("hidden");
}

function renderVocabModalBody() {
  const body = document.getElementById("vocab-modal-body");
  if (activeVocabTab === "words") {
    if (!bookmarks.words.length) {
      body.innerHTML = `<div class="empty-state">저장된 단어가 없습니다. 문장 카드의 단어 옆 ☆ 버튼을 눌러 저장해보세요!</div>`;
      return;
    }
    body.innerHTML = bookmarks.words.map((item, idx) => `
      <div class="saved-item">
        <div class="saved-item-main">
          <div class="saved-item-es">${escapeHtml(item.word)}</div>
          <div class="saved-item-ko">${escapeHtml(item.meaning)}</div>
          <div class="saved-item-meta">${escapeHtml(item.date || "")} · ${escapeHtml(item.lessonTitle || "")}</div>
        </div>
        <div class="saved-item-actions">
          <button type="button" class="tts-btn" data-vocab-tts="${escapeHtml(item.word)}">🔊</button>
          <button type="button" class="icon-action-btn danger" data-remove-word="${idx}">삭제</button>
        </div>
      </div>
    `).join("");
  } else {
    if (!bookmarks.sentences.length) {
      body.innerHTML = `<div class="empty-state">저장된 문장이 없습니다. 문장 상단의 ☆ 문장 저장 버튼을 눌러보세요!</div>`;
      return;
    }
    body.innerHTML = bookmarks.sentences.map((item, idx) => `
      <div class="saved-item">
        <div class="saved-item-main">
          <div class="saved-item-es">${escapeHtml(item.es)}</div>
          <div class="saved-item-ko">${escapeHtml(item.ko)}</div>
          <div class="saved-item-meta">${escapeHtml(item.date || "")} · ${escapeHtml(item.lessonTitle || "")}</div>
        </div>
        <div class="saved-item-actions">
          <button type="button" class="tts-btn" data-vocab-tts="${escapeHtml(item.es)}">🔊</button>
          <button type="button" class="icon-action-btn danger" data-remove-sentence="${idx}">삭제</button>
        </div>
      </div>
    `).join("");
  }
}

/* 광고 추가 / 수정 모달 */
function createSentenceRowElement(data = {}, index = 0) {
  const row = document.createElement("div");
  row.className = "sentence-form-row";
  row.innerHTML = `
    <div class="sentence-form-row-head">
      <span>문장 #${index + 1}</span>
      <button type="button" class="icon-action-btn danger remove-sentence-row-btn">삭제</button>
    </div>
    <div class="form-grid-2">
      <div class="form-group">
        <label>시작 시간 (초)</label>
        <input type="number" class="s-start" min="0" step="1" value="${Number(data.start ?? 0)}" required />
      </div>
      <div class="form-group">
        <label>끝 시간 (초)</label>
        <input type="number" class="s-end" min="1" step="1" value="${Number(data.end ?? 10)}" required />
      </div>
    </div>
    <div class="form-group">
      <label>스페인어 문장 *</label>
      <input type="text" class="s-es" value="${escapeHtml(data.es || "")}" placeholder="예: ¡Hola! ¿Qué tal?" required />
    </div>
    <div class="form-grid-2">
      <div class="form-group">
        <label>한국어 발음 표기</label>
        <input type="text" class="s-pron" value="${escapeHtml(data.pron || "")}" placeholder="예: 올라! 께 딸?" />
      </div>
      <div class="form-group">
        <label>한국어 해석 *</label>
        <input type="text" class="s-ko" value="${escapeHtml(data.ko || "")}" placeholder="예: 안녕! 잘 지내?" required />
      </div>
    </div>
    <div class="form-grid-2">
      <div class="form-group">
        <label>핵심 단어 (줄바꿈으로 구분, 단어: 뜻)</label>
        <textarea class="s-vocab" rows="3" placeholder="Hola: 안녕&#10;qué tal: 잘 지내?">${escapeHtml((data.vocab || []).join("\n"))}</textarea>
      </div>
      <div class="form-group">
        <label>왕초보 문법 포인트</label>
        <textarea class="s-grammar" rows="3" placeholder="문법 설명을 입력하세요.">${escapeHtml(data.grammar || "")}</textarea>
      </div>
    </div>
  `;
  return row;
}

function refreshSentenceRowNumbers() {
  document.querySelectorAll("#form-sentences-list .sentence-form-row").forEach((row, idx) => {
    row.querySelector(".sentence-form-row-head span").textContent = `문장 #${idx + 1}`;
  });
}

function updateYouTubePreview() {
  const val = document.getElementById("form-youtube").value;
  const parsed = parseYouTubeId(val);
  const preview = document.getElementById("form-youtube-preview");
  if (!val.trim()) {
    preview.textContent = "";
  } else if (parsed) {
    preview.textContent = `✅ 인식된 영상 ID: ${parsed}`;
    preview.style.color = "#198754";
  } else {
    preview.textContent = "⚠️ 유효한 YouTube URL 또는 11자리 영상 ID를 입력해주세요.";
    preview.style.color = "#dc3545";
  }
}

function openLessonModal(editLesson = null) {
  const modal = document.getElementById("lesson-modal");
  const titleEl = document.getElementById("lesson-modal-title");
  const sentencesList = document.getElementById("form-sentences-list");
  sentencesList.innerHTML = "";

  if (editLesson) {
    titleEl.textContent = "✏️ 광고 수정하기";
    document.getElementById("form-edit-id").value = editLesson.id;
    document.getElementById("form-original-date").value = currentDate;
    document.getElementById("form-date").value = currentDate;
    document.getElementById("form-youtube").value = editLesson.youtubeId;
    document.getElementById("form-brand").value = editLesson.brand;
    document.getElementById("form-level").value = editLesson.level;
    document.getElementById("form-title").value = editLesson.title;
    document.getElementById("form-culture").value = editLesson.culture || "";

    const quiz = editLesson.quiz || {};
    document.getElementById("form-quiz-question").value = quiz.question || "";
    document.getElementById("form-quiz-opt0").value = (quiz.options && quiz.options[0]) || "";
    document.getElementById("form-quiz-opt1").value = (quiz.options && quiz.options[1]) || "";
    document.getElementById("form-quiz-opt2").value = (quiz.options && quiz.options[2]) || "";
    document.getElementById("form-quiz-answer").value = String(quiz.answer ?? 0);
    document.getElementById("form-quiz-explanation").value = quiz.explanation || "";

    (editLesson.sentences || []).forEach((s, idx) => {
      sentencesList.appendChild(createSentenceRowElement(s, idx));
    });
  } else {
    titleEl.textContent = "➕ 새 스페인 광고 추가";
    document.getElementById("lesson-form").reset();
    document.getElementById("form-edit-id").value = "";
    document.getElementById("form-original-date").value = "";
    document.getElementById("form-date").value = currentDate || new Date().toISOString().slice(0, 10);
    document.getElementById("form-level").value = "입문 ★☆☆ · 30초";
    sentencesList.appendChild(createSentenceRowElement({ start: 0, end: 10 }, 0));
  }

  updateYouTubePreview();
  const savedGeminiKey = localStorage.getItem(GEMINI_KEY_STORAGE) || "";
  document.getElementById("form-gemini-key").value = savedGeminiKey;
  modal.classList.remove("hidden");
}

async function fetchLessonAnalysisFromGemini(youtubeId, apiKey) {
  const langName = LANG_CONFIG[currentLang].short;
  const prompt = `당신은 한국인 왕초보를 위한 ${langName} 광고 영상 100% 정밀 받아쓰기(전사) 전문가입니다.
첨부된 YouTube ${langName} 광고 영상의 0초부터 영상이 끝나는 마지막 순간까지 나오는 모든 소리와 화면 글자를 단 한 문장, 단 한 줄도 빠짐없이 완벽하게 추출해 아래 JSON 스키마로 반환하세요.

절대 규칙 (위반 금지):
1. [완전 전사] 요약하거나 대표 문장만 고르지 마세요. 배우 대사, 내레이션, 보이스오버, 배경 노래 가사, 화면에 잠깐 스쳐 지나가는 자막·카피·슬로건·엔딩 문구까지 영상에 등장하는 모든 ${langName} 문장을 시간 순서대로 100% 전부 포함하세요.
2. [사실 기반] 영상에 실제로 나오지 않은 문장을 지어내지 마세요. 들리고 보이는 그대로 정확히 적으세요.
3. [정확한 타임스탬프] start, end는 초(number) 단위이며, 앞 문장의 end와 다음 문장의 start가 자연스럽게 이어지도록 영상 전체 길이를 빈틈없이 커버하세요.
4. pron은 한국어 발음 표기, ko는 자연스러운 한국어 해석입니다.
5. vocab은 ["${langName}단어: 한국어뜻", ...] 형식의 배열입니다.
6. grammar는 왕초보 눈높이의 쉬운 문법 설명입니다.

JSON 형식:
{
  "brand": "브랜드명",
  "level": "입문 ★☆☆ · 30초",
  "title": "브랜드명 — 핵심 카피",
  "culture": "현지 문화/뉘앙스 팁",
  "sentences": [
    {
      "start": 0,
      "end": 5,
      "es": "실제 ${langName} 문장",
      "pron": "한국어 발음",
      "ko": "한국어 해석",
      "vocab": ["단어1: 뜻1", "단어2: 뜻2"],
      "grammar": "문법 포인트"
    }
  ],
  "quiz": {
    "question": "복습 퀴즈 질문",
    "options": ["보기1", "보기2", "보기3"],
    "answer": 0,
    "explanation": "정답 해설"
  }
}`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { fileData: { fileUri: `https://www.youtube.com/watch?v=${youtubeId}` } },
              { text: prompt }
            ]
          }
        ],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.1,
          maxOutputTokens: 8192
        },
        safetySettings: [
          { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_NONE" },
          { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" },
          { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_NONE" },
          { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_NONE" }
        ]
      })
    }
  );

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `API 오류 (${res.status})`);
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const rawText = parts.filter(p => !p.thought && p.text).map(p => p.text).join("")
    || parts.map(p => p.text || "").join("");

  if (!rawText) {
    const reason = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || "알 수 없음";
    throw new Error(`AI 응답이 비어 있습니다. (사유: ${reason})`);
  }

  const firstBrace = rawText.indexOf("{");
  const lastBrace = rawText.lastIndexOf("}");
  const cleanJson = (firstBrace !== -1 && lastBrace !== -1)
    ? rawText.slice(firstBrace, lastBrace + 1)
    : rawText;
  return JSON.parse(cleanJson);
}

async function quickSyncCurrentLessonWithAI() {
  const lesson = getCurrentLesson();
  if (!lesson) return;
  const apiKey = localStorage.getItem(GEMINI_KEY_STORAGE) || "";
  if (!apiKey) {
    alert("먼저 '➕ 새 광고 추가' 또는 '✏️ 수정'에서 Gemini API 키를 한 번 입력해 주세요.");
    openLessonModal(lesson);
    return;
  }

  const btn = document.getElementById("quick-ai-sync-btn");
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "⏳ 분석 중...";

  try {
    const parsed = await fetchLessonAnalysisFromGemini(lesson.youtubeId, apiKey);
    if (parsed.brand) lesson.brand = parsed.brand;
    if (parsed.level) lesson.level = parsed.level;
    if (parsed.title) lesson.title = parsed.title;
    if (parsed.culture) lesson.culture = parsed.culture;
    if (Array.isArray(parsed.sentences) && parsed.sentences.length) {
      lesson.sentences = parsed.sentences.map(s => ({
        ...s,
        time: formatSecondsToTime(s.start)
      }));
    }
    if (parsed.quiz) lesson.quiz = parsed.quiz;
    lesson._aiSynced = true;

    saveArchiveData();
    activeSentenceIdx = -1;
    renderAll();
    alert("✅ 이 광고의 실제 영상 대사와 해설로 업데이트되었습니다!");
  } catch (err) {
    alert(`영상 분석에 실패했습니다: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

async function extractLessonWithGemini() {
  const youtubeId = parseYouTubeId(document.getElementById("form-youtube").value);
  if (!youtubeId) {
    alert("먼저 유효한 YouTube URL 또는 영상 ID를 입력해주세요.");
    return;
  }
  const apiKey = document.getElementById("form-gemini-key").value.trim();
  if (!apiKey) {
    alert("Gemini API 키를 입력해주세요.");
    return;
  }
  localStorage.setItem(GEMINI_KEY_STORAGE, apiKey);

  const btn = document.getElementById("ai-extract-btn");
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "⏳ 영상 분석 중... (10~20초 소요)";

  const langName = LANG_CONFIG[currentLang].short;
  const prompt = `당신은 한국인 왕초보를 위한 ${langName} 광고 영상 100% 정밀 받아쓰기(전사) 전문가입니다.
첨부된 YouTube ${langName} 광고 영상의 0초부터 영상이 끝나는 마지막 순간까지 나오는 모든 소리와 화면 글자를 단 한 문장, 단 한 줄도 빠짐없이 완벽하게 추출해 아래 JSON 스키마로 반환하세요.

절대 규칙 (위반 금지):
1. [완전 전사] 요약하거나 대표 문장만 고르지 마세요. 배우 대사, 내레이션, 보이스오버, 배경 노래 가사, 화면에 잠깐 스쳐 지나가는 자막·카피·슬로건·엔딩 문구까지 영상에 등장하는 모든 ${langName} 문장을 시간 순서대로 100% 전부 포함하세요.
2. [사실 기반] 영상에 실제로 나오지 않은 문장을 지어내지 마세요. 들리고 보이는 그대로 정확히 적으세요.
3. [정확한 타임스탬프] start, end는 초(number) 단위이며, 앞 문장의 end와 다음 문장의 start가 자연스럽게 이어지도록 영상 전체 길이를 빈틈없이 커버하세요.
4. pron은 한국어 발음 표기, ko는 자연스러운 한국어 해석입니다.
5. vocab은 ["${langName}단어: 한국어뜻", ...] 형식의 배열입니다.
6. grammar는 왕초보 눈높이의 쉬운 문법 설명입니다.

JSON 형식:
{
  "brand": "브랜드명",
  "level": "입문 ★☆☆ · 30초",
  "title": "브랜드명 — 핵심 카피",
  "culture": "현지 문화/뉘앙스 팁",
  "sentences": [
    {
      "start": 0,
      "end": 5,
      "es": "실제 ${langName} 문장",
      "pron": "한국어 발음",
      "ko": "한국어 해석",
      "vocab": ["단어1: 뜻1", "단어2: 뜻2"],
      "grammar": "문법 포인트"
    }
  ],
  "quiz": {
    "question": "복습 퀴즈 질문",
    "options": ["보기1", "보기2", "보기3"],
    "answer": 0,
    "explanation": "정답 해설"
  }
}`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { fileData: { fileUri: `https://www.youtube.com/watch?v=${youtubeId}` } },
                { text: prompt }
              ]
            }
          ],
          generationConfig: {
            responseMimeType: "application/json"
          }
        })
      }
    );

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error?.message || `API 오류 (${res.status})`);
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) throw new Error("AI 응답이 비어 있습니다.");

    const parsed = JSON.parse(rawText);
    if (parsed.brand) document.getElementById("form-brand").value = parsed.brand;
    if (parsed.level) document.getElementById("form-level").value = parsed.level;
    if (parsed.title) document.getElementById("form-title").value = parsed.title;
    if (parsed.culture) document.getElementById("form-culture").value = parsed.culture;

    if (Array.isArray(parsed.sentences) && parsed.sentences.length) {
      const list = document.getElementById("form-sentences-list");
      list.innerHTML = "";
      parsed.sentences.forEach((s, idx) => {
        list.appendChild(createSentenceRowElement(s, idx));
      });
    }

    if (parsed.quiz) {
      document.getElementById("form-quiz-question").value = parsed.quiz.question || "";
      const opts = parsed.quiz.options || [];
      document.getElementById("form-quiz-opt0").value = opts[0] || "";
      document.getElementById("form-quiz-opt1").value = opts[1] || "";
      document.getElementById("form-quiz-opt2").value = opts[2] || "";
      document.getElementById("form-quiz-answer").value = String(parsed.quiz.answer ?? 0);
      document.getElementById("form-quiz-explanation").value = parsed.quiz.explanation || "";
    }

    alert("✅ 영상 분석이 완료되어 모든 문장과 해설을 채웠습니다! 내용을 확인하고 [저장하기]를 눌러주세요.");
  } catch (err) {
    console.error("Gemini extract error:", err);
    alert(`영상 분석에 실패했습니다: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

function closeLessonModal() {
  document.getElementById("lesson-modal").classList.add("hidden");
}

function handleLessonFormSubmit(e) {
  e.preventDefault();
  const dateStr = document.getElementById("form-date").value;
  const youtubeId = parseYouTubeId(document.getElementById("form-youtube").value);
  if (!youtubeId) {
    alert("유효한 YouTube URL 또는 11자리 영상 ID를 입력해주세요.");
    return;
  }

  const rows = [...document.querySelectorAll("#form-sentences-list .sentence-form-row")];
  if (!rows.length) {
    alert("최소 1개 이상의 문장을 추가해주세요.");
    return;
  }

  const sentences = rows.map(row => {
    const start = Number(row.querySelector(".s-start").value || 0);
    const end = Math.max(start + 1, Number(row.querySelector(".s-end").value || start + 5));
    const vocabLines = row.querySelector(".s-vocab").value
      .split("\n")
      .map(v => v.trim())
      .filter(Boolean);
    return {
      start,
      end,
      time: formatSecondsToTime(start),
      es: row.querySelector(".s-es").value.trim(),
      pron: row.querySelector(".s-pron").value.trim(),
      ko: row.querySelector(".s-ko").value.trim(),
      vocab: vocabLines,
      grammar: row.querySelector(".s-grammar").value.trim()
    };
  });

  const opt0 = document.getElementById("form-quiz-opt0").value.trim() || "보기 1";
  const opt1 = document.getElementById("form-quiz-opt1").value.trim() || "보기 2";
  const opt2 = document.getElementById("form-quiz-opt2").value.trim() || "보기 3";

  const editId = document.getElementById("form-edit-id").value;
  const originalDate = document.getElementById("form-original-date").value;
  const newId = editId || `${dateStr}-${Date.now()}`;

  const lessonObj = {
    id: newId,
    level: document.getElementById("form-level").value.trim() || "입문 ★☆☆",
    brand: document.getElementById("form-brand").value.trim(),
    title: document.getElementById("form-title").value.trim(),
    youtubeId,
    culture: document.getElementById("form-culture").value.trim(),
    sentences,
    quiz: {
      question: document.getElementById("form-quiz-question").value.trim() || "이 광고에서 배운 핵심 표현을 골라보세요.",
      options: [opt0, opt1, opt2],
      answer: Number(document.getElementById("form-quiz-answer").value || 0),
      explanation: document.getElementById("form-quiz-explanation").value.trim() || "정답을 확인해보세요."
    }
  };

  if (editId && originalDate && archiveData[originalDate]) {
    const oldList = archiveData[originalDate];
    const oldIdx = oldList.findIndex(item => item.id === editId);
    if (originalDate === dateStr && oldIdx >= 0) {
      oldList[oldIdx] = lessonObj;
    } else {
      archiveData[originalDate] = oldList.filter(item => item.id !== editId);
      if (!archiveData[originalDate].length) delete archiveData[originalDate];
      if (!archiveData[dateStr]) archiveData[dateStr] = [];
      archiveData[dateStr].push(lessonObj);
    }
  } else {
    if (!archiveData[dateStr]) archiveData[dateStr] = [];
    archiveData[dateStr].push(lessonObj);
  }

  saveArchiveData();
  currentDate = dateStr;
  currentLessonIndex = archiveData[dateStr].findIndex(item => item.id === newId);
  activeSentenceIdx = -1;
  closeLessonModal();
  renderAll();
}

function deleteCurrentLesson() {
  const lesson = getCurrentLesson();
  if (!lesson) return;
  if (!confirm(`"${lesson.title}" 광고를 삭제하시겠습니까?`)) return;

  archiveData[currentDate] = archiveData[currentDate].filter(item => item.id !== lesson.id);
  if (!archiveData[currentDate].length) {
    delete archiveData[currentDate];
  }
  saveArchiveData();
  availableDates = Object.keys(archiveData).sort().reverse();
  currentDate = availableDates[0] || "";
  currentLessonIndex = 0;
  activeSentenceIdx = -1;
  renderAll();
}

function bindEvents() {
  const langSwitcher = document.getElementById("lang-switcher");
  if (langSwitcher) {
    langSwitcher.addEventListener("click", async e => {
      const btn = e.target.closest("[data-lang]");
      if (!btn || btn.dataset.lang === currentLang) return;
      await loadLanguageData(btn.dataset.lang);
      renderAll();
    });
  }

  document.getElementById("date-select").addEventListener("change", e => onDateChange(e.target.value));
  document.getElementById("delete-date-btn").addEventListener("click", () => {
    if (!currentDate || !archiveData[currentDate]) return;
    if (!confirm(`${currentDate} 날짜의 광고(${archiveData[currentDate].length}편)를 모두 삭제하시겠습니까?`)) return;
    delete archiveData[currentDate];
    saveArchiveData();
    availableDates = Object.keys(archiveData).sort().reverse();
    currentDate = availableDates[0] || "";
    currentLessonIndex = 0;
    activeSentenceIdx = -1;
    renderAll();
  });
  document.getElementById("unlock-pack-btn").addEventListener("click", unlockNextDailyPack);
  document.getElementById("toggle-es").addEventListener("click", () => toggleSubtitle("es"));
  document.getElementById("toggle-ko").addEventListener("click", () => toggleSubtitle("ko"));
  document.getElementById("complete-btn").addEventListener("click", toggleComplete);

  document.getElementById("quick-ai-sync-btn").addEventListener("click", quickSyncCurrentLessonWithAI);
  document.getElementById("edit-lesson-btn").addEventListener("click", () => openLessonModal(getCurrentLesson()));
  document.getElementById("delete-lesson-btn").addEventListener("click", deleteCurrentLesson);
  document.getElementById("open-add-modal-btn").addEventListener("click", () => openLessonModal(null));

  document.getElementById("yt-tts-practice-btn").addEventListener("click", () => {
    const lesson = getCurrentLesson();
    if (lesson && lesson.sentences[0]) {
      speakSpanish(lesson.sentences[0].es);
    }
    document.getElementById("sentences-container").scrollIntoView({ behavior: "smooth" });
  });

  document.querySelectorAll(".sync-btn").forEach(btn => {
    btn.addEventListener("click", () => adjustSyncOffset(Number(btn.dataset.delta)));
  });
  document.getElementById("sync-reset-btn").addEventListener("click", () => adjustSyncOffset(0));

  document.getElementById("lesson-tabs").addEventListener("click", e => {
    const delBtn = e.target.closest("[data-delete-idx]");
    if (delBtn) {
      e.stopPropagation();
      const idx = Number(delBtn.dataset.deleteIdx);
      const list = archiveData[currentDate] || [];
      const target = list[idx];
      if (!target) return;
      if (!confirm(`"${target.title}" 광고를 삭제하시겠습니까?`)) return;
      archiveData[currentDate].splice(idx, 1);
      if (!archiveData[currentDate].length) delete archiveData[currentDate];
      saveArchiveData();
      availableDates = Object.keys(archiveData).sort().reverse();
      currentDate = availableDates.includes(currentDate) ? currentDate : (availableDates[0] || "");
      currentLessonIndex = 0;
      activeSentenceIdx = -1;
      renderAll();
      return;
    }
    const btn = e.target.closest("[data-lesson-idx]");
    if (!btn) return;
    currentLessonIndex = Number(btn.dataset.lessonIdx);
    activeSentenceIdx = -1;
    renderAll();
  });

  document.getElementById("sentences-container").addEventListener("click", e => {
    const seekBtn = e.target.closest("[data-seek-idx]");
    if (seekBtn) {
      seekVideoTo(Number(seekBtn.dataset.seekSec), Number(seekBtn.dataset.seekIdx));
      return;
    }
    const ttsBtn = e.target.closest("[data-tts-idx]");
    if (ttsBtn) {
      const lesson = getCurrentLesson();
      const s = lesson && lesson.sentences[Number(ttsBtn.dataset.ttsIdx)];
      if (s) speakSpanish(s.es);
      return;
    }
    const saveSentenceBtn = e.target.closest("[data-save-sentence]");
    if (saveSentenceBtn) {
      toggleSaveSentence(Number(saveSentenceBtn.dataset.saveSentence));
      return;
    }
    const wordTtsBtn = e.target.closest("[data-word-tts]");
    if (wordTtsBtn) {
      speakSpanish(wordTtsBtn.dataset.wordTts);
      return;
    }
    const wordEl = e.target.closest(".clickable-word");
    if (wordEl) {
      const cardEl = wordEl.closest(".sentence-card");
      handleWordClick(wordEl.dataset.word, Number(wordEl.dataset.sentenceIdx), cardEl);
      return;
    }
    const saveWordBtn = e.target.closest("[data-save-word]");
    if (saveWordBtn) {
      const [sIdx, vIdx] = saveWordBtn.dataset.saveWord.split(":").map(Number);
      const lesson = getCurrentLesson();
      const rawEntry = lesson && lesson.sentences[sIdx] && lesson.sentences[sIdx].vocab[vIdx];
      if (rawEntry) toggleSaveWord(rawEntry);
    }
  });

  document.getElementById("quiz-options").addEventListener("click", e => {
    const btn = e.target.closest("[data-quiz-idx]");
    if (!btn || btn.disabled) return;
    checkQuiz(btn, Number(btn.dataset.quizIdx));
  });

  /* 단어장 모달 */
  document.getElementById("open-vocab-btn").addEventListener("click", openVocabModal);
  document.getElementById("close-vocab-modal").addEventListener("click", closeVocabModal);
  document.getElementById("vocab-modal").addEventListener("click", e => {
    if (e.target.id === "vocab-modal") closeVocabModal();
  });
  document.querySelectorAll(".vocab-tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".vocab-tab-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      activeVocabTab = btn.dataset.tab;
      renderVocabModalBody();
    });
  });
  document.getElementById("vocab-modal-body").addEventListener("click", e => {
    const ttsBtn = e.target.closest("[data-vocab-tts]");
    if (ttsBtn) {
      speakSpanish(ttsBtn.dataset.vocabTts);
      return;
    }
    const rmWord = e.target.closest("[data-remove-word]");
    if (rmWord) {
      bookmarks.words.splice(Number(rmWord.dataset.removeWord), 1);
      saveBookmarks();
      updateVocabCountBadge();
      renderVocabModalBody();
      renderSentencesList();
      return;
    }
    const rmSent = e.target.closest("[data-remove-sentence]");
    if (rmSent) {
      bookmarks.sentences.splice(Number(rmSent.dataset.removeSentence), 1);
      saveBookmarks();
      updateVocabCountBadge();
      renderVocabModalBody();
      renderSentencesList();
    }
  });

  /* 광고 추가/수정 모달 */
  document.getElementById("close-lesson-modal").addEventListener("click", closeLessonModal);
  document.getElementById("cancel-lesson-modal").addEventListener("click", closeLessonModal);
  document.getElementById("lesson-modal").addEventListener("click", e => {
    if (e.target.id === "lesson-modal") closeLessonModal();
  });
  document.getElementById("form-youtube").addEventListener("input", updateYouTubePreview);
  document.getElementById("add-sentence-row-btn").addEventListener("click", () => {
    const list = document.getElementById("form-sentences-list");
    const count = list.querySelectorAll(".sentence-form-row").length;
    list.appendChild(createSentenceRowElement({ start: count * 10, end: (count + 1) * 10 }, count));
  });
  document.getElementById("form-sentences-list").addEventListener("click", e => {
    const rmBtn = e.target.closest(".remove-sentence-row-btn");
    if (!rmBtn) return;
    const list = document.getElementById("form-sentences-list");
    if (list.querySelectorAll(".sentence-form-row").length <= 1) {
      alert("최소 1개의 문장은 필요합니다.");
      return;
    }
    rmBtn.closest(".sentence-form-row").remove();
    refreshSentenceRowNumbers();
  });
  document.getElementById("bulk-import-btn").addEventListener("click", () => {
    const raw = document.getElementById("bulk-transcript-input").value.trim();
    if (!raw) {
      alert("붙여넣을 자막이나 대본을 입력해주세요.");
      return;
    }
    const lines = raw.split("\n").map(l => l.trim()).filter(Boolean);
    const parsed = [];
    const timeRegex = /^(\d{1,2}):(\d{2})(?:\s+(.*))?$/;

    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(timeRegex);
      if (m) {
        const sec = Number(m[1]) * 60 + Number(m[2]);
        let text = (m[3] || "").trim();
        if (!text && i + 1 < lines.length && !lines[i + 1].match(timeRegex)) {
          text = lines[++i];
        }
        if (text) parsed.push({ start: sec, es: text });
      } else {
        parsed.push({ start: parsed.length * 5, es: lines[i] });
      }
    }

    if (!parsed.length) return;
    const list = document.getElementById("form-sentences-list");
    list.innerHTML = "";
    parsed.forEach((item, idx) => {
      const nextStart = parsed[idx + 1] ? parsed[idx + 1].start : item.start + 6;
      const end = Math.max(item.start + 2, nextStart);
      list.appendChild(createSentenceRowElement({ start: item.start, end, es: item.es }, idx));
    });
  });

  document.getElementById("ai-extract-btn").addEventListener("click", extractLessonWithGemini);
  document.getElementById("lesson-form").addEventListener("submit", handleLessonFormSubmit);
}

initApp();

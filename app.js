(() => {
  'use strict';

  const STORAGE_KEY = 'class_counseling_app_v1';

  const DEFAULT_POSITIVE_TAGS = [
    '主動助人', '上課專心', '作業優良', '熱心服務',
    '踴躍發言', '進步明顯', '遵守秩序', '團隊合作'
  ];

  const DEFAULT_NEGATIVE_TAGS = [
    '忘帶學用品', '上課講話', '作業遲交', '與同學爭執',
    '上課分心', '未完成打掃', '情緒起伏', '缺交回條'
  ];

  // 台南市輔導紀錄官方四大要點選項
  const TAINAN_PROBLEM_TYPES = [
    '拒學', '逃家', '偷竊', '打架', '說謊', '不合群', '破壞公物',
    '吵鬧', '自傷', '作弊', '情緒不穩', '精神不振', '不寫作業',
    '作業凌亂', '行為散漫', '不服管教', '霸凌（霸凌者/被霸凌者）', '欺負同學',
    '上課不專心', '濫發脾氣', '消極畏縮', '網路成癮', '性騷擾', '哀傷/失落',
    '藥物濫用', '家庭/親子問題', '身體有明顯傷痕', '其他（請說明）'
  ];

  const TAINAN_METHOD_TYPES = [
    '行為改變', '口頭嘉勉', '言詞訓誡', '使用代幣', '角色扮演',
    '寫自我覺察書', '訂定自我管理方案', '社會技巧訓練', '課業指導', '督促作業', '其他（請說明）'
  ];

  const TAINAN_RESPONSE_TYPES = [
    '積極配合', '願自我努力', '情緒緩和', '態度消極', '效果不彰'
  ];

  const TAINAN_FOLLOWUP_TYPES = [
    '聯繫家長', '持續關注', '尋求支援', '修正輔導方式'
  ];

  function createDefaultStudents(count = 30) {
    return Array.from({ length: count }, (_, i) => ({
      seat: i + 1,
      name: '',
      studentId: '',
      draftComment: '',
      comment: '',
      fourCharComment: '',
      counselingSummary: '',
      counselingDate: '',
      counselingTarget: '學生',
      counselingExported: false
    }));
  }

  function createDefaultState() {
    return {
      version: 3,
      className: '三年甲班',
      academicYear: '115',
      term: '1',
      gradeLevel: '3',
      classCode: '301',
      students: createDefaultStudents(30),
      tags: {
        positive: [...DEFAULT_POSITIVE_TAGS],
        negative: [...DEFAULT_NEGATIVE_TAGS]
      },
      logs: [],
      bcards: [],
      ai: {
        apiKey: '',
        model: 'auto',
        maxChars: 160,
        tone: 'sandwich',
        anonymize: true,
        bcardDefaultTarget: '學生',
        bcardAnonymize: true,
        bcardOnlyUnexported: true
      },
      ui: {
        privacyMode: false
      }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      const base = createDefaultState();
      const students = Array.isArray(parsed.students) && parsed.students.length > 0
        ? parsed.students
        : base.students;
      const bcards = Array.isArray(parsed.bcards) ? [...parsed.bcards] : [];

      // 向下相容：將舊版單筆 student.counselingSummary 自動遷移至 state.bcards
      for (const st of students) {
        if (st.counselingSummary && st.counselingSummary.trim() && !st._migratedToBcards) {
          bcards.push({
            id: generateId(),
            seat: st.seat,
            date: st.counselingDate || todayDateInputValue(),
            target: st.counselingTarget || '學生',
            content: st.counselingSummary.trim(),
            exported: Boolean(st.counselingExported),
            createdAt: new Date().toISOString()
          });
          st._migratedToBcards = true;
        }
      }

      return {
        ...base,
        ...parsed,
        tags: {
          positive: Array.isArray(parsed.tags?.positive) ? parsed.tags.positive : base.tags.positive,
          negative: Array.isArray(parsed.tags?.negative) ? parsed.tags.negative : base.tags.negative
        },
        ai: { ...base.ai, ...(parsed.ai || {}) },
        ui: { ...base.ui, ...(parsed.ui || {}) },
        students,
        logs: Array.isArray(parsed.logs) ? parsed.logs : [],
        bcards
      };
    } catch {
      return createDefaultState();
    }
  }

  let state = loadState();
  let activeTab = 'quick';
  let activeSubtab = 'bcard';
  let multiSelectMode = false;
  let selectedSeats = new Set();

  // Dialog working state
  let dialogTargetSeats = [];
  let dialogEditingLogId = null;
  let dialogSelectedTags = new Set();
  let latestAiSuggestionText = '';

  // Batch AI state
  let batchAbortController = null;
  let bcardAbortController = null;
  let toastTimer = null;

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      showToast('儲存失敗：瀏覽器空間可能已滿，請先匯出備份');
      console.error(err);
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg, duration = 2400) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, duration);
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toLocalDateTimeInputValue(date = new Date()) {
    const d = new Date(date);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function isToday(isoStr) {
    const d = new Date(isoStr);
    const now = new Date();
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  }

  function formatDisplayDateTime(isoStr) {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return isoStr;
    return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function formatYyyymmdd(isoOrDateStr) {
    if (!isoOrDateStr) {
      const now = new Date();
      return `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDateStr)) {
      return isoOrDateStr.replace(/-/g, '');
    }
    const d = new Date(isoOrDateStr);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
  }

  function todayDateInputValue() {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  }

  function formatDailyLogSummary(log) {
    const parts = [];
    const tagsStr = (log.tags || []).join('、');
    if (tagsStr) parts.push(`【${tagsStr}】`);
    if (log.note) parts.push(log.note.trim());
    if (log.actionTaken) parts.push(`（輔導處理：${log.actionTaken.trim()}）`);
    return parts.join(' ');
  }

  function getStudent(seat) {
    return state.students.find((s) => s.seat === Number(seat));
  }

  function formatStudentLabel(seat, { respectPrivacy = false } = {}) {
    const st = getStudent(seat);
    const numStr = `${seat}號`;
    if (!st || !st.name || (respectPrivacy && state.ui.privacyMode)) {
      return numStr;
    }
    return `${numStr} ${st.name}`;
  }

  function generateId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  // =========================================================
  // Dialog light-dismiss fallback (for browsers without closedby)
  // =========================================================
  function setupDialogBehaviors() {
    document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-close-dialog');
        const dlg = document.getElementById(id);
        if (dlg && dlg.open) dlg.close('cancel');
      });
    });

    document.querySelectorAll('dialog.app-dialog').forEach((dialog) => {
      dialog.addEventListener('close', () => {
        dialog.returnValue = '';
      });
    });

    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e, dialog) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
        let pressedOutside = false;
        dialog.addEventListener('pointerdown', (e) => {
          pressedOutside = outside(e, dialog);
        });
        dialog.addEventListener('pointerup', (e) => {
          if (pressedOutside && outside(e, dialog)) {
            dialog.close('cancel');
          }
        });
      }
    }
  }

  // =========================================================
  // Navigation & Header
  // =========================================================
  function renderHeader() {
    document.getElementById('headerClassName').textContent = state.className || '未命名班級';
    const yearText = state.academicYear ? `${state.academicYear}學年度` : '';
    const termText = state.term ? `第${state.term}學期` : '';
    document.getElementById('headerSemester').textContent = [yearText, termText].filter(Boolean).join(' ');
    document.getElementById('btnPrivacyToggle').setAttribute('aria-pressed', String(state.ui.privacyMode));
    document.getElementById('btnMultiSelect').setAttribute('aria-pressed', String(multiSelectMode));
  }

  function switchTab(tabName) {
    stopAnyActiveVoice();
    activeTab = tabName;
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      const match = panel.id === `tab-${tabName}`;
      panel.hidden = !match;
      panel.classList.toggle('active', match);
    });
    document.querySelectorAll('.nav-item').forEach((btn) => {
      const match = btn.dataset.tab === tabName;
      btn.classList.toggle('active', match);
      if (match) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });

    if (tabName === 'quick') renderQuickTab();
    if (tabName === 'logs') renderLogsTab();
    if (tabName === 'comments') renderCommentsTab();
    if (tabName === 'settings') renderSettingsTab();
  }

  // =========================================================
  // Tab 1: Quick Seat Grid
  // =========================================================
  function renderQuickTab() {
    const todayLogs = state.logs.filter((l) => isToday(l.timestamp));
    const todayPos = todayLogs.filter((l) => l.type === 'positive').length;
    const todayNeg = todayLogs.filter((l) => l.type === 'negative').length;

    document.getElementById('todayCount').textContent = String(todayLogs.length);
    document.getElementById('todayPositiveCount').textContent = String(todayPos);
    document.getElementById('todayNegativeCount').textContent = String(todayNeg);

    const multiBar = document.getElementById('multiSelectBar');
    multiBar.hidden = !multiSelectMode;
    document.getElementById('multiSelectInfo').textContent = `已選擇 ${selectedSeats.size} 位學生`;
    document.getElementById('btnOpenMultiLog').disabled = selectedSeats.size === 0;

    // Count today's logs per seat for indicator dots
    const seatTodayMap = new Map();
    for (const log of todayLogs) {
      const entry = seatTodayMap.get(log.seat) || { pos: 0, neg: 0 };
      if (log.type === 'positive') entry.pos++;
      else entry.neg++;
      seatTodayMap.set(log.seat, entry);
    }

    const grid = document.getElementById('seatGrid');
    const sortedStudents = [...state.students].sort((a, b) => a.seat - b.seat);

    grid.innerHTML = sortedStudents.map((st) => {
      const counts = seatTodayMap.get(st.seat) || { pos: 0, neg: 0 };
      const isSelected = multiSelectMode && selectedSeats.has(st.seat);
      const dotsHtml = [
        ...Array(Math.min(counts.pos, 3)).fill('<span class="dot pos" aria-hidden="true"></span>'),
        ...Array(Math.min(counts.neg, 3)).fill('<span class="dot neg" aria-hidden="true"></span>')
      ].join('');

      const classes = [
        'seat-card',
        isSelected ? 'selected' : '',
        state.ui.privacyMode ? 'privacy-masked' : ''
      ].filter(Boolean).join(' ');

      return `
        <button type="button" class="${classes}" data-seat="${st.seat}" role="listitem" aria-label="${escapeHtml(formatStudentLabel(st.seat, { respectPrivacy: true }))}">
          <span class="seat-number">${st.seat}</span>
          ${st.name ? `<span class="seat-name">${escapeHtml(st.name)}</span>` : ''}
          <span class="seat-dots">${dotsHtml}</span>
        </button>
      `;
    }).join('');
  }

  function handleSeatClick(seat) {
    if (multiSelectMode) {
      if (selectedSeats.has(seat)) {
        selectedSeats.delete(seat);
      } else {
        selectedSeats.add(seat);
      }
      renderQuickTab();
    } else {
      openLogDialog([seat]);
    }
  }

  // =========================================================
  // Quick Log Dialog
  // =========================================================
  function openLogDialog(seats, existingLog = null) {
    dialogTargetSeats = [...seats].sort((a, b) => a - b);
    dialogEditingLogId = existingLog ? existingLog.id : null;
    dialogSelectedTags = new Set(existingLog ? existingLog.tags : []);

    const dialog = document.getElementById('logDialog');
    const titleEl = document.getElementById('logDialogTitle');
    const badgesEl = document.getElementById('logTargetBadges');
    const noteInput = document.getElementById('logNoteInput');
    const dtInput = document.getElementById('logDateTimeInput');
    const saveBtn = document.getElementById('btnSaveLog');

    titleEl.textContent = existingLog ? '編輯輔導紀錄' : '快速記錄行為';
    saveBtn.textContent = existingLog ? '更新紀錄' : '儲存紀錄';

    badgesEl.innerHTML = dialogTargetSeats
      .map((s) => `<span class="target-badge">${escapeHtml(formatStudentLabel(s, { respectPrivacy: true }))}</span>`)
      .join('');

    const targetType = existingLog ? existingLog.type : 'negative';
    document.querySelectorAll('input[name="logType"]').forEach((r) => {
      r.checked = r.value === targetType;
    });

    noteInput.value = existingLog ? existingLog.note : '';
    document.getElementById('logActionInput').value = existingLog?.actionTaken || '';
    document.getElementById('logInterviewTarget').value = existingLog?.interviewTarget || '學生';
    dtInput.value = toLocalDateTimeInputValue(existingLog ? existingLog.timestamp : new Date());

    latestAiSuggestionText = '';
    document.getElementById('aiSuggestBox').hidden = true;
    document.getElementById('aiSuggestContent').textContent = '';

    const alsoBcard = document.getElementById('logAlsoBcard');
    alsoBcard.checked = false;
    alsoBcard.dataset.userTouched = '';

    renderDialogTagChips();
    dialog.showModal();
  }

  function getSelectedLogType() {
    const checked = document.querySelector('input[name="logType"]:checked');
    return checked ? checked.value : 'positive';
  }

  function renderDialogTagChips() {
    const type = getSelectedLogType();
    const list = type === 'positive' ? state.tags.positive : state.tags.negative;
    const container = document.getElementById('dialogTagChips');

    container.innerHTML = list.map((tag) => {
      const selected = dialogSelectedTags.has(tag);
      return `
        <button type="button" class="tag-chip-btn ${type} ${selected ? 'selected' : ''}" data-tag="${escapeHtml(tag)}" aria-pressed="${selected}">
          ${escapeHtml(tag)}
        </button>
      `;
    }).join('');
  }

  async function handleSaveLogForm(e) {
    e.preventDefault();
    const type = getSelectedLogType();
    const tags = [...dialogSelectedTags];
    const note = document.getElementById('logNoteInput').value.trim();
    const actionTaken = document.getElementById('logActionInput').value.trim();
    const dtVal = document.getElementById('logDateTimeInput').value;
    const timestamp = dtVal ? new Date(dtVal).toISOString() : new Date().toISOString();
    const interviewTarget = document.getElementById('logInterviewTarget').value.trim() || '學生';
    const alsoCreateBcard = document.getElementById('logAlsoBcard').checked;

    if (tags.length === 0 && !note && !actionTaken) {
      showToast('請至少輸入補充說明、輔導處理，或點選一個標籤');
      return;
    }

    const savedLogs = [];
    if (dialogEditingLogId) {
      const idx = state.logs.findIndex((l) => l.id === dialogEditingLogId);
      if (idx !== -1) {
        state.logs[idx] = {
          ...state.logs[idx],
          type,
          tags,
          note,
          actionTaken,
          timestamp,
          interviewTarget
        };
        savedLogs.push(state.logs[idx]);
      }
      showToast('已更新紀錄');
    } else {
      for (const seat of dialogTargetSeats) {
        const entry = {
          id: generateId(),
          seat,
          type,
          tags,
          note,
          actionTaken,
          timestamp,
          interviewTarget
        };
        state.logs.unshift(entry);
        savedLogs.push(entry);
      }
      showToast(`已記錄 ${dialogTargetSeats.length} 筆日常紀錄`);
      if (multiSelectMode) {
        selectedSeats.clear();
        multiSelectMode = false;
        renderHeader();
      }
    }

    saveState();
    document.getElementById('logDialog').close('save');
    if (activeTab === 'quick') renderQuickTab();
    if (activeTab === 'logs') renderLogsTab();
    if (activeTab === 'comments') renderCommentsTab();

    if (alsoCreateBcard && savedLogs.length > 0) {
      for (const log of savedLogs) {
        await createBcardFromSingleLog(log);
      }
    }
  }

  async function aiSuggestCounselingStrategy() {
    const note = document.getElementById('logNoteInput').value.trim();
    const tags = [...dialogSelectedTags];
    if (!note && tags.length === 0) {
      showToast('請先在上方輸入或語音說出「事件原貌」再請 AI 建議');
      return;
    }
    if (!state.ai.apiKey?.trim()) {
      showToast('請先到「設定」頁面填入 Gemini API Key', 3000);
      return;
    }

    const btn = document.getElementById('btnAiSuggestStrategy');
    const box = document.getElementById('aiSuggestBox');
    const contentEl = document.getElementById('aiSuggestContent');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '💡 AI 思考建議中...';

    try {
      const systemPrompt =
        '你是一位資深台灣中小學輔導教師。請根據導師記錄的學生行為事件原貌，提供具體、溫和、符合輔導專業的「輔導方式與後續處理建議」（繁體中文）。' +
        '避免使用情緒化或主觀標籤化字眼，務必務實可行且精簡清晰。';

      const userPrompt = [
        '以下是導師記錄的學生事件原貌：',
        `- 事件說明：${note || '（無文字）'}`,
        tags.length ? `- 行為標籤：${tags.join('、')}` : '',
        '',
        '請精簡回覆以下 3 點（總字數約 150 字內）：',
        `1. 建議輔導方式（請優先從台南市官方清單挑選 1~2 項：${TAINAN_METHOD_TYPES.join('、')}）`,
        '2. 具體執行步驟／導師談話重點（2 點實務作法）',
        `3. 建議後續處理（從：${TAINAN_FOLLOWUP_TYPES.join('、')} 擇一並附簡短追蹤建議）`
      ].filter(Boolean).join('\n');

      const reply = await callGeminiApi(systemPrompt, userPrompt);
      latestAiSuggestionText = reply;
      contentEl.textContent = reply;
      box.hidden = false;
    } catch (err) {
      showToast(`AI 建議失敗：${err.message}`, 3500);
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  // =========================================================
  // Reusable Continuous Web Speech API Voice Input
  // =========================================================
  const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  let activeVoiceStopper = null;

  function startContinuousVoice({ btn, textarea, onUpdate, idleLabel = '🎤 按一下開始語音輸入', activeLabel = '⏹️ 持續聆聽中…（講完點此停止）' }) {
    if (!SpeechRecognitionCtor) return;

    // 若同一個按鈕正在錄音，點擊即停止
    if (btn.classList.contains('listening') && activeVoiceStopper) {
      activeVoiceStopper();
      return;
    }
    // 若別的欄位正在錄音，先停止前一個
    if (activeVoiceStopper) {
      activeVoiceStopper();
    }

    let recognition = null;
    let userWantsListening = true;
    let restartTimer = null;
    let committedText = textarea.value;

    const setUiListening = (active) => {
      btn.classList.toggle('listening', active);
      btn.textContent = active ? activeLabel : idleLabel;
    };

    const stopVoice = () => {
      userWantsListening = false;
      clearTimeout(restartTimer);
      restartTimer = null;
      setUiListening(false);
      if (recognition) {
        try {
          recognition.stop();
        } catch {}
      }
      if (activeVoiceStopper === stopVoice) {
        activeVoiceStopper = null;
      }
    };

    activeVoiceStopper = stopVoice;
    setUiListening(true);

    const startSession = () => {
      if (!userWantsListening || !document.body.contains(textarea)) {
        stopVoice();
        return;
      }
      committedText = textarea.value;

      recognition = new SpeechRecognitionCtor();
      recognition.lang = 'zh-TW';
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        if (userWantsListening) setUiListening(true);
      };

      recognition.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const piece = event.results[i]?.[0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalChunk += piece;
          } else {
            interimChunk += piece;
          }
        }
        if (finalChunk) {
          const sep = committedText && !/[\s，。！？、\n]$/.test(committedText) ? '，' : '';
          committedText = `${committedText}${sep}${finalChunk.trim()}`;
        }
        const liveSep = committedText && interimChunk && !/[\s，。！？、\n]$/.test(committedText) ? '，' : '';
        textarea.value = interimChunk ? `${committedText}${liveSep}${interimChunk}` : committedText;
        textarea.scrollTop = textarea.scrollHeight;
        if (onUpdate) onUpdate(textarea.value);
      };

      recognition.onerror = (event) => {
        const err = event?.error || '';
        if (err === 'no-speech' || err === 'aborted') return;
        if (err === 'not-allowed' || err === 'service-not-allowed' || err === 'audio-capture') {
          stopVoice();
          showToast('無法使用麥克風，請確認瀏覽器麥克風權限', 3200);
          return;
        }
        showToast('語音辨識暫時中斷，正在重新連線...');
      };

      recognition.onend = () => {
        if (document.body.contains(textarea)) {
          committedText = textarea.value;
          if (onUpdate) onUpdate(textarea.value);
        }
        if (userWantsListening && document.body.contains(textarea)) {
          clearTimeout(restartTimer);
          restartTimer = setTimeout(() => {
            if (userWantsListening) startSession();
          }, 250);
        } else {
          stopVoice();
        }
      };

      try {
        recognition.start();
      } catch {
        stopVoice();
        showToast('無法啟動語音輸入');
      }
    };

    startSession();
  }

  function stopAnyActiveVoice() {
    if (activeVoiceStopper) activeVoiceStopper();
  }

  function setupVoiceInput() {
    const btn = document.getElementById('btnVoiceInput');
    const dialog = document.getElementById('logDialog');
    if (!SpeechRecognitionCtor) return;

    btn.hidden = false;
    btn.addEventListener('click', () => {
      startContinuousVoice({
        btn,
        textarea: document.getElementById('logNoteInput'),
        idleLabel: '🎤 按一下開始語音輸入',
        activeLabel: '⏹️ 持續聆聽中…（講完點此停止）'
      });
    });

    dialog.addEventListener('close', stopAnyActiveVoice);
  }

  // =========================================================
  // Tab 2: Counseling Logs Timeline
  // =========================================================
  function populateLogStudentFilter() {
    const select = document.getElementById('logStudentFilter');
    const prevVal = select.value || 'all';
    const sorted = [...state.students].sort((a, b) => a.seat - b.seat);
    select.innerHTML = [
      '<option value="all">全部座號</option>',
      ...sorted.map((s) => `<option value="${s.seat}">${escapeHtml(formatStudentLabel(s.seat))}</option>`)
    ].join('');
    if ([...select.options].some((o) => o.value === prevVal)) {
      select.value = prevVal;
    }
  }

  function getFilteredLogs() {
    const seatFilter = document.getElementById('logStudentFilter').value;
    const typeFilter = document.getElementById('logTypeFilter').value;
    const keyword = document.getElementById('logSearchInput').value.trim().toLowerCase();

    return [...state.logs]
      .filter((log) => {
        if (seatFilter !== 'all' && String(log.seat) !== seatFilter) return false;
        if (typeFilter !== 'all' && log.type !== typeFilter) return false;
        if (keyword) {
          const text = `${log.seat} ${formatStudentLabel(log.seat)} ${(log.tags || []).join(' ')} ${log.note || ''}`.toLowerCase();
          if (!text.includes(keyword)) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  }

  function renderLogsTab() {
    populateLogStudentFilter();
    const filtered = getFilteredLogs();
    const posCount = filtered.filter((l) => l.type === 'positive').length;
    const negCount = filtered.filter((l) => l.type === 'negative').length;

    document.getElementById('logStatsLine').textContent =
      `共 ${filtered.length} 筆紀錄（正向 ${posCount}、待改進 ${negCount}）`;

    const listEl = document.getElementById('logsList');
    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="empty-state">目前沒有符合條件的輔導紀錄。<br>請到「快記」分頁點擊座號開始記錄！</div>';
      return;
    }

    listEl.innerHTML = filtered.map((log) => {
      const tagsHtml = (log.tags || [])
        .map((t) => `<span class="tag-pill ${log.type}">${escapeHtml(t)}</span>`)
        .join('');
      return `
        <article class="log-item ${log.type}">
          <div class="log-item-header">
            <span class="log-student-title">${escapeHtml(formatStudentLabel(log.seat, { respectPrivacy: true }))}${log.interviewTarget ? ` · 對象：${escapeHtml(log.interviewTarget)}` : ''}</span>
            <time class="log-time">${escapeHtml(formatDisplayDateTime(log.timestamp))}</time>
          </div>
          ${log.note ? `<p class="log-note">${escapeHtml(log.note)}</p>` : ''}
          ${log.actionTaken ? `<div class="log-action-line"><strong>輔導處理：</strong>${escapeHtml(log.actionTaken)}</div>` : ''}
          ${tagsHtml ? `<div class="log-tags">${tagsHtml}</div>` : ''}
          <div class="log-item-actions">
            <button type="button" class="btn btn-primary btn-xs" data-log-to-bcard="${escapeHtml(log.id)}">✨ 轉成輔導 B 卡</button>
            <button type="button" class="btn btn-ghost btn-xs" data-copy-log="${escapeHtml(log.id)}">複製</button>
            <button type="button" class="btn btn-ghost btn-xs" data-edit-log="${escapeHtml(log.id)}">編輯</button>
            <button type="button" class="btn btn-danger btn-xs" data-delete-log="${escapeHtml(log.id)}">刪除</button>
          </div>
        </article>
      `;
    }).join('');
  }

  // =========================================================
  // Tab 3: Consolidation (B-Card) & End-of-Term Comments
  // =========================================================
  function switchSubtab(subtab) {
    stopAnyActiveVoice();
    activeSubtab = subtab;
    document.querySelectorAll('.subtab-btn').forEach((btn) => {
      const match = btn.dataset.subtab === subtab;
      btn.classList.toggle('active', match);
      btn.setAttribute('aria-selected', String(match));
    });
    document.getElementById('subtab-bcard').hidden = subtab !== 'bcard';
    document.getElementById('subtab-report').hidden = subtab !== 'report';
    if (subtab === 'bcard') renderBcardSubtab();
    else renderReportSubtab();
  }

  function renderCommentsTab() {
    switchSubtab(activeSubtab);
  }

  function getStudentBcards(seat) {
    return state.bcards
      .filter((b) => b.seat === Number(seat))
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  function renderBcardSubtab() {
    document.getElementById('bcardDefaultTarget').value = state.ai.bcardDefaultTarget || '學生';
    document.getElementById('bcardAnonymize').checked = state.ai.bcardAnonymize !== false;
    document.getElementById('bcardOnlyUnexported').checked = state.ai.bcardOnlyUnexported !== false;

    const sortedAll = [...state.students].sort((a, b) => a.seat - b.seat);
    const nonEmptyBcards = state.bcards.filter((b) => (b.content || '').trim().length > 0);
    const seatsWithBcard = new Set(nonEmptyBcards.map((b) => b.seat));
    const exportedCount = nonEmptyBcards.filter((b) => b.exported).length;

    const bar = document.getElementById('bcardCompletionBar');
    bar.max = Math.max(1, sortedAll.length);
    bar.value = seatsWithBcard.size;
    document.getElementById('bcardCompletionText').textContent =
      `全班達標進度：${seatsWithBcard.size} / ${sortedAll.length} 位已有 B 卡（共 ${nonEmptyBcards.length} 筆，已匯出 ${exportedCount} 筆）`;

    const onlyIncomplete = document.getElementById('bcardOnlyIncomplete').checked;
    const sorted = onlyIncomplete
      ? sortedAll.filter((s) => !seatsWithBcard.has(s.seat))
      : sortedAll;

    const listEl = document.getElementById('bcardList');
    if (sorted.length === 0) {
      listEl.innerHTML = '<div class="empty-state">🎉 全班每位學生都已有至少 1 筆輔導 B 卡紀錄！</div>';
      return;
    }

    listEl.innerHTML = sorted.map((st) => {
      const stLogs = state.logs
        .filter((l) => l.seat === st.seat)
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      const stBcards = getStudentBcards(st.seat);
      const nameDisplay = state.ui.privacyMode ? '' : st.name;

      const dailyHtml = stLogs.length > 0
        ? `
          <details class="bcard-daily-details">
            <summary>檢視該生日常紀錄（共 ${stLogs.length} 筆，可單筆轉成 B 卡）</summary>
            <ul class="bcard-daily-list">
              ${stLogs.map((l) => `
                <li class="daily-log-row">
                  <span><strong>${escapeHtml(formatDisplayDateTime(l.timestamp).slice(0, 10))}</strong>：${escapeHtml(formatDailyLogSummary(l))}</span>
                  <button type="button" class="btn btn-secondary btn-xs" data-log-to-bcard="${escapeHtml(l.id)}">✨ 轉成 B 卡</button>
                </li>
              `).join('')}
            </ul>
          </details>
        `
        : '';

      const bcardsHtml = stBcards.length > 0
        ? `<div class="bcard-entries-list">${stBcards.map((b, idx) => `
            <div class="bcard-entry-item" data-bcard-entry="${escapeHtml(b.id)}">
              <div class="bcard-entry-header">
                <span class="bcard-entry-title">
                  輔導紀錄 #${stBcards.length - idx}
                  ${b.exported && (b.content || '').trim() ? '<span class="exported-badge">✓ 已匯出</span>' : ''}
                </span>
                <div class="bcard-meta-row" style="margin-bottom:0;">
                  <input type="date" data-bcard-entry-date="${escapeHtml(b.id)}" value="${escapeHtml(b.date || todayDateInputValue())}" aria-label="輔導紀錄日期">
                  <input type="text" list="interviewTargetOptions" data-bcard-entry-target="${escapeHtml(b.id)}" value="${escapeHtml(b.target || '學生')}" placeholder="晤談對象" aria-label="晤談對象">
                </div>
              </div>
              <textarea
                rows="3"
                data-bcard-entry-text="${escapeHtml(b.id)}"
                placeholder="輸入一段完整的客觀輔導 B 卡敘述（含具體觀察、輔導方式、學生回應與後續處理）..."
              >${escapeHtml(b.content || '')}</textarea>
              <div class="comment-card-footer">
                <span class="char-counter" data-bcard-entry-count="${escapeHtml(b.id)}">${(b.content || '').length} 字</span>
                <div class="action-wrap">
                  <button type="button" class="btn btn-secondary btn-xs" data-copy-bcard-entry="${escapeHtml(b.id)}">複製</button>
                  <button type="button" class="btn btn-danger btn-xs" data-delete-bcard-entry="${escapeHtml(b.id)}">刪除</button>
                </div>
              </div>
            </div>
          `).join('')}</div>`
        : '<div class="bcard-empty-hint">尚無輔導 B 卡紀錄（每學期每生至少 1 筆，也可新增多筆）</div>';

      return `
        <article class="comment-card" data-bcard-card="${st.seat}">
          <div class="comment-card-header">
            <div class="comment-student-meta">
              <span class="seat-badge">${st.seat}號</span>
              ${nameDisplay ? `<strong>${escapeHtml(nameDisplay)}</strong>` : ''}
              <span class="comment-stats">B 卡 ${stBcards.length} 筆 ／ 日常 ${stLogs.length} 筆</span>
            </div>
          </div>
          ${dailyHtml}
          ${bcardsHtml}
          <div class="comment-card-footer">
            <button type="button" class="btn btn-ghost btn-xs" data-add-bcard-manual="${st.seat}">＋ 手動新增一筆</button>
            <div class="action-wrap">
              <button type="button" class="btn btn-ghost btn-xs" data-copy-bcard-prompt="${st.seat}">複製彙整提示詞</button>
              <button type="button" class="btn btn-primary btn-xs" data-gen-bcard="${st.seat}">✨ AI 彙整新增一筆 B 卡</button>
            </div>
          </div>
        </article>
      `;
    }).join('');
  }

  function getBcardSystemPrompt() {
    return (
      '你是一位精通台灣中小學輔導法規與「輔導資料 B 卡」撰寫規範的資深輔導教師。' +
      '因為法定代理人依法得申請調閱輔導紀錄，撰寫時必須嚴格遵守「一心無二」原則：' +
      '1. 全部採用中性、客觀、可觀察的事實描述，徹底移除任何情緒化字眼或主觀價值判斷（絕不可出現「生活習慣很差、懶散、隨便、髒亂、態度差、愛講話、很笨」等詞）。' +
      '2. 絕不寫成成績單評語（不可出現「乖巧懂事、老師小幫手、多肯努力就更好了」等評語語氣），也不要寫成零碎流水帳或條列式四要點。' +
      '3. 輸出為「一段完整、流暢、精煉的綜合敘述」（約 100～170 字），主詞統一使用「該生」或「學生」，自然串連「具體觀察事實 → 導師輔導方式與策略 → 學生回應與成效 → 後續處理與持續關注」。' +
      '4. 只輸出最終可直接匯入台南市校務系統的輔導紀錄正文，不要加標題、引號、項目符號或額外說明。'
    );
  }

  function buildSingleLogBcardPrompt(log) {
    const st = getStudent(log.seat);
    const anonymize = state.ai.bcardAnonymize !== false;
    const sanitizeText = (text) => {
      if (!text) return '';
      if (anonymize && st?.name && st.name.trim()) {
        return text.split(st.name.trim()).join('該生');
      }
      return text;
    };

    const userPrompt = [
      '請將以下這筆事件與導師處理經過，整理成一段完整、客觀、專業的輔導 B 卡紀錄（單段文字，不要分點條列）：',
      `- 事件日期：${formatDisplayDateTime(log.timestamp).slice(0, 10)}`,
      `- 晤談對象：${log.interviewTarget || '學生'}`,
      log.tags?.length ? `- 相關行為標籤：${log.tags.join('、')}` : '',
      `- 事件原貌／觀察：${sanitizeText(log.note || '無')}`,
      `- 導師輔導方式與後續處理：${sanitizeText(log.actionTaken || '已進行個別關懷晤談與正向引導，後續持續關注')}`,
      '',
      '參考優良文風範例：「觀察學生專注力較不足，經常需要導師提醒，如上課未主動拿出課本、科任課排隊時未能及時入列等。雖已採取獎勵及提醒措施，成效仍有限。導師引導學生建立固定生活常規，透過明確指令、分段提醒及自我檢核，培養主動完成課前準備的習慣。學生若能主動完成任務，立即給予正向肯定，後續持續觀察並加強自我管理能力。」'
    ].filter(Boolean).join('\n');

    return { systemPrompt: getBcardSystemPrompt(), userPrompt };
  }

  function buildBcardPrompt(seat) {
    const st = getStudent(seat);
    const stLogs = state.logs
      .filter((l) => l.seat === seat)
      .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

    const anonymize = state.ai.bcardAnonymize !== false;
    const sanitizeText = (text) => {
      if (!text) return '';
      if (anonymize && st?.name && st.name.trim()) {
        return text.split(st.name.trim()).join('該生');
      }
      return text;
    };

    const dailyLines = stLogs.map((l) => {
      const dateStr = formatDisplayDateTime(l.timestamp).slice(0, 10);
      const kind = l.type === 'positive' ? '正向表現' : '待關注／輔導';
      const tags = (l.tags || []).join('、');
      const note = sanitizeText(l.note || '');
      const action = sanitizeText(l.actionTaken || '');
      return `- [${dateStr} ${kind}] ${tags ? `(${tags}) ` : ''}${note}${action ? `；導師處理：${action}` : ''}`;
    });

    const userPrompt = [
      '請根據以下平時日常紀錄，為該生彙整為一段可直接匯入台南市校務系統的輔導 B 卡紀錄（單段完整敘述，不要分點條列）：',
      dailyLines.length > 0
        ? `【平時日常紀錄】\n${dailyLines.join('\n')}`
        : '【平時日常紀錄】本學期無特殊違規或重大異常事件，日常作息、學習與同儕互動整體穩定，請撰寫一份簡明客觀的初級預防關懷與學習適應觀察輔導紀錄。',
      '',
      '參考優良文風範例：「觀察學生專注力較不足，經常需要導師提醒，如上課未主動拿出課本、科任課排隊時未能及時入列等。雖已採取獎勵及提醒措施，成效仍有限。導師引導學生建立固定生活常規，透過明確指令、分段提醒及自我檢核，培養主動完成課前準備的習慣。學生若能主動完成任務，立即給予正向肯定，後續持續觀察並加強自我管理能力。」'
    ].join('\n');

    return { systemPrompt: getBcardSystemPrompt(), userPrompt };
  }

  async function createBcardFromSingleLog(log, btnEl) {
    const origText = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = '整理中...';
    }

    const logDate = (log.timestamp || '').slice(0, 10) || todayDateInputValue();
    const target = log.interviewTarget || state.ai.bcardDefaultTarget || '學生';

    try {
      let content = '';
      if (state.ai.apiKey?.trim()) {
        const { systemPrompt, userPrompt } = buildSingleLogBcardPrompt(log);
        content = await callGeminiApi(systemPrompt, userPrompt);
      } else {
        content = formatDailyLogSummary(log);
      }

      state.bcards.unshift({
        id: generateId(),
        seat: log.seat,
        date: logDate,
        target,
        content,
        sourceLogId: log.id,
        exported: false,
        createdAt: new Date().toISOString()
      });
      saveState();
      if (activeTab === 'comments' && activeSubtab === 'bcard') renderBcardSubtab();
      showToast(state.ai.apiKey?.trim()
        ? `${log.seat}號 已整理為一段輔導 B 卡紀錄！`
        : `${log.seat}號 已加入輔導 B 卡草稿（填入 API Key 可由 AI 潤飾）`, 3000);
    } catch (err) {
      showToast(`轉成輔導 B 卡失敗：${err.message}`, 3600);
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origText;
      }
    }
  }

  async function generateSingleBcard(seat, btnEl) {
    const st = getStudent(seat);
    if (!st) return;

    const origText = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = '彙整中...';
    }

    try {
      const { systemPrompt, userPrompt } = buildBcardPrompt(seat);
      const summary = await callGeminiApi(systemPrompt, userPrompt);
      state.bcards.unshift({
        id: generateId(),
        seat: st.seat,
        date: todayDateInputValue(),
        target: state.ai.bcardDefaultTarget || '學生',
        content: summary,
        exported: false,
        createdAt: new Date().toISOString()
      });
      saveState();
      renderBcardSubtab();
      showToast(`${seat}號 已新增 1 筆輔導 B 卡紀錄`);
    } catch (err) {
      showToast(`彙整失敗：${err.message}`, 3600);
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origText;
      }
    }
  }

  async function runBatchBcard() {
    if (!state.ai.apiKey?.trim()) {
      showToast('請先到「設定」填入 Gemini API Key', 3000);
      switchTab('settings');
      return;
    }

    const seatsWithBcard = new Set(
      state.bcards.filter((b) => (b.content || '').trim().length > 0).map((b) => b.seat)
    );
    const targets = [...state.students]
      .sort((a, b) => a.seat - b.seat)
      .filter((s) => !seatsWithBcard.has(s.seat));

    if (targets.length === 0) {
      showToast('全班每位學生都已有至少 1 筆輔導 B 卡紀錄囉！');
      return;
    }

    bcardAbortController = new AbortController();
    const wrap = document.getElementById('bcardProgressWrap');
    const bar = document.getElementById('bcardProgressBar');
    const textEl = document.getElementById('bcardProgressText');
    const btnBatch = document.getElementById('btnBatchBcard');

    wrap.hidden = false;
    btnBatch.disabled = true;
    bar.max = targets.length;
    bar.value = 0;

    let doneCount = 0;
    let failCount = 0;

    for (const st of targets) {
      if (bcardAbortController.signal.aborted) break;
      textEl.textContent = `正在為 ${st.seat}號 產生輔導 B 卡（${doneCount + 1} / ${targets.length}）...`;
      try {
        const { systemPrompt, userPrompt } = buildBcardPrompt(st.seat);
        const summary = await callGeminiApi(systemPrompt, userPrompt, bcardAbortController.signal);
        state.bcards.unshift({
          id: generateId(),
          seat: st.seat,
          date: todayDateInputValue(),
          target: state.ai.bcardDefaultTarget || '學生',
          content: summary,
          exported: false,
          createdAt: new Date().toISOString()
        });
        saveState();
      } catch (err) {
        if (err.name === 'AbortError') break;
        failCount++;
        console.error(`座號 ${st.seat} 彙整失敗:`, err);
      }
      doneCount++;
      bar.value = doneCount;
      if (doneCount < targets.length && !bcardAbortController.signal.aborted) {
        await new Promise((r) => setTimeout(r, 900));
      }
    }

    wrap.hidden = true;
    btnBatch.disabled = false;
    const cancelled = bcardAbortController.signal.aborted;
    bcardAbortController = null;
    renderBcardSubtab();

    if (cancelled) {
      showToast(`已停止批次彙整（已完成 ${doneCount - failCount} 位）`);
    } else if (failCount > 0) {
      showToast(`批次完成：成功 ${doneCount - failCount} 位，失敗 ${failCount} 位`, 3500);
    } else {
      showToast(`已為全部 ${doneCount} 位學生建立輔導 B 卡！`);
    }
  }

  function getFriendlyGivenName(fullName) {
    const s = (fullName || '').trim();
    if (!s) return '';
    // 常見 3～4 字中文姓名取後兩字親切稱呼（例如：陳博元 -> 博元），2 字則保留全名
    if (/^[\u4e00-\u9fff]{3,4}$/.test(s)) {
      return s.slice(-2);
    }
    return s;
  }

  function renderReportSubtab() {
    const validChars = ['120', '160', '200', '250'];
    const curChars = String(state.ai.maxChars || 160);
    document.getElementById('aiMaxChars').value = validChars.includes(curChars) ? curChars : '160';

    const validTones = ['sandwich', 'graduation', 'concise'];
    const curTone = state.ai.tone || 'sandwich';
    document.getElementById('aiTone').value = validTones.includes(curTone) ? curTone : 'sandwich';
    document.getElementById('aiMaxChars').disabled = false;
    document.getElementById('aiAnonymize').checked = state.ai.anonymize !== false;

    const listEl = document.getElementById('commentsList');
    const sorted = [...state.students].sort((a, b) => a.seat - b.seat);

    listEl.innerHTML = sorted.map((st) => {
      const stLogs = state.logs
        .filter((l) => l.seat === st.seat)
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      const pos = stLogs.filter((l) => l.type === 'positive').length;
      const neg = stLogs.filter((l) => l.type === 'negative').length;
      const nameDisplay = state.ui.privacyMode ? '' : st.name;

      const refHtml = stLogs.length > 0
        ? `
          <details class="bcard-daily-details">
            <summary>參考平時紀錄（👍 ${pos} ／ ⚠️ ${neg}，AI 優化時也會自動參考）</summary>
            <ul class="bcard-daily-list">
              ${stLogs.map((l) => `<li><strong>${escapeHtml(formatDisplayDateTime(l.timestamp).slice(0, 10))}</strong>：${escapeHtml(formatDailyLogSummary(l))}</li>`).join('')}
            </ul>
          </details>
        `
        : '';

      return `
        <article class="comment-card" data-student-card="${st.seat}">
          <div class="comment-card-header">
            <div class="comment-student-meta">
              <span class="seat-badge">${st.seat}號</span>
              ${nameDisplay ? `<strong>${escapeHtml(nameDisplay)}</strong>` : ''}
              <span class="comment-stats">平時紀錄 👍 ${pos} ／ ⚠️ ${neg}</span>
            </div>
          </div>
          ${refHtml}
          <label class="report-field-label" for="draft-${st.seat}">老師初始評語／觀察重點</label>
          <textarea
            id="draft-${st.seat}"
            class="draft-textarea"
            rows="2"
            data-draft-seat="${st.seat}"
            placeholder="輸入或用語音說出幾個關鍵字／初稿，例如：個性沉穩、字跡工整、樂於助人，上課偶爾分心..."
          >${escapeHtml(st.draftComment || '')}</textarea>
          ${SpeechRecognitionCtor ? `<button type="button" class="btn btn-secondary btn-voice btn-voice-sm" data-voice-draft="${st.seat}">🎤 語音輸入初始評語</button>` : ''}
          <label class="report-field-label" for="final-${st.seat}">✨ AI 優化評語（三明治法＋名言佳句，可自行微調）</label>
          <textarea
            id="final-${st.seat}"
            class="comment-textarea"
            rows="4"
            data-comment-seat="${st.seat}"
            placeholder="點擊下方「✨ AI 優化評語」同時產生長評語與四字箴言..."
          >${escapeHtml(st.comment || '')}</textarea>
          <label class="report-field-label" for="fourchar-${st.seat}">🏷️ 四字箴言評語（4組逗號分隔＋句號，正面為主、負面最多1組）</label>
          <div class="fourchar-row">
            <input
              type="text"
              id="fourchar-${st.seat}"
              data-fourchar-seat="${st.seat}"
              value="${escapeHtml(st.fourCharComment || '')}"
              placeholder="例如：溫和有禮，樂於助人，字跡工整，宜更專注。"
            >
            <button type="button" class="btn btn-secondary btn-xs" data-copy-fourchar="${st.seat}">複製四字</button>
            <button type="button" class="btn btn-ghost btn-xs" data-gen-fourchar="${st.seat}">🏷️ 重產</button>
          </div>
          <div class="comment-card-footer">
            <span class="char-counter" data-char-count="${st.seat}">${(st.comment || '').length} 字</span>
            <div class="action-wrap">
              <button type="button" class="btn btn-ghost btn-xs" data-copy-prompt="${st.seat}">複製提示詞</button>
              <button type="button" class="btn btn-secondary btn-xs" data-copy-comment="${st.seat}">複製評語</button>
              <button type="button" class="btn btn-primary btn-xs" data-gen-comment="${st.seat}">✨ AI 優化評語</button>
            </div>
          </div>
        </article>
      `;
    }).join('');
  }

  function normalizeFourCharOutput(text) {
    if (!text) return '';
    const cleaned = String(text)
      .replace(/["'「」『』\s]/g, '')
      .replace(/[,、]/g, '，')
      .replace(/[。！!；;]+$/g, '')
      .replace(/^，+|，+$/g, '');
    return cleaned ? `${cleaned}。` : '';
  }

  function collectStudentCommentContext(seat) {
    const st = getStudent(seat);
    const stLogs = state.logs
      .filter((l) => l.seat === seat)
      .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

    const anonymize = state.ai.anonymize !== false;
    const givenName = getFriendlyGivenName(st?.name || '');
    const placeholderName = anonymize || !givenName ? '〇〇' : givenName;

    const sanitizeText = (text) => {
      if (!text) return '';
      let out = text;
      if (anonymize && st?.name && st.name.trim()) {
        out = out.split(st.name.trim()).join('〇〇');
        if (givenName && givenName !== st.name.trim()) {
          out = out.split(givenName).join('〇〇');
        }
      }
      return out;
    };

    const posTagCounts = {};
    const negTagCounts = {};
    const details = [];

    for (const log of stLogs) {
      const targetMap = log.type === 'positive' ? posTagCounts : negTagCounts;
      for (const tag of (log.tags || [])) {
        targetMap[tag] = (targetMap[tag] || 0) + 1;
      }
      if (log.note || log.actionTaken) {
        const dateStr = formatDisplayDateTime(log.timestamp).slice(0, 10);
        const label = log.type === 'positive' ? '正向' : '待改進';
        const content = sanitizeText(formatDailyLogSummary(log));
        details.push(`- [${dateStr} ${label}] ${content}`);
      }
    }

    const formatCountMap = (m) => {
      const entries = Object.entries(m).sort((a, b) => b[1] - a[1]);
      return entries.length ? entries.map(([k, v]) => `${k}(${v}次)`).join('、') : '無特別紀錄';
    };

    const usedFourChar = state.students
      .filter((s) => s.seat !== seat && s.fourCharComment)
      .map((s) => s.fourCharComment.trim())
      .slice(0, 12);

    const usedQuotes = state.students
      .filter((s) => s.seat !== seat && s.comment)
      .map((s) => {
        const m = s.comment.match(/「([^」]{4,28})」/);
        return m ? m[1] : '';
      })
      .filter(Boolean)
      .slice(0, 15);

    return {
      st,
      anonymize,
      givenName,
      placeholderName,
      sanitizeText,
      posSummary: formatCountMap(posTagCounts),
      negSummary: formatCountMap(negTagCounts),
      details,
      usedFourChar,
      usedQuotes
    };
  }

  function buildFourCharOnlyPrompt(seat) {
    const ctx = collectStudentCommentContext(seat);
    const { st, sanitizeText, posSummary, negSummary, details, usedFourChar } = ctx;

    const systemPrompt =
      '你是一位溫暖細心的台灣國小班級導師，擅長撰寫精煉貼切的「四字箴言」期末評語（繁體中文）。' +
      '請嚴格遵守輸出格式：只輸出 4 組四字短語，每組之間用全形逗號「，」隔開，結尾加上全形句號「。」。' +
      '不要加上學生姓名、座號、「評語：」、引號、換行或任何額外說明。';

    const userPrompt = [
      '請根據老師輸入的初始評語、現有評語與平時紀錄，為該生撰寫「四字箴言」評語：',
      `- 老師輸入的初始評語／觀察重點：${st?.draftComment?.trim() ? sanitizeText(st.draftComment.trim()) : '（未填初稿）'}`,
      st?.comment?.trim() ? `- 現有期末評語參考：${sanitizeText(st.comment.trim())}` : '',
      `- 平時正向標籤統計：${posSummary}`,
      `- 平時待改進標籤統計：${negSummary}`,
      details.length > 0 ? `- 平時日常紀錄參考：\n${details.slice(-10).join('\n')}` : '',
      usedFourChar.length > 0 ? `- 同班已使用過的組合（請盡量變化用詞避免雷同）：${usedFourChar.join('／')}` : '',
      '',
      '嚴格規則：',
      '1. 必須剛好 4 組，每一組必須「剛好 4 個中文字」（例如：溫和有禮，樂於助人，字跡工整，宜更專注。）。',
      '2. 盡量以「正面、肯定」的四字箴言為主（3～4 組正面）。',
      '3. 若有需要提醒的負面／待改進面向，最多只能放 1 組，且用詞溫和委婉（例如：尚須專注、有待細心、宜多傾聽、需更主動）；若無明顯待改進之處，4 組全數用正面評語。',
      '4. 每組之間只用全形逗號「，」隔開，最後加上全形句號「。」。',
      '5. 不要出現學生姓名、〇〇、座號或任何說明文字。'
    ].filter(Boolean).join('\n');

    return { systemPrompt, userPrompt };
  }

  function buildStudentPrompt(seat) {
    const ctx = collectStudentCommentContext(seat);
    const {
      st, anonymize, givenName, placeholderName, sanitizeText,
      posSummary, negSummary, details, usedFourChar, usedQuotes
    } = ctx;

    const toneInstructions = {
      sandwich:
        '採用「三明治法＋白話名言佳句」（一般學期版）：1. 開頭親切肯定個性優點、日常亮點或才藝；2. 中段以「若能在……」「希望你能……」等委婉溫和語氣提出具體成長建議；3. 自然融入一句現代白話、國小生一看就懂的鼓勵名言或生活佳句（絕不使用艱澀文言文或古文）；4. 結尾給予溫暖具體的期許與加油。',
      graduation:
        '採用「三明治法＋白話名言佳句」（畢業／升國中祝福版）：1. 開頭親切肯定個性優點、才藝與同儕互動；2. 中段溫和提出可更成熟的建議；3. 自然融入一句現代白話、淺顯易懂的鼓勵名言佳句（不要用古人云或艱澀文言文）；4. 結尾溫暖祝福升上國中後持續精進、穩健前行、前程似錦。',
      concise:
        '採用「精簡溫和三明治法＋簡短白話佳句」：語氣客氣中肯、家長與孩子都容易看懂，精簡扼要肯定優點、委婉建議改進方向，並融入一句簡短白話勵志佳句與祝福。'
    };

    const maxChars = Number(state.ai.maxChars) || 160;
    const toneGuide = toneInstructions[state.ai.tone] || toneInstructions.sandwich;

    const systemPrompt =
      '你是一位溫暖細心、文筆優雅的台灣國小高年級班級導師，擅長同時撰寫「三明治法長評語（含白話名言佳句）」與「四字箴言評語」（繁體中文）。' +
      '請只輸出一個純 JSON 物件，格式嚴格為 {"comment":"...","fourChar":"..."}，不要加上 markdown 程式碼區塊標記或任何額外說明。';

    const userPrompt = [
      `請根據老師輸入的初始評語與平時紀錄，同時為「${placeholderName}」產生兩份期末評語，以 JSON 格式回傳：`,
      `- 老師輸入的初始評語／觀察重點：${st?.draftComment?.trim() ? sanitizeText(st.draftComment.trim()) : '（老師未填初稿，請主要依據下方平時紀錄撰寫；若也無紀錄，請撰寫溫和正向的一般鼓勵評語）'}`,
      `- 平時正向標籤統計：${posSummary}`,
      `- 平時待改進標籤統計：${negSummary}`,
      details.length > 0 ? `- 平時日常紀錄參考：\n${details.slice(-12).join('\n')}` : '',
      usedQuotes.length > 0 ? `- 同班已使用過的名言佳句（請選用不同佳句避免重複）：${usedQuotes.join('；')}` : '',
      usedFourChar.length > 0 ? `- 同班已使用過的四字箴言（請變化用詞避免雷同）：${usedFourChar.join('／')}` : '',
      '',
      '【欄位 1："comment"（長版三明治優化評語）】',
      `- 字數要求：約 ${maxChars} 字（控制在 ${Math.max(80, maxChars - 25)} 至 ${maxChars + 25} 字之間）。`,
      `- 風格與結構：${toneGuide}`,
      `- 請以「${placeholderName}」作為親切開頭（例如：「${placeholderName}是個……」「${placeholderName}個性……」），並適度以「你」與學生對話。`,
      '- 務必自然融入一句「現代白話文、國小孩子一看就懂」的鼓勵名言佳句（用「」括起），嚴格避免文言文或艱澀古文。',
      '- 所有待改進項目請以委婉正向的「若能……」「期許你……」轉化，切勿直接指責。',
      '',
      '【欄位 2："fourChar"（四字箴言評語）】',
      '- 必須剛好 4 組，每組剛好 4 個中文字，用全形逗號「，」隔開，結尾加上全形句號「。」（例如：溫和有禮，樂於助人，字跡工整，宜更專注。）。',
      '- 以正面肯定為主（3～4 組正面），若有負面／待改進提醒最多只能 1 組且用詞溫和委婉；若無明顯待改進之處，4 組全數用正面評語。',
      '- 不要包含姓名、〇〇、座號或額外符號。'
    ].filter(Boolean).join('\n');

    return { systemPrompt, userPrompt, anonymize, givenName };
  }

  function restoreStudentName(text, { anonymize, givenName }) {
    if (!text) return '';
    if (!anonymize) return text;
    if (givenName) {
      return text.split('〇〇').join(givenName).split('○○').join(givenName);
    }
    return text.replace(/^[〇○]{2}(是個|是一個|為人)?/u, '').replace(/[〇○]{2}/gu, '你');
  }

  function parseDualCommentReply(rawText, promptCtx) {
    const cleaned = String(rawText || '').trim();
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed && (parsed.comment || parsed.fourChar)) {
          return {
            comment: restoreStudentName(String(parsed.comment || '').trim(), promptCtx),
            fourChar: normalizeFourCharOutput(parsed.fourChar || '')
          };
        }
      } catch {}
    }
    // 若模型未照 JSON 格式回傳，保底將原文作為長評語
    return {
      comment: restoreStudentName(cleaned, promptCtx),
      fourChar: ''
    };
  }

  const FALLBACK_MODEL_CHAIN = [
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
    'gemini-3.8-flash',
    'gemini-4-hydrogen'
  ];

  let lastUsedModel = '';

  function translateGeminiError(rawMsg, status) {
    const msg = String(rawMsg || '');
    const lower = msg.toLowerCase();

    if (lower.includes('prepayment') || lower.includes('prepay') || lower.includes('credits are depleted')) {
      return '預付餘額為 0（尚未儲值 Prepay）。請至 Google AI Studio → Projects 儲值最低 $5 美金啟用付費層；啟用後會優先扣除每月贈送的 $10 額度。';
    }
    if (status === 401 || lower.includes('api key not valid') || lower.includes('invalid api key')) {
      return 'API Key 無效或格式不完整，請回到 Google AI Studio 重新複製整串金鑰。';
    }
    if (lower.includes('high demand') || lower.includes('overloaded') || lower.includes('unavailable') || status === 503) {
      return '該模型目前使用人數過多（Google 伺服器暫時塞車），請稍候幾秒再試，或改選「自動選擇最穩模型」。';
    }
    if (status === 429 || lower.includes('quota') || lower.includes('rate limit') || lower.includes('resource_exhausted')) {
      return '已達目前方案的每分鐘或每日呼叫次數上限，請稍候 1 分鐘後再試。';
    }
    if (status === 403 || lower.includes('not available on the free tier') || lower.includes('permission')) {
      return '目前金鑰的方案無權限使用此模型（可能僅限付費層），請改選「自動選擇最穩模型」或 Flash 系列。';
    }
    if (status === 404 || lower.includes('not found')) {
      return '找不到此模型或已停用，請在設定頁改選其他模型。';
    }
    if (lower.includes('failed to fetch') || lower.includes('networkerror')) {
      return '無法連線到 Google 伺服器，請檢查手機網路連線狀態。';
    }
    return msg || `連線失敗（HTTP ${status || '未知錯誤'}）`;
  }

  async function requestSingleModel(model, apiKey, systemPrompt, userPrompt, signal) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    let res;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemPrompt }]
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: userPrompt }]
            }
          ]
        }),
        signal
      });
    } catch (netErr) {
      if (netErr.name === 'AbortError') throw netErr;
      const err = new Error(translateGeminiError(netErr.message, 0));
      err.status = 0;
      err.fatal = true;
      throw err;
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const rawMsg = data?.error?.message || `HTTP ${res.status}`;
      const lower = rawMsg.toLowerCase();
      const err = new Error(translateGeminiError(rawMsg, res.status));
      err.status = res.status;
      // 金鑰無效或預付餘額為 0 時不需浪費時間切換模型重試
      if (
        res.status === 401 ||
        lower.includes('api key not valid') ||
        lower.includes('invalid api key') ||
        lower.includes('prepayment') ||
        lower.includes('prepay') ||
        lower.includes('credits are depleted')
      ) {
        err.fatal = true;
      }
      throw err;
    }

    const text = (data.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text || '')
      .join('')
      .trim();

    if (!text) {
      const err = new Error('AI 未回傳文字內容，請稍後再試');
      err.status = 500;
      throw err;
    }
    return text;
  }

  async function callGeminiApi(systemPrompt, userPrompt, signal) {
    const apiKey = (state.ai.apiKey || '').trim();
    if (!apiKey) {
      throw new Error('請先到「設定」頁面填入 Gemini API Key');
    }

    const selected = (state.ai.model || 'auto').trim();
    // 建立呼叫順序：優先嘗試使用者選的模型，塞車或無權限時自動切換到免費層最穩的備援模型
    const chain = selected === 'auto'
      ? [...FALLBACK_MODEL_CHAIN]
      : [selected, ...FALLBACK_MODEL_CHAIN.filter((m) => m !== selected)];

    let lastErr = null;
    for (const model of chain) {
      if (signal?.aborted) {
        const abortErr = new Error('已取消');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      try {
        const text = await requestSingleModel(model, apiKey, systemPrompt, userPrompt, signal);
        lastUsedModel = model;
        return text;
      } catch (err) {
        if (err.name === 'AbortError' || err.fatal) throw err;
        lastErr = err;
        // 503 塞車 / 429 速率限制 / 403 付費限定 / 404 模型不可用 → 短暫等待後自動切換下一個備援模型
        await new Promise((r) => setTimeout(r, 450));
      }
    }

    throw lastErr || new Error('所有備援模型目前皆暫時無法連線，請稍後再試');
  }

  async function generateSingleComment(seat, btnEl) {
    const st = getStudent(seat);
    if (!st) return;

    const origText = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = '優化中...';
    }

    try {
      const promptCtx = buildStudentPrompt(seat);
      const rawReply = await callGeminiApi(promptCtx.systemPrompt, promptCtx.userPrompt);
      const { comment, fourChar } = parseDualCommentReply(rawReply, promptCtx);
      if (comment) st.comment = comment;
      if (fourChar) st.fourCharComment = fourChar;
      saveState();

      const ta = document.querySelector(`textarea[data-comment-seat="${seat}"]`);
      const fcInput = document.querySelector(`input[data-fourchar-seat="${seat}"]`);
      const counter = document.querySelector(`[data-char-count="${seat}"]`);
      if (ta) ta.value = st.comment || '';
      if (fcInput) fcInput.value = st.fourCharComment || '';
      if (counter) counter.textContent = `${(st.comment || '').length} 字`;
      showToast(`${seat}號 兩種評語皆已優化完成`);
    } catch (err) {
      showToast(`優化失敗：${err.message}`, 3600);
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origText;
      }
    }
  }

  async function generateSingleFourChar(seat, btnEl) {
    const st = getStudent(seat);
    if (!st) return;

    const origText = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = '產生中...';
    }

    try {
      const { systemPrompt, userPrompt } = buildFourCharOnlyPrompt(seat);
      const rawReply = await callGeminiApi(systemPrompt, userPrompt);
      st.fourCharComment = normalizeFourCharOutput(rawReply);
      saveState();

      const fcInput = document.querySelector(`input[data-fourchar-seat="${seat}"]`);
      if (fcInput) fcInput.value = st.fourCharComment;
      showToast(`${seat}號 四字箴言已更新`);
    } catch (err) {
      showToast(`產生四字評語失敗：${err.message}`, 3600);
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origText;
      }
    }
  }

  async function runBatchGenerate() {
    if (!state.ai.apiKey?.trim()) {
      showToast('請先到「設定」填入 Gemini API Key', 3000);
      switchTab('settings');
      return;
    }

    const targets = [...state.students]
      .sort((a, b) => a.seat - b.seat)
      .filter((s) => !(s.comment || '').trim() || !(s.fourCharComment || '').trim());

    if (targets.length === 0) {
      showToast('所有座號都已完成兩種評語囉！如需重寫請點單筆「✨ AI 優化評語」');
      return;
    }

    batchAbortController = new AbortController();
    const wrap = document.getElementById('batchProgressWrap');
    const bar = document.getElementById('batchProgressBar');
    const textEl = document.getElementById('batchProgressText');
    const btnBatch = document.getElementById('btnBatchGenerate');
    const btnBatchFc = document.getElementById('btnBatchFourChar');

    wrap.hidden = false;
    btnBatch.disabled = true;
    btnBatchFc.disabled = true;
    bar.max = targets.length;
    bar.value = 0;

    let doneCount = 0;
    let failCount = 0;

    for (const st of targets) {
      if (batchAbortController.signal.aborted) break;
      textEl.textContent = `正在優化 ${st.seat}號 評語（${doneCount + 1} / ${targets.length}）...`;
      try {
        const promptCtx = buildStudentPrompt(st.seat);
        const rawReply = await callGeminiApi(promptCtx.systemPrompt, promptCtx.userPrompt, batchAbortController.signal);
        const { comment, fourChar } = parseDualCommentReply(rawReply, promptCtx);
        if (comment && !(st.comment || '').trim()) st.comment = comment;
        else if (comment && !(st.fourCharComment || '').trim() && !(st.comment || '').trim()) st.comment = comment;
        if (fourChar) st.fourCharComment = fourChar;
        saveState();

        const ta = document.querySelector(`textarea[data-comment-seat="${st.seat}"]`);
        const fcInput = document.querySelector(`input[data-fourchar-seat="${st.seat}"]`);
        const counter = document.querySelector(`[data-char-count="${st.seat}"]`);
        if (ta) ta.value = st.comment || '';
        if (fcInput) fcInput.value = st.fourCharComment || '';
        if (counter) counter.textContent = `${(st.comment || '').length} 字`;
      } catch (err) {
        if (err.name === 'AbortError') break;
        failCount++;
        console.error(`座號 ${st.seat} 生成失敗:`, err);
      }
      doneCount++;
      bar.value = doneCount;
      if (doneCount < targets.length && !batchAbortController.signal.aborted) {
        await new Promise((r) => setTimeout(r, 900));
      }
    }

    wrap.hidden = true;
    btnBatch.disabled = false;
    btnBatchFc.disabled = false;
    const cancelled = batchAbortController.signal.aborted;
    batchAbortController = null;

    if (cancelled) {
      showToast(`已停止批次優化（已完成 ${doneCount - failCount} 筆）`);
    } else if (failCount > 0) {
      showToast(`批次完成：成功 ${doneCount - failCount} 筆，失敗 ${failCount} 筆`, 3500);
    } else {
      showToast(`已完成全部 ${doneCount} 位學生的 AI 優化評語！`);
    }
  }

  async function runBatchFourChar() {
    if (!state.ai.apiKey?.trim()) {
      showToast('請先到「設定」填入 Gemini API Key', 3000);
      switchTab('settings');
      return;
    }

    const targets = [...state.students]
      .sort((a, b) => a.seat - b.seat)
      .filter((s) => !(s.fourCharComment || '').trim());

    if (targets.length === 0) {
      showToast('所有座號都已有四字箴言評語囉！如需重產請點單筆「🏷️ 重產」');
      return;
    }

    batchAbortController = new AbortController();
    const wrap = document.getElementById('batchProgressWrap');
    const bar = document.getElementById('batchProgressBar');
    const textEl = document.getElementById('batchProgressText');
    const btnBatch = document.getElementById('btnBatchGenerate');
    const btnBatchFc = document.getElementById('btnBatchFourChar');

    wrap.hidden = false;
    btnBatch.disabled = true;
    btnBatchFc.disabled = true;
    bar.max = targets.length;
    bar.value = 0;

    let doneCount = 0;
    let failCount = 0;

    for (const st of targets) {
      if (batchAbortController.signal.aborted) break;
      textEl.textContent = `正在產生 ${st.seat}號 四字箴言（${doneCount + 1} / ${targets.length}）...`;
      try {
        const { systemPrompt, userPrompt } = buildFourCharOnlyPrompt(st.seat);
        const rawReply = await callGeminiApi(systemPrompt, userPrompt, batchAbortController.signal);
        st.fourCharComment = normalizeFourCharOutput(rawReply);
        saveState();

        const fcInput = document.querySelector(`input[data-fourchar-seat="${st.seat}"]`);
        if (fcInput) fcInput.value = st.fourCharComment;
      } catch (err) {
        if (err.name === 'AbortError') break;
        failCount++;
        console.error(`座號 ${st.seat} 四字箴言失敗:`, err);
      }
      doneCount++;
      bar.value = doneCount;
      if (doneCount < targets.length && !batchAbortController.signal.aborted) {
        await new Promise((r) => setTimeout(r, 900));
      }
    }

    wrap.hidden = true;
    btnBatch.disabled = false;
    btnBatchFc.disabled = false;
    const cancelled = batchAbortController.signal.aborted;
    batchAbortController = null;

    if (cancelled) {
      showToast(`已停止批次產生（已完成 ${doneCount - failCount} 筆）`);
    } else if (failCount > 0) {
      showToast(`四字評語批次完成：成功 ${doneCount - failCount} 筆，失敗 ${failCount} 筆`, 3500);
    } else {
      showToast(`已完成全部 ${doneCount} 位學生的四字箴言評語！`);
    }
  }

  // =========================================================
  // Tab 4: Settings
  // =========================================================
  function renderSettingsTab() {
    document.getElementById('settingClassName').value = state.className || '';
    document.getElementById('settingAcademicYear').value = state.academicYear || '';
    document.getElementById('settingTerm').value = state.term || '1';
    document.getElementById('settingGradeLevel').value = state.gradeLevel || '';
    document.getElementById('settingClassCode').value = state.classCode || '';
    document.getElementById('settingApiKey').value = state.ai.apiKey || '';
    document.getElementById('settingModel').value = state.ai.model || 'auto';
    renderTagEditors();
  }

  function renderTagEditors() {
    const posEl = document.getElementById('positiveTagsEditor');
    const negEl = document.getElementById('negativeTagsEditor');

    posEl.innerHTML = state.tags.positive.map((tag) => `
      <span class="tag-edit-chip positive">
        ${escapeHtml(tag)}
        <button type="button" data-remove-tag="positive" data-tag-name="${escapeHtml(tag)}" aria-label="刪除 ${escapeHtml(tag)}">×</button>
      </span>
    `).join('');

    negEl.innerHTML = state.tags.negative.map((tag) => `
      <span class="tag-edit-chip negative">
        ${escapeHtml(tag)}
        <button type="button" data-remove-tag="negative" data-tag-name="${escapeHtml(tag)}" aria-label="刪除 ${escapeHtml(tag)}">×</button>
      </span>
    `).join('');
  }

  // =========================================================
  // CSV & JSON Export / Import
  // =========================================================
  function csvCell(val) {
    const s = String(val ?? '');
    if (/[",\r\n]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function fileTimeStamp() {
    const d = new Date();
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
  }

  function buildBcardTainanMatrix() {
    const header = [
      '學年', '學期', '學號', '班級代碼', '座號', '年級',
      '日期', '晤談對象', '輔導內容要點', '他校記錄者', '記錄者學校'
    ];
    const onlyUnexported = state.ai.bcardOnlyUnexported !== false;
    const exportedRecords = [...state.bcards]
      .filter((b) => {
        const hasText = (b.content || '').trim().length > 0;
        if (!hasText) return false;
        if (onlyUnexported && b.exported) return false;
        return true;
      })
      .sort((a, b) => a.seat - b.seat || (a.date || '').localeCompare(b.date || ''));

    const rows = exportedRecords.map((b) => {
      const st = getStudent(b.seat);
      return [
        state.academicYear ? Number(state.academicYear) || state.academicYear : '',
        state.term ? Number(state.term) || state.term : '',
        String(st?.studentId || ''),
        String(state.classCode || ''),
        pad2(b.seat),
        state.gradeLevel ? Number(state.gradeLevel) || state.gradeLevel : '',
        formatYyyymmdd(b.date || todayDateInputValue()),
        (b.target || state.ai.bcardDefaultTarget || '學生').trim(),
        b.content.trim(),
        '',
        ''
      ];
    });
    return { header, rows, exportedRecords };
  }

  let pendingExportAction = null;

  function openExportPreview({ title, filename, header, rows, confirmLabel = '📥 確認下載', wideCols = [], onConfirm }) {
    const dialog = document.getElementById('exportPreviewDialog');
    document.getElementById('exportPreviewTitle').textContent = title;
    document.getElementById('exportPreviewMeta').textContent = `檔名：${filename}　｜　共 ${rows.length} 筆資料（確認無誤後再點下方下載）`;
    document.getElementById('btnConfirmExport').textContent = confirmLabel;

    const thead = `<thead><tr>${header.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>`;
    const tbody = `<tbody>${rows.map((r) => `<tr>${r.map((cell, ci) => `<td class="${wideCols.includes(ci) ? 'preview-col-wide' : ''}">${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody>`;
    document.getElementById('exportPreviewTable').innerHTML = thead + tbody;

    pendingExportAction = onConfirm;
    dialog.showModal();
  }

  function downloadBcardTainanExcel(header, rows, exportedRecords, filename) {
    if (typeof window.XLSX === 'undefined') {
      showToast('離線模式無法載入 Excel 元件，已改用同格式 CSV 匯出', 3000);
      downloadBcardTainanCsv(header, rows, exportedRecords, filename.replace(/\.xlsx$/, '.csv'));
      return;
    }
    const ws = window.XLSX.utils.aoa_to_sheet([header, ...rows]);
    for (let r = 1; r <= rows.length; r++) {
      for (const c of [2, 3, 4, 6]) {
        const addr = window.XLSX.utils.encode_cell({ r, c });
        if (ws[addr]) ws[addr].t = 's';
      }
    }
    ws['!cols'] = [
      { wch: 6 }, { wch: 6 }, { wch: 12 }, { wch: 10 }, { wch: 6 },
      { wch: 6 }, { wch: 12 }, { wch: 12 }, { wch: 68 }, { wch: 12 }, { wch: 14 }
    ];
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, '輔導紀錄');
    window.XLSX.writeFile(wb, filename);

    for (const b of exportedRecords) b.exported = true;
    saveState();
    renderBcardSubtab();
    showToast(`已匯出 ${rows.length} 筆台南市輔導 Excel (.xlsx)`);
  }

  function downloadBcardTainanCsv(header, rows, exportedRecords, filename) {
    const csv = '\uFEFF' + [
      header.map(csvCell).join(','),
      ...rows.map((r) => r.map(csvCell).join(','))
    ].join('\r\n');
    downloadFile(filename, csv, 'text/csv;charset=utf-8');

    for (const b of exportedRecords) b.exported = true;
    saveState();
    renderBcardSubtab();
    showToast(`已匯出 ${rows.length} 筆台南市輔導 CSV`);
  }

  function exportBcardTainanExcel() {
    const { header, rows, exportedRecords } = buildBcardTainanMatrix();
    if (rows.length === 0) {
      showToast('沒有符合條件的輔導 B 卡可匯出（若要重匯，請取消勾選「僅匯出尚未匯出」）', 3200);
      return;
    }
    const filename = `${state.className}_台南市輔導紀錄_${fileTimeStamp()}.xlsx`;
    openExportPreview({
      title: '👀 預覽：台南市輔導紀錄 Excel',
      filename,
      header,
      rows,
      wideCols: [8],
      confirmLabel: '📥 確認下載 Excel (.xlsx)',
      onConfirm: () => downloadBcardTainanExcel(header, rows, exportedRecords, filename)
    });
  }

  function exportBcardTainanCsv() {
    const { header, rows, exportedRecords } = buildBcardTainanMatrix();
    if (rows.length === 0) {
      showToast('沒有符合條件的輔導 B 卡可匯出（若要重匯，請取消勾選「僅匯出尚未匯出」）', 3200);
      return;
    }
    const filename = `${state.className}_台南市輔導紀錄_${fileTimeStamp()}.csv`;
    openExportPreview({
      title: '👀 預覽：台南市輔導紀錄 CSV',
      filename,
      header,
      rows,
      wideCols: [8],
      confirmLabel: '📥 確認下載 CSV',
      onConfirm: () => downloadBcardTainanCsv(header, rows, exportedRecords, filename)
    });
  }

  function exportLogsCsv() {
    const logs = getFilteredLogs();
    if (logs.length === 0) {
      showToast('目前沒有可匯出的日常紀錄');
      return;
    }
    const header = ['日期時間', '座號', '姓名', '類型', '晤談對象', '行為標籤', '事件原貌', '老師輔導方式'];
    const rows = logs.map((l) => {
      const st = getStudent(l.seat);
      return [
        formatDisplayDateTime(l.timestamp),
        pad2(l.seat),
        st?.name || '',
        l.type === 'positive' ? '正向表現' : '待改進/輔導',
        l.interviewTarget || '學生',
        (l.tags || []).join('、'),
        l.note || '',
        l.actionTaken || ''
      ].map(csvCell).join(',');
    });
    const csv = '\uFEFF' + [header.map(csvCell).join(','), ...rows].join('\r\n');
    const dateStamp = toLocalDateTimeInputValue().slice(0, 10);
    downloadFile(`${state.className}_日常紀錄明細_${dateStamp}.csv`, csv, 'text/csv;charset=utf-8');
    showToast('已匯出日常紀錄明細 CSV');
  }

  function buildCommentsExportMatrix() {
    const sorted = [...state.students].sort((a, b) => a.seat - b.seat);
    const header = ['座號', '姓名', '老師初始評語', '期末評語', '四字箴言評語', '評語字數'];
    const rows = sorted.map((st) => [
      pad2(st.seat),
      st.name || '',
      st.draftComment || '',
      st.comment || '',
      st.fourCharComment || '',
      (st.comment || '').length
    ]);
    return { header, rows };
  }

  function downloadCommentsExcel(header, rows, filename) {
    if (typeof window.XLSX === 'undefined') {
      showToast('離線模式無法載入 Excel 元件，已改用 CSV 匯出', 3000);
      downloadCommentsCsv(header, rows, filename.replace(/\.xlsx$/, '.csv'));
      return;
    }
    const ws = window.XLSX.utils.aoa_to_sheet([header, ...rows]);
    for (let r = 1; r <= rows.length; r++) {
      const addr = window.XLSX.utils.encode_cell({ r, c: 0 });
      if (ws[addr]) ws[addr].t = 's';
    }
    ws['!cols'] = [
      { wch: 6 }, { wch: 10 }, { wch: 28 }, { wch: 68 }, { wch: 26 }, { wch: 8 }
    ];
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, '期末評語');
    window.XLSX.writeFile(wb, filename);
    showToast('已匯出全班期末評語 Excel (.xlsx)');
  }

  function downloadCommentsCsv(header, rows, filename) {
    const csv = '\uFEFF' + [
      header.map(csvCell).join(','),
      ...rows.map((r) => r.map(csvCell).join(','))
    ].join('\r\n');
    downloadFile(filename, csv, 'text/csv;charset=utf-8');
    showToast('已匯出期末評語 CSV');
  }

  function exportCommentsExcel() {
    const { header, rows } = buildCommentsExportMatrix();
    const hasAny = rows.some((r) => String(r[3]).trim().length > 0 || String(r[4]).trim().length > 0);
    if (!hasAny) {
      showToast('目前尚未有任何已完成的期末評語或四字箴言可匯出');
      return;
    }
    const filename = `${state.className}_期末評語_${fileTimeStamp()}.xlsx`;
    openExportPreview({
      title: '👀 預覽：全班期末評語（含四字箴言）Excel',
      filename,
      header,
      rows,
      wideCols: [2, 3, 4],
      confirmLabel: '📥 確認下載 Excel (.xlsx)',
      onConfirm: () => downloadCommentsExcel(header, rows, filename)
    });
  }

  function exportCommentsCsv() {
    const { header, rows } = buildCommentsExportMatrix();
    const filename = `${state.className}_期末評語_${fileTimeStamp()}.csv`;
    openExportPreview({
      title: '👀 預覽：全班期末評語（含四字箴言）CSV',
      filename,
      header,
      rows,
      wideCols: [2, 3, 4],
      confirmLabel: '📥 確認下載 CSV',
      onConfirm: () => downloadCommentsCsv(header, rows, filename)
    });
  }

  function exportJsonBackup() {
    const dateStamp = toLocalDateTimeInputValue().slice(0, 10);
    const backup = {
      ...state,
      // 備份檔預設移除 API Key 以免分享或誤存雲端外洩
      ai: { ...state.ai, apiKey: '' }
    };
    downloadFile(
      `${state.className}_資料備份_${dateStamp}.json`,
      JSON.stringify(backup, null, 2),
      'application/json;charset=utf-8'
    );
    showToast('已匯出 JSON 備份（不含 API Key）');
  }

  function importJsonBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed.students) || !Array.isArray(parsed.logs)) {
          throw new Error('格式不符');
        }
        const currentKey = state.ai.apiKey;
        state = {
          ...createDefaultState(),
          ...parsed,
          ai: {
            ...createDefaultState().ai,
            ...(parsed.ai || {}),
            apiKey: parsed.ai?.apiKey || currentKey
          }
        };
        saveState();
        renderHeader();
        switchTab(activeTab);
        showToast('備份資料還原成功！');
      } catch {
        showToast('匯入失敗：檔案不是有效的備份 JSON', 3000);
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  // =========================================================
  // Event Binding
  // =========================================================
  function bindEvents() {
    // Bottom nav
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Confirm export from preview dialog
    document.getElementById('btnConfirmExport').addEventListener('click', () => {
      const action = pendingExportAction;
      pendingExportAction = null;
      document.getElementById('exportPreviewDialog').close('confirm');
      if (typeof action === 'function') action();
    });

    // Header toggles
    const openGuide = () => document.getElementById('guideDialog').showModal();
    document.getElementById('btnOpenGuide').addEventListener('click', openGuide);
    document.getElementById('btnOpenGuideFromSettings').addEventListener('click', openGuide);

    document.getElementById('btnPrivacyToggle').addEventListener('click', () => {
      state.ui.privacyMode = !state.ui.privacyMode;
      saveState();
      renderHeader();
      if (activeTab === 'quick') renderQuickTab();
      if (activeTab === 'logs') renderLogsTab();
      if (activeTab === 'comments') renderCommentsTab();
      showToast(state.ui.privacyMode ? '已開啟隱私模式（隱藏姓名）' : '已關閉隱私模式');
    });

    document.getElementById('btnMultiSelect').addEventListener('click', () => {
      multiSelectMode = !multiSelectMode;
      selectedSeats.clear();
      renderHeader();
      if (activeTab !== 'quick') switchTab('quick');
      else renderQuickTab();
    });

    // Multi-select bar
    document.getElementById('btnClearSelection').addEventListener('click', () => {
      selectedSeats.clear();
      renderQuickTab();
    });

    document.getElementById('btnOpenMultiLog').addEventListener('click', () => {
      if (selectedSeats.size > 0) {
        openLogDialog([...selectedSeats]);
      }
    });

    // Seat grid delegation
    document.getElementById('seatGrid').addEventListener('click', (e) => {
      const card = e.target.closest('.seat-card');
      if (!card) return;
      handleSeatClick(Number(card.dataset.seat));
    });

    // Quick log dialog events
    document.querySelectorAll('input[name="logType"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        dialogSelectedTags.clear();
        renderDialogTagChips();
      });
    });

    document.getElementById('dialogTagChips').addEventListener('click', (e) => {
      const btn = e.target.closest('.tag-chip-btn');
      if (!btn) return;
      const tag = btn.dataset.tag;
      if (dialogSelectedTags.has(tag)) {
        dialogSelectedTags.delete(tag);
      } else {
        dialogSelectedTags.add(tag);
      }
      renderDialogTagChips();
    });

    document.getElementById('logForm').addEventListener('submit', handleSaveLogForm);
    document.getElementById('btnAiSuggestStrategy').addEventListener('click', aiSuggestCounselingStrategy);

    const logActionInput = document.getElementById('logActionInput');
    const logAlsoBcard = document.getElementById('logAlsoBcard');
    logAlsoBcard.addEventListener('change', () => {
      logAlsoBcard.dataset.userTouched = '1';
    });
    const maybeAutoCheckBcard = () => {
      if (!dialogEditingLogId && !logAlsoBcard.dataset.userTouched && logActionInput.value.trim()) {
        logAlsoBcard.checked = true;
      }
    };
    logActionInput.addEventListener('input', maybeAutoCheckBcard);

    document.getElementById('btnApplySuggestion').addEventListener('click', () => {
      if (!latestAiSuggestionText) return;
      logActionInput.value = logActionInput.value
        ? `${logActionInput.value}\n${latestAiSuggestionText}`
        : latestAiSuggestionText;
      maybeAutoCheckBcard();
      showToast('已帶入下方輔導處理欄，可再依實際做法微調');
    });

    // Logs tab filters & actions
    document.getElementById('logStudentFilter').addEventListener('change', renderLogsTab);
    document.getElementById('logTypeFilter').addEventListener('change', renderLogsTab);
    document.getElementById('logSearchInput').addEventListener('input', renderLogsTab);
    document.getElementById('btnExportLogsCsv').addEventListener('click', exportLogsCsv);

    document.getElementById('logsList').addEventListener('click', async (e) => {
      const toBcardBtn = e.target.closest('[data-log-to-bcard]');
      if (toBcardBtn) {
        const log = state.logs.find((l) => l.id === toBcardBtn.dataset.logToBcard);
        if (log) await createBcardFromSingleLog(log, toBcardBtn);
        return;
      }
      const copyBtn = e.target.closest('[data-copy-log]');
      if (copyBtn) {
        const log = state.logs.find((l) => l.id === copyBtn.dataset.copyLog);
        if (log) {
          await navigator.clipboard.writeText(formatDailyLogSummary(log));
          showToast('已複製日常紀錄');
        }
        return;
      }
      const editBtn = e.target.closest('[data-edit-log]');
      if (editBtn) {
        const log = state.logs.find((l) => l.id === editBtn.dataset.editLog);
        if (log) openLogDialog([log.seat], log);
        return;
      }
      const delBtn = e.target.closest('[data-delete-log]');
      if (delBtn) {
        if (!confirm('確定要刪除這筆日常紀錄嗎？')) return;
        state.logs = state.logs.filter((l) => l.id !== delBtn.dataset.deleteLog);
        saveState();
        renderLogsTab();
        showToast('已刪除紀錄');
      }
    });

    // Subtab switcher (B-Card vs Report Card)
    document.querySelectorAll('.subtab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchSubtab(btn.dataset.subtab));
    });

    // B-Card controls
    document.getElementById('bcardOnlyIncomplete').addEventListener('change', renderBcardSubtab);
    document.getElementById('bcardDefaultTarget').addEventListener('input', (e) => {
      state.ai.bcardDefaultTarget = e.target.value;
      saveState();
    });
    document.getElementById('bcardAnonymize').addEventListener('change', (e) => {
      state.ai.bcardAnonymize = e.target.checked;
      saveState();
    });
    document.getElementById('bcardOnlyUnexported').addEventListener('change', (e) => {
      state.ai.bcardOnlyUnexported = e.target.checked;
      saveState();
    });
    document.getElementById('btnBatchBcard').addEventListener('click', runBatchBcard);
    document.getElementById('btnCancelBcard').addEventListener('click', () => {
      if (bcardAbortController) bcardAbortController.abort();
    });
    document.getElementById('btnExportBcardExcel').addEventListener('click', exportBcardTainanExcel);
    document.getElementById('btnExportBcardCsv').addEventListener('click', exportBcardTainanCsv);

    const bcardList = document.getElementById('bcardList');
    bcardList.addEventListener('input', (e) => {
      if (e.target.matches('[data-bcard-entry-text]')) {
        const id = e.target.dataset.bcardEntryText;
        const b = state.bcards.find((item) => item.id === id);
        if (b) {
          b.content = e.target.value;
          b.exported = false;
          saveState();
          const counter = document.querySelector(`[data-bcard-entry-count="${CSS.escape(id)}"]`);
          if (counter) counter.textContent = `${b.content.length} 字`;
        }
      } else if (e.target.matches('[data-bcard-entry-target]')) {
        const b = state.bcards.find((item) => item.id === e.target.dataset.bcardEntryTarget);
        if (b) {
          b.target = e.target.value;
          saveState();
        }
      }
    });
    bcardList.addEventListener('change', (e) => {
      if (e.target.matches('[data-bcard-entry-date]')) {
        const b = state.bcards.find((item) => item.id === e.target.dataset.bcardEntryDate);
        if (b) {
          b.date = e.target.value;
          saveState();
        }
      }
    });
    bcardList.addEventListener('click', async (e) => {
      const toBcardBtn = e.target.closest('[data-log-to-bcard]');
      if (toBcardBtn) {
        const log = state.logs.find((l) => l.id === toBcardBtn.dataset.logToBcard);
        if (log) await createBcardFromSingleLog(log, toBcardBtn);
        return;
      }
      const addManualBtn = e.target.closest('[data-add-bcard-manual]');
      if (addManualBtn) {
        const seat = Number(addManualBtn.dataset.addBcardManual);
        state.bcards.unshift({
          id: generateId(),
          seat,
          date: todayDateInputValue(),
          target: state.ai.bcardDefaultTarget || '學生',
          content: '',
          exported: false,
          createdAt: new Date().toISOString()
        });
        saveState();
        renderBcardSubtab();
        showToast(`${seat}號 已新增一筆空白 B 卡`);
        return;
      }
      const genBtn = e.target.closest('[data-gen-bcard]');
      if (genBtn) {
        await generateSingleBcard(Number(genBtn.dataset.genBcard), genBtn);
        return;
      }
      const copyEntryBtn = e.target.closest('[data-copy-bcard-entry]');
      if (copyEntryBtn) {
        const b = state.bcards.find((item) => item.id === copyEntryBtn.dataset.copyBcardEntry);
        if (!b?.content?.trim()) {
          showToast('此筆輔導 B 卡尚未輸入內容');
          return;
        }
        await navigator.clipboard.writeText(b.content.trim());
        showToast(`${b.seat}號 輔導紀錄已複製`);
        return;
      }
      const delEntryBtn = e.target.closest('[data-delete-bcard-entry]');
      if (delEntryBtn) {
        if (!confirm('確定要刪除這筆輔導 B 卡紀錄嗎？')) return;
        state.bcards = state.bcards.filter((item) => item.id !== delEntryBtn.dataset.deleteBcardEntry);
        saveState();
        renderBcardSubtab();
        showToast('已刪除該筆輔導 B 卡');
        return;
      }
      const copyPromptBtn = e.target.closest('[data-copy-bcard-prompt]');
      if (copyPromptBtn) {
        const seat = Number(copyPromptBtn.dataset.copyBcardPrompt);
        const { systemPrompt, userPrompt } = buildBcardPrompt(seat);
        await navigator.clipboard.writeText(`${systemPrompt}\n\n${userPrompt}`);
        showToast(`${seat}號 彙整提示詞已複製`);
      }
    });

    // Comments tab controls
    document.getElementById('aiMaxChars').addEventListener('change', (e) => {
      state.ai.maxChars = Number(e.target.value) || 160;
      saveState();
    });
    document.getElementById('aiTone').addEventListener('change', (e) => {
      state.ai.tone = e.target.value;
      saveState();
    });
    document.getElementById('aiAnonymize').addEventListener('change', (e) => {
      state.ai.anonymize = e.target.checked;
      saveState();
    });

    document.getElementById('btnBatchGenerate').addEventListener('click', runBatchGenerate);
    document.getElementById('btnBatchFourChar').addEventListener('click', runBatchFourChar);
    document.getElementById('btnCancelBatch').addEventListener('click', () => {
      if (batchAbortController) batchAbortController.abort();
    });
    document.getElementById('btnExportCommentsExcel').addEventListener('click', exportCommentsExcel);
    document.getElementById('btnExportCommentsCsv').addEventListener('click', exportCommentsCsv);

    // Comments list delegation (inline draft/comment/fourChar edit & buttons)
    const commentsList = document.getElementById('commentsList');
    commentsList.addEventListener('input', (e) => {
      if (e.target.matches('[data-draft-seat]')) {
        const st = getStudent(Number(e.target.dataset.draftSeat));
        if (st) {
          st.draftComment = e.target.value;
          saveState();
        }
      } else if (e.target.matches('[data-comment-seat]')) {
        const seat = Number(e.target.dataset.commentSeat);
        const st = getStudent(seat);
        if (st) {
          st.comment = e.target.value;
          saveState();
          const counter = document.querySelector(`[data-char-count="${seat}"]`);
          if (counter) counter.textContent = `${st.comment.length} 字`;
        }
      } else if (e.target.matches('[data-fourchar-seat]')) {
        const st = getStudent(Number(e.target.dataset.fourcharSeat));
        if (st) {
          st.fourCharComment = e.target.value;
          saveState();
        }
      }
    });

    commentsList.addEventListener('click', async (e) => {
      const voiceBtn = e.target.closest('[data-voice-draft]');
      if (voiceBtn) {
        const seat = Number(voiceBtn.dataset.voiceDraft);
        const ta = document.getElementById(`draft-${seat}`);
        const st = getStudent(seat);
        if (ta && st) {
          startContinuousVoice({
            btn: voiceBtn,
            textarea: ta,
            idleLabel: '🎤 語音輸入初始評語',
            activeLabel: '⏹️ 持續聆聽中…（講完點此停止）',
            onUpdate: (val) => {
              st.draftComment = val;
              saveState();
            }
          });
        }
        return;
      }

      const genFourCharBtn = e.target.closest('[data-gen-fourchar]');
      if (genFourCharBtn) {
        await generateSingleFourChar(Number(genFourCharBtn.dataset.genFourchar), genFourCharBtn);
        return;
      }

      const copyFourCharBtn = e.target.closest('[data-copy-fourchar]');
      if (copyFourCharBtn) {
        const st = getStudent(Number(copyFourCharBtn.dataset.copyFourchar));
        if (!st?.fourCharComment?.trim()) {
          showToast('尚未輸入四字箴言評語');
          return;
        }
        await navigator.clipboard.writeText(st.fourCharComment.trim());
        showToast(`${st.seat}號 四字箴言已複製`);
        return;
      }

      const genBtn = e.target.closest('[data-gen-comment]');
      if (genBtn) {
        await generateSingleComment(Number(genBtn.dataset.genComment), genBtn);
        return;
      }

      const copyCommentBtn = e.target.closest('[data-copy-comment]');
      if (copyCommentBtn) {
        const st = getStudent(Number(copyCommentBtn.dataset.copyComment));
        if (!st?.comment?.trim()) {
          showToast('尚未輸入評語');
          return;
        }
        await navigator.clipboard.writeText(st.comment.trim());
        showToast(`${st.seat}號 評語已複製`);
        return;
      }

      const copyPromptBtn = e.target.closest('[data-copy-prompt]');
      if (copyPromptBtn) {
        const seat = Number(copyPromptBtn.dataset.copyPrompt);
        const { systemPrompt, userPrompt } = buildStudentPrompt(seat);
        await navigator.clipboard.writeText(`${systemPrompt}\n\n${userPrompt}`);
        showToast(`${seat}號 提示詞已複製，可直接貼到 AI`);
      }
    });

    // Settings events（班級資訊即時自動儲存並同步更新左上角標題）
    const saveClassInfoFields = ({ notify = false } = {}) => {
      state.className = document.getElementById('settingClassName').value.trim() || '我的班級';
      state.academicYear = document.getElementById('settingAcademicYear').value.trim();
      state.term = document.getElementById('settingTerm').value;
      state.gradeLevel = document.getElementById('settingGradeLevel').value.trim();
      state.classCode = document.getElementById('settingClassCode').value.trim();
      saveState();
      renderHeader();
      if (notify) showToast('已儲存班級與校務匯出資訊');
    };
    document.getElementById('btnSaveClassInfo').addEventListener('click', () => saveClassInfoFields({ notify: true }));
    ['settingClassName', 'settingAcademicYear', 'settingGradeLevel', 'settingClassCode'].forEach((id) => {
      document.getElementById(id).addEventListener('input', () => saveClassInfoFields());
    });
    document.getElementById('settingTerm').addEventListener('change', () => saveClassInfoFields());

    document.getElementById('btnSaveApiSettings').addEventListener('click', () => {
      state.ai.apiKey = document.getElementById('settingApiKey').value.trim();
      state.ai.model = document.getElementById('settingModel').value;
      saveState();
      showToast('已儲存 Gemini AI 設定');
    });

    document.getElementById('btnTestApi').addEventListener('click', async () => {
      state.ai.apiKey = document.getElementById('settingApiKey').value.trim();
      state.ai.model = document.getElementById('settingModel').value;
      saveState();

      const statusEl = document.getElementById('apiTestStatus');
      statusEl.className = 'status-msg';
      statusEl.textContent = '連線測試中...';

      try {
        const reply = await callGeminiApi('你是連線測試助理。', '請簡短回覆「連線成功」。');
        statusEl.className = 'status-msg ok';
        const usedLabel = lastUsedModel || state.ai.model;
        const fallbackNote = state.ai.model !== 'auto' && usedLabel !== state.ai.model
          ? `（原選 ${state.ai.model} 暫時塞車，已自動備援為 ${usedLabel}）`
          : `（使用模型：${usedLabel}）`;
        statusEl.textContent = `✅ 測試成功${fallbackNote}：${reply.slice(0, 40)}`;
      } catch (err) {
        statusEl.className = 'status-msg err';
        statusEl.textContent = `❌ 測試失敗：${err.message}`;
      }
    });

    // Roster dialog
    document.getElementById('btnOpenRosterDialog').addEventListener('click', () => {
      const sorted = [...state.students].sort((a, b) => a.seat - b.seat);
      document.getElementById('quickSeatCount').value = String(sorted.length || 30);
      document.getElementById('rosterTextarea').value = sorted
        .map((s) => [s.seat, s.name, s.studentId].filter(Boolean).join(' '))
        .join('\n');
      document.getElementById('rosterDialog').showModal();
    });

    document.getElementById('btnGenerateSeats').addEventListener('click', () => {
      const count = Math.min(60, Math.max(1, Number(document.getElementById('quickSeatCount').value) || 30));
      const existingMap = new Map(state.students.map((s) => [s.seat, s]));
      const lines = Array.from({ length: count }, (_, i) => {
        const seat = i + 1;
        const prev = existingMap.get(seat);
        return [seat, prev?.name, prev?.studentId].filter(Boolean).join(' ');
      });
      document.getElementById('rosterTextarea').value = lines.join('\n');
    });

    document.getElementById('rosterForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = document.getElementById('rosterTextarea').value;
      const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const oldMap = new Map(state.students.map((s) => [s.seat, s]));
      const nextMap = new Map();

      for (const line of lines) {
        const parts = line.split(/[\s,，\t]+/).filter(Boolean);
        if (parts.length === 0 || !/^\d+$/.test(parts[0])) continue;
        const seat = Number(parts[0]);
        const rest = parts.slice(1);
        let name = '';
        let studentId = '';

        if (rest.length === 1) {
          if (/^[A-Za-z0-9]{4,}$/.test(rest[0])) studentId = rest[0];
          else name = rest[0];
        } else if (rest.length >= 2) {
          if (/^[A-Za-z0-9]{4,}$/.test(rest[0]) && !/^[A-Za-z0-9]{4,}$/.test(rest[1])) {
            studentId = rest[0];
            name = rest[1];
          } else {
            name = rest[0];
            studentId = rest[1];
          }
        }

        const prev = oldMap.get(seat);
        nextMap.set(seat, {
          seat,
          name,
          studentId: studentId || prev?.studentId || '',
          draftComment: prev?.draftComment || '',
          comment: prev?.comment || '',
          fourCharComment: prev?.fourCharComment || '',
          counselingSummary: prev?.counselingSummary || '',
          counselingDate: prev?.counselingDate || '',
          counselingTarget: prev?.counselingTarget || '學生'
        });
      }

      if (nextMap.size === 0) {
        showToast('請至少輸入一位有效的座號');
        return;
      }

      state.students = [...nextMap.values()].sort((a, b) => a.seat - b.seat);
      saveState();
      document.getElementById('rosterDialog').close('save');
      renderQuickTab();
      showToast(`已更新名單（共 ${state.students.length} 位）`);
    });

    // Tag manager
    document.getElementById('btnAddPositiveTag').addEventListener('click', () => {
      const input = document.getElementById('newPositiveTag');
      const val = input.value.trim();
      if (!val) return;
      if (!state.tags.positive.includes(val)) {
        state.tags.positive.push(val);
        saveState();
        renderTagEditors();
      }
      input.value = '';
    });

    document.getElementById('btnAddNegativeTag').addEventListener('click', () => {
      const input = document.getElementById('newNegativeTag');
      const val = input.value.trim();
      if (!val) return;
      if (!state.tags.negative.includes(val)) {
        state.tags.negative.push(val);
        saveState();
        renderTagEditors();
      }
      input.value = '';
    });

    document.getElementById('tab-settings').addEventListener('click', (e) => {
      const rmBtn = e.target.closest('[data-remove-tag]');
      if (!rmBtn) return;
      const group = rmBtn.dataset.removeTag;
      const tagName = rmBtn.dataset.tagName;
      state.tags[group] = state.tags[group].filter((t) => t !== tagName);
      saveState();
      renderTagEditors();
    });

    // Backup, Update & Reset
    document.getElementById('btnForceUpdateApp').addEventListener('click', async () => {
      showToast('正在檢查並更新至最新版...');
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.update()));
        }
      } catch {}
      location.reload();
    });

    document.getElementById('btnExportBackup').addEventListener('click', exportJsonBackup);
    document.getElementById('inputImportBackup').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) importJsonBackup(file);
      e.target.value = '';
    });

    document.getElementById('btnResetAllData').addEventListener('click', () => {
      if (!confirm('確定要清空所有學生名單、輔導紀錄與評語嗎？建議先匯出 JSON 備份。')) return;
      state = createDefaultState();
      saveState();
      renderHeader();
      switchTab('quick');
      showToast('已重設所有資料');
    });
  }

  // =========================================================
  // Service Worker Registration
  // =========================================================
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const isSecure =
      location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1';
    if (!isSecure) return;
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      location.reload();
    });
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      reg.update().catch(() => {});
    }).catch(() => {});
  }

  // =========================================================
  // Init
  // =========================================================
  function init() {
    renderHeader();
    setupDialogBehaviors();
    setupVoiceInput();
    bindEvents();
    renderQuickTab();
    registerServiceWorker();
  }

  init();
})();

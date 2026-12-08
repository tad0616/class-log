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
      grade: '',
      comment: ''
    }));
  }

  function createDefaultState() {
    return {
      version: 2,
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
      ai: {
        apiKey: '',
        model: 'gemini-4-hydrogen',
        maxChars: 80,
        tone: 'sandwich',
        anonymize: true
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
      return {
        ...base,
        ...parsed,
        tags: {
          positive: Array.isArray(parsed.tags?.positive) ? parsed.tags.positive : base.tags.positive,
          negative: Array.isArray(parsed.tags?.negative) ? parsed.tags.negative : base.tags.negative
        },
        ai: { ...base.ai, ...(parsed.ai || {}) },
        ui: { ...base.ui, ...(parsed.ui || {}) },
        students: Array.isArray(parsed.students) && parsed.students.length > 0
          ? parsed.students
          : base.students,
        logs: Array.isArray(parsed.logs) ? parsed.logs : []
      };
    } catch {
      return createDefaultState();
    }
  }

  let state = loadState();
  let activeTab = 'quick';
  let multiSelectMode = false;
  let selectedSeats = new Set();

  // Dialog working state
  let dialogTargetSeats = [];
  let dialogEditingLogId = null;
  let dialogSelectedTags = new Set();

  // Batch AI state
  let batchAbortController = null;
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

  function formatYyyymmdd(isoStr) {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
  }

  function hasTainanStructuredData(tainan) {
    if (!tainan) return false;
    return Boolean(
      tainan.problemType || tainan.problemDesc ||
      tainan.methodType || tainan.methodDesc ||
      tainan.responseType || tainan.responseDesc ||
      tainan.followUpType || tainan.followUpDesc
    );
  }

  function formatTainanCounselingContent(log, { respectPrivacy = false } = {}) {
    const st = getStudent(log.seat);
    const subject = (!respectPrivacy && st?.name) ? st.name : '該生';
    const t = log.tainan;

    if (hasTainanStructuredData(t)) {
      const lines = [];
      if (t.problemType || t.problemDesc) {
        const typePart = t.problemType ? `【${t.problemType}】` : '';
        const sep = t.problemDesc ? '：' : '';
        lines.push(`（一）${subject}行為問題類型為${typePart}${sep}${t.problemDesc || ''}`);
      }
      if (t.methodType || t.methodDesc) {
        const typePart = t.methodType ? `【${t.methodType}】` : '';
        const sep = t.methodDesc ? '：' : '';
        lines.push(`（二）輔導方式為${typePart}${sep}${t.methodDesc || ''}`);
      }
      if (t.responseType || t.responseDesc) {
        const typePart = t.responseType ? `【${t.responseType}】` : '';
        const sep = t.responseDesc ? '：' : '';
        lines.push(`（三）${subject}回應${typePart}${sep}${t.responseDesc || ''}`);
      }
      if (t.followUpType || t.followUpDesc) {
        const typePart = t.followUpType ? `【${t.followUpType}】` : '';
        const sep = t.followUpDesc ? '：' : '';
        lines.push(`（四）後續處理方式為${typePart}${sep}${t.followUpDesc || ''}`);
      }
      return lines.join('\n');
    }

    // 尚未填寫四要點時，自動由快速標籤與補充說明組裝
    const tagsStr = (log.tags || []).join('、');
    const noteStr = (log.note || '').trim();
    if (tagsStr && noteStr) return `【${tagsStr}】${noteStr}`;
    if (tagsStr) return `【${tagsStr}】`;
    return noteStr;
  }

  function populateTainanSelects() {
    const fill = (id, list, placeholder) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.innerHTML = [
        `<option value="">${escapeHtml(placeholder)}</option>`,
        ...list.map((item, idx) => `<option value="${escapeHtml(item)}">${idx + 1}. ${escapeHtml(item)}</option>`)
      ].join('');
    };
    fill('tainanProblemType', TAINAN_PROBLEM_TYPES, '— 請選擇行為問題類型 —');
    fill('tainanMethodType', TAINAN_METHOD_TYPES, '— 請選擇輔導方式 —');
    fill('tainanResponseType', TAINAN_RESPONSE_TYPES, '— 請選擇學生回應 —');
    fill('tainanFollowUpType', TAINAN_FOLLOWUP_TYPES, '— 請選擇後續處理 —');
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
    dtInput.value = toLocalDateTimeInputValue(existingLog ? existingLog.timestamp : new Date());

    // 填入台南市四要點欄位
    const t = existingLog?.tainan || {};
    document.getElementById('logInterviewTarget').value = existingLog?.interviewTarget || '學生';
    document.getElementById('tainanProblemType').value = t.problemType || '';
    document.getElementById('tainanProblemDesc').value = t.problemDesc || '';
    document.getElementById('tainanMethodType').value = t.methodType || '';
    document.getElementById('tainanMethodDesc').value = t.methodDesc || '';
    document.getElementById('tainanResponseType').value = t.responseType || '';
    document.getElementById('tainanResponseDesc').value = t.responseDesc || '';
    document.getElementById('tainanFollowUpType').value = t.followUpType || '';
    document.getElementById('tainanFollowUpDesc').value = t.followUpDesc || '';
    document.getElementById('tainanDetails').open = hasTainanStructuredData(t);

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

  function handleSaveLogForm(e) {
    e.preventDefault();
    const type = getSelectedLogType();
    const tags = [...dialogSelectedTags];
    const note = document.getElementById('logNoteInput').value.trim();
    const dtVal = document.getElementById('logDateTimeInput').value;
    const timestamp = dtVal ? new Date(dtVal).toISOString() : new Date().toISOString();
    const interviewTarget = document.getElementById('logInterviewTarget').value || '學生';
    const tainan = {
      problemType: document.getElementById('tainanProblemType').value,
      problemDesc: document.getElementById('tainanProblemDesc').value.trim(),
      methodType: document.getElementById('tainanMethodType').value,
      methodDesc: document.getElementById('tainanMethodDesc').value.trim(),
      responseType: document.getElementById('tainanResponseType').value,
      responseDesc: document.getElementById('tainanResponseDesc').value.trim(),
      followUpType: document.getElementById('tainanFollowUpType').value,
      followUpDesc: document.getElementById('tainanFollowUpDesc').value.trim()
    };

    if (tags.length === 0 && !note && !hasTainanStructuredData(tainan)) {
      showToast('請至少點選標籤、輸入補充說明，或填寫輔導四要點');
      return;
    }

    if (dialogEditingLogId) {
      const idx = state.logs.findIndex((l) => l.id === dialogEditingLogId);
      if (idx !== -1) {
        state.logs[idx] = {
          ...state.logs[idx],
          type,
          tags,
          note,
          timestamp,
          interviewTarget,
          tainan: hasTainanStructuredData(tainan) ? tainan : undefined
        };
      }
      showToast('已更新輔導紀錄');
    } else {
      for (const seat of dialogTargetSeats) {
        state.logs.unshift({
          id: generateId(),
          seat,
          type,
          tags,
          note,
          timestamp,
          interviewTarget,
          tainan: hasTainanStructuredData(tainan) ? tainan : undefined
        });
      }
      showToast(`已記錄 ${dialogTargetSeats.length} 筆行為`);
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
  }

  async function aiFormatTainanFourParts() {
    const note = document.getElementById('logNoteInput').value.trim();
    const tags = [...dialogSelectedTags];
    if (!note && tags.length === 0) {
      showToast('請先在上方輸入補充說明或點選標籤，再由 AI 整理');
      return;
    }
    if (!state.ai.apiKey?.trim()) {
      showToast('請先到「設定」頁面填入 Gemini API Key', 3000);
      return;
    }

    const btn = document.getElementById('btnAiFormatTainan');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '✨ AI 整理中...';

    try {
      const systemPrompt =
        '你是台灣台南市中小學輔導記錄助理。請依據老師的速記內容，整理成台南市官方輔導紀錄四大要點的 JSON 物件。' +
        '只輸出純 JSON，不要加上任何 markdown 標記或額外文字。';

      const userPrompt = [
        '請根據以下速記內容，產出符合台南市輔導紀錄四要點的 JSON：',
        `- 標籤：${tags.join('、') || '無'}`,
        `- 補充說明：${note || '無'}`,
        '',
        'JSON 欄位定義（所有分類值必須完全符合以下官方選項之一）：',
        `1. "problemType"：從 [${TAINAN_PROBLEM_TYPES.map((s) => `"${s}"`).join(', ')}] 中擇一`,
        '2. "problemDesc"：客觀精簡描述學生行為事件經過（繁體中文）',
        `3. "methodType"：從 [${TAINAN_METHOD_TYPES.map((s) => `"${s}"`).join(', ')}] 中擇一`,
        '4. "methodDesc"：具體描述老師的輔導或引導方式（若原速記未提，請給予合理且專業的導師輔導敘述）',
        `5. "responseType"：從 [${TAINAN_RESPONSE_TYPES.map((s) => `"${s}"`).join(', ')}] 中擇一`,
        '6. "responseDesc"：描述學生當下的回應態度或理解情形',
        `7. "followUpType"：從 [${TAINAN_FOLLOWUP_TYPES.map((s) => `"${s}"`).join(', ')}] 中擇一`,
        '8. "followUpDesc"：描述具體後續關注或聯繫計畫'
      ].join('\n');

      const raw = await callGeminiApi(systemPrompt, userPrompt);
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error('AI 回傳格式無法解析為 JSON');
      const parsed = JSON.parse(jsonMatch[0]);

      const setIfValid = (id, val, list) => {
        if (val && list.includes(val)) {
          document.getElementById(id).value = val;
        }
      };

      setIfValid('tainanProblemType', parsed.problemType, TAINAN_PROBLEM_TYPES);
      setIfValid('tainanMethodType', parsed.methodType, TAINAN_METHOD_TYPES);
      setIfValid('tainanResponseType', parsed.responseType, TAINAN_RESPONSE_TYPES);
      setIfValid('tainanFollowUpType', parsed.followUpType, TAINAN_FOLLOWUP_TYPES);

      if (parsed.problemDesc) document.getElementById('tainanProblemDesc').value = parsed.problemDesc;
      if (parsed.methodDesc) document.getElementById('tainanMethodDesc').value = parsed.methodDesc;
      if (parsed.responseDesc) document.getElementById('tainanResponseDesc').value = parsed.responseDesc;
      if (parsed.followUpDesc) document.getElementById('tainanFollowUpDesc').value = parsed.followUpDesc;

      showToast('已自動整理成台南市四要點，請確認後儲存');
    } catch (err) {
      showToast(`AI 整理失敗：${err.message}`, 3500);
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  // =========================================================
  // Optional Web Speech API Voice Input
  // =========================================================
  function setupVoiceInput() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const btn = document.getElementById('btnVoiceInput');
    const dialog = document.getElementById('logDialog');
    if (!SpeechRecognition) return;

    btn.hidden = false;
    let recognition = null;
    let userWantsListening = false;
    let restartTimer = null;
    let committedText = '';

    const setUiListening = (active) => {
      btn.classList.toggle('listening', active);
      btn.textContent = active ? '⏹️ 持續聆聽中…（講完點此停止）' : '🎤 按一下開始語音輸入';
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
    };

    const startSession = () => {
      if (!userWantsListening) return;
      const noteInput = document.getElementById('logNoteInput');
      committedText = noteInput.value;

      recognition = new SpeechRecognition();
      recognition.lang = 'zh-TW';
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setUiListening(true);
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
        noteInput.value = interimChunk ? `${committedText}${liveSep}${interimChunk}` : committedText;
        noteInput.scrollTop = noteInput.scrollHeight;
      };

      recognition.onerror = (event) => {
        const err = event?.error || '';
        // 靜音逾時或略過錯誤不要中斷，交由 onend 自動續錄
        if (err === 'no-speech' || err === 'aborted') return;
        if (err === 'not-allowed' || err === 'service-not-allowed' || err === 'audio-capture') {
          stopVoice();
          showToast('無法使用麥克風，請確認瀏覽器麥克風權限', 3200);
          return;
        }
        showToast('語音辨識暫時中斷，正在重新連線...');
      };

      recognition.onend = () => {
        // 將目前畫面文字鎖定，避免重啟時遺失
        const noteInputEl = document.getElementById('logNoteInput');
        if (noteInputEl) committedText = noteInputEl.value;

        // Android Chrome 停頓幾秒會自動結束，只要使用者沒按停止就自動續錄
        if (userWantsListening && dialog.open) {
          clearTimeout(restartTimer);
          restartTimer = setTimeout(() => {
            if (userWantsListening && dialog.open) {
              startSession();
            }
          }, 250);
        } else {
          setUiListening(false);
        }
      };

      try {
        recognition.start();
      } catch {
        stopVoice();
        showToast('無法啟動語音輸入');
      }
    };

    btn.addEventListener('click', () => {
      if (userWantsListening) {
        stopVoice();
      } else {
        userWantsListening = true;
        setUiListening(true);
        startSession();
      }
    });

    // 關閉彈窗時自動停止收音
    dialog.addEventListener('close', stopVoice);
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
      const hasStructured = hasTainanStructuredData(log.tainan);
      const structuredPreview = hasStructured
        ? `<div class="log-tainan-preview">${escapeHtml(formatTainanCounselingContent(log, { respectPrivacy: state.ui.privacyMode }))}</div>`
        : '';
      return `
        <article class="log-item ${log.type}">
          <div class="log-item-header">
            <span class="log-student-title">${escapeHtml(formatStudentLabel(log.seat, { respectPrivacy: true }))}${log.interviewTarget ? ` · 對象：${escapeHtml(log.interviewTarget)}` : ''}</span>
            <time class="log-time">${escapeHtml(formatDisplayDateTime(log.timestamp))}</time>
          </div>
          ${tagsHtml ? `<div class="log-tags">${tagsHtml}</div>` : ''}
          ${structuredPreview}
          ${log.note ? `<p class="log-note">${escapeHtml(log.note)}</p>` : ''}
          <div class="log-item-actions">
            <button type="button" class="btn btn-ghost btn-xs" data-copy-log="${escapeHtml(log.id)}">複製內容</button>
            <button type="button" class="btn btn-ghost btn-xs" data-edit-log="${escapeHtml(log.id)}">${hasStructured ? '編輯' : '補填四要點'}</button>
            <button type="button" class="btn btn-danger btn-xs" data-delete-log="${escapeHtml(log.id)}">刪除</button>
          </div>
        </article>
      `;
    }).join('');
  }

  // =========================================================
  // Tab 3: Grades & AI Comments
  // =========================================================
  function renderCommentsTab() {
    document.getElementById('aiMaxChars').value = String(state.ai.maxChars || 80);
    document.getElementById('aiTone').value = state.ai.tone || 'sandwich';
    document.getElementById('aiAnonymize').checked = state.ai.anonymize !== false;

    const listEl = document.getElementById('commentsList');
    const sorted = [...state.students].sort((a, b) => a.seat - b.seat);

    listEl.innerHTML = sorted.map((st) => {
      const stLogs = state.logs.filter((l) => l.seat === st.seat);
      const pos = stLogs.filter((l) => l.type === 'positive').length;
      const neg = stLogs.filter((l) => l.type === 'negative').length;
      const nameDisplay = state.ui.privacyMode ? '' : st.name;

      return `
        <article class="comment-card" data-student-card="${st.seat}">
          <div class="comment-card-header">
            <div class="comment-student-meta">
              <span class="seat-badge">${st.seat}號</span>
              ${nameDisplay ? `<strong>${escapeHtml(nameDisplay)}</strong>` : ''}
              <span class="comment-stats">👍 ${pos} ／ ⚠️ ${neg}</span>
            </div>
            <label class="grade-input-wrap">
              <span>成績</span>
              <input type="text" data-grade-seat="${st.seat}" value="${escapeHtml(st.grade || '')}" placeholder="如 88 或 優">
            </label>
          </div>
          <textarea
            class="comment-textarea"
            rows="3"
            data-comment-seat="${st.seat}"
            placeholder="點擊下方「✨ AI 生成」或直接手動輸入期末評語..."
          >${escapeHtml(st.comment || '')}</textarea>
          <div class="comment-card-footer">
            <span class="char-counter" data-char-count="${st.seat}">${(st.comment || '').length} 字</span>
            <div class="action-wrap">
              <button type="button" class="btn btn-ghost btn-xs" data-copy-prompt="${st.seat}">複製提示詞</button>
              <button type="button" class="btn btn-secondary btn-xs" data-copy-comment="${st.seat}">複製評語</button>
              <button type="button" class="btn btn-primary btn-xs" data-gen-comment="${st.seat}">✨ AI 生成</button>
            </div>
          </div>
        </article>
      `;
    }).join('');
  }

  function buildStudentPrompt(seat) {
    const st = getStudent(seat);
    const stLogs = state.logs
      .filter((l) => l.seat === seat)
      .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

    const anonymize = state.ai.anonymize !== false;
    const studentRef = anonymize || !st?.name ? '該生' : st.name;

    const sanitizeText = (text) => {
      if (!text) return '';
      if (anonymize && st?.name && st.name.trim()) {
        return text.split(st.name.trim()).join('該生');
      }
      return text;
    };

    const posTagCounts = {};
    const negTagCounts = {};
    const details = [];

    for (const log of stLogs) {
      const targetMap = log.type === 'positive' ? posTagCounts : negTagCounts;
      for (const tag of (log.tags || [])) {
        targetMap[tag] = (targetMap[tag] || 0) + 1;
      }
      if (hasTainanStructuredData(log.tainan) || log.note) {
        const dateStr = formatDisplayDateTime(log.timestamp).slice(0, 10);
        const label = log.type === 'positive' ? '正向' : '待改進';
        const content = hasTainanStructuredData(log.tainan)
          ? formatTainanCounselingContent(log, { respectPrivacy: anonymize }).replace(/\n/g, ' ')
          : sanitizeText(log.note);
        details.push(`- [${dateStr} ${label}] ${(log.tags || []).join('、')}：${sanitizeText(content)}`);
      }
    }

    const formatCountMap = (m) => {
      const entries = Object.entries(m).sort((a, b) => b[1] - a[1]);
      return entries.length ? entries.map(([k, v]) => `${k}(${v}次)`).join('、') : '無特別紀錄';
    };

    const toneInstructions = {
      sandwich: '請採用「三明治法」：先肯定優點與正向表現，再委婉具體提出可加強之處，最後給予正向期許。',
      objective: '請採用客觀、具體、條理清晰的敘述方式，如實呈現學習與日常表現，語氣平和專業。',
      warm: '請以溫暖親切的導師口吻撰寫，多給予肯定與鼓勵，讓家長與學生感受到關心。'
    };

    const maxChars = Number(state.ai.maxChars) || 80;
    const toneGuide = toneInstructions[state.ai.tone] || toneInstructions.sandwich;

    const systemPrompt =
      '你是一位資深且細心的台灣中小學班級導師，擅長撰寫自然、具體、不流於八股的學期末成績單評語（繁體中文）。' +
      '請只輸出最終評語本文，不要加上「評語：」、引號、條列符號或額外說明。';

    const userPrompt = [
      `請根據以下資料，為「${studentRef}」撰寫一段學期末評語：`,
      `- 字數要求：約 ${maxChars} 字（嚴格控制在 ${Math.max(40, maxChars - 15)} 至 ${maxChars + 15} 字之間）。`,
      `- 風格要求：${toneGuide}`,
      `- 學期成績表現：${st?.grade ? sanitizeText(st.grade) : '未特別填寫（請以日常行為為主，或溫和提及課業穩健進步）'}`,
      `- 正向行為統計：${formatCountMap(posTagCounts)}`,
      `- 待改進／輔導統計：${formatCountMap(negTagCounts)}`,
      details.length > 0 ? `- 具體輔導紀錄摘錄：\n${details.slice(-15).join('\n')}` : '- 具體輔導紀錄摘錄：無額外文字備註（行為平穩）。',
      '',
      '注意事項：',
      '1. 若有「待改進」項目，請轉化為具體且具建設性的成長建議，切勿直接指責。',
      '2. 不要在評語中出現學生座號或「該生」兩字，直接以主詞省略的台灣成績單慣用評語寫法即可（例如：「性情溫和有禮，上課專注投入……」）。'
    ].join('\n');

    return { systemPrompt, userPrompt };
  }

  async function callGeminiApi(systemPrompt, userPrompt, signal) {
    const apiKey = (state.ai.apiKey || '').trim();
    if (!apiKey) {
      throw new Error('請先到「設定」頁面填入 Gemini API Key');
    }
    const model = (state.ai.model || 'gemini-4-hydrogen').trim();
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    const res = await fetch(endpoint, {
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

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || `HTTP ${res.status}`;
      throw new Error(msg);
    }

    const text = (data.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text || '')
      .join('')
      .trim();

    if (!text) {
      throw new Error('AI 未回傳文字內容，請稍後再試');
    }
    return text;
  }

  async function generateSingleComment(seat, btnEl) {
    const st = getStudent(seat);
    if (!st) return;

    const origText = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = '生成中...';
    }

    try {
      const { systemPrompt, userPrompt } = buildStudentPrompt(seat);
      const comment = await callGeminiApi(systemPrompt, userPrompt);
      st.comment = comment;
      saveState();

      const ta = document.querySelector(`textarea[data-comment-seat="${seat}"]`);
      const counter = document.querySelector(`[data-char-count="${seat}"]`);
      if (ta) ta.value = comment;
      if (counter) counter.textContent = `${comment.length} 字`;
      showToast(`${seat}號 評語已生成`);
    } catch (err) {
      showToast(`生成失敗：${err.message}`, 3600);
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
      .filter((s) => !(s.comment || '').trim());

    if (targets.length === 0) {
      showToast('所有座號都已有評語囉！如需重寫請點單筆「AI 生成」');
      return;
    }

    batchAbortController = new AbortController();
    const wrap = document.getElementById('batchProgressWrap');
    const bar = document.getElementById('batchProgressBar');
    const textEl = document.getElementById('batchProgressText');
    const btnBatch = document.getElementById('btnBatchGenerate');

    wrap.hidden = false;
    btnBatch.disabled = true;
    bar.max = targets.length;
    bar.value = 0;

    let doneCount = 0;
    let failCount = 0;

    for (const st of targets) {
      if (batchAbortController.signal.aborted) break;
      textEl.textContent = `正在生成 ${st.seat}號 評語（${doneCount + 1} / ${targets.length}）...`;
      try {
        const { systemPrompt, userPrompt } = buildStudentPrompt(st.seat);
        const comment = await callGeminiApi(systemPrompt, userPrompt, batchAbortController.signal);
        st.comment = comment;
        saveState();

        const ta = document.querySelector(`textarea[data-comment-seat="${st.seat}"]`);
        const counter = document.querySelector(`[data-char-count="${st.seat}"]`);
        if (ta) ta.value = comment;
        if (counter) counter.textContent = `${comment.length} 字`;
      } catch (err) {
        if (err.name === 'AbortError') break;
        failCount++;
        console.error(`座號 ${st.seat} 生成失敗:`, err);
      }
      doneCount++;
      bar.value = doneCount;
      // 禮貌間隔避免觸發免費層速率限制
      if (doneCount < targets.length && !batchAbortController.signal.aborted) {
        await new Promise((r) => setTimeout(r, 900));
      }
    }

    wrap.hidden = true;
    btnBatch.disabled = false;
    const cancelled = batchAbortController.signal.aborted;
    batchAbortController = null;

    if (cancelled) {
      showToast(`已停止批次生成（已完成 ${doneCount - failCount} 筆）`);
    } else if (failCount > 0) {
      showToast(`批次完成：成功 ${doneCount - failCount} 筆，失敗 ${failCount} 筆`, 3500);
    } else {
      showToast(`已完成全部 ${doneCount} 位學生的 AI 評語！`);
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
    document.getElementById('settingModel').value = state.ai.model || 'gemini-4-hydrogen';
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

  function buildTainanExportMatrix(logs) {
    const header = [
      '學年', '學期', '學號', '班級代碼', '座號', '年級',
      '日期', '晤談對象', '輔導內容要點', '他校記錄者', '記錄者學校'
    ];
    const rows = logs.map((l) => {
      const st = getStudent(l.seat);
      return [
        state.academicYear ? Number(state.academicYear) || state.academicYear : '',
        state.term ? Number(state.term) || state.term : '',
        String(st?.studentId || ''),
        String(state.classCode || ''),
        pad2(l.seat),
        state.gradeLevel ? Number(state.gradeLevel) || state.gradeLevel : '',
        formatYyyymmdd(l.timestamp),
        l.interviewTarget || '學生',
        formatTainanCounselingContent(l),
        '',
        ''
      ];
    });
    return { header, rows };
  }

  function exportLogsTainanExcel() {
    const logs = getFilteredLogs();
    if (logs.length === 0) {
      showToast('目前沒有可匯出的紀錄');
      return;
    }
    const { header, rows } = buildTainanExportMatrix(logs);
    const dateStamp = toLocalDateTimeInputValue().slice(0, 10);

    if (typeof window.XLSX === 'undefined') {
      showToast('離線模式無法載入 Excel 元件，已改用同格式 CSV 匯出', 3000);
      exportLogsCsv();
      return;
    }

    const ws = window.XLSX.utils.aoa_to_sheet([header, ...rows]);
    // 確保座號、學號、班級代碼、日期維持文字格式（保留前導 0，不變小數點）
    for (let r = 1; r <= rows.length; r++) {
      for (const c of [2, 3, 4, 6]) {
        const addr = window.XLSX.utils.encode_cell({ r, c });
        if (ws[addr]) ws[addr].t = 's';
      }
    }
    ws['!cols'] = [
      { wch: 6 }, { wch: 6 }, { wch: 12 }, { wch: 10 }, { wch: 6 },
      { wch: 6 }, { wch: 12 }, { wch: 10 }, { wch: 60 }, { wch: 12 }, { wch: 14 }
    ];
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, '輔導紀錄');
    window.XLSX.writeFile(wb, `${state.className}_台南市輔導紀錄_${dateStamp}.xlsx`);
    showToast('已匯出台南市格式 Excel (.xlsx)');
  }

  function exportLogsCsv() {
    const logs = getFilteredLogs();
    if (logs.length === 0) {
      showToast('目前沒有可匯出的紀錄');
      return;
    }
    const { header, rows } = buildTainanExportMatrix(logs);
    const csv = '\uFEFF' + [
      header.map(csvCell).join(','),
      ...rows.map((r) => r.map(csvCell).join(','))
    ].join('\r\n');
    const dateStamp = toLocalDateTimeInputValue().slice(0, 10);
    downloadFile(`${state.className}_台南市輔導紀錄_${dateStamp}.csv`, csv, 'text/csv;charset=utf-8');
    showToast('已匯出台南市格式 CSV');
  }

  function exportCommentsCsv() {
    const sorted = [...state.students].sort((a, b) => a.seat - b.seat);
    const header = ['座號', '姓名', '學期成績', '正向次數', '待改進次數', '期末評語'];
    const rows = sorted.map((st) => {
      const stLogs = state.logs.filter((l) => l.seat === st.seat);
      const pos = stLogs.filter((l) => l.type === 'positive').length;
      const neg = stLogs.filter((l) => l.type === 'negative').length;
      return [
        st.seat,
        st.name || '',
        st.grade || '',
        pos,
        neg,
        st.comment || ''
      ].map(csvCell).join(',');
    });
    const csv = '\uFEFF' + [header.map(csvCell).join(','), ...rows].join('\r\n');
    const dateStamp = toLocalDateTimeInputValue().slice(0, 10);
    downloadFile(`${state.className}_期末評語_${dateStamp}.csv`, csv, 'text/csv;charset=utf-8');
    showToast('已匯出期末評語 CSV');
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

    // Header toggles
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
    document.getElementById('btnAiFormatTainan').addEventListener('click', aiFormatTainanFourParts);

    // Logs tab filters & actions
    document.getElementById('logStudentFilter').addEventListener('change', renderLogsTab);
    document.getElementById('logTypeFilter').addEventListener('change', renderLogsTab);
    document.getElementById('logSearchInput').addEventListener('input', renderLogsTab);
    document.getElementById('btnExportLogsExcel').addEventListener('click', exportLogsTainanExcel);
    document.getElementById('btnExportLogsCsv').addEventListener('click', exportLogsCsv);

    document.getElementById('logsList').addEventListener('click', async (e) => {
      const copyBtn = e.target.closest('[data-copy-log]');
      if (copyBtn) {
        const log = state.logs.find((l) => l.id === copyBtn.dataset.copyLog);
        if (log) {
          await navigator.clipboard.writeText(formatTainanCounselingContent(log));
          showToast('已複製輔導內容要點');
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
        if (!confirm('確定要刪除這筆輔導紀錄嗎？')) return;
        state.logs = state.logs.filter((l) => l.id !== delBtn.dataset.deleteLog);
        saveState();
        renderLogsTab();
        showToast('已刪除紀錄');
      }
    });

    // Comments tab controls
    document.getElementById('aiMaxChars').addEventListener('change', (e) => {
      state.ai.maxChars = Number(e.target.value) || 80;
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
    document.getElementById('btnCancelBatch').addEventListener('click', () => {
      if (batchAbortController) batchAbortController.abort();
    });
    document.getElementById('btnExportCommentsCsv').addEventListener('click', exportCommentsCsv);

    // Batch grades dialog
    document.getElementById('btnOpenBatchGrades').addEventListener('click', () => {
      document.getElementById('batchGradesInput').value = '';
      document.getElementById('gradesDialog').showModal();
    });

    document.getElementById('gradesForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = document.getElementById('batchGradesInput').value;
      const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      let updated = 0;

      for (const line of lines) {
        const match = line.match(/^(\d+)[\s,，\t]+(.+)$/);
        if (!match) continue;
        const seat = Number(match[1]);
        const grade = match[2].trim();
        const st = getStudent(seat);
        if (st) {
          st.grade = grade;
          updated++;
        }
      }

      saveState();
      document.getElementById('gradesDialog').close('save');
      renderCommentsTab();
      showToast(`已套用 ${updated} 位學生的成績`);
    });

    // Comments list delegation (inline grade/comment edit & buttons)
    const commentsList = document.getElementById('commentsList');
    commentsList.addEventListener('input', (e) => {
      if (e.target.matches('[data-grade-seat]')) {
        const st = getStudent(Number(e.target.dataset.gradeSeat));
        if (st) {
          st.grade = e.target.value;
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
      }
    });

    commentsList.addEventListener('click', async (e) => {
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

    // Settings events
    document.getElementById('btnSaveClassInfo').addEventListener('click', () => {
      state.className = document.getElementById('settingClassName').value.trim() || '我的班級';
      state.academicYear = document.getElementById('settingAcademicYear').value.trim();
      state.term = document.getElementById('settingTerm').value;
      state.gradeLevel = document.getElementById('settingGradeLevel').value.trim();
      state.classCode = document.getElementById('settingClassCode').value.trim();
      saveState();
      renderHeader();
      showToast('已儲存班級與校務匯出資訊');
    });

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
        statusEl.textContent = `✅ 測試成功（${state.ai.model}）：${reply.slice(0, 40)}`;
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
          grade: prev?.grade || '',
          comment: prev?.comment || ''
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

    // Backup & Reset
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
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // =========================================================
  // Init
  // =========================================================
  function init() {
    populateTainanSelects();
    setupDialogBehaviors();
    setupVoiceInput();
    bindEvents();
    renderHeader();
    renderQuickTab();
    registerServiceWorker();
  }

  init();
})();

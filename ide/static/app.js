let currentSessionId = null;
let currentMessages = [];
let currentFilePath = null;
let defaultModelId = 'gemini-4-argon';
let defaultThinkingLevel = 'AUTO';

async function init() {
  const res = await fetch('/api/info');
  const info = await res.json();
  document.getElementById('workspacePath').textContent = info.workspace;
  defaultModelId = info.default_model || defaultModelId;
  defaultThinkingLevel = info.default_thinking_level || defaultThinkingLevel;
  populateModels(info.models || [], defaultModelId);
  populateThinkingLevels(info.thinking_levels || [], defaultThinkingLevel);
  await loadFiles();
  await loadSessions();
  if (!currentSessionId) newChat();
}

function populateThinkingLevels(levels, selectedLevel) {
  const select = document.getElementById('thinkingSelect');
  select.innerHTML = '';
  levels.forEach(lvl => {
    const opt = document.createElement('option');
    opt.value = lvl.id;
    opt.textContent = lvl.label;
    if (lvl.id === selectedLevel) opt.selected = true;
    select.appendChild(opt);
  });
}

function populateModels(models, selectedId) {
  const select = document.getElementById('modelSelect');
  select.innerHTML = '';
  models.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.label;
    if (m.id === selectedId) opt.selected = true;
    select.appendChild(opt);
  });
  const customOpt = document.createElement('option');
  customOpt.value = '__custom__';
  customOpt.textContent = '직접 입력...';
  select.appendChild(customOpt);
  onModelChange();
}

function onModelChange() {
  const select = document.getElementById('modelSelect');
  const customInput = document.getElementById('customModelInput');
  customInput.style.display = select.value === '__custom__' ? 'inline-block' : 'none';
}

function getSelectedModel() {
  const select = document.getElementById('modelSelect');
  if (select.value === '__custom__') {
    return document.getElementById('customModelInput').value.trim() || defaultModelId;
  }
  return select.value || defaultModelId;
}

async function loadFiles() {
  const res = await fetch('/api/files');
  const data = await res.json();
  const list = document.getElementById('fileList');
  list.innerHTML = '';
  if (data.files.length === 0) {
    list.innerHTML = '<div style="padding:8px;font-size:12px;color:#8b949e;">파일 없음</div>';
    return;
  }
  data.files.forEach(f => {
    const div = document.createElement('div');
    div.className = 'file-item' + (f === currentFilePath ? ' active' : '');
    div.textContent = '📄 ' + f;
    div.title = f;
    div.onclick = () => openFile(f);
    list.appendChild(div);
  });
}

async function openFile(filepath) {
  const res = await fetch('/api/file?path=' + encodeURIComponent(filepath));
  const data = await res.json();
  if (data.error) return alert(data.error);
  currentFilePath = filepath;
  document.getElementById('currentFileLabel').textContent = filepath;
  document.getElementById('currentFileLabel').style.color = '#e6edf3';
  document.getElementById('saveFileBtn').style.display = 'inline-block';
  document.getElementById('codeEditor').value = data.content;
  loadFiles();
}

async function saveCurrentFile() {
  if (!currentFilePath) return;
  const content = document.getElementById('codeEditor').value;
  await fetch('/api/file', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ path: currentFilePath, content })
  });
  document.getElementById('statusLabel').textContent = '파일 저장됨';
  setTimeout(() => document.getElementById('statusLabel').textContent = '준비됨', 1500);
}

async function loadSessions() {
  const res = await fetch('/api/sessions');
  const data = await res.json();
  const list = document.getElementById('sessionList');
  list.innerHTML = '';
  data.sessions.forEach(s => {
    const div = document.createElement('div');
    div.className = 'session-item' + (s.id === currentSessionId ? ' active' : '');
    const titleSpan = document.createElement('span');
    titleSpan.className = 'session-title';
    titleSpan.textContent = s.title;
    titleSpan.onclick = () => selectSession(s.id);

    const delSpan = document.createElement('span');
    delSpan.className = 'del-btn';
    delSpan.textContent = '✕';
    delSpan.onclick = async (e) => {
      e.stopPropagation();
      await fetch('/api/session?id=' + encodeURIComponent(s.id), { method: 'DELETE' });
      if (currentSessionId === s.id) newChat();
      else loadSessions();
    };
    div.appendChild(titleSpan);
    div.appendChild(delSpan);
    list.appendChild(div);
  });
}

async function selectSession(sid) {
  const res = await fetch('/api/session?id=' + encodeURIComponent(sid));
  const data = await res.json();
  currentSessionId = data.id;
  currentMessages = data.messages || [];
  renderMessages();
  loadSessions();
}

function newChat() {
  currentSessionId = 'chat_' + Date.now();
  currentMessages = [];
  renderMessages();
  loadSessions();
}

function renderMessages() {
  const box = document.getElementById('messages');
  box.innerHTML = '';
  currentMessages.forEach(m => {
    const div = document.createElement('div');
    div.className = 'msg ' + m.role;
    if (m.actions && m.actions.length > 0) {
      const actBox = document.createElement('div');
      actBox.className = 'actions-box';
      m.actions.forEach(a => {
        const b = document.createElement('span');
        b.className = 'badge ' + a.type;
        const icon = a.type === 'create' ? '✨ 생성: ' : a.type === 'edit' ? '✏️ 수정: ' : a.type === 'delete' ? '🗑️ 삭제: ' : '🔍 ';
        b.textContent = icon + a.path;
        actBox.appendChild(b);
      });
      div.appendChild(actBox);
    }
    const textNode = document.createElement('div');
    textNode.textContent = m.text;
    div.appendChild(textNode);
    box.appendChild(div);
  });
  box.scrollTop = box.scrollHeight;
}

async function sendMessage() {
  const input = document.getElementById('promptInput');
  const text = input.value.trim();
  if (!text) return;

  const model = getSelectedModel();
  const thinking_level = document.getElementById('thinkingSelect').value || defaultThinkingLevel;
  input.value = '';
  document.getElementById('sendBtn').disabled = true;
  document.getElementById('statusLabel').textContent = 'AI 작업 중...';
  document.getElementById('statusLabel').style.color = '#d29922';

  currentMessages.push({ role: 'user', text });
  renderMessages();

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        session_id: currentSessionId,
        messages: currentMessages.slice(0, -1),
        prompt: text,
        model,
        thinking_level
      })
    });
    const data = await res.json();
    if (data.error) {
      currentMessages.push({ role: 'model', text: '❌ 오류 발생: ' + data.error });
    } else {
      currentMessages.push({ role: 'model', text: data.reply, actions: data.actions });
      await loadFiles();
      await loadSessions();
      // AI가 생성하거나 수정한 마지막 파일을 자동으로 뷰어에 열기
      const fileActions = (data.actions || []).filter(a => a.type === 'create' || a.type === 'edit');
      if (fileActions.length > 0) {
        await openFile(fileActions[fileActions.length - 1].path);
      } else if (currentFilePath) {
        await openFile(currentFilePath);
      }
    }
  } catch (err) {
    currentMessages.push({ role: 'model', text: '❌ 네트워크 오류: ' + err.message });
  }

  renderMessages();
  document.getElementById('sendBtn').disabled = false;
  document.getElementById('statusLabel').textContent = '준비됨';
  document.getElementById('statusLabel').style.color = '#7ee787';
}

document.getElementById('promptInput').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

init();

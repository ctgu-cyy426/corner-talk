/* 设置中心：服务商 / 模型 / 指令 / 外观 / 通用 五个页面，全部通过主进程命令读写 */
(function () {
  'use strict';

  const api = window.cornerTalk;
  const { esc, invoke, icon, mark } = window.CT;
  const $ = (id) => document.getElementById(id);

  const TABS = [
    { id: 'providers', title: '服务商', icon: 'network' },
    { id: 'models', title: '模型', icon: 'stack' },
    { id: 'prompts', title: '指令', icon: 'command' },
    { id: 'appearance', title: '外观', icon: 'palette' },
    { id: 'general', title: '通用', icon: 'gear' },
  ];
  const PROMPT_SYMBOLS = ['sparkles', 'lightbulb', 'alignleft', 'braces', 'globe', 'doc', 'terminal', 'wand'];
  const MODIFIER_OPTIONS = [
    { value: 'Alt', label: 'Alt' },
    { value: 'CtrlAlt', label: 'Ctrl + Alt' },
    { value: 'CtrlShift', label: 'Ctrl + Shift' },
  ];
  const KEY_OPTIONS = [
    { value: 'Space', label: 'Space' },
    { value: 'K', label: 'K' },
    { value: 'J', label: 'J' },
    { value: 'Enter', label: 'Enter' },
  ];

  let state = null;
  let currentTab = 'providers';
  let lastSig = '';
  let prevTabRequest = null;

  function randomID() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return 'id-' + Math.random().toString(16).slice(2) + Date.now().toString(16);
  }

  function randomHex(length) {
    const bytes = new Uint8Array(Math.ceil(length / 2));
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, length);
  }

  /** 与主进程 ChatClient.normalizeBase 保持一致：去掉零宽字符、全角冒号斜杠与首尾空白。 */
  function normalizeURLInput(base) {
    return String(base ?? '')
      .replace(/[\u200B-\u200F\u2028\u2029\uFEFF\u00A0]/g, '')
      .replace(/：/g, ':')
      .replace(/／/g, '/')
      .trim();
  }

  function isLocalURL(base) {
    try {
      const host = new URL(normalizeURLInput(base)).hostname.toLowerCase();
      return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
    } catch {
      return false;
    }
  }

  /** 远程明文 HTTP：密钥与对话内容会以明文传输，需要用户明确确认。 */
  function isInsecureURL(base) {
    try {
      const url = new URL(normalizeURLInput(base));
      return url.protocol.toLowerCase() === 'http:' && !isLocalURL(base);
    } catch {
      return false;
    }
  }

  const INSECURE_NOTICE = '该地址是远程明文 HTTP：API Key 与对话内容会以明文传输，可能被同一网络中的其他人截获。仅在自建或可信内网服务时继续。';
  const insecureApproved = new Set();

  /** 明文 HTTP 确认弹窗；同一地址只问一次。返回 Promise<boolean>。 */
  function confirmInsecure(baseURL) {
    const base = normalizeURLInput(baseURL);
    if (!isInsecureURL(base) || insecureApproved.has(base)) return Promise.resolve(true);
    return new Promise((resolve) => {
      let settled = false;
      const done = (value) => { if (!settled) { settled = true; resolve(value); } };
      openModal(`<div class="sheet">
        <h3 class="sheet-title">该地址使用明文 HTTP</h3>
        <p class="sheet-text">${esc(base)}</p>
        <p class="sheet-text">${INSECURE_NOTICE}</p>
        <div class="modal-actions">
          <button class="plain-btn" id="ikCancel">取消</button><span class="spacer"></span>
          <button class="primary-btn" id="ikOk">我已知晓，继续</button>
        </div>
      </div>`, { onClose: () => done(false) });
      $('ikCancel').addEventListener('click', () => closeModal());
      $('ikOk').addEventListener('click', () => {
        insecureApproved.add(base);
        closeModal();
        done(true);
      });
    });
  }

  // ================= 导航 =================
  $('navMark').innerHTML = mark(30, 'var(--accent)');

  function renderNav() {
    $('navItems').innerHTML = TABS.map((tab) => `<button class="nav-item ${tab.id === currentTab ? 'active' : ''}" data-tab="${tab.id}">
      ${icon(tab.icon, 13)}<span>${tab.title}</span>
    </button>`).join('');
  }

  $('navItems').addEventListener('click', (event) => {
    const item = event.target.closest('[data-tab]');
    if (item) switchTab(item.dataset.tab);
  });

  function switchTab(tab) {
    if (!TABS.some((entry) => entry.id === tab) || tab === currentTab) return;
    currentTab = tab;
    lastSig = '';
    closeModal();
    render();
    if (tab === 'providers') refreshProviderMeta(true);
  }

  // ================= 状态推送 =================
  function applyState(snapshot) {
    state = snapshot;
    window.CT.applyTheme(state.theme);
    document.body.style.setProperty('--text-scale', String(state.textScale || 1));
    $('navFoot').textContent = `CornerTalk  ${state.version}\n本地优先 · 随点随聊`;
    if (state.settingsTabRequest && state.settingsTabRequest !== prevTabRequest) {
      prevTabRequest = state.settingsTabRequest;
      currentTab = state.settingsTabRequest;
      lastSig = '';
    } else if (!state.settingsTabRequest) {
      prevTabRequest = null;
    }
    render();
  }

  api.onState(applyState);
  // 启动时主动拉一次，避免主进程在渲染层注册监听之前推送的那一帧被漏掉。
  invoke('ui:getState').then((result) => {
    if (!state && result && result.ok && result.data) applyState(result.data);
  });

  api.onSettingsTab((tab) => {
    if (!tab || !state) return;
    if (tab !== currentTab) {
      currentTab = tab;
      lastSig = '';
      render();
    }
  });

  window.addEventListener('ct-theme', () => {
    if (state) {
      lastSig = '';
      render();
    }
  });

  function signature() {
    switch (currentTab) {
      case 'providers': return JSON.stringify([state.providers, state.models.map((m) => [m.id, m.providerID, m.enabled]), state.activeConversationID]);
      case 'models': return JSON.stringify([state.models, state.providers.map((p) => [p.id, p.name]), state.activeConversationID]);
      case 'prompts': return JSON.stringify(state.prompts);
      case 'appearance': return JSON.stringify([state.theme]);
      case 'general': return JSON.stringify([state.iconLocked, state.shortcutKey, state.shortcutModifiers, state.shortcutError, state.loginStatus]);
      default: return '';
    }
  }

  function render() {
    if (!state) return;
    renderNav();
    if (currentTab === 'appearance') syncScaleSlider();
    const sig = signature();
    if (sig === lastSig) return;
    lastSig = sig;
    const main = $('main');
    const scroll = main.scrollTop;
    switch (currentTab) {
      case 'providers': renderProviders(); break;
      case 'models': renderModels(); break;
      case 'prompts': renderPrompts(); break;
      case 'appearance': renderAppearance(); break;
      case 'general': renderGeneral(); break;
      default: break;
    }
    main.scrollTop = scroll;
  }

  function forceRender() {
    lastSig = 'force';
    render();
  }

  // ================= 弹窗 =================
  let modalOnClose = null;

  function openModal(html, options = {}) {
    modalOnClose = typeof options.onClose === 'function' ? options.onClose : null;
    $('modalLayer').innerHTML = `<div class="backdrop">${html}</div>`;
    const backdrop = $('modalLayer').querySelector('.backdrop');
    backdrop.addEventListener('pointerdown', (event) => {
      if (event.target === backdrop && options.dismissable !== false) closeModal();
    });
    $('modalLayer').querySelectorAll('[data-modal-close]').forEach((button) => button.addEventListener('click', closeModal));
  }

  function closeModal() {
    const callback = modalOnClose;
    modalOnClose = null;
    $('modalLayer').innerHTML = '';
    if (callback) {
      try { callback(); } catch { /* 关闭回调失败不影响界面 */ }
    }
  }

  // 遮挡层不影响主页面快捷键：Esc 关闭弹窗
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && $('modalLayer').innerHTML) {
      event.preventDefault();
      closeModal();
    }
  }, true);

  // ================= 服务商页 =================
  const providersTab = {
    selectedID: 'deepseek', editor: null, key: '', hasKey: false, inUse: true,
    result: '', testing: false, saving: false, detecting: false, testModelID: '',
  };

  function ensureProviderEditor() {
    const list = state.providers;
    if (!list.length) {
      providersTab.editor = null;
      return null;
    }
    if (!list.some((item) => item.id === providersTab.selectedID)) providersTab.selectedID = list[0].id;
    const provider = list.find((item) => item.id === providersTab.selectedID) || list[0];
    if (!providersTab.editor || providersTab.editor.id !== provider.id) {
      providersTab.editor = { ...provider };
      providersTab.key = '';
      providersTab.result = '';
      providersTab.testing = false;
      providersTab.saving = false;
      providersTab.detecting = false;
      providersTab.hasKey = false;
      providersTab.inUse = true;
      providersTab.testModelID = '';
      refreshProviderMeta();
    }
    const models = state.models.filter((model) => model.providerID === provider.id && model.enabled);
    if (!providersTab.testModelID || !models.some((model) => model.id === providersTab.testModelID)) {
      providersTab.testModelID = models[0]?.id || '';
    }
    return provider;
  }

  /**
   * 刷新当前服务商的「是否被引用 / 是否已保存密钥」。
   * 删除模型后回到服务商页也能及时解除「删除服务商」按钮的禁用状态。
   */
  async function refreshProviderMeta(force = false) {
    const id = providersTab.editor?.id;
    if (!id) return;
    const [inUse, has] = await Promise.all([
      invoke('settings:providerInUse', { id }),
      invoke('settings:hasProviderKey', { providerID: id }),
    ]);
    if (providersTab.editor?.id !== id) return;
    const nextInUse = inUse.ok ? Boolean(inUse.data) : providersTab.inUse;
    const nextHas = has.ok ? Boolean(has.data) : providersTab.hasKey;
    const changed = nextInUse !== providersTab.inUse || nextHas !== providersTab.hasKey;
    providersTab.inUse = nextInUse;
    providersTab.hasKey = nextHas;
    if (!has.ok && has.error) providersTab.result = has.error;
    if (currentTab === 'providers' && (force || changed)) forceRender();
  }

  function selectProvider(id) {
    providersTab.selectedID = id;
    providersTab.editor = null;
    providersTab.result = '';
    forceRender();
  }

  function renderProviders() {
    const provider = ensureProviderEditor();
    const main = $('main');
    if (!provider || !providersTab.editor) {
      main.innerHTML = '<div class="tab"><p class="tab-foot">暂无服务商。</p></div>';
      return;
    }
    const editor = providersTab.editor;
    const providerModels = state.models.filter((model) => model.providerID === editor.id && model.enabled);
    const local = isLocalURL(editor.baseURL);
    const builtIn = editor.kind !== 'custom';
    const busy = providersTab.saving || providersTab.testing || providersTab.detecting;
    const keyPlaceholder = providersTab.hasKey ? '留空保留已有密钥；输入以替换' : (local ? '本机服务可留空' : '粘贴服务商 API Key');
    main.innerHTML = `<div class="tab">
      <div class="tab-head">
        <div>
          <h2 class="tab-title">连接你的 AI</h2>
          <p class="tab-sub">支持自定义 OpenAI 兼容服务商与本机 Ollama / LM Studio，密钥使用 Windows DPAPI 加密后只保存在本机。</p>
        </div>
        <button class="ghost-btn" id="btnAddProvider">${icon('plus', 12)} 新增服务商</button>
      </div>
      <div class="provider-chips">
        ${state.providers.map((item) => `<button class="chip ${item.id === providersTab.selectedID ? 'selected' : ''}" data-provider-id="${esc(item.id)}">
          <span class="chip-dot ${item.enabled ? 'on' : ''}"></span><span>${esc(item.name)}</span>
        </button>`).join('')}
      </div>
      <div class="provider-editor">
        <div class="field-group">
          <label class="field-label" for="pvName">名称</label>
          <input class="field" id="pvName" type="text" placeholder="服务商名称" value="${esc(editor.name)}" />
        </div>
        <div class="field-group">
          <label class="field-label" for="pvURL">Base URL（推荐 HTTPS；本机与内网可用 HTTP，远程明文 HTTP 需确认风险）</label>
          <input class="field" id="pvURL" type="text" placeholder="https://…/v1 或 http://localhost:11434/v1" value="${esc(editor.baseURL)}" spellcheck="false" />
          <div class="hint">保留服务路径，不需要添加 /chat/completions；地址中的空格与全角符号会自动清理。</div>
          <div class="hint warn hidden" id="pvInsecureHint">${INSECURE_NOTICE}</div>
        </div>
        <div class="field-group">
          <div class="key-head">
            <label class="field-label" for="pvKey">API Key</label>
            <span class="key-status">${icon(providersTab.hasKey ? 'shield-check' : 'key', 11)}<span>${providersTab.hasKey ? '已加密保存' : (local ? '本机可留空' : '尚未配置')}</span></span>
          </div>
          <input class="field" id="pvKey" type="password" placeholder="${keyPlaceholder}" value="${esc(providersTab.key)}" autocomplete="off" />
        </div>
        <label class="toggle-row"><span>启用服务商</span><input type="checkbox" class="switch" id="pvEnabled" ${editor.enabled ? 'checked' : ''} /></label>
        ${providerModels.length
    ? `<div class="test-row">
            <span class="field-label">测试模型</span>
            <select class="field select" id="pvTestModel">
              ${providerModels.map((model) => `<option value="${esc(model.id)}" ${model.id === providersTab.testModelID ? 'selected' : ''}>${esc(model.name)}</option>`).join('')}
            </select>
            <button class="ghost-btn" id="btnTest" ${busy || !providersTab.testModelID ? 'disabled' : ''}>${providersTab.testing ? '测试中…' : '测试连接'}</button>
          </div>`
    : '<div class="hint">在「模型」页为该服务商添加并启用至少一个模型后，即可测试连接。</div>'}
        <div class="editor-actions">
          <button class="primary-btn" id="btnSaveProvider" ${busy ? 'disabled' : ''}>保存配置</button>
          <button class="ghost-btn" id="btnDetectModels" ${busy ? 'disabled' : ''}>${icon('refresh', 12)} ${providersTab.detecting ? '检测中…' : '检测可用模型'}</button>
          <span class="spacer"></span>
          ${providersTab.hasKey ? `<button class="ghost-btn danger" id="btnRemoveKey" ${busy ? 'disabled' : ''}>移除密钥</button>` : ''}
          ${!builtIn ? `<button class="ghost-btn danger" id="btnDeleteProvider" ${providersTab.inUse || busy ? 'disabled' : ''}>删除服务商</button>` : ''}
        </div>
        ${!builtIn && providersTab.inUse ? '<div class="hint">该服务商已被模型或历史记录引用，仅支持停用。</div>' : ''}
        ${providersTab.result ? `<div class="editor-result">${esc(providersTab.result)}</div>` : ''}
      </div>
      <p class="tab-foot">聊天记录以明文保存在本机用户数据目录。公网服务商首次发送及地址变化后会征求同意；本机 localhost 地址支持 HTTP 与免密钥，远程明文 HTTP 需单独确认风险。<button class="link-inline" id="btnOpenData">打开数据目录</button></p>
    </div>`;

    $('pvName').addEventListener('input', (event) => { editor.name = event.target.value; });
    $('pvURL').addEventListener('input', (event) => { editor.baseURL = event.target.value; syncInsecureHint(); });
    $('pvKey').addEventListener('input', (event) => { providersTab.key = event.target.value; });
    $('pvEnabled').addEventListener('change', (event) => { editor.enabled = event.target.checked; });
    const testSelect = $('pvTestModel');
    if (testSelect) testSelect.addEventListener('change', (event) => { providersTab.testModelID = event.target.value; });
    $('btnAddProvider').addEventListener('click', openNewProviderModal);
    $('btnSaveProvider').addEventListener('click', saveProvider);
    if ($('btnDetectModels')) $('btnDetectModels').addEventListener('click', runDetectModels);
    if ($('btnRemoveKey')) $('btnRemoveKey').addEventListener('click', confirmRemoveKey);
    if ($('btnDeleteProvider')) $('btnDeleteProvider').addEventListener('click', confirmDeleteProvider);
    if ($('btnTest')) $('btnTest').addEventListener('click', confirmTestConnection);
    $('btnOpenData').addEventListener('click', () => invoke('settings:openDataFolder'));
    main.querySelectorAll('[data-provider-id]').forEach((chip) => {
      chip.addEventListener('click', () => selectProvider(chip.dataset.providerId));
    });
    syncInsecureHint();
  }

  /** 地址变成远程明文 HTTP 时给出常驻警告（不重新渲染整页，避免输入丢焦点）。 */
  function syncInsecureHint() {
    const hint = $('pvInsecureHint');
    if (!hint) return;
    hint.classList.toggle('hidden', !isInsecureURL(providersTab.editor?.baseURL));
  }

  function refreshEditorFromState() {
    const fresh = state.providers.find((item) => item.id === providersTab.selectedID);
    if (fresh) providersTab.editor = { ...fresh };
  }

  async function saveProvider() {
    if (providersTab.saving || providersTab.testing) return;
    if (!(await confirmInsecure(providersTab.editor?.baseURL))) {
      providersTab.result = '已取消：该地址是远程明文 HTTP，需要确认风险后才能保存。';
      forceRender();
      return;
    }
    providersTab.saving = true;
    forceRender();
    const result = await invoke('settings:saveProvider', {
      provider: providersTab.editor, key: providersTab.key, removeKey: false, allowInsecure: true,
    });
    providersTab.saving = false;
    if (result.ok) {
      providersTab.key = '';
      providersTab.result = '配置已保存。';
      refreshEditorFromState();
      const has = await invoke('settings:hasProviderKey', { providerID: providersTab.selectedID });
      providersTab.hasKey = has.ok ? Boolean(has.data) : false;
    } else {
      providersTab.result = result.error || '保存失败';
    }
    forceRender();
  }

  function confirmRemoveKey() {
    openModal(`<div class="sheet">
      <h3 class="sheet-title">从本机移除 API Key？</h3>
      <p class="sheet-text">不会删除聊天记录，重新配置密钥后仍可继续使用。</p>
      <div class="modal-actions">
        <button class="plain-btn" data-modal-close>取消</button><span class="spacer"></span>
        <button class="ghost-btn danger" id="mkRemove">移除</button>
      </div>
    </div>`);
    $('mkRemove').addEventListener('click', async () => {
      closeModal();
      const result = await invoke('settings:saveProvider', {
        provider: providersTab.editor, key: '', removeKey: true,
      });
      if (result.ok) {
        providersTab.key = '';
        providersTab.hasKey = false;
        providersTab.result = '密钥已移除。';
        refreshEditorFromState();
      } else {
        providersTab.result = result.error || '移除失败';
      }
      forceRender();
    });
  }

  function confirmDeleteProvider() {
    openModal(`<div class="sheet">
      <h3 class="sheet-title">删除自定义服务商？</h3>
      <p class="sheet-text">将同时移除该服务商保存在本机的密钥。</p>
      <div class="modal-actions">
        <button class="plain-btn" data-modal-close>取消</button><span class="spacer"></span>
        <button class="ghost-btn danger" id="mkDeleteProvider">删除</button>
      </div>
    </div>`);
    $('mkDeleteProvider').addEventListener('click', async () => {
      closeModal();
      const id = providersTab.selectedID;
      const result = await invoke('settings:deleteProvider', { id });
      if (result.ok && result.data === true) {
        providersTab.selectedID = '';
        providersTab.editor = null;
        providersTab.result = '';
      } else if (result.ok) {
        providersTab.result = '服务商仍被模型或历史引用，无法删除。';
      } else {
        providersTab.result = result.error || '删除失败';
      }
      forceRender();
    });
  }

  async function confirmTestConnection() {
    const editor = providersTab.editor;
    if (!(await confirmInsecure(editor.baseURL))) return;
    const local = isLocalURL(editor.baseURL);
    openModal(`<div class="sheet">
      <h3 class="sheet-title">确认测试连接？</h3>
      <p class="sheet-text">${local
    ? `将向本机地址 ${esc(editor.baseURL)} 发送一次极短探活请求。`
    : `将向 ${esc(editor.baseURL)} 发送一次极短的 API 请求（max_tokens=1），可能会产生极小额账号费用。`}</p>
      <div class="modal-actions">
        <button class="plain-btn" data-modal-close>取消</button><span class="spacer"></span>
        <button class="primary-btn" id="mkTest">立即测试</button>
      </div>
    </div>`);
    $('mkTest').addEventListener('click', () => { closeModal(); runConnectionTest(); });
  }

  async function runConnectionTest() {
    const model = state.models.find((item) => item.id === providersTab.testModelID);
    if (!model || providersTab.testing) return;
    providersTab.testing = true;
    providersTab.result = `正在连接 ${providersTab.editor.name}…`;
    forceRender();
    const result = await invoke('settings:testConnection', {
      provider: providersTab.editor, model, pendingKey: providersTab.key, allowInsecure: true,
    });
    if (result.ok) providersTab.result = `连接成功 · 响应耗时 ${result.data} ms（模型：${model.modelID}）`;
    else providersTab.result = `连接失败：${result.error || '未知错误'}`;
    providersTab.testing = false;
    forceRender();
  }

  /** 按 model ID 粗略推断能力开关，用户仍可在模型配置里修改。 */
  function guessModelCapabilities(modelID) {
    const id = String(modelID || '').toLowerCase();
    return {
      supportsThinking: /reasoner|thinking|(^|[-_/])r1([-_/]|$)/.test(id),
      supportsVision: /vision|(^|[-_/])vl([-_/]|$)|omni|gpt-4o|gemini|claude-3/.test(id),
    };
  }

  async function createModelFromDetected(providerID, modelID) {
    const hasDefault = state.models.some((model) => model.isDefault && model.enabled);
    const caps = guessModelCapabilities(modelID);
    return invoke('settings:saveModel', {
      model: {
        id: randomID(), providerID, name: modelID, modelID,
        enabled: true, isDefault: !hasDefault,
        supportsThinking: caps.supportsThinking, supportsVision: caps.supportsVision,
      },
    });
  }

  async function runDetectModels() {
    if (providersTab.saving || providersTab.testing || providersTab.detecting) return;
    const provider = { ...providersTab.editor };
    if (!(await confirmInsecure(provider.baseURL))) {
      providersTab.result = '已取消：该地址是远程明文 HTTP，需要确认风险后才能检测模型。';
      forceRender();
      return;
    }
    providersTab.detecting = true;
    providersTab.result = '正在检测可用模型…';
    forceRender();
    const result = await invoke('settings:listModels', { provider, pendingKey: providersTab.key, allowInsecure: true });
    providersTab.detecting = false;
    if (result.ok) {
      const models = Array.isArray(result.data) ? result.data : [];
      providersTab.result = models.length ? `检测到 ${models.length} 个可用模型。` : '服务商没有返回可用模型。';
      forceRender();
      if (models.length) openDetectedModelPicker(provider, models);
    } else {
      providersTab.result = `检测失败：${result.error || '未知错误'}`;
      forceRender();
    }
  }

  function openDetectedModelPicker(provider, models) {
    const added = new Set(state.models.filter((model) => model.providerID === provider.id).map((model) => model.modelID));
    let filter = '';
    openModal(`<div class="sheet model-picker">
      <h3 class="sheet-title">检测到 ${models.length} 个可用模型</h3>
      <p class="sheet-text">${esc(provider.name || provider.baseURL)} 返回的模型列表。点击“添加”即加入模型配置并启用，之后可在聊天页顶部快速切换。</p>
      <div class="pick-search"><input class="field" id="mpFilter" type="text" placeholder="搜索模型 ID…" spellcheck="false" /></div>
      <div class="pick-list" id="mpList"></div>
      <div class="modal-actions">
        <span class="pick-count" id="mpCount"></span><span class="spacer"></span>
        <button class="primary-btn" data-modal-close>完成</button>
      </div>
    </div>`);
    const listEl = $('mpList');
    const countEl = $('mpCount');
    function renderList() {
      const needle = filter.trim().toLowerCase();
      const visible = models.filter((id) => !needle || id.toLowerCase().includes(needle));
      const remaining = visible.filter((id) => !added.has(id)).length;
      countEl.textContent = remaining ? `未添加 ${remaining} 个` : '已全部添加';
      if (!visible.length) {
        listEl.innerHTML = '<div class="pick-empty">没有匹配的模型</div>';
        return;
      }
      listEl.innerHTML = visible.map((id) => `<div class="pick-row">
        <span class="pick-id" title="${esc(id)}">${esc(id)}</span>
        ${added.has(id)
    ? '<span class="tag ink">已添加</span>'
    : `<button class="ghost-btn pick-add" data-pick-id="${esc(id)}">${icon('plus', 10)} 添加</button>`}
      </div>`).join('');
    }
    listEl.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-pick-id]');
      if (!button || button.disabled) return;
      const id = button.dataset.pickId;
      button.disabled = true;
      const result = await createModelFromDetected(provider.id, id);
      if (result.ok) {
        added.add(id);
        renderList();
      } else {
        button.disabled = false;
        countEl.textContent = result.error || '添加失败';
      }
    });
    $('mpFilter').addEventListener('input', (event) => { filter = event.target.value; renderList(); });
    renderList();
    $('mpFilter').focus();
  }

  function openNewProviderModal() {
    const draft = { name: '', baseURL: 'https://', key: '' };
    openModal(`<div class="sheet">
      <h3 class="sheet-title">添加自定义服务商</h3>
      <p class="sheet-text" style="margin-bottom:12px">兼容 OpenAI Chat Completions 协议；本机 Ollama / LM Studio 与内网自建服务可用 HTTP（远程明文 HTTP 需确认风险）。</p>
      <div class="quick-fill">
        <button class="ghost-btn" id="npOllama">填 Ollama 本机</button>
        <button class="ghost-btn" id="npLmStudio">填 LM Studio 本机</button>
      </div>
      <div class="field-group"><input class="field" id="npName" type="text" placeholder="服务商名称（如 OpenRouter / Ollama）" /></div>
      <div class="field-group"><input class="field" id="npURL" type="text" placeholder="Base URL（如 https://…/v1 或 http://localhost:11434/v1）" spellcheck="false" /></div>
      <div class="insecure-box hidden" id="npInsecureBox">
        <p class="sheet-text">${INSECURE_NOTICE}</p>
        <label class="check-row"><span>我已知晓风险，仍要使用该地址</span><input type="checkbox" class="switch" id="npInsecureAck" /></label>
      </div>
      <div class="field-group"><input class="field" id="npKey" type="password" placeholder="API Key（本机模型可留空）" autocomplete="off" /></div>
      <div class="error-line hidden" id="npError"></div>
      <div class="modal-actions">
        <button class="plain-btn" data-modal-close>取消</button><span class="spacer"></span>
        <button class="primary-btn" id="npAdd">添加</button>
      </div>
    </div>`);
    const nameInput = $('npName');
    const urlInput = $('npURL');
    const keyInput = $('npKey');
    urlInput.value = draft.baseURL;
    const ackBox = $('npInsecureAck');
    const insecureBox = $('npInsecureBox');
    const addButton = $('npAdd');
    // 弹窗内不能再套弹窗（会顶掉当前表单），所以这里用内联警告 + 勾选确认。
    const syncInsecure = () => {
      const base = normalizeURLInput(urlInput.value);
      const insecure = isInsecureURL(base);
      insecureBox.classList.toggle('hidden', !insecure);
      if (!insecure) ackBox.checked = false;
      addButton.disabled = insecure && !ackBox.checked;
      // 在这里确认过就记住，之后在编辑区「检测模型 / 测试连接 / 保存」不再重复追问。
      if (insecure && ackBox.checked) insecureApproved.add(base);
      else insecureApproved.delete(base);
    };
    nameInput.addEventListener('input', () => { draft.name = nameInput.value; });
    urlInput.addEventListener('input', () => { draft.baseURL = urlInput.value; syncInsecure(); });
    keyInput.addEventListener('input', () => { draft.key = keyInput.value; });
    ackBox.addEventListener('change', syncInsecure);
    $('npOllama').addEventListener('click', () => { nameInput.value = 'Ollama 本机'; urlInput.value = 'http://localhost:11434/v1'; draft.name = nameInput.value; draft.baseURL = urlInput.value; syncInsecure(); });
    $('npLmStudio').addEventListener('click', () => { nameInput.value = 'LM Studio'; urlInput.value = 'http://localhost:1234/v1'; draft.name = nameInput.value; draft.baseURL = urlInput.value; syncInsecure(); });
    syncInsecure();
    let saving = false;
    $('npAdd').addEventListener('click', async () => {
      if (saving) return;
      const insecure = isInsecureURL(urlInput.value);
      if (insecure && !ackBox.checked) {
        const line = $('npError');
        if (line) {
          line.textContent = '该地址是远程明文 HTTP，请先勾选「我已知晓风险」再添加。';
          line.classList.remove('hidden');
        }
        return;
      }
      saving = true;
      addButton.disabled = true;
      const id = `custom-${randomHex(8)}`;
      const record = { id, kind: 'custom', name: draft.name, baseURL: normalizeURLInput(draft.baseURL), enabled: true };
      const result = await invoke('settings:saveProvider', {
        provider: record, key: draft.key, removeKey: false, allowInsecure: true,
      });
      saving = false;
      if (result.ok) {
        closeModal();
        providersTab.selectedID = id;
        providersTab.editor = null;
        forceRender();
      } else {
        const errorLine = $('npError');
        if (errorLine) {
          errorLine.textContent = result.error || '添加失败';
          errorLine.classList.remove('hidden');
        }
        if ($('npAdd')) $('npAdd').disabled = false;
      }
    });
    nameInput.focus();
  }

  // ================= 模型页 =================
  function renderModels() {
    const main = $('main');
    main.innerHTML = `<div class="tab">
      <div class="tab-head">
        <div>
          <h2 class="tab-title">选择思考的搭档</h2>
          <p class="tab-sub">模型 ID 以账号已开通或本机已下载的模型为准，可随时编辑。</p>
        </div>
      </div>
      <div class="card-list">
        ${state.models.map((model) => {
    const provider = state.providers.find((item) => item.id === model.providerID);
    return `<button class="model-card" data-model-id="${esc(model.id)}">
            <span class="model-main">
              <span class="model-name-row">
                <span class="model-name">${esc(model.name)}</span>
                ${model.isDefault ? '<span class="tag ink">默认</span>' : ''}
                ${model.supportsThinking ? '<span class="tag">思考</span>' : ''}
                ${model.supportsVision ? '<span class="tag">识图</span>' : ''}
                ${!model.enabled ? '<span class="tag faint">已停用</span>' : ''}
              </span>
              <span class="model-sub">${esc(provider?.name || '')}  ·  ${esc(model.modelID)}</span>
            </span>
            <span class="card-pencil">${icon('pencil', 11)}</span>
          </button>`;
  }).join('') || '<p class="tab-foot">还没有模型，点击下方按钮添加。</p>'}
      </div>
      <div><button class="ghost-btn" id="btnAddModel">${icon('plus', 12)} 添加模型</button></div>
      <p class="tab-foot">删除模型时会保留全部历史对话，引用它的对话会自动切换到其他可用模型；模型也可随时修改所属服务商、名称与能力开关。</p>
    </div>`;
    $('btnAddModel').addEventListener('click', () => {
      const currentProvider = state.selectedModel?.providerID;
      const defaultProvider = (currentProvider && state.providers.some((item) => item.id === currentProvider) ? currentProvider : null)
        || state.providers.find((item) => item.id === 'deepseek')?.id
        || state.providers[0]?.id || '';
      openModelEditor({
        id: randomID(), providerID: defaultProvider, name: '', modelID: '',
        enabled: true, isDefault: false, supportsThinking: false, supportsVision: false,
      });
    });
    main.querySelectorAll('[data-model-id]').forEach((card) => {
      card.addEventListener('click', () => {
        const model = state.models.find((item) => item.id === card.dataset.modelId);
        if (model) openModelEditor(model);
      });
    });
  }

  function openModelEditor(original) {
    const draft = { ...original };
    const isExisting = state.models.some((item) => item.id === draft.id);
    openModal(`<div class="sheet">
      <h3 class="sheet-title" style="font-size:18px">模型配置</h3>
      <div class="field-group">
        <label class="field-label">服务商</label>
        <select class="field" id="meProvider">
          ${state.providers.map((item) => `<option value="${esc(item.id)}" ${item.id === draft.providerID ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}
        </select>
      </div>
      <div class="field-group"><input class="field" id="meName" type="text" placeholder="显示名称" value="${esc(draft.name)}" /></div>
      <div class="field-group">
        <label class="field-label" for="meModelID">model ID（可手动填写，或从服务商检测后选择）</label>
        <div class="inline-field">
          <input class="field" id="meModelID" type="text" placeholder="如 deepseek-chat / qwen2.5:7b" value="${esc(draft.modelID)}" spellcheck="false" />
          <button class="ghost-btn" id="meDetect" type="button">${icon('refresh', 12)} 获取列表</button>
        </div>
        <div class="pick-panel hidden" id="mePickPanel">
          <input class="field" id="mePickFilter" type="text" placeholder="搜索模型 ID…" spellcheck="false" />
          <div class="pick-list" id="mePickList"></div>
          <div class="hint" id="mePickStatus"></div>
        </div>
      </div>
      <label class="check-row"><span>启用模型</span><input type="checkbox" class="switch" id="meEnabled" ${draft.enabled ? 'checked' : ''} /></label>
      <label class="check-row"><span>作为新对话的默认模型</span><input type="checkbox" class="switch" id="meDefault" ${draft.isDefault ? 'checked' : ''} ${draft.enabled ? '' : 'disabled'} /></label>
      <label class="check-row"><span>支持深度思考（thinking 参数）</span><input type="checkbox" class="switch" id="meThinking" ${draft.supportsThinking ? 'checked' : ''} /></label>
      <label class="check-row"><span>支持图片输入（Vision 多模态）</span><input type="checkbox" class="switch" id="meVision" ${draft.supportsVision ? 'checked' : ''} /></label>
      <p class="hint" style="margin-top:10px">开启 thinking 后可在输入框切换思考模式；若服务商不接受 thinking 字段请关闭。DeepSeek 官方接口的模型还支持联网搜索与阅读链接：聊天输入框的「联网」开关默认开启，搜索与抓取由服务端完成（工具本身不计费，只计模型 Token）；若某个模型或账号不支持，会自动关闭并重新回答。</p>
      <div class="error-line hidden" id="meError"></div>
      <div class="modal-actions">
        ${isExisting ? `<button class="ghost-btn danger" id="meDelete" type="button">删除模型</button>` : ''}
        <span class="spacer"></span>
        <button class="plain-btn" data-modal-close>取消</button>
        <button class="primary-btn" id="meSave">保存</button>
      </div>
    </div>`);
    if (isExisting) {
      $('meDelete').addEventListener('click', () => confirmDeleteModel(original));
    }
    $('meProvider').addEventListener('change', (event) => { draft.providerID = event.target.value; });
    $('meName').addEventListener('input', (event) => { draft.name = event.target.value; });
    $('meModelID').addEventListener('input', (event) => { draft.modelID = event.target.value; });
    $('meDetect').addEventListener('click', async () => {
      const provider = state.providers.find((item) => item.id === draft.providerID);
      const button = $('meDetect');
      const panel = $('mePickPanel');
      const list = $('mePickList');
      const status = $('mePickStatus');
      if (!provider || button.disabled) return;
      panel.classList.remove('hidden');
      list.innerHTML = '';
      status.textContent = `正在向 ${provider.name} 检测可用模型…`;
      const previousLabel = button.innerHTML;
      button.disabled = true;
      button.innerHTML = `${icon('refresh', 12)} 获取中…`;
      const result = await invoke('settings:listModels', { provider, pendingKey: '' });
      if (!$('meDetect')) return; // 检测期间弹窗已关闭
      button.disabled = false;
      button.innerHTML = previousLabel;
      if (!result.ok) {
        status.textContent = `检测失败：${result.error || '未知错误'}`;
        return;
      }
      const ids = Array.isArray(result.data) ? result.data : [];
      let filter = '';
      const renderPickList = () => {
        const needle = filter.trim().toLowerCase();
        const visible = ids.filter((id) => !needle || id.toLowerCase().includes(needle));
        status.textContent = visible.length
          ? `共 ${ids.length} 个模型，点击一项即可填入${visible.length > 200 ? '（仅显示前 200 项，可用搜索缩小范围）' : ''}`
          : '没有匹配的模型';
        list.innerHTML = visible.slice(0, 200).map((id) => `<button class="pick-option" type="button" data-pick-model="${esc(id)}">${esc(id)}</button>`).join('');
      };
      $('mePickFilter').addEventListener('input', (event) => { filter = event.target.value; renderPickList(); });
      list.addEventListener('click', (event) => {
        const item = event.target.closest('[data-pick-model]');
        if (!item) return;
        const id = item.dataset.pickModel;
        draft.modelID = id;
        if ($('meModelID')) $('meModelID').value = id;
        if ($('meName') && !String(draft.name).trim()) {
          draft.name = id;
          $('meName').value = id;
        }
        panel.classList.add('hidden');
      });
      renderPickList();
    });
    $('meEnabled').addEventListener('change', (event) => {
      draft.enabled = event.target.checked;
      const def = $('meDefault');
      def.disabled = !draft.enabled;
      if (!draft.enabled) { def.checked = false; draft.isDefault = false; }
    });
    $('meDefault').addEventListener('change', (event) => { draft.isDefault = event.target.checked; });
    $('meThinking').addEventListener('change', (event) => { draft.supportsThinking = event.target.checked; });
    $('meVision').addEventListener('change', (event) => { draft.supportsVision = event.target.checked; });
    let saving = false;
    $('meSave').addEventListener('click', async () => {
      if (saving) return;
      saving = true;
      $('meSave').disabled = true;
      const result = await invoke('settings:saveModel', { model: draft });
      saving = false;
      if (result.ok) {
        closeModal();
      } else {
        const errorLine = $('meError');
        if (errorLine) {
          errorLine.textContent = result.error || '保存失败';
          errorLine.classList.remove('hidden');
        }
        if ($('meSave')) $('meSave').disabled = false;
      }
    });
    $('meName').focus();
  }

  function confirmDeleteModel(model) {
    openModal(`<div class="sheet">
      <h3 class="sheet-title">删除模型「${esc(model.name)}」？</h3>
      <p class="sheet-text">模型配置将从列表移除；已有历史对话会保留，并自动改用其他可用模型继续。此操作不可撤销。</p>
      <div class="error-line hidden" id="mdError"></div>
      <div class="modal-actions">
        <button class="plain-btn" data-modal-close>取消</button><span class="spacer"></span>
        <button class="ghost-btn danger" id="mdConfirm">删除</button>
      </div>
    </div>`);
    let deleting = false;
    $('mdConfirm').addEventListener('click', async () => {
      if (deleting) return;
      deleting = true;
      $('mdConfirm').disabled = true;
      const result = await invoke('settings:deleteModel', { id: model.id });
      deleting = false;
      if (result.ok) {
        closeModal();
        return;
      }
      const errorLine = $('mdError');
      if (errorLine) {
        errorLine.textContent = result.error || '删除失败';
        errorLine.classList.remove('hidden');
      }
      if ($('mdConfirm')) $('mdConfirm').disabled = false;
    });
  }

  // ================= 指令页 =================
  function renderPrompts() {
    const main = $('main');
    main.innerHTML = `<div class="tab">
      <div class="tab-head">
        <div>
          <h2 class="tab-title">轻量快捷指令</h2>
          <p class="tab-sub">在输入框敲 / 快速填入常用提问前缀，置顶项会展示在欢迎页。</p>
        </div>
      </div>
      <div class="card-list">
        ${state.prompts.map((item) => `<div class="prompt-row">
          <span class="prompt-icon">${icon(item.symbol, 14)}</span>
          <span class="prompt-main">
            <span class="prompt-top">
              <span class="prompt-cmd">/${esc(item.slashCommand)}</span>
              <span class="prompt-title">${esc(item.title)}</span>
              ${item.pinnedToWelcome ? '<span class="tag">欢迎页</span>' : ''}
            </span>
            <span class="prompt-tpl">${esc(String(item.template).replace(/\n/g, ' '))}</span>
          </span>
          <button class="quiet-btn" data-edit-prompt="${esc(item.id)}" title="编辑">${icon('pencil', 12)}</button>
          <button class="quiet-btn" data-delete-prompt="${esc(item.id)}" title="删除">${icon('trash', 12)}</button>
        </div>`).join('')}
      </div>
      <div class="list-actions">
        <button class="ghost-btn" id="btnAddPrompt">${icon('plus', 12)} 添加指令</button>
        <span class="spacer"></span>
        <button class="plain-btn" id="btnResetPrompts">恢复默认模板</button>
      </div>
    </div>`;
    $('btnAddPrompt').addEventListener('click', () => openPromptEditor({
      id: randomID(), title: '', subtitle: '', slashCommand: '', symbol: 'sparkles',
      template: '', pinnedToWelcome: false, sortOrder: state.prompts.length,
    }));
    $('btnResetPrompts').addEventListener('click', confirmResetPrompts);
    main.querySelectorAll('[data-edit-prompt]').forEach((button) => {
      button.addEventListener('click', () => {
        const prompt = state.prompts.find((item) => item.id === button.dataset.editPrompt);
        if (prompt) openPromptEditor(prompt);
      });
    });
    main.querySelectorAll('[data-delete-prompt]').forEach((button) => {
      button.addEventListener('click', () => invoke('settings:deletePrompt', { id: button.dataset.deletePrompt }));
    });
  }

  function confirmResetPrompts() {
    openModal(`<div class="sheet">
      <h3 class="sheet-title">恢复默认快捷指令？</h3>
      <p class="sheet-text">将用内置的 4 条默认指令替换当前指令列表。</p>
      <div class="modal-actions">
        <button class="plain-btn" data-modal-close>取消</button><span class="spacer"></span>
        <button class="ghost-btn danger" id="mkReset">恢复</button>
      </div>
    </div>`);
    $('mkReset').addEventListener('click', () => { closeModal(); invoke('settings:resetPrompts'); });
  }

  function openPromptEditor(original) {
    const draft = { ...original };
    openModal(`<div class="sheet">
      <h3 class="sheet-title" style="font-size:18px">快捷指令</h3>
      <div class="inline-row" style="margin-bottom:12px">
        <input class="field" id="peTitle" type="text" placeholder="标题（如 翻译成英文）" value="${esc(draft.title)}" />
        <input class="field narrow" id="peCmd" type="text" placeholder="触发词（不含 /）" value="${esc(draft.slashCommand)}" spellcheck="false" />
      </div>
      <div class="field-group"><input class="field" id="peSubtitle" type="text" placeholder="副标题（可选，用于欢迎页展示）" value="${esc(draft.subtitle)}" /></div>
      <div class="symbol-row">
        <span class="field-label" style="margin-right:2px">图标</span>
        ${PROMPT_SYMBOLS.map((sym) => `<button class="symbol-btn ${draft.symbol === sym ? 'selected' : ''}" data-symbol="${sym}" title="${sym}">${icon(sym, 12)}</button>`).join('')}
      </div>
      <div class="field-group" style="margin-top:10px">
        <label class="field-label">填入输入框的前缀内容</label>
        <textarea class="field modal-textarea" id="peTemplate" spellcheck="false">${esc(draft.template)}</textarea>
      </div>
      <label class="check-row"><span>置顶为欢迎页卡片（最多显示 4 张）</span><input type="checkbox" class="switch" id="pePinned" ${draft.pinnedToWelcome ? 'checked' : ''} /></label>
      <div class="error-line hidden" id="peError"></div>
      <div class="modal-actions">
        <button class="plain-btn" data-modal-close>取消</button><span class="spacer"></span>
        <button class="primary-btn" id="peSave">保存</button>
      </div>
    </div>`);
    $('peTitle').addEventListener('input', (event) => { draft.title = event.target.value; });
    $('peCmd').addEventListener('input', (event) => { draft.slashCommand = event.target.value; });
    $('peSubtitle').addEventListener('input', (event) => { draft.subtitle = event.target.value; });
    $('peTemplate').addEventListener('input', (event) => { draft.template = event.target.value; });
    $('pePinned').addEventListener('change', (event) => { draft.pinnedToWelcome = event.target.checked; });
    $('modalLayer').querySelectorAll('[data-symbol]').forEach((button) => {
      button.addEventListener('click', () => {
        draft.symbol = button.dataset.symbol;
        $('modalLayer').querySelectorAll('[data-symbol]').forEach((other) => {
          other.classList.toggle('selected', other.dataset.symbol === draft.symbol);
        });
      });
    });
    let saving = false;
    $('peSave').addEventListener('click', async () => {
      if (saving) return;
      saving = true;
      $('peSave').disabled = true;
      const result = await invoke('settings:savePrompt', { prompt: draft });
      saving = false;
      if (result.ok) {
        closeModal();
      } else {
        const errorLine = $('peError');
        if (errorLine) {
          errorLine.textContent = result.error || '保存失败';
          errorLine.classList.remove('hidden');
        }
        if ($('peSave')) $('peSave').disabled = false;
      }
    });
    $('peTitle').focus();
  }

  // ================= 外观页 =================
  function syncScaleSlider() {
    const slider = $('scaleSlider');
    if (!slider || !state) return;
    if (document.activeElement === slider) return;
    const value = String(state.textScale);
    if (slider.value !== value) slider.value = value;
    const label = $('scaleVal');
    if (label) label.textContent = `${Math.round(state.textScale * 100)}%`;
  }

  function renderAppearance() {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const main = $('main');
    const cards = api.themeInfo.map((meta) => {
      const themeID = meta.id;
      const resolved = api.getTheme(themeID, prefersDark);
      const selected = state.theme === themeID;
      return `<button class="theme-card ${selected ? 'selected' : ''}" data-theme-id="${themeID}">
        <span class="theme-preview" style="background:${resolved.palette.solidBackground}">${mark(24, resolved.palette.accent)}</span>
        <span class="theme-body">
          <span class="theme-title">${esc(meta.title)}</span>
          <span class="theme-sub">${esc(meta.subtitle)}</span>
        </span>
        <span class="theme-radio ${selected ? 'checked' : ''}">${selected ? icon('check', 12) : ''}</span>
      </button>`;
    }).join('');
    main.innerHTML = `<div class="tab">
      <div class="tab-head">
        <div>
          <h2 class="tab-title">留一个喜欢的角落</h2>
          <p class="tab-sub">三个气质，同一种安静陪伴。</p>
        </div>
      </div>
      <div class="theme-list">${cards}</div>
      <div class="scale-row">
        <span>聊天字号</span>
        <input type="range" id="scaleSlider" min="1" max="1.4" step="0.1" value="${state.textScale}" />
        <span class="scale-val" id="scaleVal">${Math.round(state.textScale * 100)}%</span>
      </div>
      <p class="tab-foot">极光玻璃跟随 Windows 深浅模式；暖纸奶油与午夜石墨使用各自的明暗配色。</p>
    </div>`;
    main.querySelectorAll('[data-theme-id]').forEach((card) => {
      card.addEventListener('click', () => invoke('settings:setPreference', { key: 'theme', value: card.dataset.themeId }));
    });
    const slider = $('scaleSlider');
    slider.addEventListener('input', () => {
      const value = Math.round(Number(slider.value) * 10) / 10;
      $('scaleVal').textContent = `${Math.round(value * 100)}%`;
      document.body.style.setProperty('--text-scale', String(value));
      invoke('settings:setPreference', { key: 'textScale', value });
    });
  }

  // ================= 通用页 =================
  function renderGeneral() {
    const main = $('main');
    const shortcut = state;
    const login = state.loginStatus || { openAtLogin: false, supported: false, message: '' };
    main.innerHTML = `<div class="tab">
      <div class="tab-head">
        <div>
          <h2 class="tab-title">随时可达，不打扰</h2>
          <p class="tab-sub">无需辅助功能权限，不占用任务栏。</p>
        </div>
      </div>
      <label class="toggle-row"><span>锁定悬浮图标位置</span><input type="checkbox" class="switch" id="tgIconLocked" ${state.iconLocked ? 'checked' : ''} /></label>
      <p class="hint" style="margin:0">默认距屏幕工作区右边和底边各 12px（位于任务栏上方）；解锁后可拖动。</p>
      <div><button class="ghost-btn" id="btnResetIcon">恢复到屏幕右下角</button></div>
      <div class="divider-line"></div>
      <div class="shortcut-row">
        <span>全局快捷键</span><span class="spacer"></span>
        <select class="field select" id="selModifiers">
          ${MODIFIER_OPTIONS.map((opt) => `<option value="${opt.value}" ${shortcut.shortcutModifiers === opt.value ? 'selected' : ''}>${opt.label}</option>`).join('')}
        </select>
        <select class="field select" id="selKey">
          ${KEY_OPTIONS.map((opt) => `<option value="${opt.value}" ${shortcut.shortcutKey === opt.value ? 'selected' : ''}>${opt.label}</option>`).join('')}
        </select>
      </div>
      ${state.shortcutError ? `<div class="error-line">${esc(state.shortcutError)}</div>` : ''}
      <p class="hint" style="margin:0">应用内快捷键：Ctrl+N 新建 · Ctrl+\\ 侧栏 · Ctrl+F 搜索 · Ctrl+M 模型 · Ctrl+Shift+P 固定 · Ctrl+K 新上下文 · Ctrl+, 设置</p>
      <div class="divider-line"></div>
      <label class="toggle-row"><span>登录时启动 CornerTalk</span><input type="checkbox" class="switch" id="tgLogin" ${login.openAtLogin ? 'checked' : ''} ${login.supported ? '' : 'disabled'} /></label>
      <p class="hint" style="margin:0">${esc(login.message || '')}</p>
      <div><button class="ghost-btn" id="btnOpenStartup">打开系统启动设置</button></div>
      <div class="error-line hidden" id="loginError"></div>
      <div class="divider-line"></div>
      <p class="tab-foot">在其他应用中选中文本后，可用命令行「CornerTalk.exe --send "文本"」或打开「cornertalk://send?text=…」将文本带入草稿并唤起聊天窗口（对应 macOS 版「服务 → 发送到 CornerTalk」）。</p>
    </div>`;
    $('tgIconLocked').addEventListener('change', (event) => {
      invoke('settings:setPreference', { key: 'iconLocked', value: event.target.checked });
    });
    $('btnResetIcon').addEventListener('click', () => invoke('settings:resetIconPosition'));
    $('selModifiers').addEventListener('change', (event) => {
      invoke('settings:setPreference', { key: 'shortcutModifiers', value: event.target.value });
    });
    $('selKey').addEventListener('change', (event) => {
      invoke('settings:setPreference', { key: 'shortcutKey', value: event.target.value });
    });
    $('tgLogin').addEventListener('change', async (event) => {
      const desired = event.target.checked;
      const result = await invoke('settings:setLogin', { enabled: desired });
      if (!result.ok) {
        event.target.checked = !desired;
        const line = $('loginError');
        if (line) {
          line.textContent = result.error || '设置失败';
          line.classList.remove('hidden');
        }
      }
    });
    $('btnOpenStartup').addEventListener('click', () => invoke('settings:openLoginSettings'));
  }
})();

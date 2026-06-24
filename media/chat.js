(function () {
  const vscode = acquireVsCodeApi();

  const messagesEl = document.getElementById('messages');
  const inputEl = document.getElementById('input');
  const sendBtn = document.getElementById('send');
  const suggestMenu = document.getElementById('suggest-menu');
  const sessionBtn = document.getElementById('session-btn');
  const sessionLabel = document.getElementById('session-label');
  const agentBtn = document.getElementById('agent-btn');
  const agentNameEl = document.getElementById('agent-name');
  const agentMenu = document.getElementById('agent-menu');
  const sessionMenu = document.getElementById('session-menu');
  const systemBannerEl = document.getElementById('system-banner');
  const todoDockEl = document.getElementById('todo-dock');
  const todoDockToggleEl = document.getElementById('todo-dock-toggle');
  const todoDockMetaEl = document.getElementById('todo-dock-meta');
  const todoDockBodyEl = document.getElementById('todo-dock-body');
  const connectBtn = document.getElementById('connect-btn');
  const attachmentPreview = document.getElementById('attachment-preview');
  const statusDot = document.getElementById('status-dot');
  const attachBtn = document.getElementById('attach-btn');
  const attachPopover = document.getElementById('attach-popover');
  const toolsBtn = document.getElementById('tools-btn');
  const modelBtn = document.getElementById('model-btn');
  const modelBtnLabel = document.getElementById('model-btn-label');
  const toolsPopover = document.getElementById('tools-popover');
  const modelPopover = document.getElementById('model-popover');

  let connected = false;
  let busy = false;
  let cancelling = false;
  let crashed = false;
  let sessionId = null;
  let sessionTitle = null;
  let sessionCwd = null;
  let currentTurn = null;
  let assistantEl = null;
  let replayAssistantEl = null;
  let replayAssistantText = '';
  let commands = [];
  let skills = [];
  let mcpServers = [];
  let agents = [];
  let modes = [];
  let models = [];
  let providers = [];
  let features = {};
  let modelSummary = 'Model';
  let agentName = 'Agent';
  let contextFiles = [];
  let suggestItems = [];
  let suggestIndex = 0;
  let sessionPicker = { connected: false, sessions: [], canFork: false, canDelete: false, canLogout: false, hasMore: false, canClearLocal: false };
  let pendingAttachments = [];
  let pendingPermissionRequests = [];
  let todoDockCollapsed = false;

  const persistedState = vscode.getState();
  if (persistedState?.messagesHtml) {
    messagesEl.innerHTML = persistedState.messagesHtml;
    if (typeof persistedState.scrollTop === 'number') {
      messagesEl.scrollTop = persistedState.scrollTop;
    }
  }

  function persistViewState() {
    vscode.setState({
      messagesHtml: messagesEl.innerHTML,
      scrollTop: messagesEl.scrollTop,
      todoDockCollapsed,
    });
  }

  if (typeof persistedState?.todoDockCollapsed === 'boolean') {
    todoDockCollapsed = persistedState.todoDockCollapsed;
  }

  function iconUse(id, className) {
    return (
      '<svg class="' +
      (className || 'ui-icon') +
      '" viewBox="0 0 16 16" aria-hidden="true"><use href="#' +
      id +
      '"/></svg>'
    );
  }

  function attachmentKindIconId(kind) {
    if (kind === 'image') return 'acp-icon-image';
    if (kind === 'audio') return 'acp-icon-audio';
    if (kind === 'text-file') return 'acp-icon-file-text';
    return 'acp-icon-file-binary';
  }

  function attachmentIconHtml(kind) {
    return iconUse(attachmentKindIconId(kind), 'ui-icon attachment-kind-icon');
  }

  function createTurn() {
    const turn = document.createElement('div');
    turn.className = 'turn';

    const meta = document.createElement('div');
    meta.className = 'turn-meta hidden';
    meta.innerHTML = '<span class="turn-phase"></span><span class="turn-context"></span>';
    turn.appendChild(meta);

    const body = document.createElement('div');
    body.className = 'turn-body';
    turn.appendChild(body);

    const activity = document.createElement('details');
    activity.className = 'turn-activity hidden';
    activity.open = false;
    activity.innerHTML =
      '<summary class="turn-activity-summary">' +
      '<span class="turn-activity-label">Working</span>' +
      '<span class="turn-activity-lead"></span>' +
      '<span class="turn-activity-meta"></span>' +
      '</summary>' +
      '<div class="turn-activity-content">' +
      '<div class="plan-list hidden"></div>' +
      '<details class="thought-details hidden"><summary>Thinking</summary><div class="thought-body"></div></details>' +
      '<div class="tool-list hidden"></div>' +
      '</div>';
    turn.appendChild(activity);

    const permissions = document.createElement('div');
    permissions.className = 'turn-permissions hidden';
    turn.appendChild(permissions);

    const edits = document.createElement('details');
    edits.className = 'turn-edits hidden';
    edits.open = true;
    edits.innerHTML =
      '<summary class="turn-edits-summary">' +
      '<span class="turn-edits-label">Agent edits</span>' +
      '<span class="turn-edits-meta"></span>' +
      '</summary>' +
      '<div class="turn-edits-card">' +
      '<div class="turn-edits-card-head">' +
      '<div class="turn-edits-card-icon">' +
      iconUse('acp-icon-file-text') +
      '</div>' +
      '<div class="turn-edits-card-summary">' +
      '<div class="turn-edits-card-title"></div>' +
      '<div class="turn-edits-card-totals"></div>' +
      '</div>' +
      '<div class="turn-edits-card-actions">' +
      '<button type="button" class="message-action-btn" data-action="changes-undo">Undo</button>' +
      '<button type="button" class="message-action-btn" data-action="changes-review">Review</button>' +
      '</div>' +
      '</div>' +
      '<div class="turn-edits-list"></div>' +
      '<button type="button" class="turn-edits-more hidden" data-action="changes-toggle-more"></button>' +
      '</div>';
    turn.appendChild(edits);

    const state = {
      root: turn,
      meta,
      phaseEl: meta.querySelector('.turn-phase'),
      contextEl: meta.querySelector('.turn-context'),
      body,
      permissionList: permissions,
      edits,
      editsMeta: edits.querySelector('.turn-edits-meta'),
      editsTitle: edits.querySelector('.turn-edits-card-title'),
      editsTotals: edits.querySelector('.turn-edits-card-totals'),
      editsList: edits.querySelector('.turn-edits-list'),
      editsMore: edits.querySelector('.turn-edits-more'),
      activity,
      activityLabel: activity.querySelector('.turn-activity-label'),
      activityLead: activity.querySelector('.turn-activity-lead'),
      activityMeta: activity.querySelector('.turn-activity-meta'),
      planList: activity.querySelector('.plan-list'),
      thoughtDetails: activity.querySelector('.thought-details'),
      thoughtBody: activity.querySelector('.thought-body'),
      toolList: activity.querySelector('.tool-list'),
      tools: new Map(),
      editsByPath: new Map(),
      editsExpanded: false,
      editsUndone: false,
      undonePaths: new Set(),
      planEntries: [],
      hasThought: false,
      permissions: new Map(),
    };

    turn.__turnState = state;
    messagesEl.appendChild(turn);
    return state;
  }

  function ensureTurn() {
    if (currentTurn) return currentTurn;
    currentTurn = createTurn();
    return currentTurn;
  }

  function setTurnMeta(turnState, phase, context) {
    if (!turnState) return;
    const hasMeta = Boolean(phase || context);
    turnState.meta.classList.toggle('hidden', !hasMeta);
    turnState.phaseEl.textContent = phase || '';
    turnState.contextEl.textContent = context || '';
  }

  function createMessageActions(actions) {
    const bar = document.createElement('div');
    bar.className = 'message-actions';
    for (const action of actions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'message-action-btn';
      btn.textContent = action.label;
      btn.dataset.action = action.action;
      if (action.text) {
        btn.dataset.text = action.text;
      }
      bar.appendChild(btn);
    }
    return bar;
  }

  function createMessageBlock(role, text, actions) {
    const block = document.createElement('div');
    block.className = 'message-block ' + role;
    const content = document.createElement('div');
    content.className = role === 'user' ? 'msg-user' : 'msg-assistant';
    if (text) {
      content.textContent = text;
    }
    block.appendChild(content);
    if (actions?.length) {
      block.appendChild(createMessageActions(actions));
    }
    return { block, content };
  }

  function refreshTurnActivity(turnState) {
    if (!turnState) return;

    const tools = Array.from(turnState.tools.values());
    const totalTools = tools.length;
    const failedTools = tools.filter((tool) => /failed|error/i.test(tool.status || '')).length;
    const runningTools = tools.filter((tool) => /pending|progress|running|working/i.test(tool.status || '')).length;
    const planCount = turnState.planEntries.length;
    const hasThought = turnState.hasThought;
    const permissionCount = turnState.permissions.size;
    const hasActivity = totalTools > 0 || planCount > 0 || hasThought || permissionCount > 0;

    turnState.activity.classList.toggle('hidden', !hasActivity);
    if (!hasActivity) {
      return;
    }

    let label = 'Activity';
    if (failedTools > 0) {
      label = 'Needs attention';
    } else if (runningTools > 0 || busy) {
      label = 'Working';
    } else if (totalTools > 0) {
      label = 'Completed';
    }

    const lead = [];
    if (permissionCount > 0) {
      lead.push('approval needed');
    }
    if (tools.length > 0) {
      const distinctTitles = Array.from(new Set(tools.map((tool) => tool.title).filter(Boolean)));
      if (distinctTitles.length === 1) {
        lead.push(distinctTitles[0]);
      } else if (distinctTitles.length > 1) {
        lead.push(distinctTitles.slice(0, 2).join(', '));
      }
    }

    const meta = [];
    if (totalTools > 0) {
      meta.push(totalTools + ' tool' + (totalTools === 1 ? '' : 's'));
    }
    if (failedTools > 0) {
      meta.push(failedTools + ' failed');
    } else if (runningTools > 0) {
      meta.push(runningTools + ' running');
    }
    if (planCount > 0) {
      meta.push(planCount + ' step' + (planCount === 1 ? '' : 's'));
    }
    if (hasThought) {
      meta.push('thinking');
    }
    if (permissionCount > 0) {
      meta.push(permissionCount + ' approval' + (permissionCount === 1 ? '' : 's'));
    }

    turnState.activityLabel.textContent = label;
    turnState.activityLead.textContent = lead.join(' · ');
    turnState.activityMeta.textContent = meta.join(' · ');

    if (permissionCount > 0) {
      setTurnMeta(turnState, 'Waiting for approval', 'Review the pending permission before the turn can continue.');
    } else if (busy) {
      setTurnMeta(turnState, 'Working', sessionCwd ? `Workspace: ${sessionCwd}` : '');
    }
    persistViewState();
  }

  function countLines(text) {
    if (!text) return 0;
    return String(text).split('\n').length;
  }

  function summarizePlan(entries) {
    const pending = entries.filter((entry) => entry.status === 'pending').length;
    const active = entries.filter((entry) => entry.status === 'in_progress').length;
    const done = entries.filter((entry) => entry.status === 'completed').length;
    return { pending, active, done };
  }

  function refreshTodoDock() {
    const entries = currentTurn?.planEntries || [];
    const visibleEntries = entries.filter((entry) => entry.status !== 'completed');
    const stats = summarizePlan(entries);
    const hasEntries = entries.length > 0;

    todoDockEl.classList.toggle('hidden', !hasEntries);
    todoDockEl.classList.toggle('collapsed', todoDockCollapsed);
    todoDockToggleEl.setAttribute('aria-expanded', String(!todoDockCollapsed));

    if (!hasEntries) {
      todoDockMetaEl.textContent = '';
      todoDockBodyEl.innerHTML = '';
      persistViewState();
      return;
    }

    const meta = [];
    if (stats.active > 0) meta.push(stats.active + ' active');
    if (stats.pending > 0) meta.push(stats.pending + ' pending');
    if (!meta.length && stats.done > 0) meta.push(stats.done + ' done');
    todoDockMetaEl.textContent = meta.join(' · ');

    todoDockBodyEl.innerHTML = '';
    for (const entry of visibleEntries.length ? visibleEntries : entries) {
      const item = document.createElement('div');
      item.className = 'todo-dock-item ' + entry.status;
      item.textContent = entry.content;
      todoDockBodyEl.appendChild(item);
    }
    persistViewState();
  }

  function scrollToBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
    persistViewState();
  }

  let openPopover = null;

  function closePopovers() {
    agentMenu.classList.add('hidden');
    sessionMenu.classList.add('hidden');
    attachPopover.classList.add('hidden');
    toolsPopover.classList.add('hidden');
    modelPopover.classList.add('hidden');
    openPopover = null;
  }

  function togglePopover(name, panel, _anchor) {
    if (openPopover === name) {
      closePopovers();
      return;
    }
    closePopovers();
    panel.classList.remove('hidden');
    openPopover = name;
    if (name === 'tools') renderToolsPopover();
    if (name === 'model') renderModelPopover();
    if (name === 'agent') renderAgentMenu();
    if (name === 'session') renderSessionMenu();
    if (name === 'attach') renderAttachPopover();
  }

  function updateComposer() {
    const hasText = Boolean(inputEl.value.trim());
    const hasAttachments = pendingAttachments.length > 0;
    sendBtn.disabled = !busy && !hasText && !hasAttachments;
    if (attachBtn) attachBtn.disabled = busy;
    toolsBtn.disabled = busy;
    modelBtn.disabled = busy;

    agentNameEl.textContent = agentName;
    sessionLabel.textContent = sessionTitle || (sessionId ? sessionId + '…' : 'New chat');
    modelBtnLabel.textContent = modelSummary;

    toolsBtn.classList.toggle('hidden', !features.showTools);
    modelBtn.classList.toggle('hidden', !features.showModel);

    connectBtn.classList.toggle('hidden', connected || busy);

    attachBtn?.classList.toggle('hidden', !(
      features.attachImage || features.attachAudio || features.attachTextFile || features.attachBinaryFile
    ));

    statusDot.className = 'status-dot';
    if (cancelling) {
      statusDot.classList.add('cancelling');
      statusDot.title = 'Stopping…';
    } else if (busy) {
      statusDot.classList.add('busy');
      statusDot.title = 'Working';
    } else if (crashed) {
      statusDot.classList.add('crashed');
      statusDot.title = 'Agent crashed — send a message to reconnect';
    } else if (connected) {
      statusDot.classList.add('online');
      statusDot.title = 'Online';
    } else {
      statusDot.classList.add('offline');
      statusDot.title = 'Offline';
    }

    inputEl.placeholder = `Message ${agentName} — attach files, / commands`;
    sendBtn.classList.toggle('is-busy', busy);
    sendBtn.classList.toggle('is-cancelling', cancelling);
    sendBtn.textContent = busy ? '■' : '↑';
    sendBtn.title = busy ? (cancelling ? 'Stopping turn…' : 'Cancel turn') : 'Send (Enter)';
  }

  function renderAttachPopover() {
    attachPopover.innerHTML = '';
    const options = [];
    if (features.attachImage) {
      options.push({ label: 'Image', desc: 'PNG, JPEG, GIF, WebP…', kind: 'image' });
    }
    if (features.attachAudio) {
      options.push({ label: 'Audio', desc: 'MP3, WAV, OGG…', kind: 'audio' });
    }
    if (features.attachTextFile) {
      options.push({ label: 'Text / code file', desc: 'Embed file contents as context', kind: 'text-file' });
    }
    if (features.attachBinaryFile) {
      options.push({ label: 'Other file', desc: 'PDF, archive, binary as resource link', kind: 'binary-file' });
    }

    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'popover-item popover-item-with-icon';
      btn.innerHTML =
        attachmentIconHtml(opt.kind) +
        '<span class="popover-item-body">' +
        `<span class="popover-item-label">${escapeHtml(opt.label)}</span>` +
        `<span class="popover-item-desc">${escapeHtml(opt.desc)}</span>` +
        '</span>';
      btn.addEventListener('click', () => {
        closePopovers();
        vscode.postMessage({ type: 'pick-attach', kind: opt.kind });
      });
      attachPopover.appendChild(btn);
    }

    if (!options.length) {
      const empty = document.createElement('div');
      empty.className = 'popover-empty';
      empty.textContent = 'This agent does not support attachments';
      attachPopover.appendChild(empty);
    }
  }

  function autoResize() {
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(inputEl.scrollHeight, 220) + 'px';
  }

  function escapeHtml(value) {
    return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function showSystemBanner(kind, title, detail) {
    if (!systemBannerEl) return;
    systemBannerEl.className = 'system-banner ' + (kind || 'info');
    systemBannerEl.innerHTML =
      `<div class="system-banner-title">${escapeHtml(title || '')}</div>` +
      (detail ? `<div class="system-banner-detail">${escapeHtml(detail)}</div>` : '');
    systemBannerEl.classList.remove('hidden');
    persistViewState();
  }

  function clearSystemBanner() {
    if (!systemBannerEl) return;
    systemBannerEl.className = 'system-banner hidden';
    systemBannerEl.innerHTML = '';
    persistViewState();
  }

  function renderPermissionStats(request) {
    const parts = [];
    const fileCount = (request.changedFiles || []).length;
    if (fileCount > 0) {
      parts.push(fileCount === 1 ? request.changedFiles[0] : fileCount + ' files');
    }
    if (request.addedLines || request.removedLines) {
      parts.push('+' + (request.addedLines || 0) + ' -' + (request.removedLines || 0));
    }
    return parts.join(' · ');
  }

  function diffStatHtml(added, removed) {
    return `<span class="plus">+${added}</span> <span class="minus">-${removed}</span>`;
  }

  function renderPermissionRequests(requests) {
    pendingPermissionRequests = requests || [];
    if (!pendingPermissionRequests.length && !currentTurn) {
      return;
    }
    const turn = ensureTurn();
    turn.permissionList.innerHTML = '';
    turn.permissions.clear();
    turn.permissionList.classList.toggle('hidden', pendingPermissionRequests.length === 0);

    for (const request of pendingPermissionRequests) {
      turn.permissions.set(String(request.id), request);
      const card = document.createElement('details');
      card.className = 'permission-card';
      card.dataset.requestId = String(request.id);
      card.open = pendingPermissionRequests.length === 1;
      card.innerHTML =
        '<summary class="permission-card-head">' +
        '<div class="permission-card-main">' +
        `<div class="permission-card-title">${escapeHtml(request.title || 'Permission request')}</div>` +
        `<div class="permission-card-detail">${escapeHtml(request.detail || '')}</div>` +
        (renderPermissionStats(request)
          ? `<div class="permission-card-stats">${escapeHtml(renderPermissionStats(request))}</div>`
          : '') +
        '</div>' +
        '<div class="permission-card-badge">Review</div>' +
        '</summary>';

      const actions = document.createElement('div');
      actions.className = 'permission-actions';
      for (const option of request.options || []) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'permission-action-btn ' + (option.kind.startsWith('allow') ? 'allow' : 'deny');
        btn.textContent = option.label;
        btn.dataset.action = 'permission-select';
        btn.dataset.requestId = String(request.id);
        btn.dataset.optionId = option.optionId;
        btn.title = option.description || '';
        actions.appendChild(btn);
      }

      const secondary = document.createElement('div');
      secondary.className = 'permission-secondary';
      if (request.hasDiff) {
        const diffBtn = document.createElement('button');
        diffBtn.type = 'button';
        diffBtn.className = 'message-action-btn';
        diffBtn.textContent = 'Open diff';
        diffBtn.dataset.action = 'permission-open-diff';
        diffBtn.dataset.requestId = String(request.id);
        secondary.appendChild(diffBtn);
      }
      const settingsBtn = document.createElement('button');
      settingsBtn.type = 'button';
      settingsBtn.className = 'message-action-btn';
      settingsBtn.textContent = 'Permission settings';
      settingsBtn.dataset.action = 'permission-settings';
      secondary.appendChild(settingsBtn);

      card.appendChild(actions);
      card.appendChild(secondary);
      turn.permissionList.appendChild(card);
    }

    refreshTurnActivity(turn);
    if (!pendingPermissionRequests.length && !busy) {
      setTurnMeta(turn, 'Completed', turn.tools.size ? `${turn.tools.size} tools finished` : '');
    }
    scrollToBottom();
  }

  function refreshEdits(turnState) {
    if (!turnState) return;
    const edits = Array.from(turnState.editsByPath.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    turnState.edits.classList.toggle('hidden', edits.length === 0);
    turnState.editsList.innerHTML = '';
    if (!edits.length) {
      turnState.editsTitle.textContent = '';
      turnState.editsTotals.textContent = '';
      turnState.editsMeta.textContent = '';
      turnState.editsMore.classList.add('hidden');
      turnState.editsMore.textContent = '';
      persistViewState();
      return;
    }

    const visibleCount = turnState.editsExpanded ? edits.length : Math.min(edits.length, 3);

    for (const [path, edit] of edits.slice(0, visibleCount)) {
      const wasUndone = turnState.undonePaths.has(path);
      const row = document.createElement('div');
      row.className = 'edit-row' + (wasUndone ? ' is-undone' : '');
      row.innerHTML =
        `<button type="button" class="edit-row-main" data-action="change-open-diff" data-path="${escapeHtml(path)}" data-old-text="${escapeHtml(edit.oldText)}" data-new-text="${escapeHtml(edit.newText)}">` +
        `<span class="edit-row-path">${escapeHtml(path)}</span>` +
        `<span class="edit-row-stats">${diffStatHtml(edit.addedLines, edit.removedLines)}</span>` +
        '</button>' +
        '<div class="edit-row-actions">' +
        `<button type="button" class="message-action-btn" data-action="change-open-file" data-path="${escapeHtml(path)}">Open</button>` +
        `<button type="button" class="message-action-btn" data-action="change-undo-file" data-path="${escapeHtml(path)}" data-old-text="${escapeHtml(edit.oldText)}"${wasUndone ? ' disabled' : ''}>${wasUndone ? 'Undone' : 'Undo file'}</button>` +
        '</div>';
      turnState.editsList.appendChild(row);
    }

    const totalAdded = edits.reduce((sum, [, edit]) => sum + edit.addedLines, 0);
    const totalRemoved = edits.reduce((sum, [, edit]) => sum + edit.removedLines, 0);
    turnState.editsTitle.textContent =
      'Edited ' + edits.length + ' file' + (edits.length === 1 ? '' : 's');
    turnState.editsTotals.innerHTML = diffStatHtml(totalAdded, totalRemoved);
    turnState.editsMeta.textContent =
      edits.length + ' file' + (edits.length === 1 ? '' : 's') + ' · +' + totalAdded + ' -' + totalRemoved;

    if (turnState.editsUndone) {
      turnState.editsTitle.textContent += ' · Undone';
    }

    const hiddenCount = edits.length - visibleCount;
    if (hiddenCount > 0) {
      turnState.editsMore.classList.remove('hidden');
      turnState.editsMore.textContent = 'Show ' + hiddenCount + ' more file' + (hiddenCount === 1 ? '' : 's');
    } else if (turnState.editsExpanded && edits.length > 3) {
      turnState.editsMore.classList.remove('hidden');
      turnState.editsMore.textContent = 'Show less';
    } else {
      turnState.editsMore.classList.add('hidden');
      turnState.editsMore.textContent = '';
    }

    const reviewBtn = turnState.edits.querySelector('[data-action="changes-review"]');
    if (reviewBtn) {
      const [firstPath, firstEdit] = edits[0];
      reviewBtn.dataset.path = firstPath;
      reviewBtn.dataset.oldText = firstEdit.oldText;
      reviewBtn.dataset.newText = firstEdit.newText;
    }
    const undoBtn = turnState.edits.querySelector('[data-action="changes-undo"]');
    if (undoBtn) {
      undoBtn.disabled = turnState.editsUndone;
      undoBtn.textContent = turnState.editsUndone ? 'Undone' : 'Undo';
    }
    persistViewState();
  }

  function inferErrorActions(text) {
    const value = String(text || '').toLowerCase();
    if (value.includes('connect') || value.includes('offline')) {
      return [{ label: 'Reconnect', action: 'reconnect' }, { label: 'Show log', action: 'show-log' }];
    }
    if (value.includes('session')) {
      return [{ label: 'New session', action: 'new-session' }, { label: 'Show log', action: 'show-log' }];
    }
    if (value.includes('permission')) {
      return [{ label: 'Open settings', action: 'open-settings' }];
    }
    return [{ label: 'Show log', action: 'show-log' }];
  }

  function renderAgentMenu() {
    agentMenu.innerHTML = '';
    for (const agent of agents) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-item' + (agent.current ? ' current' : '');
      btn.textContent = agent.name;
      btn.addEventListener('click', () => {
        closePopovers();
        if (!agent.current) {
          vscode.postMessage({ type: 'switch-agent', agentId: agent.id });
        }
      });
      agentMenu.appendChild(btn);
    }
    const manage = document.createElement('button');
    manage.type = 'button';
    manage.className = 'menu-item menu-item-muted';
    manage.textContent = 'Manage agents…';
    manage.addEventListener('click', () => {
      closePopovers();
      vscode.postMessage({ type: 'manage-agents' });
    });
    agentMenu.appendChild(manage);
  }

  function renderSessionMenu() {
    sessionMenu.innerHTML = '';

    const actions = [
      { label: 'New chat', desc: 'Start a fresh session', action: 'new' },
    ];
    if (sessionPicker.connected) {
      actions.push({ label: 'Disconnect', desc: 'Stop the agent process', action: 'disconnect' });
      if (sessionPicker.canLogout) {
        actions.push({ label: 'Log out', desc: 'Clear auth and disconnect', action: 'logout' });
      }
      if (sessionPicker.canFork) {
        actions.push({ label: 'Fork session', desc: 'Branch the active session', action: 'fork' });
      }
    }

    for (const item of actions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-item';
      btn.innerHTML =
        `<span class="popover-item-label">${escapeHtml(item.label)}</span>` +
        `<span class="popover-item-desc">${escapeHtml(item.desc)}</span>`;
      btn.addEventListener('click', () => {
        closePopovers();
        if (item.action === 'new') vscode.postMessage({ type: 'new-session' });
        if (item.action === 'disconnect') vscode.postMessage({ type: 'disconnect' });
        if (item.action === 'logout') vscode.postMessage({ type: 'logout' });
        if (item.action === 'fork') vscode.postMessage({ type: 'session-fork' });
      });
      sessionMenu.appendChild(btn);
    }

    if (sessionPicker.sessions.length) {
      const heading = document.createElement('div');
      heading.className = 'popover-heading';
      heading.textContent = sessionPicker.connected ? 'Sessions' : 'Recent (offline)';
      sessionMenu.appendChild(heading);

      for (const session of sessionPicker.sessions) {
        const row = document.createElement('div');
        row.className = 'session-row' + (session.isActive ? ' current' : '');

        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'menu-item session-item';
        openBtn.innerHTML =
          `<span class="popover-item-label">${escapeHtml(session.label)}</span>` +
          `<span class="popover-item-desc">${escapeHtml(session.description)}</span>`;
        openBtn.addEventListener('click', () => {
          closePopovers();
          vscode.postMessage({ type: 'session-open', sessionId: session.id });
        });
        row.appendChild(openBtn);

        if (session.canDelete) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'session-delete';
          delBtn.title = 'Delete session';
          delBtn.textContent = '×';
          delBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            vscode.postMessage({ type: 'session-delete', sessionId: session.id });
          });
          row.appendChild(delBtn);
        }

        sessionMenu.appendChild(row);
      }
    }

    if (sessionPicker.hasMore) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'menu-item menu-item-muted';
      more.textContent = 'Load more…';
      more.addEventListener('click', () => {
        vscode.postMessage({ type: 'request-session-list', loadMore: true });
      });
      sessionMenu.appendChild(more);
    }

    if (!sessionPicker.sessions.length && !sessionPicker.connected) {
      const empty = document.createElement('div');
      empty.className = 'popover-empty';
      empty.textContent = 'No saved sessions yet';
      sessionMenu.appendChild(empty);
    }
    if (sessionPicker.canClearLocal) {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'menu-item menu-item-muted';
      clear.textContent = 'Clear local session history';
      clear.addEventListener('click', () => {
        closePopovers();
        vscode.postMessage({ type: 'session-clear-local' });
      });
      sessionMenu.appendChild(clear);
    }
  }

  function formatBytes(size) {
    if (!size) return '';
    if (size < 1024) return size + ' B';
    if (size < 1024 * 1024) return Math.round(size / 1024) + ' KB';
    return (size / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function renderAttachments() {
    attachmentPreview.innerHTML = '';
    if (!pendingAttachments.length) {
      attachmentPreview.classList.add('hidden');
      return;
    }
    attachmentPreview.classList.remove('hidden');
    for (const item of pendingAttachments) {
      const chip = document.createElement('div');
      chip.className = 'attachment-chip' + (item.kind === 'image' ? ' attachment-chip-image' : '');

      if (item.kind === 'image' && item.data) {
        const img = document.createElement('img');
        img.src = 'data:' + item.mimeType + ';base64,' + item.data;
        img.alt = item.label;
        chip.appendChild(img);
      } else {
        const meta = document.createElement('div');
        meta.className = 'attachment-meta';
        meta.innerHTML =
          attachmentIconHtml(item.kind) +
          `<span class="attachment-name">${escapeHtml(item.label)}</span>` +
          `<span class="attachment-size">${escapeHtml(formatBytes(item.size))}</span>`;
        chip.appendChild(meta);
      }

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'attachment-remove';
      remove.textContent = '×';
      remove.addEventListener('click', () => {
        vscode.postMessage({ type: 'remove-attachment', id: item.id });
      });
      chip.appendChild(remove);
      attachmentPreview.appendChild(chip);
    }
    updateComposer();
  }

  function renderSection(title, items, onPick) {
    if (!items.length) return null;
    const section = document.createElement('div');
    section.className = 'popover-section';
    const heading = document.createElement('div');
    heading.className = 'popover-heading';
    heading.textContent = title;
    section.appendChild(heading);
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'popover-item';
      btn.innerHTML =
        `<span class="popover-item-label">${escapeHtml(item.label)}</span>` +
        (item.desc ? `<span class="popover-item-desc">${escapeHtml(item.desc)}</span>` : '');
      btn.addEventListener('click', () => {
        closePopovers();
        onPick(item);
      });
      section.appendChild(btn);
    }
    return section;
  }

  function renderToolsPopover() {
    toolsPopover.innerHTML = '';

    const mcpItems = mcpServers.map((entry) => ({
      label: entry.name,
      desc: `${entry.status} · ${entry.source} · ${entry.transport}`,
      source: entry.source,
      configLabel: entry.configLabel,
    }));
    const mcpSection = renderSection('MCP servers', mcpItems, (item) => {
      if (item.source) {
        vscode.postMessage({ type: 'open-mcp-config', source: item.source });
      }
    });
    if (mcpSection) {
      mcpSection.querySelectorAll('.popover-item').forEach((el) => {
        el.classList.remove('readonly');
      });
      toolsPopover.appendChild(mcpSection);

      const hint = document.createElement('div');
      hint.className = 'popover-hint';
      hint.textContent = 'Click a server to open its config file';
      toolsPopover.appendChild(hint);
    }

    const cmdItems = commands.map((cmd) => ({
      label: '/' + cmd.name,
      desc: cmd.description || '',
      insert: '/' + cmd.name + ' ',
    }));
    const cmdSection = renderSection('Commands', cmdItems, (item) => {
      insertAtCursor(item.insert);
    });
    if (cmdSection) toolsPopover.appendChild(cmdSection);

    const skillItems = skills.map((skill) => ({
      label: skill.name,
      desc: skill.description || 'Agent skill',
      insert: 'Use the ' + skill.name + ' skill. ',
    }));
    const skillSection = renderSection('Skills', skillItems, (item) => {
      insertAtCursor(item.insert);
    });
    if (skillSection) toolsPopover.appendChild(skillSection);

    if (!toolsPopover.children.length) {
      const empty = document.createElement('div');
      empty.className = 'popover-empty';
      empty.textContent = 'No tools for this agent';
      toolsPopover.appendChild(empty);
    }
  }

  function renderModelPopover() {
    modelPopover.innerHTML = '';

    if (features.showProvider && providers.length) {
      const section = document.createElement('div');
      section.className = 'popover-section';
      section.innerHTML = '<div class="popover-heading">Provider</div>';
      const select = document.createElement('select');
      select.className = 'popover-select';
      for (const p of providers) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.name;
        opt.selected = p.current;
        select.appendChild(opt);
      }
      select.addEventListener('change', () => {
        vscode.postMessage({ type: 'set-provider', value: select.value });
      });
      section.appendChild(select);
      modelPopover.appendChild(section);
    }

    if (features.showModel && models.length) {
      const section = document.createElement('div');
      section.className = 'popover-section';
      section.innerHTML = '<div class="popover-heading">Model</div>';
      const select = document.createElement('select');
      select.className = 'popover-select';
      for (const m of models) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.name;
        opt.selected = m.current;
        select.appendChild(opt);
      }
      select.addEventListener('change', () => {
        vscode.postMessage({ type: 'set-model', value: select.value });
      });
      section.appendChild(select);
      modelPopover.appendChild(section);
    }

    if (features.showEditMode && modes.length) {
      const section = document.createElement('div');
      section.className = 'popover-section';
      section.innerHTML = '<div class="popover-heading">Edit permissions</div>';
      const select = document.createElement('select');
      select.className = 'popover-select';
      for (const m of modes) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.name;
        opt.selected = m.current;
        select.appendChild(opt);
      }
      select.addEventListener('change', () => {
        vscode.postMessage({ type: 'set-mode', value: select.value });
      });
      section.appendChild(select);
      modelPopover.appendChild(section);
    }

    if (!modelPopover.children.length) {
      const empty = document.createElement('div');
      empty.className = 'popover-empty';
      empty.textContent = 'No model options';
      modelPopover.appendChild(empty);
    }
  }

  function insertAtCursor(text) {
    const caret = inputEl.selectionStart ?? inputEl.value.length;
    inputEl.value = inputEl.value.slice(0, caret) + text + inputEl.value.slice(caret);
    const next = caret + text.length;
    inputEl.setSelectionRange(next, next);
    autoResize();
    updateComposer();
    inputEl.focus();
  }

  function hideSuggest() {
    suggestMenu.classList.add('hidden');
    suggestMenu.innerHTML = '';
    suggestItems = [];
    suggestIndex = 0;
  }

  function getSuggestQuery() {
    const value = inputEl.value;
    const caret = inputEl.selectionStart ?? value.length;
    const before = value.slice(0, caret);
    const slash = before.match(/(?:^|\s)\/([\w-]*)$/);
    if (slash) {
      return { mode: 'slash', query: slash[1].toLowerCase(), replaceStart: before.lastIndexOf('/') };
    }
    const at = before.match(/(?:^|\s)@([^\s@]*)$/);
    if (at) {
      return { mode: 'at', query: at[0].trim().slice(1).toLowerCase(), replaceStart: before.lastIndexOf('@') };
    }
    return null;
  }

  function renderSuggest() {
    suggestMenu.innerHTML = '';
    if (!suggestItems.length) {
      hideSuggest();
      return;
    }
    suggestMenu.classList.remove('hidden');
    suggestItems.forEach((item, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'suggest-item' + (index === suggestIndex ? ' active' : '');
      button.innerHTML =
        (item.section ? `<span class="section">${escapeHtml(item.section)}</span>` : '') +
        `<span>${escapeHtml(item.label)}</span>` +
        (item.desc ? `<span class="desc">${escapeHtml(item.desc)}</span>` : '');
      button.addEventListener('click', () => applySuggest(item));
      suggestMenu.appendChild(button);
    });
  }

  function updateSuggest() {
    const query = getSuggestQuery();
    if (!query) {
      hideSuggest();
      return;
    }

    if (query.mode === 'slash') {
      const cmdItems = commands
        .filter((cmd) => cmd.name.toLowerCase().startsWith(query.query))
        .slice(0, 6)
        .map((cmd) => ({
          section: 'Command',
          label: '/' + cmd.name,
          desc: cmd.description,
          insert: '/' + cmd.name + ' ',
          replaceStart: query.replaceStart,
        }));

      const skillItems = features.showSkills
        ? skills
            .filter((skill) => skill.name.toLowerCase().startsWith(query.query))
            .slice(0, 6)
            .map((skill) => ({
              section: 'Skill',
              label: skill.name,
              desc: skill.description,
              insert: 'Use the ' + skill.name + ' skill. ',
              replaceStart: query.replaceStart,
            }))
        : [];

      suggestItems = [...cmdItems, ...skillItems].slice(0, 10);

      if (!suggestItems.length && features.modelViaCommand && 'model'.startsWith(query.query)) {
        suggestItems = [{
          section: 'Command',
          label: '/model',
          desc: 'Switch model',
          insert: '/model ',
          replaceStart: query.replaceStart,
        }];
      }
    } else {
      suggestItems = contextFiles
        .filter((file) => file.toLowerCase().includes(query.query))
        .slice(0, 8)
        .map((file) => ({
          label: '@' + file,
          desc: 'Attach file context',
          insert: '@' + file + ' ',
          replaceStart: query.replaceStart,
        }));
    }

    suggestIndex = 0;
    renderSuggest();
  }

  function applySuggest(item) {
    const caret = inputEl.selectionStart ?? inputEl.value.length;
    const before = inputEl.value.slice(0, item.replaceStart);
    const after = inputEl.value.slice(caret);
    inputEl.value = before + item.insert + after;
    const nextPos = (before + item.insert).length;
    inputEl.setSelectionRange(nextPos, nextPos);
    hideSuggest();
    autoResize();
    updateComposer();
    inputEl.focus();
  }

  function ensureToolList() {
    const turn = ensureTurn();
    turn.toolList.classList.remove('hidden');
    refreshTurnActivity(turn);
    return turn.toolList;
  }

  function upsertToolCard(id, title, status, kind, diffs) {
    const list = ensureToolList();
    let card = list.querySelector('[data-tool-id="' + id + '"]');
    if (!card) {
      card = document.createElement('div');
      card.className = 'tool-card';
      card.dataset.toolId = id;
      card.innerHTML = '<span class="dot"></span><span class="title"></span><span class="status"></span>';
      list.appendChild(card);
    }
    const normalized = (status || 'pending').toLowerCase().replaceAll(' ', '_');
    card.className = 'tool-card ' + normalized;
    card.querySelector('.title').textContent = (kind ? kind + ': ' : '') + title;
    card.querySelector('.status').textContent = status || 'pending';
    const turn = ensureTurn();
    for (const diff of diffs || []) {
      const path = diff.path || 'Untitled change';
      turn.editsByPath.set(path, {
        oldText: diff.oldText || '',
        newText: diff.newText || '',
        addedLines: countLines(diff.newText),
        removedLines: countLines(diff.oldText),
      });
    }
    turn.tools.set(id, { status: status || 'pending', title: (kind ? kind + ': ' : '') + title });
    refreshEdits(turn);
    refreshTurnActivity(turn);
    scrollToBottom();
  }

  function sendMessage() {
    const text = inputEl.value.trim();
    if ((!text && !pendingAttachments.length) || busy) return;
    inputEl.value = '';
    autoResize();
    hideSuggest();
    closePopovers();
    updateComposer();
    vscode.postMessage({ type: 'send', text });
  }

  sendBtn.addEventListener('click', () => {
    if (busy) {
      vscode.postMessage({ type: 'cancel' });
      return;
    }
    sendMessage();
  });
  sessionBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    vscode.postMessage({ type: 'request-session-list', reset: true });
    togglePopover('session', sessionMenu, sessionBtn);
  });
  connectBtn.addEventListener('click', () => vscode.postMessage({ type: 'connect' }));
  agentBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePopover('agent', agentMenu, agentBtn);
  });
  attachBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePopover('attach', attachPopover, attachBtn);
  });
  toolsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePopover('tools', toolsPopover, toolsBtn);
  });
  modelBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePopover('model', modelPopover, modelBtn);
  });

  sessionMenu.addEventListener('click', (e) => e.stopPropagation());

  attachPopover?.addEventListener('click', (e) => e.stopPropagation());
  toolsPopover.addEventListener('click', (e) => e.stopPropagation());
  modelPopover.addEventListener('click', (e) => e.stopPropagation());
  agentMenu.addEventListener('click', (e) => e.stopPropagation());

  document.addEventListener('click', () => closePopovers());

  messagesEl.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (link && messagesEl.contains(link)) {
      event.preventDefault();
      vscode.postMessage({ type: 'open-link', href: link.href });
      return;
    }
    const actionBtn = event.target.closest('[data-action]');
    if (!actionBtn || !messagesEl.contains(actionBtn)) {
      return;
    }
    const action = actionBtn.dataset.action;
    if (action === 'copy-text') {
      vscode.postMessage({ type: 'copy-text', text: actionBtn.dataset.text || '' });
      return;
    }
    if (action === 'permission-select') {
      vscode.postMessage({
        type: 'permission-select',
        requestId: Number(actionBtn.dataset.requestId),
        optionId: actionBtn.dataset.optionId || '',
      });
      return;
    }
    if (action === 'permission-open-diff') {
      vscode.postMessage({
        type: 'permission-open-diff',
        requestId: Number(actionBtn.dataset.requestId),
      });
      return;
    }
    if (action === 'permission-settings') {
      vscode.postMessage({ type: 'permission-settings' });
      return;
    }
    if (action === 'change-open-file') {
      vscode.postMessage({ type: 'change-open-file', path: actionBtn.dataset.path || '' });
      return;
    }
    if (action === 'change-open-diff') {
      vscode.postMessage({
        type: 'change-open-diff',
        path: actionBtn.dataset.path || '',
        oldText: actionBtn.dataset.oldText || '',
        newText: actionBtn.dataset.newText || '',
      });
      return;
    }
    if (action === 'change-undo-file') {
      vscode.postMessage({
        type: 'change-undo-file',
        path: actionBtn.dataset.path || '',
        oldText: actionBtn.dataset.oldText || '',
      });
      return;
    }
    if (action === 'changes-review') {
      const turn = actionBtn.closest('.turn');
      if (!turn) return;
      const turnState = turn.__turnState || (currentTurn?.root === turn ? currentTurn : null);
      if (!turnState) return;
      const changes = Array.from(turnState.editsByPath.entries()).map(([path, edit]) => ({
        path,
        oldText: edit.oldText || '',
        newText: edit.newText || '',
        addedLines: edit.addedLines || 0,
        removedLines: edit.removedLines || 0,
        undone: turnState.undonePaths.has(path),
      }));
      vscode.postMessage({ type: 'changes-review-all', changes });
      return;
    }
    if (action === 'changes-undo') {
      const turn = actionBtn.closest('.turn');
      if (!turn) return;
      const turnState = turn.__turnState || (currentTurn?.root === turn ? currentTurn : null);
      if (!turnState) return;
      const changes = Array.from(turnState.editsByPath.entries()).map(([path, edit]) => ({
        path,
        oldText: edit.oldText || '',
      }));
      vscode.postMessage({ type: 'changes-undo', changes });
      return;
    }
    if (action === 'changes-toggle-more') {
      const turn = actionBtn.closest('.turn');
      if (!turn) return;
      const turnState = turn.__turnState || (currentTurn?.root === turn ? currentTurn : null);
      if (!turnState) return;
      turnState.editsExpanded = !turnState.editsExpanded;
      refreshEdits(turnState);
      return;
    }
    if (action === 'error-action') {
      vscode.postMessage({ type: 'error-action', action: actionBtn.dataset.errorAction || '' });
    }
  });

  inputEl.addEventListener('paste', (event) => {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        event.preventDefault();
        const file = item.getAsFile();
        if (!file) continue;
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const base64 = result.split(',')[1] || '';
          vscode.postMessage({ type: 'attach-image', mimeType: file.type, data: base64 });
        };
        reader.readAsDataURL(file);
      }
    }
  });

  inputEl.addEventListener('input', () => {
    autoResize();
    updateComposer();
    updateSuggest();
  });

  inputEl.addEventListener('keydown', (event) => {
    if (!suggestMenu.classList.contains('hidden') && suggestItems.length) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        suggestIndex = (suggestIndex + 1) % suggestItems.length;
        renderSuggest();
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        suggestIndex = (suggestIndex - 1 + suggestItems.length) % suggestItems.length;
        renderSuggest();
        return;
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault();
        applySuggest(suggestItems[suggestIndex]);
        return;
      }
      if (event.key === 'Escape') {
        hideSuggest();
        closePopovers();
        return;
      }
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });

  window.addEventListener('message', (event) => {
    const message = event.data;

    switch (message.type) {
      case 'state':
        connected = message.connected;
        busy = message.busy;
        cancelling = Boolean(message.cancelling);
        crashed = Boolean(message.crashed);
        sessionId = message.sessionId;
        sessionTitle = message.sessionTitle;
        sessionCwd = message.sessionCwd || null;
        updateComposer();
        break;

      case 'config':
        commands = message.commands || [];
        skills = message.skills || [];
        mcpServers = message.mcpServers || [];
        agents = message.agents || [];
        modes = message.modes || [];
        models = message.models || [];
        providers = message.providers || [];
        features = message.features || {};
        modelSummary = message.modelSummary || 'Model';
        agentName = message.agentName || 'Agent';
        updateComposer();
        updateSuggest();
        break;

      case 'attachments':
        pendingAttachments = message.items || [];
        renderAttachments();
        break;

      case 'session-list':
        sessionPicker = {
          connected: Boolean(message.connected),
          sessions: message.sessions || [],
          canFork: Boolean(message.canFork),
          canDelete: Boolean(message.canDelete),
          canLogout: Boolean(message.canLogout),
          hasMore: Boolean(message.hasMore),
          canClearLocal: Boolean(message.canClearLocal),
        };
        if (openPopover === 'session') {
          renderSessionMenu();
        }
        break;

      case 'open-session-popover':
        if (openPopover !== 'session') {
          togglePopover('session', sessionMenu, sessionBtn);
        } else {
          renderSessionMenu();
        }
        break;

      case 'context-files':
        contextFiles = message.files || [];
        updateSuggest();
        break;

      case 'insert-context':
        inputEl.value = (inputEl.value.trimEnd() + ' @' + message.path + ' ').trimStart();
        autoResize();
        updateComposer();
        inputEl.focus();
        break;

      case 'insert-text':
        insertAtCursor(String(message.text || ''));
        break;

      case 'clear':
        messagesEl.innerHTML = '';
        currentTurn = null;
        assistantEl = null;
        replayAssistantEl = null;
        replayAssistantText = '';
        pendingPermissionRequests = [];
        refreshTodoDock();
        persistViewState();
        break;

      case 'system-banner':
        showSystemBanner(message.kind, message.title, message.detail);
        break;

      case 'system-banner-clear':
        clearSystemBanner();
        break;

      case 'permission-state':
        renderPermissionRequests(message.requests || []);
        break;

      case 'replay-user':
        replayAssistantEl = null;
        replayAssistantText = '';
        {
          const turn = createTurn();
          const block = createMessageBlock('user', message.text, [
            { label: 'Copy', action: 'copy-text', text: message.text || '' },
          ]);
          turn.body.appendChild(block.block);
        }
        scrollToBottom();
        break;

      case 'replay-assistant-chunk':
        if (!replayAssistantEl) {
          const turn = createTurn();
          const block = createMessageBlock('assistant', '', [
            { label: 'Copy', action: 'copy-text', text: '' },
          ]);
          replayAssistantEl = block.content;
          turn.body.appendChild(block.block);
          replayAssistantText = '';
        }
        replayAssistantText += message.text || '';
        replayAssistantEl.classList.add('streaming');
        replayAssistantEl.innerHTML = message.html || escapeHtml(replayAssistantText);
        replayAssistantEl.nextSibling?.querySelector?.('[data-action="copy-text"]')?.setAttribute('data-text', replayAssistantText);
        scrollToBottom();
        break;

      case 'replay-assistant-finalize':
        if (!replayAssistantEl && message.html) {
          const turn = createTurn();
          const block = createMessageBlock('assistant', '', [
            { label: 'Copy', action: 'copy-text', text: '' },
          ]);
          replayAssistantEl = block.content;
          turn.body.appendChild(block.block);
        }
        if (replayAssistantEl) {
          replayAssistantEl.classList.remove('streaming');
          replayAssistantEl.innerHTML = message.html || '';
          replayAssistantEl.nextSibling?.querySelector?.('[data-action="copy-text"]')?.setAttribute('data-text', replayAssistantText);
        }
        replayAssistantEl = null;
        replayAssistantText = '';
        scrollToBottom();
        break;

      case 'user': {
        const turn = ensureTurn();
        const block = createMessageBlock('user', message.text, [
          { label: 'Copy', action: 'copy-text', text: message.text || '' },
        ]);
        turn.body.appendChild(block.block);
        scrollToBottom();
        break;
      }

      case 'turn-start':
        busy = true;
        cancelling = false;
        assistantEl = null;
        if (currentTurn) {
          setTurnMeta(currentTurn, 'Working', sessionCwd ? `Workspace: ${sessionCwd}` : '');
          const typing = document.createElement('div');
          typing.className = 'typing';
          typing.innerHTML = '<span></span><span></span><span></span>';
          typing.dataset.typing = '1';
          currentTurn.body.appendChild(typing);
          refreshTurnActivity(currentTurn);
        }
        updateComposer();
        break;

      case 'turn-end': {
        const typing = currentTurn?.body.querySelector('[data-typing="1"]');
        typing?.remove();
        if (currentTurn) {
          refreshTurnActivity(currentTurn);
          if (currentTurn.permissions.size === 0) {
            setTurnMeta(currentTurn, 'Completed', currentTurn.tools.size ? `${currentTurn.tools.size} tools finished` : '');
          }
        }
        currentTurn = null;
        assistantEl = null;
        busy = false;
        cancelling = false;
        updateComposer();
        refreshTodoDock();
        scrollToBottom();
        break;
      }

      case 'assistant-chunk': {
        const typing = currentTurn?.body.querySelector('[data-typing="1"]');
        typing?.remove();
        if (!assistantEl) {
          const turn = ensureTurn();
          const block = createMessageBlock('assistant', '', [
            { label: 'Copy', action: 'copy-text', text: '' },
          ]);
          assistantEl = block.content;
          turn.body.appendChild(block.block);
        }
        if (message.streaming) {
          assistantEl.classList.add('streaming');
          assistantEl.innerHTML = message.html || escapeHtml(assistantEl.textContent || '');
        } else {
          assistantEl.classList.remove('streaming');
          assistantEl.innerHTML = message.html || '';
        }
        assistantEl.nextSibling?.querySelector?.('[data-action="copy-text"]')?.setAttribute('data-text', assistantEl.textContent || '');
        scrollToBottom();
        break;
      }

      case 'assistant-finalize':
        if (assistantEl) {
          assistantEl.classList.remove('streaming');
          assistantEl.innerHTML = message.html || '';
          assistantEl.nextSibling?.querySelector?.('[data-action="copy-text"]')?.setAttribute('data-text', assistantEl.textContent || '');
        }
        scrollToBottom();
        break;

      case 'thought-update': {
        const turn = ensureTurn();
        turn.hasThought = Boolean(message.text);
        turn.thoughtDetails.classList.toggle('hidden', !message.text);
        turn.thoughtBody.textContent = message.text || '';
        refreshTurnActivity(turn);
        break;
      }

      case 'assistant-image': {
        const turn = ensureTurn();
        const img = document.createElement('img');
        img.className = 'msg-image';
        img.src = 'data:' + (message.mimeType || 'image/png') + ';base64,' + message.data;
        turn.body.appendChild(img);
        scrollToBottom();
        break;
      }

      case 'assistant-link': {
        const turn = ensureTurn();
        const link = document.createElement('a');
        link.className = 'msg-link';
        link.href = message.uri || '#';
        link.textContent = message.name || message.uri || 'resource';
        link.target = '_blank';
        turn.body.appendChild(link);
        scrollToBottom();
        break;
      }

      case 'tool-upsert':
        upsertToolCard(message.id, message.title, message.status, message.kind, message.diffs);
        break;

      case 'plan-update': {
        const turn = ensureTurn();
        const plan = turn.planList;
        turn.planEntries = message.entries || [];
        plan.classList.toggle('hidden', !turn.planEntries.length);
        plan.innerHTML = '';
        for (const entry of turn.planEntries) {
          const item = document.createElement('div');
          item.className = 'plan-item';
          item.textContent = '[' + entry.status + '] ' + entry.content;
          plan.appendChild(item);
        }
        refreshTurnActivity(turn);
        refreshTodoDock();
        scrollToBottom();
        break;
      }

      case 'plan-removed':
        if (currentTurn) {
          currentTurn.planEntries = [];
          currentTurn.planList.innerHTML = '';
          currentTurn.planList.classList.add('hidden');
          refreshTurnActivity(currentTurn);
        }
        refreshTodoDock();
        break;

      case 'changes-undone': {
        const undonePaths = new Set(message.paths || []);
        const turns = messagesEl.querySelectorAll('.turn');
        for (const turnEl of turns) {
          const turnState = turnEl.__turnState;
          if (!turnState) continue;
          let matched = false;
          for (const path of undonePaths) {
            if (turnState.editsByPath.has(path)) {
              turnState.undonePaths.add(path);
              matched = true;
            }
          }
          if (matched) {
            turnState.editsUndone = Array.from(turnState.editsByPath.keys()).every((path) =>
              turnState.undonePaths.has(path),
            );
            refreshEdits(turnState);
          }
        }
        break;
      }

      case 'error': {
        const turn = ensureTurn();
        const error = document.createElement('div');
        error.className = 'msg-error';
        const actions = inferErrorActions(message.text);
        error.innerHTML =
          `<div class="msg-error-title">${escapeHtml(message.text || 'Something went wrong')}</div>` +
          '<div class="message-actions error-actions">' +
          actions
            .map(
              (action) =>
                `<button type="button" class="message-action-btn" data-action="error-action" data-error-action="${escapeHtml(action.action)}">${escapeHtml(action.label)}</button>`,
            )
            .join('') +
          '</div>';
        turn.body.appendChild(error);
        scrollToBottom();
        break;
      }
    }
  });

  vscode.postMessage({ type: 'ready' });
  vscode.postMessage({ type: 'request-context-files' });
  updateComposer();
  autoResize();
  refreshTodoDock();

  todoDockToggleEl.addEventListener('click', () => {
    todoDockCollapsed = !todoDockCollapsed;
    refreshTodoDock();
  });

  messagesEl.addEventListener('scroll', persistViewState);
})();

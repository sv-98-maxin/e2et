/** 报告页浏览器脚本片段 3/4：证据图片与回放画面渲染；与 core / views 同一 IIFE 作用域。 */
export const reportClientEvidence = String.raw`
  function replayIconPath(name) {
    return ({
      play: 'M8 5v14l11-7z',
      pause: 'M7 5h4v14H7zm6 0h4v14h-4z',
      replay: 'M12 5a7 7 0 1 1-6.7 9H7.4A5 5 0 1 0 12 7v3L7.5 6 12 2z',
      fullscreen: 'M8 3H3v5m13-5h5v5M8 21H3v-5m13 5h5v-5',
      'exit-fullscreen': 'M3 8h5V3m8 5h5V3M3 16h5v5m8-5h5v5',
    })[name];
  }
  function setReplayControl(control, action) {
    const label = ({ play: '播放', pause: '暂停', replay: '重播', fullscreen: '全屏', 'exit-fullscreen': '退出全屏' })[action];
    const stroked = action === 'fullscreen' || action === 'exit-fullscreen';
    control.replaceChildren();
    control.append(node('span', 'icon-label', label));
    const icon = node('span', 'control-icon');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', replayIconPath(action)); path.setAttribute('fill', stroked ? 'none' : 'currentColor');
    if (stroked) { path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '2'); path.setAttribute('stroke-linecap', 'round'); }
    svg.append(path); icon.append(svg); control.append(icon);
    control.setAttribute('aria-label', label); control.title = label; control.setAttribute('aria-pressed', String(action === 'pause' || action === 'exit-fullscreen'));
  }
  function imageAttribution(event, image) {
    return event.type === 'action' ? image.phase === 'after_action' ? '动作后自动截图' : '独立截图' : image.eventId === event.id ? '本检查截图' : '关联动作截图，非本检查独立取证';
  }
  function renderApiPreview(scope, event, label, stage) {
    const apis = apisForEvent(scope.caseIndex, event);
    if (!apis.length) return false;
    const wrapper = node('div', 'api-preview');
    apis.forEach(api => {
      const card = node('div', 'api-card'), head = node('div', 'api-head');
      head.append(node('span', 'api-method', api.method || 'API'), node('span', 'api-path', api.path || api.url || '未记录'), badge(Number(api.status) >= 400 ? 'fail' : 'pass', api.status ? 'HTTP ' + api.status : '状态未记录'));
      card.append(head, apiEvidence(api)); wrapper.append(card);
    });
    label.textContent = '接口证据 · ' + apis.map(apiLabel).join(' / ');
    stage.dataset.kind = 'api'; stage.append(wrapper);
    return true;
  }
  function paintImage(scope, event, image, label, picker, stage) {
    stage.replaceChildren(); stage.dataset.kind = ''; stage.classList.remove('empty');
    picker.querySelectorAll('button').forEach(option => option.setAttribute('aria-pressed', String(Boolean(image) && option.dataset.imageId === image.id)));
    if (!image || !imageSafe(image)) {
      stage.classList.add('empty');
      if (renderApiPreview(scope, event, label, stage)) { stage.classList.remove('empty'); return; }
      label.textContent = status(event) === 'not_run' ? '本项未执行 · 未采集截图' : '本项未采集截图';
      stage.append(node('p', 'empty', image ? '截图数据无法解码；技术信息保留在原始记录中。' : status(event) === 'not_run' ? '此项未执行，没有截图。' : '没有与当前验收项关联的截图。无图不代表检查通过。')); return;
    }
    label.textContent = imageAttribution(event, image) + ' · ' + (image.label || actionTitle(event)) + ' · ' + time(image.startedAt);
    const picture = node('img'); picture.alt = image.label || ('步骤截图：' + actionTitle(event)); picture.src = image.src; picture.title = '点击放大查看';
    picture.className = 'image-open';
    picture.addEventListener('click', () => openImageViewer(image, event));
    picture.addEventListener('error', () => { if (picture.isConnected) { stage.classList.add('empty'); stage.replaceChildren(node('p', 'empty', '截图解码失败；技术信息保留在原始记录中。')); } }); stage.append(picture);
  }
  function renderImages(scope, event, label, picker, stage) {
    const candidates = imageCandidates(scope.caseIndex, event);
    picker.replaceChildren();
    if (candidates.length > 1) candidates.forEach(image => {
      const option = button((image.phase === 'after_action' ? '自动截图 · ' : '独立截图 · ') + (image.label || image.id), () => paintImage(scope, event, image, label, picker, stage));
      option.dataset.imageId = image.id; picker.append(option);
    });
    paintImage(scope, event, candidates[0], label, picker, stage);
  }
  function renderEvidenceImage(entry) {
    const root = get('evidence-panel'), event = entry.event;
    if (!event) { root.append(node('p', 'empty', '此项未执行或未绑定，没有截图。')); return; }
    const label = node('div', 'image-label'), picker = node('div', 'row small step-images'), stage = node('div', 'image-stage');
    root.append(label, picker, stage); renderImages(entry.scope, event, label, picker, stage);
  }
  function replayChapter(scope, event, index) {
    const control = button('', () => {
      const startedAt = Number(event.startedAt), start = replayFrames[0].startedAt;
      let frameIndex = 0;
      if (Number.isFinite(startedAt) && Number.isFinite(start)) replayFrames.forEach((frame, index) => { if (frame.startedAt <= startedAt) frameIndex = index; });
      seekReplay(replayTimes[frameIndex]);
    }, 'chapter');
    control.dataset.eventId = event.id;
    control.append(node('span', 'chapter-number', String(index + 1).padStart(2, '0')), node('span', 'chapter-title', stepTitle(event)), badge(status(event)));
    return control;
  }
  function renderReplay() {
    const images = caseImages(currentCase);
    get('flow-replay').disabled = images.length < 2;
    get('flow-replay').title = images.length < 2 ? '至少需要两帧有效截图，当前用例不能回放' : '只回放当前选中的用例';
    get('flow-replay').setAttribute('aria-expanded', 'true');
    replayFrames = images; replayIndex = 0; replayPosition = 0; buildReplayTimes();
    const player = node('div', 'replay'); player.setAttribute('id', 'player');
    replayImage = node('img'); replayImage.alt = '全流程回放画面';
    replayButton = button('', () => { if (replayPlaying) stopReplay(); else startReplay(); }, 'replay-control'); replayButton.setAttribute('id', 'replay-play');
    setReplayControl(replayButton, 'play');
    replayRange = node('input', 'replay-progress'); replayRange.setAttribute('id', 'replay-seek'); replayRange.type = 'range'; replayRange.min = '0'; replayRange.max = '1000'; replayRange.step = '1'; replayRange.value = '0';
    replayRange.setAttribute('aria-label', '全流程回放进度'); replayRange.addEventListener('input', event => seekReplay(event.target.value));
    replayTime = node('span', 'small mono replay-time'); replayTime.setAttribute('id', 'replay-time');
    const speed = node('select', 'replay-speed'); speed.setAttribute('id', 'replay-speed'); speed.setAttribute('aria-label', '回放倍速');
    ['0.5', '1', '1.5', '2'].forEach(value => { const option = node('option', '', value + '×'); option.value = value; speed.append(option); });
    speed.value = '1'; speed.addEventListener('change', event => setReplaySpeed(event.target.value));
    const stage = node('div', 'replay-stage'), controls = node('div', 'replay-controls row');
    const fullscreen = button('', toggleReplayFullscreen, 'replay-control'); fullscreen.setAttribute('id', 'replay-fullscreen');
    setReplayControl(fullscreen, 'fullscreen');
    stage.append(replayImage); controls.append(replayButton, replayRange, replayTime, speed, fullscreen);
    player.append(stage, controls, node('p', 'small muted', '按已记录截图帧回放，不是视频文件。'));
    if (data.cases[currentCase].flow && data.cases[currentCase].flow.truncated) player.append(node('p', 'alert', '回放不完整：录制达到帧数上限。'));
    get('player-home').replaceChildren(player);
    const chapters = get('replay-chapters'); chapters.replaceChildren();
    const events = allEvents[currentCase].filter(event => event.type === 'action');
    events.forEach((event, index) => chapters.append(replayChapter(scopes.find(scope => scope.caseIndex === currentCase && scope.allEvents.some(item => item.id === event.id)) || { caseIndex: currentCase, events: allEvents[currentCase] }, event, index)));
    renderReplayFrame(0);
  }
`;

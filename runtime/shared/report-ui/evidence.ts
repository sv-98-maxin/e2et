/** 媒体视图片段不能单独执行；依赖 core / views / steps，按 details → diagnoses → evidence → actions 拼接。 */
import { recordingOffsetMs } from '../recording-time.js';
export const reportClientEvidence = String.raw`
  const recordingOffsetMs = ${recordingOffsetMs.toString()};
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
    return image.phase === 'completion' ? '步骤完成截图，非本检查独立取证' : event.type === 'action' ? image.phase === 'after_action' ? '动作后自动截图' : '独立截图' : image.eventId === event.id ? '本检查截图' : '关联动作截图，非本检查独立取证';
  }
  function triggerContext(scope) {
    const declared = scope.scenario && scope.scenario.trigger, trigger = scopeTrigger(scope);
    if (!declared && !trigger) return undefined;
    const kind = declared && declared.kind || trigger && trigger.kind;
    const label = kind === 'api' ? 'API触发' : kind === 'ui' ? 'UI触发' : '声明触发';
    const source = trigger && trigger.actionIds.length ? ' · 来源动作 ' + trigger.actionIds.join(' / ') : ' · 无已核验来源动作';
    const target = declared ? declared.kind === 'api' ? [declared.method, declared.path].join(' ') : actionNames[declared.action] || declared.action : '';
    return node('p', 'trigger-context small muted', label + ' · ' + (trigger && trigger.status === 'pass' ? '已验证' : '未验证') + source + (target ? ' · ' + target : ''));
  }
  function renderSourceActions(entry, root, opened) {
    const actions = [...new Set(entry.events.map(event => actionForEvent(entry.scope, event)).filter(Boolean))];
    actions.forEach(action => {
      const source = node('details', 'tech-evidence source-action'), list = node('dl', 'facts'); source.open = opened;
      source.append(node('summary', '', '来源动作 ' + action.id + (action.intent ? ' · ' + action.intent : '')));
      fact(list, '动作返回', action.actual, has(action, 'actual'), '未记录动作返回', true);
      fact(list, '命令 / 参数', has(action, 'args') ? action.args : action.input, has(action, 'args') || has(action, 'input'), '未记录动作参数', true);
      source.append(list); root.append(source);
    });
  }
  function renderRequestResponse(entry, root) {
    const section = node('section', 'request-response');
    section.append(node('h3', '', '请求与响应'));
    const apis = [...new Set(entry.events.flatMap(event => apisForEvent(entry.scope.caseIndex, event)))];
    if (!apis.length) section.append(node('p', 'empty', '未关联真实请求与响应；原始断言结果保留，不能用接口 PASS 补齐 UI 核销。'));
    apis.forEach(api => { const card = node('article', 'api-card'); card.append(apiEvidence(api)); section.append(card); });
    root.append(section);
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
  function renderImages(scope, event, label, picker, stage, candidates = imageCandidates(scope.caseIndex, event), attribution) {
    const paint = image => { paintImage(scope, event, image, label, picker, stage); if (attribution && image && imageSafe(image)) label.textContent = attribution(image); };
    picker.replaceChildren();
    if (candidates.length > 1) candidates.forEach(image => {
      const option = button((image.phase === 'completion' ? '步骤完成截图 · ' : image.phase === 'after_action' ? '自动截图 · ' : '独立截图 · ') + (image.label || image.id), () => paint(image));
      option.dataset.imageId = image.id; picker.append(option);
    });
    paint(candidates[0]);
  }
  function renderEvidenceImage(entry) {
    const root = get('evidence-panel'), event = entry.event;
    if (!event) { root.append(node('p', 'empty', '此项未执行或未绑定，没有截图。')); return; }
    if (entryRole(entry) === 'support' || entryIsApi(entry) && entryRole(entry) !== 'ui') { root.append(node('p', 'empty', '辅助事实以请求与响应、来源动作与返回为证据。')); return; }
    const testCase = data.cases[entry.scope.caseIndex], images = testCase.images || [], ids = entry.coverage && entry.coverage.imageIds;
    const candidates = (Array.isArray(ids) ? [...new Set(ids)].map(id => images.find(image => image.id === id)).filter(Boolean)
      : entryRole(entry) === 'ui' ? [] : images.filter(image => image.eventId === event.id && status(event) !== 'not_run')).filter(imageSafe);
    const primary = node('section', 'evidence-primary'); root.append(primary);
    if (candidates.length) {
      const label = node('div', 'image-label'), picker = node('div', 'row small step-images'), stage = node('div', 'image-stage');
      primary.append(label, picker, stage);
      renderImages(entry.scope, event, label, picker, stage, candidates, image => (Array.isArray(ids) && testCase.verification && entryRole(entry) === 'ui' ? '本检查核销截图' : '本检查原始截图 · UI证据未核销') + ' · ' + (image.label || image.id) + ' · 来源事件 ' + image.eventId);
    } else primary.append(node('p', 'empty', 'UI独立证据缺失 · 当前项没有可展示的独立截图；关联画面不计入UI核销。'));
    const bound = new Set(candidates.map(image => image.id));
    const associated = [...new Set(entry.events.flatMap(event => imageCandidates(entry.scope.caseIndex, event)))].filter(image => !bound.has(image.id) && imageSafe(image));
    if (associated.length) {
      if (!candidates.length) primary.replaceChildren(node('p', 'empty', '截图已采集 · 当前面板没有关联到核销截图；下方关联画面不计入UI验收。'));
      const details = node('details', 'tech-evidence evidence-associated'), label = node('div', 'image-label'), picker = node('div', 'row small step-images'), stage = node('div', 'image-stage');
      details.open = candidates.length === 0;
      details.append(node('summary', '', '关联画面 · 不计入UI核销'), label, picker, stage); root.append(details);
      renderImages(entry.scope, event, label, picker, stage, associated, image => '关联画面 · 来源事件 ' + image.eventId + (image.actionId ? ' · 来源动作 ' + image.actionId : '') + ' · 不计入UI核销 · ' + (image.label || image.id));
    }
  }
  function caseVideo(caseIndex) {
    const flow = record(data.cases[caseIndex].flow), video = flow.video;
    return record(video) && videoSafe(video) ? video : undefined;
  }
  function chapterEvents(caseIndex) { return allEvents[caseIndex].filter(isReplayChapter); }
  function videoSecondOf(event) {
    const flow = record(data.cases[currentCase].flow), at = Number(event.startedAt), start = Number(flow.startedAt);
    return Number.isFinite(at) && Number.isFinite(start) ? recordingOffsetMs(at, start, flow.pauses || []) / 1000 : 0;
  }
  function seekChapter(event) {
    if (replayVideo) { replayVideo.currentTime = videoSecondOf(event); paintVideoChapter(); return; }
    const startedAt = Number(event.startedAt), start = replayFrames.length ? replayFrames[0].startedAt : NaN;
    let frameIndex = 0;
    if (Number.isFinite(startedAt) && Number.isFinite(start)) replayFrames.forEach((frame, index) => { if (frame.startedAt <= startedAt) frameIndex = index; });
    seekReplay(replayTimes[frameIndex]);
  }
  function paintVideoChapter() {
    if (!replayVideo) return;
    const seconds = Number(replayVideo.currentTime) || 0;
    let current;
    chapterEvents(currentCase).forEach(event => { if (videoSecondOf(event) <= seconds) current = event; });
    get('replay-chapters').querySelectorAll('.chapter').forEach(chapter => chapter.setAttribute('aria-current', String(Boolean(current) && chapter.dataset.eventId === current.id)));
  }
  function fixStreamDuration() {
    // 流式录制的 WebM 头部没有时长，浏览器报 Infinity；先跳到极大位置逼它算完，再回到开头。
    if (!replayVideo || replayVideo.duration !== Infinity || replayDurationFix) return;
    replayDurationFix = true;
    replayVideo.addEventListener('timeupdate', () => {
      if (!replayDurationFix || replayVideo.duration === Infinity) return;
      replayDurationFix = false; replayVideo.currentTime = 0;
    });
    replayVideo.currentTime = 1e101;
  }
  function buildVideoPlayer(video) {
    // 纯视频 WebM 在部分 Chrome 下不展示原生倍速，由报告提供统一入口。
    const element = node('video', 'replay-video');
    element.setAttribute('controls', ''); element.setAttribute('playsinline', ''); element.setAttribute('preload', 'metadata');
    element.setAttribute('aria-label', '全流程录像 · ' + caseName(data.cases[currentCase]));
    element.src = video.src; element.playbackRate = replaySpeed;
    element.addEventListener('loadedmetadata', fixStreamDuration);
    element.addEventListener('timeupdate', paintVideoChapter);
    return element;
  }
  function replayChapter(event, index) {
    const control = button('', () => seekChapter(event), 'chapter');
    control.dataset.eventId = event.id;
    control.append(node('span', 'chapter-number', String(index + 1).padStart(2, '0')), node('span', 'chapter-title', stepTitle(event)), badge(status(event)));
    return control;
  }
  function renderReplay() {
    const video = caseVideo(currentCase), images = video ? [] : caseImages(currentCase);
    const flowReplayBtn = get('flow-replay'); if (flowReplayBtn) flowReplayBtn.disabled = !video && images.length < 2;
    if (flowReplayBtn) flowReplayBtn.title = video ? '只回放当前选中的用例' : images.length < 2 ? '至少需要两帧有效截图，当前用例不能回放' : '只回放当前选中的用例';
    if (flowReplayBtn) flowReplayBtn.setAttribute('aria-expanded', 'true');
    replayFrames = images; replayIndex = 0; replayPosition = 0; buildReplayTimes();
    const player = node('div', 'replay'); player.setAttribute('id', 'player');
    const stage = node('div', 'replay-stage');
    const speed = node('select', 'replay-speed'); speed.setAttribute('id', 'replay-speed'); speed.setAttribute('aria-label', '回放倍速');
    ['0.5', '1', '1.5', '2', '3'].forEach(value => { const option = node('option', '', value + '×'); option.value = value; speed.append(option); });
    speed.value = String(replaySpeed); speed.addEventListener('change', event => setReplaySpeed(event.target.value));
    if (video) {
      replayVideo = buildVideoPlayer(video); replayDurationFix = false;
      stage.append(replayVideo); player.append(stage);
      const controls = node('div', 'replay-controls row');
      const pauses = record(data.cases[currentCase].flow).pauses || [];
      const skipped = reason => pauses.filter(pause => !reason || pause.reason === reason).reduce((sum, pause) => sum + pause.endedAt - pause.startedAt, 0);
      const reasons = [['awaiting_user', '等人'], ['off_page_work', '离页工作']].filter(entry => pauses.some(pause => pause.reason === entry[0])).map(entry => entry[1] + ' ' + clock(skipped(entry[0])));
      const note = pauses.length ? ' · 已跳过空档 ' + clock(skipped()) + '（' + reasons.join('、') + '）；这些区间未录制画面' : '';
      controls.append(node('p', 'small muted', '录像 ' + video.width + '×' + video.height + ' · ' + video.mimeType + ' · 回放时长 ' + clock(video.durationMs) + note), speed);
      player.append(controls);
    } else {
      replayVideo = undefined;
      replayImage = node('img'); replayImage.alt = '全流程回放画面';
      replayButton = button('', () => { if (replayPlaying) stopReplay(); else startReplay(); }, 'replay-control'); replayButton.setAttribute('id', 'replay-play');
      setReplayControl(replayButton, 'play');
      replayRange = node('input', 'replay-progress'); replayRange.setAttribute('id', 'replay-seek'); replayRange.type = 'range'; replayRange.min = '0'; replayRange.max = '1000'; replayRange.step = '1'; replayRange.value = '0';
      replayRange.setAttribute('aria-label', '全流程回放进度'); replayRange.addEventListener('input', event => seekReplay(event.target.value));
      replayTime = node('span', 'small mono replay-time'); replayTime.setAttribute('id', 'replay-time');
      const fullscreen = button('', toggleReplayFullscreen, 'replay-control'); fullscreen.setAttribute('id', 'replay-fullscreen');
      setReplayControl(fullscreen, 'fullscreen');
      const controls = node('div', 'replay-controls row');
      stage.append(replayImage); controls.append(replayButton, replayRange, replayTime, speed, fullscreen);
      player.append(stage, controls);
      if (record(data.cases[currentCase].flow).truncated) player.append(node('p', 'alert', '回放不完整：录制达到帧数上限。'));
    }
    get('player-home').replaceChildren(player);
    const chapters = get('replay-chapters'); chapters.replaceChildren();
    chapterEvents(currentCase).forEach((event, index) => chapters.append(replayChapter(event, index)));
    if (video) paintVideoChapter(); else renderReplayFrame(0);
  }
`;

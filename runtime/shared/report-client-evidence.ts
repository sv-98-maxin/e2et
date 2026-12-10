/** 报告页浏览器脚本片段 3/4：证据图片与回放画面渲染；与 core / views 同一 IIFE 作用域。 */
import { recordingOffsetMs } from './recording-time.js';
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
    get('flow-replay').disabled = !video && images.length < 2;
    get('flow-replay').title = video ? '只回放当前选中的用例' : images.length < 2 ? '至少需要两帧有效截图，当前用例不能回放' : '只回放当前选中的用例';
    get('flow-replay').setAttribute('aria-expanded', 'true');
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

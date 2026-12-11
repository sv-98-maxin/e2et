export const reportClientActions = String.raw`
  let evidenceTab = 'compare';
  function selectEvidence(entry) {
    selectedEvidence = entry;
    evidenceTab = entryIsApi(entry) ? 'api' : 'compare';
    const event = entry.event; selectedCheck = event && event.id;
    const selectedIndex = caseEntries(entry.scope.caseIndex).findIndex(item => item.scope === entry.scope && item.plan?.id === entry.plan?.id && item.event?.id === entry.event?.id);
    checkRows.forEach((row, index) => { row.classList.toggle('selected', index === selectedIndex); row.querySelector('.check-open').setAttribute('aria-pressed', String(index === selectedIndex)); });
    get('evidence-tabs').hidden = false;
    renderEvidence(entry, evidenceTab);
  }
  function selectScope(index) {
    const scope = scopes[index];
    const target = caseEntries(scope.caseIndex).find(entry => entry.scope === scope && ['fail', 'error', 'unverified', 'not_run'].includes(entryState(entry))) || caseEntries(scope.caseIndex).find(entry => entry.scope === scope);
    if (target) selectEvidence(target); else renderEmptyEvidence();
  }
  function selectCase(caseIndex) {
    stopReplay(); currentCase = caseIndex; selectedCheck = undefined;
    get('scenarios').querySelectorAll('.scenario').forEach(entry => { entry.hidden = scopes[Number(entry.dataset.index)].caseIndex !== caseIndex; });
    get('cases').querySelectorAll('.case-row').forEach(row => row.setAttribute('aria-current', String(Number(row.dataset.case) === caseIndex)));
    get('case-picker').value = String(caseIndex);
    const scope = scopes.find(scope => scope.caseIndex === caseIndex);
    renderContext(scope);
    renderSteps({ caseIndex, events: allEvents[caseIndex], allEvents: allEvents[caseIndex] });
    renderChecks(scope);
    setReplayGate(caseIndex);
    showReportView('checks');
  }
  function showReportView(view) {
    const replay = view === 'replay';
    get('check-workspace').hidden = replay; get('replay-section').hidden = !replay;
    get('flow-replay').setAttribute('aria-expanded', String(replay));
  }
  const replayRaf = callback => typeof requestAnimationFrame === 'function' ? requestAnimationFrame(callback) : setTimeout(callback, 16);
  const replayCancelRaf = id => typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id);
  let replayTimer, replayPlaying = false, replayFrames = [], replayTimes = [], replayIndex = 0, replayPosition = 0, replaySpeed = 1;
  let replayAnchorWall = 0, replayAnchorTime = 0, replayButton, replayImage, replayRange, replayTime;
  let replayVideo, replayDurationFix = false;
  function setReplayGate(caseIndex) {
    const usable = caseVideo(caseIndex) || caseImages(caseIndex).length >= 2;
    get('flow-replay').disabled = !usable;
    get('flow-replay').title = usable ? '只回放当前选中的用例' : '至少需要两帧有效截图，当前用例不能回放';
  }
  function caseImages(caseIndex) {
    const testCase = data.cases[caseIndex], flow = testCase.flow && Array.isArray(testCase.flow.frames) ? testCase.flow.frames : [];
    if (flow.length >= 2) return flow.filter(imageSafe);
    const seen = new Set();
    return (testCase.images || []).filter(image => { if (!imageSafe(image) || seen.has(image.id)) return false; seen.add(image.id); return true; }).sort((left, right) => left.sequence - right.sequence);
  }
  function replayDelay(index) {
    const current = replayFrames[index], next = replayFrames[index + 1];
    return Number.isFinite(current && current.startedAt) && Number.isFinite(next && next.startedAt) ? Math.max(16, Math.min(1000, next.startedAt - current.startedAt)) : 900;
  }
  function buildReplayTimes() { replayTimes = [0]; for (let index = 1; index < replayFrames.length; index++) replayTimes.push(replayTimes[index - 1] + replayDelay(index - 1)); }
  function clock(value) { const total = Math.max(0, Math.round(value / 1000)); return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0'); }
  function replayDuration() { return replayTimes[replayTimes.length - 1] || 0; }
  function replayNow() { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); }
  function replayFrameAt(value) { let index = 0; while (index < replayTimes.length - 1 && replayTimes[index + 1] <= value) index++; return index; }
  function currentReplayTime() { return replayPlaying ? Math.min(replayDuration(), replayAnchorTime + (replayNow() - replayAnchorWall) * replaySpeed) : replayPosition; }
  function stopReplay(atEnd) {
    if (replayVideo && typeof replayVideo.pause === 'function') replayVideo.pause();
    if (replayPlaying) replayPosition = atEnd ? replayDuration() : currentReplayTime();
    replayCancelRaf(replayTimer); replayTimer = undefined; replayPlaying = false;
    if (replayButton) setReplayControl(replayButton, atEnd ? 'replay' : 'play');
  }
  function renderReplayFrame(value) {
    if (!replayFrames.length) return;
    const position = Math.max(0, Math.min(replayDuration(), Number.isFinite(value) ? value : 0)), index = replayFrameAt(position);
    if (index !== replayIndex || !replayImage.src) { replayIndex = index; replayImage.src = replayFrames[index].src; replayImage.alt = '全流程回放画面 · ' + (replayFrames[index].label || '第 ' + (index + 1) + ' 帧'); }
    const percent = replayDuration() ? position / replayDuration() * 100 : 0;
    replayRange.value = String(Math.round(percent * 10));
    if (replayRange.style) replayRange.style.setProperty('--replay-progress', percent + '%');
    replayTime.textContent = clock(position) + ' / ' + clock(replayDuration());
    const frameTime = replayFrames[index].startedAt;
    const actions = allEvents[currentCase].filter(event => isReplayChapter(event) && Number.isFinite(event.startedAt));
    let current;
    actions.forEach(event => { if (event.startedAt <= frameTime) current = event; });
    get('replay-chapters').querySelectorAll('.chapter').forEach(chapter => chapter.setAttribute('aria-current', String(Boolean(current) && chapter.dataset.eventId === current.id)));
  }
  function tickReplay() {
    if (!replayPlaying) return;
    const position = replayAnchorTime + (replayNow() - replayAnchorWall) * replaySpeed;
    if (position >= replayDuration()) { renderReplayFrame(replayDuration()); stopReplay(true); return; }
    replayPosition = position; renderReplayFrame(position); replayTimer = replayRaf(tickReplay);
  }
  function startReplay() {
    if (replayFrames.length < 2) return;
    replayCancelRaf(replayTimer); replayTimer = undefined;
    if (replayPosition >= replayDuration() - 1) replayPosition = 0;
    replayAnchorTime = replayPosition; replayAnchorWall = replayNow(); replayPlaying = true; setReplayControl(replayButton, 'pause'); renderReplayFrame(replayPosition); tickReplay();
  }
  function seekReplay(value) {
    if (!replayFrames.length) return;
    replayPosition = Math.max(0, Math.min(replayDuration(), replayDuration() * Number(value) / 1000));
    if (replayPlaying) { replayAnchorTime = replayPosition; replayAnchorWall = replayNow(); }
    renderReplayFrame(replayPosition); if (!replayPlaying) setReplayControl(replayButton, replayPosition >= replayDuration() ? 'replay' : 'play');
  }
  function setReplaySpeed(value) {
    replaySpeed = Number(value) || 1;
    if (replayVideo) replayVideo.playbackRate = replaySpeed;
    if (replayPlaying) { replayPosition = currentReplayTime(); replayAnchorTime = replayPosition; replayAnchorWall = replayNow(); }
  }
  function openReplay() {
    if (get('flow-replay').disabled) return;
    stopReplay(); showReportView('replay'); renderReplay();
  }
  function openImageViewer(image, event) {
    const picture = node('img'); picture.src = image.src; picture.alt = image.label || ('步骤截图：' + actionTitle(event));
    const content = node('div', 'image-viewer-body'); content.append(picture);
    openDialog('查看截图 · ' + (image.label || actionTitle(event)), content, true);
  }
  let dialogKind = '', overlayPointerDown = false;
  function toggleReplayFullscreen() {
    if (get('dialog').open && dialogKind === 'player') { get('dialog').close(); return; }
    openDialog('全流程回放 · ' + caseName(data.cases[currentCase]), get('player'), false);
    get('dialog').classList.add('player-viewer');
    setReplayControl(get('replay-fullscreen'), 'exit-fullscreen');
  }
  function openDialog(title, content, image) {
    stopReplay(); lastFocus = document.activeElement; dialogKind = image ? 'image' : content.id === 'player' ? 'player' : 'info';
    get('dialog').classList.remove('image-viewer', 'player-viewer');
    if (image) get('dialog').classList.add('image-viewer');
    get('dialog-title').textContent = title;
    get('dialog-body').replaceChildren(content);
    get('dialog').showModal(); get('dialog-close').focus();
  }
  get('flow-replay').addEventListener('click', openReplay);
  get('close-replay').addEventListener('click', () => { stopReplay(); showReportView('checks'); });
  get('case-picker').addEventListener('change', event => selectCase(Number(event.target.value)));
  ['compare', 'api', 'raw'].forEach(tab => get('evidence-tab-' + tab).addEventListener('click', () => { evidenceTab = tab; if (selectedEvidence) renderEvidence(selectedEvidence, tab); }));
  get('evidence-image').addEventListener('click', () => { evidenceTab = 'image'; if (selectedEvidence) renderEvidence(selectedEvidence, 'image'); });
  get('dialog-close').addEventListener('click', () => get('dialog').close());
  get('dialog').addEventListener('pointerdown', event => { overlayPointerDown = event.target === get('dialog'); });
  get('dialog').addEventListener('click', event => { if (overlayPointerDown && event.target === get('dialog')) get('dialog').close(); overlayPointerDown = false; });
  get('dialog').addEventListener('close', () => {
    stopReplay();
    get('dialog').classList.remove('image-viewer', 'player-viewer');
    if (dialogKind === 'player') {
      get('player-home').append(get('player')); renderReplayFrame(replayPosition);
      setReplayControl(get('replay-fullscreen'), 'fullscreen');
    }
    dialogKind = ''; if (lastFocus && lastFocus.isConnected) lastFocus.focus();
  });
  get('search').addEventListener('input', event => { const query = event.target.value.toLowerCase(); get('cases').querySelectorAll('.case-row').forEach(entry => { entry.hidden = !entry.textContent.toLowerCase().includes(query); }); });
  let darkTheme = false;
  function applyTheme() { document.documentElement.dataset.theme = darkTheme ? 'dark' : 'light'; get('theme').textContent = darkTheme ? '浅色' : '深色'; }
  get('theme').addEventListener('click', () => { darkTheme = !darkTheme; applyTheme(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && get('dialog').open) { get('dialog').close(); return; }
    if (get('dialog').open || event.target.closest('input,textarea,select,details,[contenteditable=true]')) return;
    if (event.target.closest('.case-row') && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault(); const choices = Array.from(get('cases').querySelectorAll('.case-row')).filter(entry => !entry.hidden), position = choices.indexOf(event.target.closest('.case-row')), next = choices[position + (event.key === 'ArrowDown' ? 1 : -1)]; if (next) { next.click(); next.focus(); }
    }
  });
  coverageSummary(); applyTheme(); renderCases(); renderDirectory();
  let initialCase = data.result === 'FAIL' ? data.cases.findIndex(testCase => testCase.result === 'FAIL') : data.result === 'BLOCKED' ? data.cases.findIndex(testCase => testCase.result === 'BLOCKED') : 0;
  selectCase(Math.max(0, initialCase));
})();
`;

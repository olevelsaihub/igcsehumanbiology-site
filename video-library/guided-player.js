/* A checkpoint belongs to the section just heard. Continue and Repeat are explicit.
   With Teach Me questions (Nov 2026) the video stops at each question, like the school's H5P interactive videos:
   nothing later plays until it is answered, and the first time through nothing can be skipped.
   Owner, 6 Nov 2026: until the lesson is finished the video cannot be moved forward or back at all (staff included;
   teachers still have Skip question). Once finished it can be moved freely.
   Owner, 8 Nov 2026 (student feedback): going back over what has been watched is allowed; skipping ahead is not.
   Owner, 13 Dec 2026: a wrong answer sends the video back to the part the question is about, and the question is asked
   again, every time, until it is answered right. Only the first answer is saved for the score. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.olvCreateGuidedController = factory;
})(typeof window === 'undefined' ? this : window, function createGuidedController(video, steps, seeker, report = () => {}, quiz = null) {
  if (!steps.length || steps.some((s, i) => !Number.isFinite(s.start) || !Number.isFinite(s.end) || !Number.isFinite(s.pauseAt) || s.start >= s.pauseAt || s.pauseAt >= s.end || (i && s.start < steps[i - 1].end))) throw new Error('Invalid lesson sections');
  let active = 0, gate = null, asking = null, timer = null, destroyed = false;
  const at = time => Math.max(0, steps.findLastIndex(s => time >= s.start - 0.02));
  const stopTimer = () => { clearTimeout(timer); timer = null; };
  // The next question still to answer, unless it sits at a part's pause (the checkpoint asks that one).
  const pend = () => quiz?.pending(video.currentTime) || null;
  const midQuestion = () => { const q = pend(); return q && !q.atPause ? q : null; };
  // Until the lesson is finished the video cannot go past the furthest point played (far); only the lesson itself moves
  // it on. 8 Nov 2026 (owner, after student feedback): going back to any part already watched is allowed.
  const locked = () => !!quiz?.total && !quiz.done();
  // 14 Nov 2026 (owner): coming back to a lesson (reload, another day) keeps what was already watched, so the student can
  // go straight back to where they stopped instead of sitting through it all again. Saved on the account (quiz.limit).
  const saved = Number(quiz?.limit?.());
  let pos = 0, far = Number.isFinite(saved) && saved > 0 ? Math.min(saved, steps.at(-1).end) : 0;
  const reach = t => { pos = t; if (t > far) far = t; };
  const limit = () => locked() ? far : Infinity;
  function ask(q) {
    stopTimer(); video.pause(); asking = q.id; gate = null; active = at(q.at); reach(q.at);
    if (Math.abs(video.currentTime - q.at) > 0.3) video.currentTime = q.at;
    report('question', active, q.id);
  }
  function check() {
    stopTimer();
    if (destroyed || !video.isConnected || video.paused || video.seeking || gate !== null || asking !== null) return;
    const now = video.currentTime, q = midQuestion();
    reach(now);
    if (!video.seeking) quiz?.reach(Math.min(now, pend()?.at ?? Infinity));
    if (q && now >= q.at - 0.05) { ask(q); return; }
    if (now >= steps[active].pauseAt) {
      gate = active;
      video.pause();
      quiz?.reach(steps[active].end); // the part's trailing silence counts as watched, so Continue can move on
      // A suspended browser tab may deliver its next tick late. Keep the held picture in this part.
      if (video.currentTime >= steps[active].end) video.currentTime = steps[active].pauseAt;
      reach(video.currentTime);
      report('checkpoint', active);
      return;
    }
    const stop = q && q.at < steps[active].pauseAt ? q.at : steps[active].pauseAt;
    timer = setTimeout(check, Math.max(10, Math.min(80, (stop - now) * 1000 / (video.playbackRate || 1))));
  }
  function seek(time, options = {}) {
    let value = Number(time);
    if (!Number.isFinite(value) || value < 0 || destroyed) return;
    // Continue and Play move the lesson on (force); the timeline, ±10s and chapters may go back but not past far.
    if (locked() && !options.force && value > far + 0.3) { report('locked', active); return; }
    reach(value);
    stopTimer(); gate = null; asking = null; active = at(value);
    report('section', active);
    seeker.seek(value, options);
  }
  function play() {
    if (gate !== null || asking !== null) { video.pause(); return; }
    active = at(video.currentTime); report('section', active); check();
  }
  function seeking() {
    stopTimer();
    // Native scrubbing (bar or arrow keys) may go back, but not past the furthest point played.
    if (locked() && video.currentTime > far + 0.5) { video.currentTime = far; report('locked', active); return; }
    if (asking !== null && Math.abs(video.currentTime - (quiz.question(asking)?.at ?? -9)) > 0.3) { asking = null; }
    if (gate === null && asking === null) { active = at(video.currentTime); report('section', active); }
    // Explicit native scrubbing is allowed, just like the chapter buttons.
    if (gate !== null && Math.abs(video.currentTime - steps[gate].pauseAt) > 0.3) {
      gate = null; active = at(video.currentTime); report('section', active);
    }
  }
  function seeked() { if (gate === null && asking === null) { active = at(video.currentTime); report('section', active); check(); } }
  function ended() {
    stopTimer();
    reach(video.currentTime);
    if (gate === null && asking === null) { active = steps.length - 1; gate = active; report('checkpoint', active); }
  }
  const listeners = {play, timeupdate:check, pause:stopTimer, seeking, seeked, ratechange:check, ended};
  for (const [name, fn] of Object.entries(listeners)) video.addEventListener(name, fn);
  const blocked = () => asking !== null ? !quiz.cleared(asking) : gate !== null && quiz?.atPause(gate) != null && !quiz.cleared(quiz.atPause(gate));
  return {
    seek,
    skip(seconds) {
      const pending = seeker.getPending?.();
      const end = Number.isFinite(video.duration) ? video.duration : steps.at(-1).end;
      seek(Math.max(0, Math.min(end - 0.05, (pending?.time ?? video.currentTime) + seconds)), {play:pending?.play ?? (!video.paused || gate !== null || asking !== null)});
    },
    position() { return seeker.getPending?.()?.time ?? video.currentTime; },
    isPlaying() { return seeker.getPending?.()?.play ?? !video.paused; },
    limit,
    locked,
    repeat() { seek(steps[gate ?? active].start); },
    // Back to the start of the sentence a question is about (it is asked again when the video reaches it).
    rewatch(time, options) { seek(time, options); },
    next() { if (gate !== null && !blocked() && gate < steps.length - 1) seek(steps[gate + 1].start, {force:true}); },
    resume() { if (asking !== null && !blocked()) { const t = video.currentTime; asking = null; reach(t); seeker.seek(t, {play:true}); } },
    blocked,
    cancel() { stopTimer(); seeker.cancel(); video.pause(); },
    destroy() { destroyed = true; this.cancel(); seeker.dispose?.(); for (const [name, fn] of Object.entries(listeners)) video.removeEventListener(name, fn); },
    getState() { return {active, checkpoint:gate, ...(quiz ? {question:asking} : {})}; },
  };
});

if (typeof document !== 'undefined') {
  // 14 Nov 2026 (student feedback): each caption was a whole paragraph and filled the picture. Show it one short line
  // at a time instead, each line timed by its share of the words. The caption files themselves are unchanged.
  window.olvCaptionLines = function captionLines(text, most = 42) {
    const words = String(text).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean), lines = [];
    let line = '';
    for (const word of words) {
      if (line && (line + ' ' + word).length > most) { lines.push(line); line = word; }
      else line = line ? line + ' ' + word : word;
      // Prefer to end a line at a full stop, comma or colon once it is reasonably long.
      if (line.length >= most * 0.4 && /[.,:;?!]$/.test(word)) { lines.push(line); line = ''; }
    }
    if (line) lines.push(line);
    // A last word or two joins the line before it.
    if (lines.length > 1 && lines.at(-1).length < 12 && (lines.at(-2) + ' ' + lines.at(-1)).length <= most + 8) {
      const last = lines.pop(); lines.push(lines.pop() + ' ' + last);
    }
    return lines;
  };
  function splitTrack(track) {
    if (!track || track.olvSplit || !track.cues || !track.cues.length || typeof VTTCue === 'undefined') return;
    track.olvSplit = true;
    for (const cue of [...track.cues]) {
      const lines = window.olvCaptionLines(cue.text);
      if (lines.length < 2) continue;
      const total = lines.reduce((n, l) => n + l.length, 0), span = cue.endTime - cue.startTime;
      let t = cue.startTime;
      try {
        const parts = lines.map((l, i) => { const end = i === lines.length - 1 ? cue.endTime : t + span * l.length / total; const c = new VTTCue(t, end, l); t = end; return c; });
        track.removeCue(cue); parts.forEach(c => track.addCue(c));
      } catch (e) { /* keep the original caption */ }
    }
  }
  function splitCaptions(video) {
    for (const el of video.querySelectorAll('track')) {
      el.addEventListener('load', () => splitTrack(el.track));
      if (el.readyState === 2) splitTrack(el.track);
    }
  }
  window.olvMountGuidedPlayer = function mountGuidedPlayer(video, steps, options = {}) {
    if (video.dataset.guidedMounted) return video.olvGuidedPlayer;
    const make = (tag, text, cls) => { const el = document.createElement(tag); if (text) el.textContent = text; if (cls) el.className = cls; return el; };
    const stage = make('div', '', 'olv-guided-stage'); video.before(stage); stage.append(video);
    const overlay = make('section', '', 'olv-guided-checkpoint'); overlay.hidden = true; overlay.setAttribute('role', 'group');
    const card = make('div', '', 'olv-guided-card');
    const kicker = make('p', 'TAKE YOUR TIME', 'olv-guided-kicker');
    const heading = make('h2'); heading.id = 'olv-checkpoint-' + Math.random().toString(36).slice(2);
    overlay.setAttribute('aria-labelledby', heading.id);
    const message = make('p');
    const next = make('button', '', 'olv-guided-next'), repeat = make('button', '', 'olv-guided-repeat');
    next.type = repeat.type = 'button';
    const quiz = options.quiz || null, engine = quiz?.engine;
    const form = make('form', '', 'olv-quiz'); form.hidden = true; form.noValidate = true;
    const staffSkip = make('button', 'Skip question (teacher preview)', 'olv-guided-skip'); staffSkip.type = 'button'; staffSkip.hidden = true;
    card.append(kicker, heading, message, form, next, repeat, staffSkip); overlay.append(card); stage.append(overlay);
    // 14 Nov 2026 (student feedback): full screen holds the whole lesson (video, question cards and timeline), so a
    // question no longer throws the student out of full screen. The browser's own video full screen cannot show them.
    const shell = make('div', '', 'olv-guided-shell'); stage.before(shell); shell.append(stage);
    const canFull = !!(shell.requestFullscreen || shell.webkitRequestFullscreen);
    const fullElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
    if (canFull) {
      try { video.controlsList?.add('nofullscreen'); } catch (e) {}
      video.addEventListener('dblclick', event => { event.preventDefault(); toggleFull(); });
    }
    function toggleFull() {
      if (fullElement() === shell) (document.exitFullscreen || document.webkitExitFullscreen).call(document)?.catch?.(() => {});
      else if (!fullElement()) (shell.requestFullscreen || shell.webkitRequestFullscreen).call(shell)?.catch?.(() => {});
    }
    splitCaptions(video);
    let summaryShown = false, shown = null;
    const tools = make('div', '', 'olv-guided-tools');
    const navigation = make('div', '', 'olv-guided-navigation');
    const track = make('div', '', 'olv-guided-track');
    const timeline = make('input', '', 'olv-guided-timeline');
    timeline.type = 'range'; timeline.min = '0'; timeline.max = String(steps.at(-1).end); timeline.step = '0.1'; timeline.value = '0';
    timeline.setAttribute('aria-label', 'Video position');
    // H5P-style markers: a dot for every question, and the part after the next unanswered question shaded.
    const unwatched = make('span', '', 'olv-guided-unwatched'); unwatched.setAttribute('aria-hidden', 'true');
    const marks = make('span', '', 'olv-guided-marks'); marks.setAttribute('aria-hidden', 'true');
    track.append(unwatched, timeline, marks);
    const timeLabel = make('span', '', 'olv-guided-time');
    const back = make('button', '↶ 10s'), toggle = make('button', 'Play'), forward = make('button', '10s ↷');
    back.type = toggle.type = forward.type = 'button';
    back.setAttribute('aria-label', 'Back 10 seconds'); forward.setAttribute('aria-label', 'Forward 10 seconds');
    navigation.append(track, timeLabel, back, toggle, forward);
    const fullButton = make('button', '⛶ Full screen', 'olv-guided-full'); fullButton.type = 'button';
    if (canFull) {
      navigation.append(fullButton);
      fullButton.addEventListener('click', toggleFull);
      // 16 Nov 2026 (student report 2b7fd48e): a full screen button in the corner of the video too, where students
      // look for the browser's own one (that one is hidden because it cannot show the question cards).
      const corner = make('button', '⛶', 'olv-guided-corner-full'); corner.type = 'button';
      corner.title = 'Full screen (questions stay inside)'; corner.setAttribute('aria-label', 'Full screen');
      corner.addEventListener('click', event => { event.stopPropagation(); toggleFull(); });
      stage.append(corner);
      const syncFull = () => { const on = fullElement() === shell; fullButton.textContent = on ? '✕ Exit full screen' : '⛶ Full screen'; corner.textContent = on ? '✕' : '⛶'; corner.title = on ? 'Exit full screen' : 'Full screen (questions stay inside)'; corner.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen'); shell.classList.toggle('is-full', on); };
      document.addEventListener('fullscreenchange', syncFull); document.addEventListener('webkitfullscreenchange', syncFull);
    }
    const current = make('span', '', 'olv-guided-current');
    const repeatNow = make('button', 'Repeat this part'); repeatNow.type = 'button';
    const scoreLine = make('span', '', 'olv-quiz-score'); scoreLine.hidden = !quiz?.total;
    tools.append(navigation, current, scoreLine, repeatNow); stage.after(tools);
    if (quiz?.total) {
      const legend = make('p', '', 'olv-guided-legend');
      legend.innerHTML = '<span class="dot"></span> question <span class="dot is-right"></span> correct <span class="dot is-wrong"></span> wrong';
      tools.append(legend);
    }
    const status = options.status || make('p', '', 'olv-guided-status');
    status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    if (!options.status) tools.after(status);
    const stamp = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
    let lockNote = '';
    const seeker = window.olvCreateChapterPlayer(video, (state, time) => {
      // Keep the "cannot skip" note visible with the playing message that follows it.
      const note = lockNote; if (state !== 'loading') lockNote = '';
      status.textContent = (note ? note + ' ' : '') + (state === 'loading' ? `Opening ${stamp(time)}…` : state === 'ready' ? `Playing from ${stamp(time)}.` : state === 'paused' ? 'Press Play when you are ready.' : 'This part could not load. Please try again.');
    });
    let savedControls = video.controls;
    // A question still to get right holds the lesson. After a wrong answer (missed) the card says so, then the video
    // goes back by itself (backTimer) to the part the question is about; the question comes again when it is reached.
    const unanswered = id => id != null && !!quiz && !quiz.cleared(id);
    const answerable = id => unanswered(id) && missed !== id;
    let missed = null, backTimer = null, backLeft = 0;
    const BACK_SECONDS = 6;
    function stopBack() { clearInterval(backTimer); backTimer = null; }
    function goBack(id) {
      stopBack(); missed = null;
      const q = quiz.question(id);
      if (q) controller.rewatch(q.from, {play:true});
      video.focus({preventScroll:true});
    }
    const duration = () => Number.isFinite(video.duration) ? video.duration : steps.at(-1).end;
    function drawMarks() {
      if (!quiz) return;
      const d = duration();
      marks.replaceChildren(...quiz.list.map(q => {
        const dot = make('span', '', 'olv-guided-dot'), a = quiz.answer(q.id);
        if (a) dot.classList.add(a.ok ? 'is-right' : 'is-wrong');
        dot.style.setProperty('--at', Math.min(1, q.at / d));
        return dot;
      }));
      const most = Math.min(controller ? controller.limit() : Infinity, d);
      unwatched.hidden = quiz.free || !!controller?.locked() || most >= d - 0.5;
      unwatched.style.setProperty('--from', Math.min(1, most / d));
    }
    function showScore() {
      if (!quiz?.total) return;
      const s = quiz.score();
      scoreLine.textContent = `Questions ${s.answered}/${s.total}` + (s.answered ? ` · ${s.correct} correct` : '');
      drawMarks();
    }
    function responseGiven(q) {
      if (q.kind === 'num') return !!form.querySelector('input')?.value.trim();
      return !!form.querySelector('input:checked');
    }
    function restore(q, saved) {
      const inputs = [...form.querySelectorAll('input')];
      if (q.kind === 'num') inputs[0].value = saved.response ?? '';
      else for (const input of inputs) input.checked = q.kind === 'mcq' ? +input.value === saved.response : (saved.response || []).includes(+input.value);
    }
    // One card for every question, whether it falls mid-part or at a part's pause.
    function askQuestion(id, atPart) {
      const q = quiz.question(id), first = quiz.answer(id), n = quiz.number(id), following = atPart != null ? steps[atPart + 1] : null;
      const passed = !unanswered(id), again = !!first && !passed;
      shown = id;
      kicker.textContent = `QUESTION ${n} OF ${quiz.total}`;
      form.innerHTML = '<ol class="olv-quiz-list" start="' + n + '">' + engine.questionHtml(q, n - 1) + '</ol>';
      form.hidden = false;
      stage.classList.add('is-question');
      repeat.textContent = atPart == null ? 'Watch that bit again' : `Watch ${steps[atPart].title} again`;
      if (missed === id) {
        // Wrong: show the choice as wrong but not the right answer, then go back and watch that part again.
        heading.textContent = 'Not quite';
        message.textContent = 'That is not the right answer. The video will go back so you can watch that part again, then answer again. You can only move on once you get it right.';
        restore(q, {response: missedResponse});
        engine.markOne(form, q, n - 1);
        const fb = form.querySelector('.mc-feedback');
        if (fb) fb.innerHTML = '<strong>Not quite.</strong> Watch that part again and try once more.';
        backLeft = BACK_SECONDS;
        next.textContent = `Watch that part again (${backLeft})`;
        next.disabled = false;
        repeat.hidden = true; staffSkip.hidden = !quiz.free;
        stopBack();
        backTimer = setInterval(() => {
          if (missed !== id || shown !== id) { stopBack(); return; }
          backLeft -= 1;
          if (backLeft <= 0) { goBack(id); syncNavigation(); }
          else next.textContent = `Watch that part again (${backLeft})`;
        }, 1000);
        return;
      }
      if (passed && first) {
        const later = !first.skipped && !first.ok && quiz.lastRight(id) !== undefined;
        heading.textContent = first.skipped ? 'Skipped (teacher preview)' : first.ok || later ? 'Correct' : 'Right on a later try';
        message.textContent = first.preview ? 'Teacher preview: your answer is not saved.'
          : later ? 'Well done, you got it right. Your first answer is the one saved for your score.'
          : first.ok ? 'Your answer is saved.' : 'You got this right on a later try. Your first answer is saved for your score.';
        if (!first.skipped) { restore(q, later ? {response: quiz.lastRight(id)} : first); engine.markOne(form, q, n - 1); }
      } else if (again) {
        heading.textContent = 'Try again';
        message.textContent = 'Answer again. You need the right answer to keep watching. ' + (first.preview ? 'Teacher preview: nothing is saved.' : 'Your first answer is already saved for your score.');
      } else {
        heading.textContent = 'Check your understanding';
        message.textContent = 'Answer to keep watching. Your first answer is the one that counts for your score, so think it through.';
      }
      next.textContent = !passed ? 'Check answer' : atPart == null ? 'Continue watching' : following ? `Continue to ${following.title}` : 'See your score';
      next.disabled = !passed;
      repeat.hidden = false;
      staffSkip.hidden = !(quiz.free && !passed);
    }
    function showSummary() {
      const s = quiz.score();
      summaryShown = true; form.hidden = true; form.replaceChildren(); shown = null; staffSkip.hidden = true;
      kicker.textContent = 'LESSON COMPLETE';
      if (s.total) {
        heading.textContent = `Your score: ${s.percent}%`;
        message.textContent = `${s.correct} of ${s.total} questions correct. ${s.percent === 100 ? 'Excellent work.' : s.percent >= 75 ? 'Well done. Read the explanations for any you missed.' : 'Watch the parts again, then try the practice questions for this type.'} The worked example and practice questions on this type are now open.`;
        card.dataset.band = s.percent === 100 ? 'full' : s.percent >= 75 ? 'good' : 'low';
      } else {
        heading.textContent = 'You watched the whole lesson';
        message.textContent = 'The worked example and practice questions on this type are now open.';
      }
      next.textContent = 'Watch the lesson again'; next.disabled = false;
      repeat.textContent = `Repeat ${steps.at(-1).title}`; repeat.hidden = false;
      next.focus({preventScroll:true});
    }
    let missedResponse = null;
    function check(id) {
      const q = quiz.question(id), n = quiz.number(id);
      if (!responseGiven(q)) return;
      const ok = engine.markOne(form, q, n - 1);
      quiz.attempt(id, q._resp, ok);
      if (!ok) { missed = id; missedResponse = q._resp; }
      showScore();
      const g = controller.getState().checkpoint;
      askQuestion(id, g);
      next.focus({preventScroll:true});
    }
    form.addEventListener('input', () => { if (answerable(shown)) next.disabled = !responseGiven(quiz.question(shown)); });
    form.addEventListener('change', () => form.dispatchEvent(new Event('input')));
    form.addEventListener('submit', event => { event.preventDefault(); if (!next.disabled) next.click(); });
    function openCard() {
      savedControls = video.controls; video.controls = false;
      stage.classList.add('is-checkpoint'); overlay.hidden = false;
      summaryShown = false; delete card.dataset.band;
      // Native video fullscreen cannot contain an HTML checkpoint. Return to the lesson card.
      if (document.fullscreenElement === video) document.exitFullscreen().catch(() => {});
      if (video.webkitDisplayingFullscreen && video.webkitExitFullscreen) video.webkitExitFullscreen();
      if (!fullElement()) stage.scrollIntoView({block:'center',behavior:'smooth'});
    }
    function report(state, index, id) {
      const part = steps[index];
      if (state !== 'locked') { stopBack(); missed = null; }
      if (state === 'locked') {
        lockNote = 'You can go back to anything you have watched, but you cannot skip ahead until you finish the lesson.';
        status.textContent = lockNote;
        return;
      }
      current.textContent = `Part ${index + 1} of ${steps.length} · ${part.title}`;
      repeatNow.setAttribute('aria-label', 'Repeat ' + part.title);
      if (state === 'question') {
        openCard(); askQuestion(id, null);
        status.textContent = 'Get this question right to keep watching.';
        (form.querySelector('input') || next).focus({preventScroll:true});
      } else if (state === 'checkpoint') {
        openCard();
        const following = steps[index + 1], here = quiz?.atPause(index);
        if (here != null) {
          askQuestion(here, index);
          status.textContent = unanswered(here) ? 'Get this question right to unlock the next part.' : 'Paused. Continue, or go back to any earlier part.';
        } else {
          form.hidden = true; form.replaceChildren(); next.disabled = false; shown = null; staffSkip.hidden = true;
          stage.classList.remove('is-question');
          kicker.textContent = 'TAKE YOUR TIME';
          heading.textContent = `${part.title} complete`;
          message.textContent = following ? `Is this part clear? Continue to ${following.title} when you are ready, or listen again.` : 'You have finished the lesson. You can repeat this part or watch the lesson again.';
          next.textContent = following ? `Continue to ${following.title}` : quiz ? 'See your result' : 'Watch the lesson again';
          repeat.textContent = `Repeat ${part.title}`; repeat.hidden = false;
          status.textContent = 'Paused. Continue, repeat, or move to any earlier point using the timeline.';
        }
        if (!following && quiz && !quiz.pending(0)) quiz.complete();
        repeat.hidden = false; // finishing the lesson opens the repeats
        (answerable(shown) ? form.querySelector('input') || next : next).focus({preventScroll:true});
      } else {
        if (!overlay.hidden) video.controls = savedControls;
        overlay.hidden = true; stage.classList.remove('is-checkpoint', 'is-question'); shown = null;
      }
    }
    let controller = null;
    controller = window.olvCreateGuidedController(video, steps, seeker, report, quiz);
    // One button moves the lesson on: check the answer, continue watching, show the score, or start again.
    function primary() {
      const s = controller.getState(), g = s.checkpoint;
      if (shown != null && missed === shown) { goBack(shown); return true; }
      if (unanswered(shown)) { check(shown); return true; }
      if (s.question != null) { controller.resume(); return true; }
      if (g === null) return false;
      if (g === steps.length - 1) {
        if (quiz && !summaryShown) { if (!quiz.pending(0)) quiz.complete(); showSummary(); return true; }
        controller.seek(0, {force:true}); return true;
      }
      controller.next(); return true;
    }
    staffSkip.addEventListener('click', () => {
      // Teachers may look ahead without answering; nothing is saved for them.
      const s = controller.getState();
      stopBack(); missed = null;
      if (s.question != null) { quiz.skip(s.question); controller.resume(); }
      else if (s.checkpoint !== null) { quiz.skip(quiz.atPause(s.checkpoint)); report('checkpoint', s.checkpoint); }
      syncNavigation();
    });
    let scrubbing = false, resumeAfterScrub = false;
    function syncNavigation() {
      const d = duration();
      timeline.max = String(d);
      const position = scrubbing ? Number(timeline.value) : controller.position();
      if (!scrubbing) timeline.value = String(position);
      timeLabel.textContent = `${stamp(position)} / ${stamp(d)}`;
      timeline.setAttribute('aria-valuetext', `${stamp(position)} of ${stamp(d)}`);
      const s = controller.getState(), held = s.checkpoint !== null || s.question != null;
      const wrong = held && missed != null && missed === shown;
      toggle.textContent = wrong ? 'Watch again' : held ? (controller.blocked() ? 'Answer first' : 'Continue') : controller.isPlaying() ? 'Pause' : 'Play';
      toggle.disabled = held && controller.blocked() && !wrong;
      // Locked lesson (8 Nov 2026): the bar, -10s and repeats can go back over what has been watched; +10s and the
      // bar stop at the furthest point played (controller.limit()).
      timeline.disabled = false; back.hidden = forward.hidden = repeatNow.hidden = false;
      drawMarks();
    }
    timeline.addEventListener('input', () => {
      // 14 Nov 2026 (owner): going back on the bar from a question or the end of a part plays from there, like the
      // other ways back; before, the video was left stopped with only a small "Press Play" note.
      if (!scrubbing) { const s = controller.getState(); resumeAfterScrub = controller.isPlaying() || s.checkpoint !== null || s.question != null; scrubbing = true; controller.cancel(); }
      // The thumb cannot be dragged past what may be watched yet.
      if (Number(timeline.value) > controller.limit()) timeline.value = String(controller.limit());
      syncNavigation();
    });
    timeline.addEventListener('change', () => {
      const position = Number(timeline.value), play = scrubbing ? resumeAfterScrub : controller.isPlaying();
      scrubbing = false; controller.seek(position, {play}); syncNavigation();
    });
    back.addEventListener('click', () => { controller.skip(-10); syncNavigation(); });
    forward.addEventListener('click', () => { controller.skip(10); syncNavigation(); });
    toggle.addEventListener('click', () => {
      const s = controller.getState();
      if (s.checkpoint !== null || s.question != null) primary();
      else if (controller.isPlaying()) controller.cancel();
      else controller.seek(controller.position());
      syncNavigation();
    });
    for (const event of ['timeupdate','loadedmetadata','play','pause','seeking','seeked']) video.addEventListener(event, syncNavigation);
    next.addEventListener('click', () => {
      primary();
      // Stay in the card while a question or the score is showing.
      const s = controller.getState();
      if (s.checkpoint === null && s.question == null) video.focus({preventScroll:true});
      syncNavigation();
    });
    repeat.addEventListener('click', () => {
      const s = controller.getState();
      stopBack(); missed = null;
      if (s.question != null) controller.rewatch(quiz.question(s.question).from);
      else controller.repeat();
      video.focus({preventScroll:true});
    });
    repeatNow.addEventListener('click', () => controller.repeat());
    for (const button of options.chapterButtons || []) button.onclick = () => controller.seek(button.dataset.time);
    if (options.restart) options.restart.onclick = () => controller.seek(0);
    video.dataset.guidedMounted = 'true'; video.olvGuidedPlayer = controller;
    report('section', 0);
    showScore();
    syncNavigation();
    return controller;
  };
  // Teach Me questions load beside this file; a lesson still plays (without them) if they cannot load.
  const playerSrc = document.currentScript?.src;
  window.olvLoadVideoQuiz = function loadVideoQuiz(typeId, language, steps) {
    if (!typeId || !playerSrc) return Promise.resolve(null);
    const ready = window.olvVideoQuiz ? Promise.resolve() : new Promise((resolve, reject) => {
      const script = document.createElement('script'); script.src = new URL('video-questions.js?v=20261226a1', playerSrc).href;
      script.onload = resolve; script.onerror = reject; document.head.append(script);
    });
    return ready.then(() => window.olvVideoQuiz.load(typeId, language, steps)).catch(() => null);
  };
  function init() {
    const video = document.querySelector('#lesson[data-guided-lesson]'), config = document.getElementById('guided-steps');
    if (!video || !config) return;
    const steps = JSON.parse(config.textContent);
    const page = location.pathname.match(/\/(english|urdu)\/([a-z]+-[a-z0-9-]+)\//);
    window.olvLoadVideoQuiz(page && page[2].toUpperCase(), page && (page[1] === 'urdu' ? 'ur' : 'en'), steps).then(quiz => {
      window.olvMountGuidedPlayer(video, steps, {quiz, chapterButtons:document.querySelectorAll('[data-time]'),restart:document.getElementById('restart')});
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once:true}); else init();
}


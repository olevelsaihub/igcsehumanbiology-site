/* Teach Me questions (Nov 2026): questions inside the lesson video, answered once, scored.
   Written per lesson (video-library/questions/<type>.json), each placed right after the sentence it tests,
   at its own time in the English and the Urdu video. Like the school's H5P interactive videos: the video
   stops at each question, there is no retry, and the first viewing cannot be skipped. Answers, the furthest
   point watched and completion are saved to the student's account (progress API) and kept in the browser,
   so the score follows the student. Finishing either language opens the type's worked example and practice.
   Owner, 13 Dec 2026: a wrong answer no longer lets the lesson move on. The video goes back to the part the question
   is about and the question comes again, as many times as it takes, until the student gets it right. Only the first
   answer is saved and scored; getting it right later (record.c) just opens the way on. */
(() => {
  'use strict';
  if (window.olvVideoQuiz) return;
  const here = document.currentScript?.src || '/igcsehumanbiology/video-library/video-questions.js';
  const base = new URL('./', here).href;
  const mastery = new URL('../assets/mastery/mastery.js?v=20261226a1', base).href;
    const STORE = 'olv-igcsehumanbiology-teachme-v1';
  let engine;
  const script = src => new Promise((resolve, reject) => {
    const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = reject; document.head.append(s);
  });
  // Open-access site (no sign-in, Bareera 14 Oct 2026): progress lives in this browser only, no account or server copy.
  const session = () => Promise.resolve(null);
  const post = () => Promise.resolve(null);
  // Records are kept per account, so a shared computer does not carry one student's answers to the next.
  const readAll = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (_) { return {}; } };
  const writeAll = all => { try { localStorage.setItem(STORE, JSON.stringify(all)); } catch (_) { /* blocked storage: the server copy still counts */ } };
  const shuffle = n => { const a = [...Array(n).keys()]; for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const questionsFile = typeId => fetch(base + 'questions/' + typeId.toLowerCase() + '.json', {credentials: 'same-origin'}).then(r => r.ok ? r.json() : {questions: []}).catch(() => ({questions: []}));

  // A type is watched when its lesson was finished in English or in Urdu (this browser or the account).
  async function watched(typeId) {
    const s = await session();
    if (s?.staff) return {staff: true, done: true};
    const server = s?.teachme?.[typeId] || {};
    const local = readAll()[s?.who || 'guest']?.[typeId] || {};
    // 14 Nov 2026 (owner): the drawn English lessons have new questions, saved as "ed"; the old English video's
    // answers ("en") stay on record but no longer count or open the practice. Everyone redoes the new video.
    // 21 Nov 2026 (owner): the drawn Urdu lessons, in her own voice, use the same new questions, saved as "du";
    // the old Urdu video's answers ("ur") are kept but no longer count, as with English.
    const done = ['ed', 'du'].some(l => server[l]?.done || local[l]?.done);
    return {done, signedIn: true};   // open access: the browser copy is the record, so the lock applies
  }

  async function load(typeId, language, steps) {
    language ||= 'en';
    const key = language === 'en' ? 'ed' : language === 'ur' ? 'du' : language; // progress key (see watched)
    const [spec, s] = await Promise.all([questionsFile(typeId), session()]);
    if (spec.questions.length && !window.Mastery) await script(mastery);
    engine = window.Mastery;
    if (spec.questions.length && !engine) return null;
    const free = !!s?.staff, who = s?.who || 'guest';
    const all = readAll(), mine = all[who] ||= {}, byType = mine[typeId] ||= {};
    const record = byType[key] ||= {order: {}, a: {}, far: 0, done: null};
    record.c ||= {}; // questions first answered wrong, then got right on a later try (this browser)
    // The account's copy wins: answers given on another device, furthest point and completion.
    const server = s?.teachme?.[typeId]?.[key];
    const unsent = [];
    if (server) {
      for (const [id, a] of Object.entries(server.a || {})) record.a[id] = a;
      record.far = Math.max(record.far || 0, server.far || 0);
      record.done ||= server.done || null;
    }
    for (const id of Object.keys(record.a)) if (!server?.a?.[id]) unsent.push(id);
    const save = () => { const fresh = readAll(); (fresh[who] ||= {})[typeId] = {...(fresh[who][typeId] || {}), [key]: record}; writeAll(fresh); };
    const list = spec.questions.map(q => {
      const at = q.at?.[language], from = q.from?.[language];
      if (!Number.isFinite(at)) return null;
      // Options are shuffled once per student; answers are stored in the file's own order.
      const perm = q.options ? (record.order[q.id] ||= shuffle(q.options.length)) : null;
      const shown = {...q, at, from: Number.isFinite(from) ? from : Math.max(0, at - 15)};
      if (perm) {
        shown.options = perm.map(i => q.options[i]);
        if (q.kind === 'mcq') shown.answer = perm.indexOf(q.answer);
        if (q.kind === 'multi') shown.answers = q.answers.map(a => perm.indexOf(a));
      }
      const part = steps.findIndex(p => Math.abs(p.pauseAt - at) < 0.05);
      return {id: q.id, at, atPause: part >= 0, part, q: shown, perm};
    }).filter(Boolean).sort((a, b) => a.at - b.at);
    const byId = Object.fromEntries(list.map(x => [x.id, x]));
    // Staff answers are marked and shown like a student's but kept only for this visit (owner, 6 Nov 2026: a teacher's
    // right answer showed "Not quite" because it was treated as a skip).
    const skipped = {}, tried = {}, fixedNow = {}, lastRight = {};
    let previewDone = false;
    const toShown = (x, r) => x.perm == null ? r : x.q.kind === 'mcq' ? x.perm.indexOf(r) : (r || []).map(i => x.perm.indexOf(i));
    const toFile = (x, r) => x.perm == null ? String(r ?? '') : x.q.kind === 'mcq' ? (r >= 0 ? x.perm[r] : -1) : (r || []).map(i => x.perm[i]).sort((a, b) => a - b);
    const answer = id => {
      if (skipped[id]) return {skipped: true, ok: false, response: null};
      if (tried[id]) return {preview: true, ...tried[id]};
      const a = record.a[id], x = byId[id];
      return a && x ? {ok: !!a.ok, response: toShown(x, a.r), at: a.at} : null;
    };
    // A question is passed once it has been answered right: first time, or on a later try after watching again.
    // A finished lesson (or a teacher's skip) passes everything, so older wrong answers do not hold it up.
    const cleared = id => {
      if (skipped[id]) return true;
      if (tried[id]) return !!(tried[id].ok || fixedNow[id]);
      const a = record.a[id];
      return !!(a && (a.ok || record.c[id] || record.done));
    };
    const score = () => {
      const mark = x => record.a[x.id] || tried[x.id];
      const answered = list.filter(mark);
      const correct = answered.filter(x => mark(x).ok).length;
      return {answered: answered.length, correct, total: list.length, percent: list.length ? Math.round(correct / list.length * 100) : 100};
    };
    let lastSent = 0, sentFar = record.far;
    const sendWatch = force => {
      if (free || (!force && (Date.now() - lastSent < 15000 || record.far - sentFar < 5))) return;
      lastSent = Date.now(); sentFar = record.far;
      post({op: 'watch', type: typeId, lang: key, far: Math.round(record.far * 10) / 10, total: list.length});
    };
    if (!free) for (const id of unsent) post({op: 'answer', type: typeId, lang: key, q: id, r: record.a[id].r, far: record.far, total: list.length});
    const tell = (name, detail) => window.dispatchEvent(new CustomEvent(name, {detail: {type: typeId, language, ...detail}}));
    return {
      engine, typeId, language, free, list, total: list.length,
      has: id => !!byId[id],
      question: id => byId[id]?.q,
      number: id => list.indexOf(byId[id]) + 1,
      answer,
      // First unanswered question; for a teacher, the first one still ahead of where they are.
      pending(now = 0) {
        const x = list.find(q => !cleared(q.id) && (!free || q.at >= now - 0.5));
        return x ? {id: x.id, at: x.at, atPause: x.atPause} : null;
      },
      atPause(part) { const x = list.find(q => q.part === part); return x ? x.id : null; },
      // On a first viewing the student may go only as far as they have watched.
      limit: () => free || record.done ? Infinity : record.far,
      reach(t) {
        // Seeking is held to this limit, so any time reached while playing has been watched.
        if (free || record.done || !(t > record.far)) return;
        record.far = t; save(); sendWatch(false);
      },
      done: () => !!record.done || previewDone,
      cleared: id => cleared(id),
      // The right answer given on a later try in this visit, to show it marked.
      lastRight: id => lastRight[id],
      // Any answer: the first is saved and scored (record); later tries only decide whether the student may go on.
      attempt(id, response, ok) {
        if (!answer(id)) { this.record(id, response, ok); return {first: true, ok: !!ok}; }
        if (!cleared(id) && ok) {
          lastRight[id] = response;
          if (free) fixedNow[id] = true; else { record.c[id] = Date.now(); save(); }
        }
        return {first: false, ok: !!ok};
      },
      score,
      skip(id) { if (free && id != null) skipped[id] = true; },
      record(id, response, ok) {
        if (record.a[id] || tried[id] || !byId[id]) return answer(id); // one try only
        if (free) { tried[id] = {ok: !!ok, response}; return answer(id); }
        record.a[id] = {r: toFile(byId[id], response), ok: !!ok, at: Date.now()};
        save();
        post({op: 'answer', type: typeId, lang: key, q: id, r: record.a[id].r, far: record.far, total: list.length}).then(reply => {
          // The server marks the answer from the same question file; its mark is the one teachers see.
          if (reply && typeof reply.correct === 'boolean' && reply.correct !== record.a[id].ok) { record.a[id].ok = reply.correct; save(); }
        });
        tell('olv:video-question', {id, ok: !!ok, score: score()});
        return answer(id);
      },
      complete() {
        if (free) { previewDone = true; return; }
        if (record.done) return;
        record.done = Date.now(); record.far = Math.max(record.far, steps.at(-1).end); save();
        post({op: 'watch', type: typeId, lang: key, far: record.far, total: list.length, done: true});
        tell('olv:teachme-complete', {score: score()});
      },
    };
  }
  window.olvVideoQuiz = {load, watched, session};
})();

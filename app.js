/* ═══════════════════════════════════════════════════════════════
   우리 AI 단톡방 — 화이트 & 샴페인 골드
   · Groq / OpenRouter 실제 호출 (키는 localStorage에만)
   · 키가 없으면 체험 데모가 같은 흐름으로 재생
   · AI 회의 모드: 1라운드 → 2라운드 → 최종 결론 카드
   ═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  /* ── 작은 도구들 ─────────────────────────────────────────── */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.prototype.slice.call(r.querySelectorAll(s));
  const uid = () => Math.random().toString(36).slice(2, 9);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const clamp = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  function cleanText(t) {
    return String(t || '')
      .replace(/```[a-z]*\n?/gi, '')
      .replace(/\*\*/g, '')
      .replace(/^\s{0,3}#{1,6}\s*/gm, '')
      .replace(/^\s*[-*•]\s+/gm, '· ')
      .trim();
  }

  /* ── 저장 (localStorage 전용) ────────────────────────────── */
  const LS = { keys: 'air.keys.v1', members: 'air.members.v1', chat: 'air.chat.v1', models: 'air.models.v1' };
  const store = {
    get(k, d) {
      try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); }
      catch (e) { return d; }
    },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 사생활 모드 등 */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  };

  /* ── 기본값 ─────────────────────────────────────────────── */
  const DEFAULT_MEMBERS = [
    { id: 'm-fast', name: '빠른이', emoji: '⚡', role: '결론·핵심', engine: 'auto', on: true,
      prompt: '결론부터 먼저 말하고, 실행할 행동을 한 가지로 좁혀 준다. 수식어 없이 짧게.' },
    { id: 'm-brain', name: '지식이', emoji: '🧠', role: '스펙·근거', engine: 'auto', on: true,
      prompt: '숫자·모델명·조건 같은 근거를 짚어 준다. 모르면 모른다고 말하고, 아는 것만 말한다.' },
    { id: 'm-crit', name: '비평가', emoji: '🔍', role: '리스크·반대 의견', engine: 'auto', on: true,
      prompt: '반대쪽과 위험을 먼저 짚는다. 흔한 함정과 손해 보는 경우를 구체적으로 말한다.' }
  ];

  /* Groq — console.groq.com/docs/models 에서 확인한 활성 모델 */
  const GROQ_FALLBACK = ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'llama-3.1-8b-instant', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
  /* OpenRouter — openrouter.ai/api/v1/models 에서 확인한 무료 모델 */
  const OR_FALLBACK = ['openrouter/free', 'google/gemma-4-31b-it:free', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'z-ai/glm-5.3:free'];

  const PROV = {
    groq: { label: 'Groq', short: 'GROQ', base: 'https://api.groq.com/openai/v1' },
    openrouter: { label: 'OpenRouter', short: 'OPENROUTER', base: 'https://openrouter.ai/api/v1' }
  };

  const state = {
    keys: Object.assign({ groq: '', openrouter: '' }, store.get(LS.keys, {})),
    members: store.get(LS.members, null) || DEFAULT_MEMBERS.map((m) => Object.assign({}, m)),
    chat: store.get(LS.chat, null),
    models: Object.assign({ groq: [], openrouter: [] }, store.get(LS.models, {})),
    busy: false,
    meeting: null,
    demoSeen: {},
    installPrompt: null,
    firstRun: !store.get(LS.chat, null)
  };

  const log = $('#log');
  const input = $('#inputText');

  /* ── 상태 저장 ──────────────────────────────────────────── */
  const saveMembers = () => store.set(LS.members, state.members);
  const saveChat = () => store.set(LS.chat, state.chat.slice(-120));
  const persistKeys = () => store.set(LS.keys, state.keys);

  /* ── 키 상태 ────────────────────────────────────────────── */
  const keyOf = (p) => String(state.keys[p] || '').trim();
  const hasKey = (p) => keyOf(p).length >= 20;
  const liveMode = () => hasKey('groq') || hasKey('openrouter');
  const activeMembers = () => state.members.filter((m) => m.on);

  function modelList(p) {
    const live = state.models[p];
    return (live && live.length) ? live : (p === 'groq' ? GROQ_FALLBACK : OR_FALLBACK);
  }
  function modelChain(p, idx) {
    const list = modelList(p);
    const start = ((idx % list.length) + list.length) % list.length;
    const out = [list[start]];
    for (let i = 1; i < list.length && out.length < 3; i++) out.push(list[(start + i) % list.length]);
    return out;
  }
  function routeFor(member, idx) {
    const g = hasKey('groq'), o = hasKey('openrouter');
    let order;
    if (member.engine === 'groq') order = ['groq', 'openrouter'];
    else if (member.engine === 'openrouter') order = ['openrouter', 'groq'];
    else if (g && o) order = (idx % 2 === 1) ? ['openrouter', 'groq'] : ['groq', 'openrouter'];
    else order = g ? ['groq', 'openrouter'] : ['openrouter', 'groq'];
    return order.filter((p) => hasKey(p));
  }

  /* ── 헤더 상태 ──────────────────────────────────────────── */
  function renderHeader() {
    const names = activeMembers().length;
    const prods = [];
    if (hasKey('groq')) prods.push('Groq');
    if (hasKey('openrouter')) prods.push('OpenRouter');
    $('#subTxt').textContent = liveMode()
      ? 'AI ' + names + '명 참석 · ' + prods.join(' + ')
      : 'AI ' + names + '명 참석 · 체험 데모';
    $('#liveDot').classList.toggle('off', !liveMode());
    $('#keyDot').hidden = !liveMode();
  }

  function renderRoster() {
    const box = $('#roster');
    box.innerHTML = '';
    state.members.forEach((m) => {
      const el = document.createElement('div');
      el.className = 'mchip' + (m.on ? '' : ' off');
      el.innerHTML = '<span class="a">' + esc(m.emoji) + '</span>' + esc(m.name);
      box.appendChild(el);
    });
  }

  function renderToggles() {
    const box = $('#toggles');
    box.innerHTML = '';
    state.members.forEach((m) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tg' + (m.on ? '' : ' off');
      b.dataset.id = m.id;
      b.setAttribute('aria-pressed', m.on ? 'true' : 'false');
      b.innerHTML = esc(m.emoji) + ' ' + esc(m.name) + ' <span class="c">✓</span>';
      b.addEventListener('click', () => {
        m.on = !m.on;
        saveMembers(); renderToggles(); renderRoster(); renderHeader(); renderMemberList();
      });
      box.appendChild(b);
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'tg add';
    add.textContent = '+ 멤버';
    add.addEventListener('click', openMembers);
    box.appendChild(add);
  }

  /* ── 대화 렌더 ──────────────────────────────────────────── */
  function el(html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  }

  function scrollBottom(smooth) {
    const top = log.scrollHeight;
    if (smooth === false || matchMedia('(prefers-reduced-motion: reduce)').matches) log.scrollTop = top;
    else log.scrollTo({ top, behavior: 'smooth' });
  }

  function buildMsg(m) {
    if (m.kind === 'sys') return el('<div class="sysline">' + m.html + '</div>');
    if (m.kind === 'warn') return el('<div class="sysline warn">' + m.html + '</div>');
    if (m.kind === 'round') return el('<div class="round"><span class="rl"></span><span class="rt">' + esc(m.text) + '</span><span class="rl"></span></div>');
    if (m.kind === 'concl') return buildConcl(m);

    if (m.from === 'me') {
      return el('<div class="msg me"><div class="body"><div class="bubble me">' + esc(m.text) + '</div></div></div>');
    }
    const member = state.members.find((x) => x.id === m.from) || {};
    const emoji = m.emoji || member.emoji || '✦';
    const name = m.name || member.name || 'AI';
    const prov = m.prov ? '<span class="prov">' + esc(m.prov) + '</span>' : '';
    const foot = m.foot ? '<div class="foot-note">' + esc(m.foot) + '</div>' : '';
    return el(
      '<div class="msg" data-round="' + (m.round || '') + '"><div class="av">' + esc(emoji) + '</div><div class="body">' +
      '<div class="namerow"><span class="nm">' + esc(name) + '</span>' + prov + '</div>' +
      '<div class="bubble">' + esc(m.text) + '</div>' + foot + '</div></div>'
    );
  }

  function buildConcl(m) {
    const secs = [];
    if (m.agreement && m.agreement.length) {
      secs.push('<div class="c-sec"><div class="c-label">합의점</div><ul>' +
        m.agreement.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>');
    }
    if (m.disputes && m.disputes.length) {
      secs.push('<div class="c-sec"><div class="c-label">쟁점</div><ul>' +
        m.disputes.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>');
    }
    const fin = m.conclusion
      ? '<div class="c-final"><div class="c-label">추천 결론</div><p>' + esc(m.conclusion) + '</p></div>' : '';
    return el(
      '<div class="concl"><div class="concl-in">' +
      '<div class="c-head"><div class="c-emblem">✦</div><div><div class="c-kicker">최종 결론</div>' +
      '<div class="c-topic">' + esc(m.topic || '회의') + '</div></div></div>' +
      secs.join('') + fin + '</div></div>'
    );
  }

  function renderChat() {
    log.innerHTML = '';
    log.appendChild(el('<div class="day">' + dayLabel() + '</div>'));
    if (!liveMode()) {
      log.appendChild(el('<div class="demo"><b>체험 데모</b> · API 키 없이 둘러보는 중</div>'));
    }
    state.chat.forEach((m) => log.appendChild(buildMsg(m)));
    scrollBottom(false);
  }

  function dayLabel() {
    const d = new Date();
    const w = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + w + '요일';
  }

  function push(msg) {
    const m = Object.assign({ id: uid(), ts: Date.now() }, msg);
    state.chat.push(m);
    saveChat();
    log.appendChild(buildMsg(m));
    scrollBottom();
    return m;
  }

  function sys(html, kind) {
    return push({ from: 'sys', kind: kind || 'sys', html: html });
  }

  /* ── 데모 시나리오 ──────────────────────────────────────── */
  const THEMES = [
    {
      id: 'tool', re: /밀워키|임팩|드릴|그라인더|배터리|공구|디월트|팩아웃|수평계|충전기|전동/,
      r1: {
        fast: '중고 공구는 조건 두 개만 보면 돼요 — 본체만인지, 배터리 사이클이 몇 번인지.',
        brain: 'M18 임팩은 1/4인치 육각 모델이 흔하고, 1/2인치 임팩 렌치는 볼트용이라 용도가 달라요. 모델명부터 확인하세요.',
        crit: '그 가격이면 본체만이거나 배터리가 짝퉁일 수 있어요. 판매자 이력과 정품 각인 사진부터 보세요.'
      },
      r2: {
        fast: '{crit} 말대로 배터리부터예요. 사이클이 적다는 사진이 없으면 그냥 넘기세요.',
        brain: '보태면 정품 배터리는 하단에 제조 연월 각인이 있어요. 연식이 최근이면 셀 상태도 괜찮은 편이에요.',
        crit: '{fast} 조건에 하나 더 — 택배면 검수 후 구매 조건을 남겨 두세요. 반품이 어려워요.'
      },
      agree: ['가격 자체는 매력적이에요', '본체·배터리 구성 확인이 먼저예요'],
      dispute: ['본체만일 때 새 제품과 비교할지', '짝퉁 배터리 위험을 어디까지 감수할지'],
      concl: '정품 배터리 사진과 사이클 수를 먼저 받아 보세요. 본체+정품 배터리면 사고, 본체만이면 새 제품 가격과 비교해 결정하세요.'
    },
    {
      id: 'car', re: /차|렌트|정비|주유|기름|타이어|보험|사고|범퍼|내비|주행|오일|와이퍼/,
      r1: {
        fast: '정비는 견적 두 곳 받고 같은 항목인지 비교하는 게 결론이에요.',
        brain: '같은 증상도 부품명이 다르면 값이 두 배 차이 나요. 견적서에 부품 코드를 적어 달라고 하세요.',
        crit: '보증이 남았으면 무상 범위부터 확인하세요. 유상으로 진행하고 나면 돌이키기 어려워요.'
      },
      r2: {
        fast: '{brain} 말한 부품 코드가 핵심이에요. 코드가 같은데 비싸면 이유를 물어야 해요.',
        brain: '그리고 소모품은 순정이 아니어도 등급만 맞으면 괜찮아요. 등급 표기가 없는 견적은 피하세요.',
        crit: '렌트 차량이면 임차인이 임의로 정비하면 약관 위반이 될 수 있어요. 캐피탈에 먼저 물어보세요.'
      },
      agree: ['견적은 두 곳 이상 비교', '부품 코드·보증 범위 확인'],
      dispute: ['순정 부품을 고집할지', '지금 고칠지 증상이 커질 때까지 볼지'],
      concl: '견적 두 곳을 부품 코드까지 적어 받아 비교하고, 보증 범위를 먼저 확인하세요. 렌트 차량이면 정비 전에 캐피탈 승인을 받으세요.'
    },
    {
      id: 'travel', re: /여행|숙소|풀빌라|펜션|호텔|제주|강원|비행기|예약|캠핑|놀러|휴가/,
      r1: {
        fast: '결론은 이동 시간이에요. 왕복 6시간 넘으면 1박 2일은 체력만 쓰고 끝나요.',
        brain: '숙소는 총액으로 비교해야 해요. 표시가에 청소비·주차비 붙으면 10만원 차이 나요.',
        crit: '사진 좋은 곳일수록 후기 날짜를 보세요. 최근 후기가 없으면 관리가 끊긴 곳일 수 있어요.'
      },
      r2: {
        fast: '{crit} 말대로 후기 날짜예요. 최근 3개월 후기가 세 개 이상이면 믿을 만해요.',
        brain: '보태면 온수풀이면 24시간인지 정해진 시간인지 확인하세요. 겨울엔 이게 결정적이에요.',
        crit: '그리고 취소 규정이에요. 날짜 임박해서 취소하면 전액 위약금인 곳이 많아요.'
      },
      agree: ['이동 시간이 첫 기준', '청소비 포함 총액으로 비교'],
      dispute: ['1박으로 갈지 2박으로 갈지', '온수풀을 꼭 넣을지'],
      concl: '이동 3시간 안쪽 후보 세 곳만 남기고, 청소비 포함 총액과 최근 후기 날짜로 줄 세우세요. 온수풀은 24시간 가동 여부를 확인한 곳으로 고르세요.'
    },
    {
      id: 'money', re: /주식|코인|비트|투자|적금|예금|월급|저축|금리|환율|대출|재테크|수익/,
      r1: {
        fast: '결론은 순서예요. 비상금 3개월치 먼저, 그다음 투자예요.',
        brain: '비상금은 하루 안에 찾을 수 있는 곳이어야 해요. 파킹통장이나 MMF가 맞고 주식은 아니에요.',
        crit: '수익률 얘기부터 나오면 조심하세요. 원금이 줄어드는 경우를 먼저 계산해야 해요.'
      },
      r2: {
        fast: '{brain} 말대로 비상금이 없으면 투자는 사치예요. 3개월치부터 채우세요.',
        brain: '보태면 적립식이면 자동이체 날짜를 월급날 다음 날로 두세요. 남는 돈으로 하면 안 남아요.',
        crit: '{fast} 계산에 하나 더 — 대출 금리가 수익률보다 높으면 투자보다 상환이 이득이에요.'
      },
      agree: ['비상금 3개월치가 먼저', '자동이체로 강제 적립'],
      dispute: ['투자 비중을 얼마로 둘지', '대출 상환을 먼저 할지'],
      concl: '비상금 3개월치를 파킹통장에 채운 뒤, 남는 돈은 월급날 다음 날 자동이체로 적립식에 넣으세요. 대출 금리가 연 5%를 넘으면 상환 비중을 더 두세요.'
    },
    {
      id: 'work', re: /현장|공수|일당|야간|작업|회사|출근|퇴근|야근|단가|정산/,
      r1: {
        fast: '야간이면 다음 날 오전 일정을 비워 두는 게 결론이에요.',
        brain: '야간 공수는 단가가 1.5배인지 시간외가 따로 붙는지 계약에 적혀 있어야 해요.',
        crit: '현장명과 단가를 그날 적어 두세요. 나중에 기억으로는 정산이 안 맞아요.'
      },
      r2: {
        fast: '{brain} 말대로 단가 조건이 먼저예요. 구두 약속만 있으면 정산 때 빠져요.',
        brain: '보태면 월 합계를 보려면 같은 현장이라도 날짜별로 나눠 적어야 해요.',
        crit: '{fast} 말한 오전 비우기에 하나 더 — 이동 시간까지 넣어야 실제 수면이 나와요.'
      },
      agree: ['단가·시간외 조건을 글로 남기기', '야간 다음 날 오전은 비우기'],
      dispute: ['야간을 계속 받을지', '주간만으로 버틸지'],
      concl: '현장명·단가·시간을 그날 기록으로 남기고, 야간 다음 날 오전은 일정을 비우세요. 월말 합계로 빠진 공수를 바로 잡으세요.'
    },
    {
      id: 'health', re: /병원|건강|체력|운동|수면|잠|다이어트|약|피로|아프/,
      r1: {
        fast: '결론은 잠이에요. 6시간 아래로 내려가면 다른 방법은 효과가 없어요.',
        brain: '수면은 시간보다 규칙성이 중요해요. 주말에도 기상 시간을 1시간 안에서 맞추세요.',
        crit: '영양제부터 사는 건 순서가 반대예요. 2주 기록해 보고 부족한 걸 사세요.'
      },
      r2: {
        fast: '{brain} 말대로 기상 시간 고정이 먼저예요. 그다음이 운동이에요.',
        brain: '보태면 잠들기 1시간 전에는 밝은 화면을 줄이세요. 이게 제일 빨리 듣는 방법이에요.',
        crit: '{fast} 말한 6시간 기준에 동의해요. 다만 통증이 있으면 기록보다 진료가 먼저예요.'
      },
      agree: ['기상 시간을 일정하게', '2주 기록하고 판단'],
      dispute: ['운동을 먼저 할지 잠을 먼저 잡을지'],
      concl: '기상 시간을 주말 포함 1시간 안으로 고정하고, 잠들기 1시간 전 화면을 줄이세요. 2주 기록해 보고 부족한 것만 보충하세요.'
    },
    {
      id: 'food', re: /먹|배달|메뉴|고기|치킨|커피|술|맛집|밥|야식|장보기|마트/,
      r1: {
        fast: '사러 갈 거면 부위부터 정하는 게 빨라요. 목살이면 양, 등심이면 맛이에요.',
        brain: '같은 1kg도 부위·등급에 따라 값이 두 배 차이 나요. 원산지와 등급 표시를 보세요.',
        crit: '행사 가격은 100g 단위로 헷갈리게 써 두는 곳이 있어요. 총 중량으로 계산하세요.'
      },
      r2: {
        fast: '{crit} 말대로 총 중량으로 봐야 해요. 100g 단가로 바꾸면 바로 보여요.',
        brain: '보태면 같은 부위도 손질 여부에 따라 단가가 달라요. 손질된 게 비싸 보여도 편해요.',
        crit: '{fast} 말한 부위 선택에 하나 더 — 냉동이면 해동 감량을 빼고 계산하세요.'
      },
      agree: ['100g 단가로 환산해 비교', '부위·등급을 먼저 정하기'],
      dispute: ['양을 볼지 맛(등급)을 볼지'],
      concl: '부위를 먼저 정하고 100g 단가로 환산해 두 곳만 비교하세요. 행사 가격은 총 중량 기준으로 다시 계산하면 실제로 싼 곳이 보여요.'
    }
  ];

  const GENERIC = {
    r1: {
      fast: '"{t}" — 결론부터 말하면 오늘 정하지 말고, 조건 하나만 먼저 확인해요.',
      brain: '판단 기준은 두 가지예요. 드는 돈과 걸리는 시간. 이 둘을 숫자로 놓으면 선택지가 줄어요.',
      crit: '반대쪽도 봐야 해요. 손해 보는 경우는 대부분 조건을 늦게 확인할 때 나와요.'
    },
    r2: {
      fast: '{brain} 말한 기준에 동의해요. 다만 "{t}"에서는 시간이 더 급해요.',
      brain: '{fast} 말에 보태면, 조건을 한 줄로 적어 두면 비교가 쉬워져요.',
      crit: '둘 다 맞는데, 결정을 미루는 비용도 계산해야 해요.'
    },
    agree: ['기준을 숫자로 놓고 비교', '조건 확인이 먼저'],
    dispute: ['지금 결정할지, 조건을 더 볼지'],
    concl: '조건을 한 줄(비용·시간·되돌릴 수 있는지)로 적어 보고 오늘 안에 결정하세요. 되돌릴 수 없는 지출이면 하루 더 두고 확인하세요.'
  };

  const TAILS = [
    '조건만 확인되면 바로 결정할 수 있어요.',
    '숫자로 놓고 보면 답이 좁혀져요.',
    '지금 정하지 않아도 되는 일이면 하루만 두고 보세요.',
    '되돌릴 수 있는지부터 따져 보세요.'
  ];

  function themeOf(topic) {
    for (const t of THEMES) if (t.re.test(topic)) return t;
    return null;
  }

  function roleKey(member, idx) {
    const r = (member.role || '') + ' ' + (member.prompt || '');
    if (/결론|핵심|빠른|속도|요약/.test(r)) return 'fast';
    if (/리스크|반대|비판|비평|검증|주의|함정/.test(r)) return 'crit';
    if (/스펙|근거|지식|자료|사실|숫자|계산/.test(r)) return 'brain';
    return ['fast', 'brain', 'crit'][idx % 3];
  }

  function demoLineFor(member, idx, topic, round) {
    const theme = themeOf(topic) || GENERIC;
    const k = roleKey(member, idx);
    const src = (round === 2 ? theme.r2 : theme.r1) || theme.r1;
    let line = (src && src[k]) || GENERIC.r1[k];
    const names = {};
    state.members.forEach((m, i) => { names[roleKey(m, i)] = m.name; });
    line = line
      .replace(/\{fast\}/g, names.fast || '빠른이')
      .replace(/\{brain\}/g, names.brain || '지식이')
      .replace(/\{crit\}/g, names.crit || '비평가')
      .replace(/\{t\}/g, clamp(topic, 40));
    if (round !== 2 && !theme.r1.fast.startsWith('"')) {
      const n = (state.demoSeen[k] = (state.demoSeen[k] || 0) + 1);
      if (n > 1) line += ' ' + TAILS[n % TAILS.length];
    }
    return line;
  }

  function demoConclusion(topic) {
    const theme = themeOf(topic) || GENERIC;
    return { agreement: theme.agree.slice(), disputes: theme.dispute.slice(), conclusion: theme.concl };
  }

  /* ── 실제 API ──────────────────────────────────────────── */
  function isModelError(err) {
    if (!err) return false;
    if (err.status === 400 || err.status === 404 || err.status === 422) return true;
    return /model|decommission|does not exist|not found/i.test(err.detail || err.message || '');
  }

  function explain(err, p) {
    const label = PROV[p].label;
    const s = err && err.status;
    if (s === 401 || s === 403) return label + ' 키가 맞지 않아요 — ⚙️ API 키에서 다시 저장해 주세요.';
    if (s === 429) return label + ' 무료 한도(429)를 넘었어요. 30초 뒤에 다시 보내 주세요.';
    if (s === 402) return label + ' 크레딧이 없어요 — 무료 모델로 바꾸거나 다른 키를 넣어 주세요.';
    if (s === 404 || s === 400) return label + ' 모델을 못 찾았어요. 다른 모델로 자동 재시도했어요.';
    if (s >= 500) return label + ' 쪽 서버가 잠깐 불안정해요. 조금 뒤 다시 보내 주세요.';
    if (err && err.name === 'AbortError') return '응답이 늦어서 끊었어요.';
    if (/Failed to fetch|NetworkError|load failed/i.test((err && err.message) || '')) return '네트워크에 닿지 못했어요 — 연결을 확인해 주세요.';
    return label + ' 응답 실패 — ' + clamp((err && (err.detail || err.message)) || '알 수 없는 오류', 80);
  }

  async function callChat(p, model, messages, opt) {
    opt = opt || {};
    const url = PROV[p].base + '/chat/completions';
    const headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + keyOf(p) };
    if (p === 'openrouter') {
      headers['HTTP-Referer'] = location.origin + location.pathname;
      headers['X-Title'] = '에이전트톡';
    }
    const body = {
      model: model,
      messages: messages,
      temperature: opt.temperature == null ? 0.8 : opt.temperature,
      max_tokens: opt.max_tokens || 600
    };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), opt.timeout || 55000);
    const outer = opt.signal;
    const onAbort = () => ctl.abort();
    if (outer) outer.addEventListener('abort', onAbort, { once: true });
    let res, text;
    try {
      res = await fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(body), signal: ctl.signal, mode: 'cors' });
      text = await res.text();
    } finally {
      clearTimeout(timer);
      if (outer) outer.removeEventListener('abort', onAbort);
    }
    let data = null;
    try { data = JSON.parse(text); } catch (e) {}
    if (!res.ok) {
      const msg = (data && data.error && (data.error.message || data.error.code)) || text || '';
      const err = new Error('HTTP ' + res.status);
      err.status = res.status; err.detail = String(msg).slice(0, 300);
      throw err;
    }
    const choice = data && data.choices && data.choices[0];
    let content = choice && choice.message && choice.message.content;
    if (Array.isArray(content)) content = content.map((c) => (typeof c === 'string' ? c : (c && c.text) || '')).join(' ');
    content = cleanText(content || '');
    if (!content) throw new Error('빈 응답을 받았어요.');
    return { text: content, model: (data && data.model) || model };
  }

  async function askMember(member, idx, messages, opt) {
    opt = opt || {};
    const routes = routeFor(member, idx);
    if (!routes.length) return { ok: false, demo: true };
    let lastErr = null, lastProv = routes[0];
    for (const p of routes) {
      lastProv = p;
      const chain = modelChain(p, idx);
      for (const model of chain) {
        try {
          const t0 = performance.now();
          const r = await callChat(p, model, messages, opt);
          return { ok: true, text: r.text, provider: p, model: r.model, ms: Math.round(performance.now() - t0) };
        } catch (err) {
          lastErr = err;
          if (err && err.name === 'AbortError') return { ok: false, aborted: true, err: err };
          if (isModelError(err)) continue;   // 모델 문제 → 다음 모델
          break;                             // 키·한도·네트워크 → 다음 제공자
        }
      }
    }
    return { ok: false, err: lastErr, provider: lastProv };
  }

  /* ── 프롬프트 ──────────────────────────────────────────── */
  function persona(member) {
    return '너는 "' + member.name + '"다. 이 단톡방에서 "' + (member.role || '조력자') + '" 역할을 맡고 있다. ' +
      (member.prompt ? member.prompt + ' ' : '') +
      '규칙: 한국어 해요체로 친한 친구끼리 톡 하듯 2~4문장, 220자 안쪽. 인사·자기소개·"AI로서" 금지. ' +
      '목록 기호나 마크다운 제목 없이 문장으로만. 다른 멤버를 이름으로 부를 수 있다. 지어내지 말고 모르면 모른다고 한다.';
  }

  function historyFor(member, limit) {
    const msgs = state.chat.filter((m) => m.from !== 'sys' && m.kind !== 'concl' && !m.pending).slice(-(limit || 16));
    return msgs.map((m) => {
      if (m.from === 'me') return { role: 'user', content: m.text };
      return { role: 'assistant', content: (m.name || 'AI') + ': ' + m.text };
    });
  }

  function footFor(res, demo, ms) {
    if (demo) return '체험 데모 · ' + ((ms || 700) / 1000).toFixed(1) + '초';
    const sec = ((res && res.ms) || ms || 900) / 1000;
    return '⚡ ' + sec.toFixed(1) + '초 만에 답장';
  }

  /* ── 일반 채팅 ─────────────────────────────────────────── */
  async function sendUser(text) {
    text = String(text || '').trim();
    if (!text || state.busy) return;
    push({ from: 'me', text: text });
    input.value = '';
    input.style.height = '';
    await replyAll(text);
  }

  function setBusy(b) {
    state.busy = b;
    const btn = $('#btnSend');
    btn.classList.toggle('busy', b);
    btn.disabled = b;
  }

  async function replyAll(topic) {
    const list = activeMembers();
    if (!list.length) {
      sys('<b>답할 멤버가 없어요.</b> 아래 <b>+ 멤버</b>로 추가하거나 칩을 켜 주세요.');
      return;
    }
    setBusy(true);
    try {
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        const idx = state.members.indexOf(m);
        await replyOne(m, idx, topic, 1);
      }
    } finally {
      setBusy(false);
    }
  }

  async function replyOne(member, idx, topic, round, opt) {
    opt = opt || {};
    if (state.meeting && state.meeting.cancelled) return null;

    const typing = el('<div class="msg"><div class="av">' + esc(member.emoji) + '</div>' +
      '<div class="body"><div class="namerow"><span class="nm">' + esc(member.name) + '</span></div>' +
      '<div class="bubble"><div class="typing"><i></i><i></i><i></i></div></div></div></div>');
    log.appendChild(typing);
    scrollBottom();

    let res = null, demo = !liveMode();
    if (demo) {
      const t0 = Date.now();
      const wait = 620 + Math.random() * 680;
      while (Date.now() - t0 < wait) {
        if (state.meeting && state.meeting.cancelled) break;
        await sleep(70);
      }
    } else {
      const messages = opt.messages || [{ role: 'system', content: persona(member) }].concat(historyFor(member));
      const callOpt = Object.assign({ signal: opt.signal }, opt.callOpt || {});
      res = await askMember(member, idx, messages, callOpt);
    }
    typing.remove();
    if (state.meeting && state.meeting.cancelled) return null;

    if (!demo && (!res || !res.ok)) {
      if (res && res.aborted) return null;
      const warn = res && res.provider ? explain(res.err, res.provider) : 'AI 응답을 받지 못했어요.';
      const now = Date.now();
      if (!(state.lastWarn && state.lastWarn.text === warn && now - state.lastWarn.at < 8000)) {
        state.lastWarn = { text: warn, at: now };
        sys('⚠️ ' + esc(warn) + '<br>⚙️ API 키에서 키를 확인하거나 잠시 뒤 다시 보내 주세요.', 'warn');
      }
      return null;
    }

    const text = demo ? demoLineFor(member, idx, topic, round) : res.text;
    const prov = demo ? 'DEMO' : PROV[res.provider].short;
    const msg = push({
      from: member.id,
      name: member.name,
      emoji: member.emoji,
      prov: prov,
      text: text,
      round: round || null,
      meetingId: opt.meetingId || null,
      foot: footFor(res, demo, null)
    });
    return msg;
  }

  /* ── 회의 모드 ─────────────────────────────────────────── */
  function meetingUI(label, on) {
    const tx = $('#meetTx');
    const btn = $('#btnMeeting');
    if (on) {
      tx.innerHTML = '<b>회의 중</b> · <span class="prog">' + esc(label) + '</span>';
      btn.textContent = '중단';
      btn.classList.add('stop');
    } else {
      tx.innerHTML = '<b>AI 회의 모드</b> — 주제 주면 셋이 토론·요약';
      btn.textContent = '회의 시작';
      btn.classList.remove('stop');
    }
  }

  async function runMeeting(topic) {
    topic = String(topic || '').trim();
    if (!topic) return;
    if (state.meeting) return;

    const roster = activeMembers();
    if (!roster.length) {
      sys('<b>답할 멤버가 없어요.</b> + 멤버로 추가하거나 칩을 켜 주세요.');
      return;
    }

    const mid = uid();
    const ctl = new AbortController();
    state.meeting = { id: mid, topic: topic, cancelled: false, ctl: ctl };
    if (input.value.trim() === topic) input.value = '';

    push({ from: 'me', text: '🏛️ 회의 주제: ' + topic });
    setBusy(true);

    try {
      /* 1라운드 */
      push({ kind: 'round', text: '1라운드 · 각자 첫 의견' });
      meetingUI('1라운드 0/' + roster.length, true);
      for (let i = 0; i < roster.length; i++) {
        if (state.meeting.cancelled) break;
        meetingUI('1라운드 ' + (i + 1) + '/' + roster.length, true);
        const m = roster[i];
        await replyOne(m, state.members.indexOf(m), topic, 1, { meetingId: mid, signal: ctl.signal });
      }

      /* 2라운드 */
      if (!state.meeting.cancelled) {
        push({ kind: 'round', text: '2라운드 · 서로 반박·보완' });
        const transcript = () => state.chat
          .filter((x) => x.meetingId === mid && x.from !== 'me' && x.kind !== 'concl')
          .map((x) => '[' + (x.round || 1) + '라운드] ' + x.name + ': ' + x.text)
          .join('\n');
        for (let i = 0; i < roster.length; i++) {
          if (state.meeting.cancelled) break;
          meetingUI('2라운드 ' + (i + 1) + '/' + roster.length, true);
          const m = roster[i];
          const prompt = liveMode() ? [
            { role: 'system', content: persona(m) },
            { role: 'user', content: '회의 주제: ' + topic + '\n\n지금까지 발언:\n' + transcript() },
            { role: 'user', content: '2라운드다. 앞선 발언 중 최소 한 명을 이름으로 지목해 반박하거나 보완해라. 같은 말 반복 금지, 2~3문장.' }
          ] : null;
          await replyOne(m, state.members.indexOf(m), topic, 2, { meetingId: mid, messages: prompt, signal: ctl.signal });
        }
      }

      /* 결론 */
      if (!state.meeting.cancelled) {
        push({ kind: 'round', text: '결론 · 합의점과 쟁점 정리' });
        meetingUI('결론 정리 중', true);
        await buildConclusion(topic, roster, mid, ctl);
      } else {
        sys('<b>회의를 멈췄어요.</b> 다시 시작하려면 위의 회의 시작을 눌러 주세요.');
      }
    } finally {
      state.meeting = null;
      meetingUI('', false);
      setBusy(false);
    }
  }

  async function buildConclusion(topic, roster, mid, ctl) {
    const transcript = state.chat
      .filter((x) => x.meetingId === mid && x.from !== 'me' && x.kind !== 'concl')
      .map((x) => '[' + (x.round || 1) + '라운드] ' + x.name + ': ' + x.text)
      .join('\n');

    if (!liveMode()) {
      await sleep(900);
      const c = demoConclusion(topic);
      push({ kind: 'concl', topic: topic, agreement: c.agreement, disputes: c.disputes, conclusion: c.conclusion });
      await sleep(120);
      sys('<b>회의 끝.</b> 마음에 안 드는 부분은 다시 물어보면 이어서 토론해요.');
      return;
    }

    const ask = roster[0];
    const idx = state.members.indexOf(ask);
    const messages = [
      { role: 'system', content: '너는 회의 정리 담당이다. 아래 토론을 읽고 아래 JSON 형식만 출력한다. 다른 말은 쓰지 않는다.\n' +
        '{"agreement":["합의된 점"],"disputes":["의견이 갈린 점"],"conclusion":"추천 결론 한두 문장"}\n' +
        'agreement와 disputes는 각각 1~3개, 짧은 구. conclusion은 실행 가능한 한두 문장. 한국어.' },
      { role: 'user', content: '회의 주제: ' + topic + '\n\n토론:\n' + transcript }
    ];
    const res = await askMember(ask, idx, messages, { temperature: 0.4, max_tokens: 500, signal: ctl.signal });
    if (state.meeting && state.meeting.cancelled) return;

    let card = null;
    if (res && res.ok) {
      const j = safeJSON(res.text);
      if (j) {
        card = {
          agreement: arr(j.agreement || j.agreements),
          disputes: arr(j.disputes || j.disagreement || j.issues),
          conclusion: str(j.conclusion || j.recommendation || j.summary)
        };
      } else {
        card = { agreement: [], disputes: [], conclusion: clamp(res.text, 400) };
      }
    }
    if (!card || (!card.agreement.length && !card.disputes.length && !card.conclusion)) {
      const c = demoConclusion(topic);
      card = { agreement: c.agreement, disputes: c.disputes, conclusion: c.conclusion };
      sys('⚠️ 결론 정리를 실시간으로 받지 못해 예시 요약으로 채웠어요. 다시 회의를 돌리면 실제 요약이 나와요.', 'warn');
    }
    push({ kind: 'concl', topic: topic, agreement: card.agreement, disputes: card.disputes, conclusion: card.conclusion });
    await sleep(120);
    sys('<b>회의 끝.</b> 마음에 안 드는 부분은 다시 물어보면 이어서 토론해요.');
  }

  function safeJSON(s) {
    let t = String(s || '').replace(/```json/gi, '').replace(/```/g, '').trim();
    const i = t.indexOf('{'), j = t.lastIndexOf('}');
    if (i < 0 || j < 0 || j <= i) return null;
    try { return JSON.parse(t.slice(i, j + 1)); } catch (e) { return null; }
  }
  const arr = (v) => Array.isArray(v) ? v.map((x) => cleanText(String(x))).filter(Boolean).slice(0, 3) :
    (v ? [cleanText(String(v))] : []);
  const str = (v) => v == null ? '' : cleanText(String(v));

  function toggleMeeting() {
    if (state.meeting) {
      state.meeting.cancelled = true;
      try { state.meeting.ctl.abort(); } catch (e) {}
      return;
    }
    const pre = input.value.trim();
    if (pre) { runMeeting(pre); return; }
    openTopic();
  }

  /* ── 모달 ──────────────────────────────────────────────── */
  function openOverlay(id) {
    const ov = document.getElementById(id);
    ov.classList.add('open');
    document.body.style.overflow = 'hidden';
    setTimeout(() => {
      const f = ov.querySelector('input, textarea');
      if (f && window.innerWidth > 520) f.focus();
    }, 80);
  }
  function closeOverlay(id) {
    document.getElementById(id).classList.remove('open');
    if (!$$('.overlay.open').length) document.body.style.overflow = '';
  }

  /* API 키 */
  function mask(k) {
    if (!k) return '';
    return k.slice(0, 4) + '•'.repeat(Math.max(4, Math.min(20, k.length - 8))) + k.slice(-4);
  }

  function openKeys() {
    const g = keyOf('groq'), o = keyOf('openrouter');
    const inG = $('#inGroq'), inO = $('#inOr');
    inG.value = ''; inO.value = '';
    inG.placeholder = g ? mask(g) + '  (저장됨, 바꾸려면 새로 입력)' : 'gsk_...';
    inO.placeholder = o ? mask(o) + '  (저장됨, 바꾸려면 새로 입력)' : 'sk-or-...';
    $('#stGroq').className = 'status ' + (g ? 'ok' : 'no');
    $('#stGroq').textContent = g ? '저장됨' : '미입력';
    $('#stOr').className = 'status ' + (o ? 'ok' : 'no');
    $('#stOr').textContent = o ? '저장됨' : '미입력';
    $('#testGroq').textContent = g ? '저장된 키로 동작 중 · 확인을 누르면 연결을 다시 봐요' : '';
    $('#testOr').textContent = o ? '저장된 키로 동작 중 · 확인을 누르면 연결을 다시 봐요' : '';
    $('#testGroq').className = 'testline';
    $('#testOr').className = 'testline';
    openOverlay('ovKeys');
  }

  async function verifyKey(p, key) {
    const headers = { 'Authorization': 'Bearer ' + key };
    const url = p === 'groq' ? PROV.groq.base + '/models' : PROV.openrouter.base + '/key';
    const res = await fetch(url, { headers: headers, mode: 'cors' });
    if (!res.ok) {
      const err = new Error('HTTP ' + res.status); err.status = res.status;
      try { const d = await res.json(); err.detail = (d.error && d.error.message) || ''; } catch (e) {}
      throw err;
    }
    if (p === 'groq') {
      const d = await res.json();
      const ids = (d.data || []).map((m) => m.id)
        .filter((id) => !/whisper|tts|guard|orpheus|embed|playai|rerank|parse/i.test(id));
      state.models.groq = orderGroq(ids);
      store.set(LS.models, state.models);
      return ids.length;
    }
    const d = await res.json();
    // 무료 모델 목록도 함께 갱신
    try {
      const r = await fetch(PROV.openrouter.base + '/models', { mode: 'cors' });
      if (r.ok) {
        const j = await r.json();
        const free = (j.data || []).map((m) => m.id).filter((id) => /:free$/.test(id));
        state.models.openrouter = ['openrouter/free'].concat(free.filter((id) => id !== 'openrouter/free')).slice(0, 6);
        store.set(LS.models, state.models);
      }
    } catch (e) {}
    return (d.data && d.data.label) ? 1 : 1;
  }

  function orderGroq(ids) {
    const pref = ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'llama-3.1-8b-instant', 'openai/gpt-oss-20b'];
    const out = [];
    pref.forEach((p) => { if (ids.indexOf(p) >= 0) out.push(p); });
    ids.forEach((id) => {
      if (out.indexOf(id) < 0 && /llama|qwen|gpt-oss|gemma|kimi|deepseek|mistral|glm/i.test(id)) out.push(id);
    });
    return out.slice(0, 8);
  }

  async function saveKeys() {
    const g = $('#inGroq').value.trim();
    const o = $('#inOr').value.trim();
    if (g && !/^gsk_/.test(g)) { line('#testGroq', 'bad', '✗ Groq 키는 gsk_ 로 시작해요. 복사한 값을 확인해 주세요.'); return; }
    if (o && !/^sk-or-/.test(o)) { line('#testOr', 'bad', '✗ OpenRouter 키는 sk-or- 로 시작해요. 복사한 값을 확인해 주세요.'); return; }
    if (g) state.keys.groq = g;
    if (o) state.keys.openrouter = o;
    persistKeys();

    const jobs = [];
    if (hasKey('groq')) jobs.push(checkP('groq'));
    if (hasKey('openrouter')) jobs.push(checkP('openrouter'));
    if (!jobs.length) {
      sys('<b>API 키를 비웠어요.</b> 체험 데모로 이어가요.');
      return;
    }
    await Promise.all(jobs);
    renderHeader();
    renderChat();
    const okAny = (hasKey('groq') && state.models.groq.length) || (hasKey('openrouter') && state.models.openrouter.length);
    sys('<b>API 키 저장 완료.</b> 이제 진짜 AI가 답해요 · ' +
      [hasKey('groq') ? 'Groq' : '', hasKey('openrouter') ? 'OpenRouter' : ''].filter(Boolean).join(' + ') +
      (okAny ? ' (모델 목록 확인됨)' : ''));
    setTimeout(() => closeOverlay('ovKeys'), 650);
  }

  async function checkP(p) {
    const sel = p === 'groq' ? '#testGroq' : '#testOr';
    const st = p === 'groq' ? '#stGroq' : '#stOr';
    line(sel, '', PROV[p].label + ' 확인 중…');
    try {
      const n = await verifyKey(p, keyOf(p));
      line(sel, 'ok', '✓ ' + PROV[p].label + ' 연결됨' + (p === 'groq' ? ' · 모델 ' + (state.models.groq.length || n) + '개' : ''));
      $(st).className = 'status ok';
      $(st).textContent = '연결됨';
      return true;
    } catch (err) {
      const t = explain(err, p);
      line(sel, 'bad', '✗ ' + t);
      $(st).className = 'status no';
      $(st).textContent = '확인 필요';
      return false;
    }
  }

  function line(sel, cls, text) {
    const elx = $(sel);
    if (!elx) return;
    elx.className = 'testline' + (cls ? ' ' + cls : '');
    elx.textContent = text;
  }

  let clearStep = 0;
  function clearKeys() {
    const b = $('#btnClearKeys');
    if (clearStep === 0) {
      clearStep = 1;
      b.textContent = '정말 삭제?';
      b.style.color = '#b0653c';
      setTimeout(() => { clearStep = 0; b.textContent = '키 삭제'; b.style.color = ''; }, 3200);
      return;
    }
    clearStep = 0;
    b.textContent = '키 삭제';
    b.style.color = '';
    state.keys = { groq: '', openrouter: '' };
    state.models = { groq: [], openrouter: [] };
    store.del(LS.keys); store.del(LS.models);
    $('#inGroq').value = ''; $('#inOr').value = '';
    $('#inGroq').placeholder = 'gsk_...'; $('#inOr').placeholder = 'sk-or-...';
    $('#stGroq').className = 'status no'; $('#stGroq').textContent = '미입력';
    $('#stOr').className = 'status no'; $('#stOr').textContent = '미입력';
    line('#testGroq', '', ''); line('#testOr', '', '');
    renderHeader();
    renderChat();
    closeOverlay('ovKeys');
    sys('<b>키를 지웠어요.</b> 체험 데모로 계속 둘러볼 수 있어요.');
  }

  /* 멤버 관리 */
  const EMOJIS = ['⚡', '🧠', '🔍', '🧮', '🎯', '🧭', '📎', '🛠️', '💰', '🤝', '🎨', '📊', '🌙', '🍀'];
  let newEmoji = '🧮', newEngine = 'auto';

  function renderMemberList() {
    const box = $('#mlist');
    box.innerHTML = '';
    if (!state.members.length) {
      box.innerHTML = '<div class="sh-sub">멤버가 없어요. 아래에서 한 명 추가해 주세요.</div>';
      return;
    }
    state.members.forEach((m) => {
      const row = document.createElement('div');
      row.className = 'mrow';
      row.innerHTML = '<div class="a">' + esc(m.emoji) + '</div>' +
        '<div class="mi"><div class="mn">' + esc(m.name) + '</div>' +
        '<div class="mr">' + esc(m.role || '조력자') + '</div></div>' +
        '<span class="eng">' + (m.engine === 'auto' ? 'AUTO' : m.engine === 'groq' ? 'GROQ' : 'OR') + '</span>' +
        '<button class="del" type="button">삭제</button>';
      const del = row.querySelector('.del');
      let armed = false;
      del.addEventListener('click', () => {
        if (!armed) {
          armed = true;
          del.textContent = '삭제?';
          del.classList.add('confirm');
          setTimeout(() => { armed = false; del.textContent = '삭제'; del.classList.remove('confirm'); }, 3000);
          return;
        }
        if (state.members.length <= 1) {
          sys('<b>마지막 한 명은 지울 수 없어요.</b> 새 멤버를 먼저 추가해 주세요.');
          return;
        }
        state.members = state.members.filter((x) => x.id !== m.id);
        saveMembers(); renderAll();
      });
      box.appendChild(row);
    });
  }

  function openMembers() {
    $('#inName').value = ''; $('#inRole').value = ''; $('#inPrompt').value = '';
    newEmoji = '🧮'; newEngine = 'auto';
    renderEmoji(); renderSeg(); renderMemberList();
    openOverlay('ovMembers');
  }

  function renderEmoji() {
    const box = $('#emojiPick');
    box.innerHTML = '';
    EMOJIS.forEach((e) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = e;
      b.className = e === newEmoji ? 'on' : '';
      b.addEventListener('click', () => { newEmoji = e; renderEmoji(); });
      box.appendChild(b);
    });
  }

  function renderSeg() {
    $$('#segEngine button').forEach((b) => b.classList.toggle('on', b.dataset.eng === newEngine));
  }

  function addMember() {
    const name = $('#inName').value.trim();
    if (!name) { $('#inName').focus(); $('#inName').placeholder = '이름을 먼저 적어 주세요'; return; }
    if (state.members.length >= 8) { sys('멤버는 8명까지예요.'); return; }
    const m = {
      id: 'm-' + uid(),
      name: name.slice(0, 10),
      emoji: newEmoji,
      role: $('#inRole').value.trim().slice(0, 24) || '조력자',
      prompt: $('#inPrompt').value.trim().slice(0, 300),
      engine: newEngine,
      on: true
    };
    state.members.push(m);
    saveMembers(); renderAll();
    $('#inName').value = ''; $('#inRole').value = ''; $('#inPrompt').value = '';
    sys('<b>' + esc(m.emoji + ' ' + m.name) + '</b> 합류했어요. 아래에서 칩을 눌러 답할지 정할 수 있어요.');
  }

  let resetStep = 0;
  function resetChat() {
    const b = $('#btnResetChat');
    if (resetStep === 0) {
      resetStep = 1;
      b.textContent = '정말 지울까요?';
      b.style.color = '#b0653c';
      setTimeout(() => { resetStep = 0; b.textContent = '대화 내역 초기화'; b.style.color = ''; }, 3200);
      return;
    }
    resetStep = 0;
    b.textContent = '대화 내역 초기화';
    b.style.color = '';
    state.chat = [];
    store.set(LS.chat, []);
    renderChat();
    sys('<b>대화 내역을 지웠어요.</b> 멤버 설정은 그대로예요.');
    closeOverlay('ovMembers');
  }

  function restoreDefaults() {
    state.members = DEFAULT_MEMBERS.map((m) => Object.assign({}, m));
    saveMembers(); renderAll();
    renderMemberList();
    sys('<b>기본 멤버 3명</b>으로 돌아왔어요.');
  }

  function renderAll() { renderHeader(); renderRoster(); renderToggles(); renderMemberList(); }

  /* 회의 주제 */
  function openTopic() {
    $('#inTopic').value = input.value.trim();
    updateTopicCount();
    openOverlay('ovTopic');
    setTimeout(() => $('#inTopic').focus(), 120);
  }
  function updateTopicCount() {
    const v = $('#inTopic').value;
    $('#topicCount').textContent = v.length + ' / 160';
  }

  /* ── 시드 대화 ─────────────────────────────────────────── */
  function seed() {
    if (!state.firstRun) return;
    const fast = state.members.find((m) => roleKey(m, 0) === 'fast') || state.members[0];
    const brain = state.members.find((m) => roleKey(m, 1) === 'brain') || state.members[1];
    const crit = state.members.find((m) => roleKey(m, 2) === 'crit') || state.members[2];
    state.chat = [
      { id: 's1', ts: Date.now(), from: 'me', text: '당근에 밀워키 M18 임팩 12만원, 살까?' },
      { id: 's2', ts: Date.now(), from: fast.id, name: fast.name, emoji: fast.emoji, prov: 'DEMO',
        text: '중고 공구는 조건 두 개만 보면 돼요 — 본체만인지, 배터리 사이클이 몇 번인지.',
        foot: '체험 데모 · 0.7초' },
      { id: 's3', ts: Date.now(), from: brain.id, name: brain.name, emoji: brain.emoji, prov: 'DEMO',
        text: 'M18 임팩은 1/4인치 육각 모델이 흔하고, 1/2인치 임팩 렌치는 볼트용이라 용도가 달라요. 모델명부터 확인하세요.' },
      { id: 's4', ts: Date.now(), from: crit.id, name: crit.name, emoji: crit.emoji, prov: 'DEMO',
        text: '그 가격이면 본체만이거나 배터리가 짝퉁일 수 있어요. 판매자 이력과 정품 각인 사진부터 보세요.' }
    ];
    saveChat();
    state.firstRun = false;
  }

  /* ── 이벤트 연결 ────────────────────────────────────────── */
  function wire() {
    $('#composer').addEventListener('submit', (e) => {
      e.preventDefault();
      sendUser(input.value);
    });
    $('#btnMeeting').addEventListener('click', toggleMeeting);
    $('#btnKeys').addEventListener('click', openKeys);
    $('#btnSaveKeys').addEventListener('click', saveKeys);
    $('#btnClearKeys').addEventListener('click', clearKeys);
    $$('[data-eye]').forEach((b) => {
      b.addEventListener('click', () => {
        const f = document.getElementById(b.dataset.eye);
        f.type = f.type === 'password' ? 'text' : 'password';
        b.style.opacity = f.type === 'text' ? '.55' : '1';
      });
    });
    $$('[data-close]').forEach((b) => {
      b.addEventListener('click', () => closeOverlay(b.dataset.close));
    });
    $$('.overlay').forEach((ov) => {
      ov.addEventListener('click', (e) => { if (e.target === ov) closeOverlay(ov.id); });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const open = $$('.overlay.open');
        if (open.length) closeOverlay(open[open.length - 1].id);
      }
    });

    $('#btnAddMember').addEventListener('click', addMember);
    $$('#segEngine button').forEach((b) => {
      b.addEventListener('click', () => { newEngine = b.dataset.eng; renderSeg(); });
    });
    $('#btnResetChat').addEventListener('click', resetChat);
    $('#btnDefaultMembers').addEventListener('click', restoreDefaults);

    $('#inTopic').addEventListener('input', updateTopicCount);
    $$('#topicChips button').forEach((b) => {
      b.addEventListener('click', () => { $('#inTopic').value = b.textContent; updateTopicCount(); });
    });
    $('#btnStartMeeting').addEventListener('click', () => {
      const t = $('#inTopic').value.trim();
      if (!t) { $('#inTopic').focus(); return; }
      closeOverlay('ovTopic');
      runMeeting(t);
    });

    $('#btnInstall').addEventListener('click', async () => {
      if (!state.installPrompt) return;
      state.installPrompt.prompt();
      try { await state.installPrompt.userChoice; } catch (e) {}
      state.installPrompt = null;
      $('#installWrap').hidden = true;
    });
  }

  /* PWA */
  function wirePWA() {
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.installPrompt = e;
      const w = $('#installWrap');
      if (w) w.hidden = false;
    });
  }

  /* ── 시작 ──────────────────────────────────────────────── */
  seed();
  wire();
  renderAll();
  renderChat();
  wirePWA();

  // 첫 화면에서 바로 데모를 체험할 수 있게 안내 한 줄
  if (state.firstRun === false && !state.chat.length) {
    sys('아래에 하고 싶은 말을 적어 보세요. <b>⚙️ API 키</b>를 넣으면 진짜 AI가 답해요.');
  }
})();

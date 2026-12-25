/* ============================================================================
   ВЫСОТА — игра про самые редкие ответы (по мотивам «Крыллиона»)
   Один режим: «Высота». Чистый JS, без сборки.
   ----------------------------------------------------------------------------
   Синхронизация комнат по умолчанию идёт через бесплатный публичный MQTT-брокер
   (без регистрации) — ничего настраивать не нужно, друзья заходят по ссылке.
   ----------------------------------------------------------------------------
   (Необязательно) Хочешь свою надёжную базу Firebase вместо публичного брокера:
   ШАГ 1. Открой https://console.firebase.google.com → создай проект (бесплатно).
   ШАГ 2. В проекте: Build → Realtime Database → Create Database → «Start in test mode».
   ШАГ 3. Project settings → Your apps → Web (</>) → скопируй объект firebaseConfig
          и вставь его значения ниже в FIREBASE_CONFIG. Сохрани файл — готово.
   Если FIREBASE_CONFIG пустой — используется публичный MQTT-брокер.
   ============================================================================ */
const FIREBASE_CONFIG = {
  apiKey: "",
  authDomain: "",
  databaseURL: "",   // ← обязательно, вида https://xxx-default-rtdb.firebaseio.com
  projectId: "",
  appId: ""
};

/* ============================================================================
   1. НАСТРОЙКИ ИГРЫ
   ============================================================================ */
const ROUNDS = 7;              // раундов за игру
const ROUND_SECONDS = 30;      // таймер раунда
const UNIQUE_BONUS = 15;       // бонус за уникальный ответ
const METERS_PER_POINT = 10;   // 1 очко = 10 метров высоты
const MANUAL_POINTS = 50;      // очки за ответ, засчитанный хозяином вручную

/* Очки за редкость: №1 → 10 очков, №50 → 100 очков, плавная шкала */
function pointsForPos(pos) {
  return Math.round(10 + (pos - 1) * (90 / 49));
}

/* ============================================================================
   2. БАЗА ВОПРОСОВ (questions.js) + НЕЧЁТКИЙ ПОИСК
   ============================================================================ */
function normalize(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* Расстояние Левенштейна с ранним выходом */
function levenshtein(a, b, max) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev = new Array(b.length + 1);
  const cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let best = cur[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
  }
  return prev[b.length];
}

/* Допускаем только «очень похожие» слова: 1 опечатка для коротких,
   2 — для длинных. Иначе легко засчитать совсем другое слово. */
function typoThreshold(len) {
  if (len <= 8) return 1;
  return 2;
}

/* --- Английский ввод → русские ответы -------------------------------------
   Игрок может написать ответ латиницей: либо транслитом («zenit», «moskva»),
   либо английским названием («Moscow», «Germany»). Переводим в кириллицу:
   сначала по словарю частых названий, затем транслитерацией. */
const EN_RU = {
  moscow: "москва", "saint petersburg": "санкт петербург", petersburg: "петербург",
  london: "лондон", paris: "париж", berlin: "берлин", rome: "рим", madrid: "мадрид",
  vienna: "вена", prague: "прага", warsaw: "варшава", athens: "афины", lisbon: "лиссабон",
  amsterdam: "амстердам", brussels: "брюссель", stockholm: "стокгольм", oslo: "осло",
  helsinki: "хельсинки", copenhagen: "копенгаген", dublin: "дублин", beijing: "пекин",
  tokyo: "токио", delhi: "дели", washington: "вашингтон", ottawa: "оттава", cairo: "каир",
  kyiv: "киев", kiev: "киев", minsk: "минск", baku: "баку", tbilisi: "тбилиси",
  yerevan: "ереван", astana: "астана", ankara: "анкара", istanbul: "стамбул",
  germany: "германия", france: "франция", italy: "италия", spain: "испания",
  england: "англия", britain: "британия", poland: "польша", greece: "греция",
  portugal: "португалия", netherlands: "нидерланды", holland: "голландия",
  belgium: "бельгия", austria: "австрия", switzerland: "швейцария", sweden: "швеция",
  norway: "норвегия", finland: "финляндия", denmark: "дания", ireland: "ирландия",
  iceland: "исландия", turkey: "турция", china: "китай", japan: "япония", india: "индия",
  usa: "сша", america: "америка", russia: "россия", ukraine: "украина", belarus: "беларусь",
  egypt: "египет", brazil: "бразилия", canada: "канада", australia: "австралия",
  mexico: "мексика", argentina: "аргентина", hungary: "венгрия", romania: "румыния",
  bulgaria: "болгария", croatia: "хорватия", serbia: "сербия", slovakia: "словакия",
  czechia: "чехия", "czech republic": "чехия", lithuania: "литва", latvia: "латвия",
  estonia: "эстония", georgia: "грузия", armenia: "армения", azerbaijan: "азербайджан",
  kazakhstan: "казахстан", uzbekistan: "узбекистан", mongolia: "монголия",
  vietnam: "вьетнам", thailand: "таиланд", korea: "корея", "south korea": "корея",
  iran: "иран", iraq: "ирак", israel: "израиль", "saudi arabia": "саудовская аравия",
  morocco: "марокко", nigeria: "нигерия", kenya: "кения", peru: "перу", chile: "чили",
  cuba: "куба", colombia: "колумбия"
};

/* Латиница → кириллица (транслит). Многосимвольные правила — первыми. */
const LAT_RULES = [
  ["shch", "щ"], ["yo", "ё"], ["zh", "ж"], ["kh", "х"], ["ts", "ц"], ["ch", "ч"],
  ["sh", "ш"], ["yu", "ю"], ["ya", "я"], ["ye", "е"], ["je", "е"], ["ph", "ф"],
  ["th", "т"], ["ck", "к"], ["qu", "кв"], ["oo", "у"], ["ee", "и"],
  ["a", "а"], ["b", "б"], ["c", "к"], ["d", "д"], ["e", "е"], ["f", "ф"], ["g", "г"],
  ["h", "х"], ["i", "и"], ["j", "дж"], ["k", "к"], ["l", "л"], ["m", "м"], ["n", "н"],
  ["o", "о"], ["p", "п"], ["q", "к"], ["r", "р"], ["s", "с"], ["t", "т"], ["u", "у"],
  ["v", "в"], ["w", "в"], ["x", "кс"], ["y", "и"], ["z", "з"]
];

function translitLatToCyr(s) {
  const t = String(s || "").toLowerCase();
  let out = "";
  let i = 0;
  while (i < t.length) {
    let hit = null;
    for (const [lat, cyr] of LAT_RULES) {
      if (t.startsWith(lat, i)) { hit = [lat.length, cyr]; break; }
    }
    if (hit) { out += hit[1]; i += hit[0]; } else { out += t[i]; i++; }
  }
  return out;
}

/* Кириллица → латиница — чтобы русский ответ совпал с латинской записью в базе. */
const CYR_RULES = [
  ["щ", "shch"], ["ё", "yo"], ["ж", "zh"], ["х", "kh"], ["ц", "ts"], ["ч", "ch"],
  ["ш", "sh"], ["ю", "yu"], ["я", "ya"], ["й", "y"], ["ы", "y"], ["э", "e"],
  ["а", "a"], ["б", "b"], ["в", "v"], ["г", "g"], ["д", "d"], ["е", "e"], ["з", "z"],
  ["и", "i"], ["к", "k"], ["л", "l"], ["м", "m"], ["н", "n"], ["о", "o"], ["п", "p"],
  ["р", "r"], ["с", "s"], ["т", "t"], ["у", "u"], ["ф", "f"], ["ь", ""], ["ъ", ""]
];

function translitCyrToLat(s) {
  const t = String(s || "").toLowerCase();
  let out = "";
  let i = 0;
  while (i < t.length) {
    let hit = null;
    for (const [cyr, lat] of CYR_RULES) {
      if (t.startsWith(cyr, i)) { hit = [cyr.length, lat]; break; }
    }
    if (hit) { out += hit[1]; i += hit[0]; } else { out += t[i]; i++; }
  }
  return out;
}

/* Варианты написания ответа, которые стоит проверить в базе. */
function inputVariants(rawText) {
  const base = normalize(rawText);
  if (!base) return [];
  const out = [base];
  if (/[a-z]/.test(base)) {
    if (EN_RU[base]) out.push(normalize(EN_RU[base]));
    out.push(normalize(translitLatToCyr(base)));
  }
  if (/[а-я]/.test(base)) out.push(normalize(translitCyrToLat(base)));
  return out.filter((v, i) => v && out.indexOf(v) === i);
}

/* Ищем ответ в базе темы. Возвращает { pos, word } или null */
function findAnswer(topicIndex, rawText) {
  const q = QUESTIONS[topicIndex];
  if (!q) return null;
  const texts = inputVariants(rawText);
  if (!texts.length) return null;

  // 1) точное совпадение с основным словом или синонимом
  for (const text of texts) {
    for (let i = 0; i < q.answers.length; i++) {
      const a = q.answers[i];
      const variants = [a.word].concat(a.syn || []);
      for (const v of variants) {
        if (normalize(v) === text) return { pos: i + 1, word: a.word };
      }
    }
  }

  // 2) мягкая проверка опечаток
  let best = null;
  for (const text of texts) {
    for (let i = 0; i < q.answers.length; i++) {
      const a = q.answers[i];
      const variants = [a.word].concat(a.syn || []);
      for (const v of variants) {
        const nv = normalize(v);
        const max = typoThreshold(Math.max(nv.length, text.length));
        const d = levenshtein(text, nv, max);
        if (d <= max && (!best || d < best.d)) best = { d, pos: i + 1, word: a.word };
      }
    }
  }
  if (best) return { pos: best.pos, word: best.word };

  // 3) короткая форма длинного названия: «Охотское» → «Охотское море»,
  //    «лаптевых» → «Море Лаптевых». Срабатывает, только если такой набор слов
  //    подходит ровно к одному ответу темы — иначе «море» подошло бы ко всем морям.
  const words = (s) => normalize(s).split(/[\s-]+/).filter(Boolean);
  for (const text of texts) {
    if (text.length < 3) continue;
    const tw = words(text);
    if (!tw.length) continue;
    const hits = new Set();
    for (let i = 0; i < q.answers.length; i++) {
      const a = q.answers[i];
      const variants = [a.word].concat(a.syn || []);
      for (const v of variants) {
        const vw = words(v);
        if (tw.every((w) => vw.some((x) => {
          const max = typoThreshold(Math.max(w.length, x.length));
          return levenshtein(w, x, max) <= max;
        }))) { hits.add(i + 1); break; }
      }
    }
    if (hits.size === 1) {
      const pos = hits.values().next().value;
      return { pos, word: q.answers[pos - 1].word };
    }
  }
  return null;
}

/* ============================================================================
   3. СЛОЙ СИНХРОНИЗАЦИИ (Firebase Realtime DB или демо-режим)
   ============================================================================ */
function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = res;
    s.onerror = () => rej(new Error("Не загрузился " + src));
    document.head.appendChild(s);
  });
}

/* Публичный MQTT-брокер (без регистрации) — бесплатная синхронизация комнат.
   Хост комнаты держит состояние и рассылает его; остальные шлют ему действия. */
const MQTT_URL = "wss://broker.hivemq.com:8884/mqtt";
const MQTT_NS = "vysota_krillion_2f9c/";

const Backend = {
  mode: "demo",
  db: null,
  mqtt: null,
  amHost: false,
  room: null,
  cb: null,
  onMsg: null,
  demoKey: (code) => "vysota_demo_" + code,
  bc: null,

  ready: null,
  init() {
    if (!this.ready) this.ready = this._init();
    return this.ready;
  },

  async _init() {
    if (FIREBASE_CONFIG.databaseURL) {
      await loadScript("https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js");
      await loadScript("https://www.gstatic.com/firebasejs/10.12.2/firebase-database-compat.js");
      firebase.initializeApp(FIREBASE_CONFIG);
      this.db = firebase.database();
      this.mode = "firebase";
      return;
    }
    setSyncBadge("Подключаемся…", "wait");
    try {
      await loadScript("mqtt.min.js");
      const client = mqtt.connect(MQTT_URL, {
        clientId: "vysota_" + Math.random().toString(16).slice(2, 12),
        clean: true,
        reconnectPeriod: 2000,
        connectTimeout: 12000,
        keepalive: 30
      });
      await new Promise((res, rej) => {
        const to = setTimeout(() => rej(new Error("MQTT timeout")), 14000);
        client.on("connect", () => { clearTimeout(to); res(); });
        client.on("error", () => { /* ждём reconnect */ });
      });
      this.mqtt = client;
      this.mode = "mqtt";
      setSyncBadge("Связь есть", "ok");
    } catch (e) {
      this.mode = "demo";
      try { this.bc = new BroadcastChannel("vysota_demo"); } catch (e2) { this.bc = null; }
      setSyncBadge("Нет связи", "off");
    }
  },

  topicState: (code) => MQTT_NS + code + "/state",
  topicAct: (code) => MQTT_NS + code + "/act",

  async create(code, room) {
    if (this.mode === "firebase") { await this.db.ref("rooms/" + code).set(room); return; }
    if (this.mode === "mqtt") {
      this.amHost = true;
      this.room = room;
      this._publishState(code);
      return;
    }
    localStorage.setItem(this.demoKey(code), JSON.stringify(room));
    this._demoPing(code);
  },

  async update(code, patch) {
    if (this.mode === "firebase") { await this.db.ref("rooms/" + code).update(patch); return; }
    if (this.mode === "mqtt") {
      if (this.amHost) {
        // Важно: не мутируем текущий объект, иначе UI не увидит переход
        // «лобби → игра» (prev и room окажутся одним и тем же объектом).
        const next = JSON.parse(JSON.stringify(this.room || {}));
        Object.keys(patch).forEach((p) => setPath(next, p, patch[p]));
        this.room = next;
        this._publishState(code);
        if (this.cb) this.cb(this.room);
      } else {
        this.mqtt.publish(this.topicAct(code), JSON.stringify({ t: "patch", patch }));
      }
      return;
    }
    const room = this._demoGet(code) || {};
    Object.keys(patch).forEach((path) => setPath(room, path, patch[path]));
    localStorage.setItem(this.demoKey(code), JSON.stringify(room));
    this._demoPing(code);
  },

  async get(code) {
    if (this.mode === "firebase") {
      const snap = await this.db.ref("rooms/" + code).get();
      return snap.exists() ? snap.val() : null;
    }
    if (this.mode === "mqtt") {
      if (this.room && this.room.code === code) return this.room;
      return await this._mqttFetch(code);
    }
    return this._demoGet(code);
  },

  watch(code, cb) {
    if (this.mode === "firebase") {
      const ref = this.db.ref("rooms/" + code);
      const handler = (snap) => cb(snap.exists() ? snap.val() : null);
      ref.on("value", handler);
      return () => ref.off("value", handler);
    }
    if (this.mode === "mqtt") {
      this.cb = cb;
      const tState = this.topicState(code);
      const tAct = this.topicAct(code);
      this.onMsg = (topic, payload) => {
        if (topic === tState) {
          try { this.room = JSON.parse(payload.toString()); cb(this.room); } catch (e) { /* ignore */ }
        } else if (topic === tAct && this.amHost) {
          this._applyAction(code, payload);
        }
      };
      this.mqtt.on("message", this.onMsg);
      this.mqtt.subscribe(tState);
      if (this.amHost) this.mqtt.subscribe(tAct);
      return () => {
        this.mqtt.removeListener("message", this.onMsg);
        this.mqtt.unsubscribe(tState);
        if (this.amHost) {
          this.mqtt.publish(tState, "", { retain: true }); // очистить комнату
          this.mqtt.unsubscribe(tAct);
        }
        this.cb = null;
        this.amHost = false;
        this.room = null;
      };
    }
    const local = () => cb(this._demoGet(code));
    const bcHandler = (e) => { if (e.data && e.data.code === code) local(); };
    if (this.bc) this.bc.addEventListener("message", bcHandler);
    const storageHandler = (e) => { if (e.key === this.demoKey(code)) local(); };
    window.addEventListener("storage", storageHandler);
    local();
    return () => {
      if (this.bc) this.bc.removeEventListener("message", bcHandler);
      window.removeEventListener("storage", storageHandler);
    };
  },

  _publishState(code) {
    if (this.mqtt) this.mqtt.publish(this.topicState(code), JSON.stringify(this.room), { retain: true });
  },

  _applyAction(code, payload) {
    let msg;
    try { msg = JSON.parse(payload.toString()); } catch (e) { return; }
    if (!this.room) return;
    const next = JSON.parse(JSON.stringify(this.room)); // копия — см. комментарий в update()
    if (msg.t === "join") {
      if (!next.players) next.players = {};
      if (!next.players[msg.pid]) {
        next.players[msg.pid] = { name: msg.name, alt: 0, total: 0, answered: false, joinedAt: Date.now() };
      }
    } else if (msg.t === "patch") {
      Object.keys(msg.patch || {}).forEach((p) => setPath(next, p, msg.patch[p]));
    } else if (msg.t === "leave") {
      if (next.players) delete next.players[msg.pid];
    }
    this.room = next;
    this._publishState(code);
    if (this.cb) this.cb(this.room);
  },

  _mqttFetch(code) {
    return new Promise((res) => {
      const topic = this.topicState(code);
      let done = false;
      let handler = null;
      const finish = (val) => {
        if (done) return;
        done = true;
        if (handler) this.mqtt.removeListener("message", handler);
        this.mqtt.unsubscribe(topic);
        if (val) this.room = val; // кэш: повторный get() не должен ждать брокера
        res(val);
      };
      handler = (t, payload) => {
        if (t !== topic || done) return;
        try { finish(JSON.parse(payload.toString())); } catch (e) { finish(null); }
      };
      this.mqtt.on("message", handler);
      this.mqtt.subscribe(topic);
      setTimeout(() => finish(null), 3500);
    });
  },

  _demoGet(code) {
    try { return JSON.parse(localStorage.getItem(this.demoKey(code)) || "null"); }
    catch (e) { return null; }
  },
  _demoPing(code) {
    if (this.bc) this.bc.postMessage({ code });
  }
};

/* Запись по пути "a/b/c" — как update() в Firebase (null удаляет ключ).
   Нужно, чтобы демо-режим вёл себя так же, как Realtime Database. */
function setPath(obj, path, value) {
  const parts = String(path).split("/");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!cur[k] || typeof cur[k] !== "object") cur[k] = {};
    cur = cur[k];
  }
  const last = parts[parts.length - 1];
  if (value === null) delete cur[last];
  else cur[last] = value;
}

/* ============================================================================
   4. СОСТОЯНИЕ КЛИЕНТА И УТИЛИТЫ
   ============================================================================ */
const $ = (id) => document.getElementById(id);
const AVATAR_COLORS = ["#3ddc84", "#ffd166", "#7ec8ff", "#ff9f68", "#c792ea", "#66e0d0", "#ff8fb1", "#a0e57c"];

const state = {
  pid: null,
  name: "",
  code: null,
  room: null,
  isHost: false,
  myAnswer: null,      // {word, pos, points}
  answered: false,
  roundEndsAt: 0,
  timerId: null,
  unwatch: null,
  lastRoundPoints: 0,
  muted: false
};

function uid() {
  return Math.random().toString(36).slice(2, 10);
}
function makeCode() {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 4; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
}
function colorFor(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
function initial(name) {
  return (name || "?").trim().charAt(0).toUpperCase();
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function pickTopics(n) {
  return shuffle(QUESTIONS.map((_, i) => i)).slice(0, n);
}

/* ============================================================================
   5. UI: ЭКРАНЫ, ТОСТЫ, МОДАЛКА, ЗВУК
   ============================================================================ */
function showScreen(id) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("active", s.id === id));
  $("topbar").classList.toggle("hidden", id === "screen-menu");
  $("balloon").classList.toggle("hidden", id === "screen-menu");
  window.scrollTo(0, 0);
}

function toast(text, kind) {
  const el = document.createElement("div");
  el.className = "toast" + (kind ? " " + kind : "");
  el.textContent = text;
  $("toasts").appendChild(el);
  setTimeout(() => {
    el.style.transition = "opacity .3s, transform .3s";
    el.style.opacity = "0";
    el.style.transform = "translateY(8px)";
    setTimeout(() => el.remove(), 320);
  }, 2200);
}

function modal(title, html) {
  $("modalTitle").textContent = title;
  $("modalBody").innerHTML = html;
  $("modalClose").textContent = "Понятно";
  $("modal").classList.remove("hidden");
}

/* Индикатор связи с сервером синхронизации (виден в меню и лобби) */
function setSyncBadge(text, kind) {
  const el = $("syncBadge");
  if (!el) return;
  el.textContent = (kind === "ok" ? "🟢 " : kind === "off" ? "🔴 " : "🟡 ") + text;
  el.className = "syncBadge " + (kind || "");
  el.classList.remove("hidden");
}

let audioCtx = null;
function beep(freq, dur, type) {
  if (state.muted) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type || "sine";
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.16, audioCtx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start();
    o.stop(audioCtx.currentTime + dur + 0.02);
  } catch (e) { /* звук не критичен */ }
}

function haptic(type) {
  const tg = window.Telegram && window.Telegram.WebApp;
  if (!tg || !tg.HapticFeedback) return;
  try {
    if (type === "success") tg.HapticFeedback.notificationOccurred("success");
    else if (type === "error") tg.HapticFeedback.notificationOccurred("error");
    else tg.HapticFeedback.impactOccurred("light");
  } catch (e) { /* ignore */ }
}

function flyScore(text) {
  const el = document.createElement("div");
  el.className = "flyScore";
  el.textContent = text;
  el.style.left = "50%";
  el.style.top = "38%";
  el.style.transform = "translateX(-50%)";
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1500);
}

/* ============================================================================
   6. НЕБО: градиент меняется с высотой
   ============================================================================ */
const SKY_STOPS = [
  { at: 0.00, c: ["#8fd3f4", "#a8e0d8", "#c9ecd2"] },
  { at: 0.25, c: ["#5fb8e8", "#8ed6c9", "#bfe6c0"] },
  { at: 0.50, c: ["#2f7fc4", "#4fa8b8", "#8fd0a8"] },
  { at: 0.75, c: ["#1b3f7a", "#2a5f8f", "#3f8f8a"] },
  { at: 1.00, c: ["#050a20", "#0b1436", "#141a44"] }
];
function lerpColor(a, b, t) {
  const pa = a.match(/\w\w/g).map((h) => parseInt(h, 16));
  const pb = b.match(/\w\w/g).map((h) => parseInt(h, 16));
  const p = pa.map((v, i) => Math.round(v + (pb[i] - v) * t));
  return "#" + p.map((v) => v.toString(16).padStart(2, "0")).join("");
}
function applySky(alt, maxAlt) {
  const t = Math.max(0, Math.min(1, alt / Math.max(1, maxAlt)));
  let i = 0;
  while (i < SKY_STOPS.length - 2 && t > SKY_STOPS[i + 1].at) i++;
  const a = SKY_STOPS[i], b = SKY_STOPS[i + 1];
  const k = (t - a.at) / (b.at - a.at || 1);
  const cols = a.c.map((c, j) => lerpColor(c, b.c[j], k));
  $("sky").style.background = "linear-gradient(180deg," + cols[0] + " 0%," + cols[1] + " 45%," + cols[2] + " 100%)";
  $("stars").style.opacity = Math.max(0, (t - 0.45) / 0.55).toFixed(2);
  $("clouds").style.opacity = Math.max(0, 1 - t * 1.5).toFixed(2);
  $("ground").style.transform = "translateY(" + Math.round(t * 60) + "px)";
  const btm = 12 + t * 62;
  $("balloon").style.bottom = btm + "vh";
}

/* ============================================================================
   7. РАБОТА С КОМНАТОЙ
   ============================================================================ */
function myPlayer() {
  return state.room && state.room.players ? state.room.players[state.pid] : null;
}
function playerList() {
  if (!state.room || !state.room.players) return [];
  return Object.keys(state.room.players)
    .filter((pid) => state.room.players[pid])
    .map((pid) => Object.assign({ pid }, state.room.players[pid]))
    .sort((a, b) => (b.alt || 0) - (a.alt || 0));
}

async function createRoom() {
  if (Backend.ready) await Backend.ready; // ждём подключения, иначе комната уйдёт в офлайн-режим
  const name = ($("inpName").value || "").trim() || "Игрок";
  state.name = name;
  state.pid = state.pid || uid();
  const code = makeCode();
  state.code = code;
  state.isHost = true;

  const topics = pickTopics(ROUNDS);
  const room = {
    code,
    hostId: state.pid,
    createdAt: Date.now(),
    status: "lobby",
    round: 1,
    topics,
    roundStartedAt: 0,
    answers: {},
    players: {}
  };
  room.players[state.pid] = { name, alt: 0, total: 0, answered: false, joinedAt: Date.now() };

  await Backend.create(code, room);
  enterRoom(code, true);
}

async function joinRoom(code) {
  if (Backend.ready) await Backend.ready; // ждём подключения, иначе комната не найдётся
  code = (code || "").toUpperCase().trim();
  if (!code) { toast("Введите код комнаты", "warn"); return; }
  const name = ($("inpName").value || "").trim() || "Игрок";
  state.name = name;
  state.pid = state.pid || uid();

  const room = await Backend.get(code);
  if (!room) { toast("Комната не найдена", "warn"); return; }
  if (room.status !== "lobby") { toast("Игра уже началась", "warn"); return; }
  if (Object.keys(room.players || {}).filter((pid) => room.players[pid]).length >= 12) { toast("Комната заполнена", "warn"); return; }

  state.code = code;
  state.isHost = room.hostId === state.pid;
  Backend.amHost = false; // в MQTT-режиме хост — только создатель комнаты
  await Backend.update(code, { ["players/" + state.pid]: { name, alt: 0, total: 0, answered: false, joinedAt: Date.now() } });
  enterRoom(code, false);
}

function enterRoom(code, isNew) {
  state.code = code;
  state.myAnswer = null;
  state.answered = false;
  state.lastRoundPoints = 0;
  if (state.unwatch) state.unwatch();
  state.unwatch = Backend.watch(code, onRoomUpdate);
  const link = location.origin + location.pathname + "?room=" + code;
  $("inviteLink").value = link;
  $("roomCode").textContent = code;
  $("codeChip").textContent = code;
  $("codeChip").classList.remove("hidden");
  if (isNew) showScreen("screen-lobby");
}

async function leaveRoom() {
  stopTimer();
  if (state.code) {
    try { await Backend.update(state.code, { ["players/" + state.pid]: null }); } catch (e) { /* ignore */ }
  }
  if (state.unwatch) { state.unwatch(); state.unwatch = null; }
  state.code = null;
  state.room = null;
  state.isHost = false;
  $("codeChip").classList.add("hidden");
  history.replaceState(null, "", location.pathname);
  showScreen("screen-menu");
}

/* ============================================================================
   8. РЕАКТИВНОЕ ОБНОВЛЕНИЕ ПО СОСТОЯНИЮ КОМНАТЫ
   ============================================================================ */
function onRoomUpdate(room) {
  if (!room) {
    if (state.code) { toast("Комната закрыта", "warn"); leaveRoom(); }
    return;
  }
  const prev = state.room;
  state.room = room;
  state.isHost = room.hostId === state.pid;

  if (room.status !== "playing") stopTimer();

  const prevStatus = prev ? prev.status : null;
  const prevRound = prev ? prev.round : null;

  if (room.status === "lobby") {
    renderLobby();
    if (prevStatus !== "lobby") showScreen("screen-lobby");
  } else if (room.status === "playing") {
    if (prevStatus !== "playing" || prevRound !== room.round) startRound();
    renderGame();
    if (prevStatus !== "playing") showScreen("screen-game");
    maybeReveal();
  } else if (room.status === "results") {
    renderResults();
    if (prevStatus !== "results" || prevRound !== room.round) {
      beep(660, 0.12); beep(880, 0.14);
      showScreen("screen-results");
    }
  } else if (room.status === "final") {
    renderFinal();
    if (prevStatus !== "final") { beep(700, 0.14); setTimeout(() => beep(950, 0.2), 130); showScreen("screen-final"); }
  }
}

/* ============================================================================
   9. ЛОББИ
   ============================================================================ */
function renderLobby() {
  const list = playerList();
  $("playersList").innerHTML = list.map((p) => `
    <div class="playerRow">
      <div class="avatar" style="background:${colorFor(p.name)}">${initial(p.name)}</div>
      <div class="pname">${escapeHtml(p.name)}${p.pid === state.pid ? " (ты)" : ""}</div>
      ${p.pid === state.room.hostId ? '<span class="badge host">ХОЗЯИН</span>' : ""}
    </div>`).join("");

  const isHost = state.isHost;
  $("btnStart").classList.toggle("hidden", !isHost);
  $("waitingBox").classList.toggle("hidden", isHost);
  $("shareBox").classList.toggle("hidden", false);
  $("hostHint").textContent = isHost
    ? (list.length < 2 ? "Можно лететь и одному, но с друзьями веселее — скинь ссылку!" : "Все в сборе? Поехали!")
    : "Ждём, пока хозяин комнаты начнёт игру…";
}

async function startGame() {
  if (!state.isHost) return;
  const patch = {
    status: "playing",
    round: 1,
    roundStartedAt: Date.now(),
    answers: {},
    _scored: 0,
    topics: pickTopics(ROUNDS)
  };
  Object.keys(state.room.players || {}).forEach((pid) => {
    if (!state.room.players[pid]) return;
    patch["players/" + pid + "/total"] = 0;
    patch["players/" + pid + "/alt"] = 0;
    patch["players/" + pid + "/answered"] = false;
    patch["players/" + pid + "/lastPoints"] = 0;
  });
  await Backend.update(state.code, patch);
}

/* ============================================================================
   10. РАУНД
   ============================================================================ */
function startRound() {
  state.myAnswer = null;
  state.answered = false;
  state.lastRoundPoints = 0;
  $("inpAnswer").value = "";
  $("inpAnswer").disabled = false;
  $("btnSend").disabled = false;
  $("answerStatus").textContent = "";
  $("answerStatus").className = "answerStatus";
  const prevMe = myPlayer();
  const lp = prevMe && prevMe.lastPoints;
  $("lastRoundInfo").textContent = lp ? "Прошлый раунд: +" + lp + " очков" : "";
  startTimer();
}

function currentTopicIndex() {
  const r = state.room;
  if (!r || !r.topics) return 0;
  return r.topics[(r.round - 1) % r.topics.length] || 0;
}

function startTimer() {
  stopTimer();
  const total = ROUND_SECONDS * 1000;
  const started = state.room.roundStartedAt || Date.now();
  state.roundEndsAt = started + total;
  tick();
  state.timerId = setInterval(tick, 200);
}

function stopTimer() {
  if (state.timerId) { clearInterval(state.timerId); state.timerId = null; }
}

function tick() {
  const left = Math.max(0, state.roundEndsAt - Date.now());
  const sec = Math.ceil(left / 1000);
  $("timerText").textContent = sec;
  const C = 2 * Math.PI * 19;
  $("ringFg").style.strokeDashoffset = (C * (1 - left / (ROUND_SECONDS * 1000))).toFixed(1);
  $("ringFg").style.stroke = left < 6000 ? "#ff6b6b" : "#3ddc84";
  if (left <= 0) {
    stopTimer();
    maybeReveal();
  }
}

function renderGame() {
  const r = state.room;
  $("roundLabel").textContent = r.round + "/" + ROUNDS;
  const qi = currentTopicIndex();
  $("topicText").textContent = QUESTIONS[qi] ? QUESTIONS[qi].topic : "—";

  const me = myPlayer();
  const alt = (me && me.alt) || 0;
  $("myAlt").textContent = alt;
  const maxAlt = 8000;
  $("altFill").style.width = Math.min(100, (alt / maxAlt) * 100) + "%";

  const others = playerList().filter((p) => p.pid !== state.pid);
  const maxOther = others.reduce((m, p) => Math.max(m, p.alt || 0), 0);
  $("ghostFill").style.width = Math.min(100, (maxOther / maxAlt) * 100) + "%";

  applySky(alt, maxAlt);

  $("playersMini").innerHTML = playerList().map((p) => `
    <div class="miniPill">
      <span class="miniDot ${p.answered ? "answered" : ""}"></span>
      ${escapeHtml(p.name)}${p.pid === state.pid ? " (ты)" : ""} · ${p.alt || 0} м
    </div>`).join("");

  if (state.answered) {
    $("inpAnswer").disabled = true;
    $("btnSend").disabled = true;
    if (!$("answerStatus").textContent) {
      $("answerStatus").className = "answerStatus ok";
      $("answerStatus").textContent = "Ответ принят. Ждём остальных…";
    }
  }
}

async function submitAnswer(e) {
  if (e) e.preventDefault();
  if (state.answered || !state.room || state.room.status !== "playing") return;
  const raw = ($("inpAnswer").value || "").trim();
  if (!raw) { toast("Напиши ответ", "warn"); return; }

  const qi = currentTopicIndex();
  const found = findAnswer(qi, raw);
  const round = state.room.round;

  if (found) {
    state.answered = true;
    state.myAnswer = { word: found.word, pos: found.pos, points: pointsForPos(found.pos), raw };
    haptic("success");
    beep(880, 0.1);
    $("answerStatus").className = "answerStatus ok";
    $("answerStatus").textContent = "Есть в базе! Редкость №" + found.pos + " — ждём остальных…";
    await Backend.update(state.code, {
      ["answers/" + round + "/" + state.pid]: { word: found.word, pos: found.pos, ts: Date.now() },
      ["players/" + state.pid + "/answered"]: true
    });
  } else {
    // Нет в базе: запоминаем попытку (хозяин сможет засчитать вручную),
    // но игрок вправе написать другой ответ — раунд его не «закрывает».
    haptic("error");
    beep(220, 0.18, "square");
    $("answerStatus").className = "answerStatus err";
    $("answerStatus").textContent = "Такого ответа нет в базе. Напиши другой!";
    $("inpAnswer").value = "";
    $("inpAnswer").focus();
    await Backend.update(state.code, {
      ["answers/" + round + "/" + state.pid]: { word: raw, pos: 0, ts: Date.now() }
    });
  }

  renderGame();
  maybeReveal();
}

/* Раскрытие раунда: все ответили ИЛИ вышло время */
async function maybeReveal() {
  const r = state.room;
  if (!r || r.status !== "playing") return;
  const players = Object.keys(r.players || {}).filter((pid) => r.players[pid]);
  const answers = (r.answers && r.answers[r.round]) || {};
  // Промах (pos 0) не закрывает раунд — игрок может написать другой ответ.
  const allAnswered = players.length > 0 && players.every((pid) => answers[pid] && answers[pid].pos > 0);
  const timeUp = Date.now() >= (r.roundStartedAt || 0) + ROUND_SECONDS * 1000;
  if (!allAnswered && !timeUp) return;

  const fresh = await Backend.get(state.code);
  if (!fresh || fresh.status !== "playing" || fresh.round !== r.round) return;
  await Backend.update(state.code, { status: "results", revealedAt: Date.now() });
}

/* ============================================================================
   11. ПОДСЧЁТ РЕЗУЛЬТАТОВ РАУНДА
   ============================================================================ */
function computeResults(room, round) {
  const answers = (room.answers && room.answers[round]) || {};
  const rows = Object.keys(room.players || {})
    .filter((pid) => room.players[pid])
    .map((pid) => {
      const p = room.players[pid];
      const a = answers[pid];
      return {
        pid,
        name: p.name,
        answered: !!a,
        word: a ? a.word : null,
        pos: a ? a.pos : 0,
        manual: !!(a && a.manual),
        key: a && a.pos ? "p" + a.pos : null
      };
    });

  // Совпадения: одинаковый ответ (по позиции в базе) у 2+ игроков
  const counts = {};
  rows.forEach((r) => { if (r.key) counts[r.key] = (counts[r.key] || 0) + 1; });

  rows.forEach((r) => {
    if (!r.answered) { r.points = 0; r.tag = "none"; return; }
    if (r.manual) { r.points = MANUAL_POINTS; r.tag = "manual"; return; }
    if (!r.pos) { r.points = 0; r.tag = "zero"; return; }
    if (counts[r.key] > 1) { r.points = 0; r.tag = "match"; return; }
    r.points = pointsForPos(r.pos) + UNIQUE_BONUS;
    r.tag = "unique";
  });

  rows.sort((a, b) => b.points - a.points || (a.pos || 999) - (b.pos || 999));
  return rows;
}

/* Итоги считаем заново из всех сыгранных раундов — идемпотентно,
   чтобы повторные/параллельные записи не удваивали очки. */
function computeTotals(room) {
  const totals = {};
  Object.keys(room.players || {}).forEach((pid) => {
    if (room.players[pid]) totals[pid] = 0;
  });
  for (let rd = 1; rd <= room.round; rd++) {
    computeResults(room, rd).forEach((r) => {
      totals[r.pid] = (totals[r.pid] || 0) + r.points;
    });
  }
  return totals;
}

/* Лучшие (самые редкие) ответы за всю игру — считаем у каждого клиента
   из данных комнаты, а не из локальной истории. */
function collectRareAnswers(room) {
  const out = [];
  for (let rd = 1; rd <= room.round; rd++) {
    computeResults(room, rd).forEach((r) => {
      if (r.points > 0 && r.tag !== "manual") out.push({ round: rd, name: r.name, word: r.word, pos: r.pos, points: r.points });
    });
  }
  return out.sort((a, b) => b.points - a.points).slice(0, 8);
}

function renderResults() {
  const room = state.room;
  const round = room.round;
  const qi = currentTopicIndex();
  const rows = computeResults(room, round);
  const me = rows.find((r) => r.pid === state.pid);

  $("resultsTitle").textContent = "Раунд " + round + " из " + ROUNDS;
  $("resultsTopic").textContent = "Тема: " + (QUESTIONS[qi] ? QUESTIONS[qi].topic : "—");

  const isHostNow = state.isHost;
  $("resultsList").innerHTML = rows.map((r, i) => {
    const tag = r.tag === "match" ? '<span class="tag match">Совпадение!</span>'
      : r.tag === "unique" ? '<span class="tag unique">Уникально +' + UNIQUE_BONUS + "</span>"
      : r.tag === "manual" ? '<span class="tag unique">Засчитано</span>'
      : r.tag === "zero" ? '<span class="tag zero">Нет в базе</span>'
      : '<span class="tag zero">Не ответил</span>';
    const answer = r.answered ? escapeHtml(r.word) + (r.pos ? " · №" + r.pos : "") : "—";
    const hostBtn = isHostNow && r.answered && r.tag === "zero"
      ? `<button class="btnAccept" data-pid="${r.pid}">Засчитать</button>`
      : isHostNow && r.tag === "manual"
      ? `<button class="btnAccept undo" data-pid="${r.pid}">Отменить</button>`
      : "";
    return `<div class="resRow ${r.pid === state.pid ? "me" : ""} ${r.tag === "match" ? "dupe" : ""}">
      <div class="resRank">${i + 1}</div>
      <div class="resMain">
        <div class="resName">${escapeHtml(r.name)}${r.pid === state.pid ? " (ты)" : ""}</div>
        <div class="resAnswer">${answer}</div>
      </div>
      <div class="resPts"><b>${r.points > 0 ? "+" + r.points : "0"}</b>${tag}${hostBtn}</div>
    </div>`;
  }).join("");

  // Начисляем очки в комнату — абсолютными суммами (идемпотентно)
  if (room._scored !== round) {
    const totals = computeTotals(room);
    const patch = { _scored: round };
    Object.keys(totals).forEach((pid) => {
      patch["players/" + pid + "/total"] = totals[pid];
      patch["players/" + pid + "/alt"] = totals[pid] * METERS_PER_POINT;
      patch["players/" + pid + "/answered"] = false;
    });
    rows.forEach((r) => { patch["players/" + r.pid + "/lastPoints"] = r.points; });
    Backend.update(state.code, patch);
  }

  if (me) {
    state.lastRoundPoints = me.points;
    const msg = me.tag === "match" ? "Совпадение! Ответ аннулирован."
      : me.tag === "unique" ? "Уникальный ответ! +" + me.points + " очков."
      : me.tag === "zero" ? "Ответа нет в базе — 0 очков."
      : "Ты не ответил.";
    $("resultsBest").textContent = msg;
    if (me.points > 0) flyScore("+" + me.points + " очков");
  }

  const isHost = state.isHost;
  const last = round >= ROUNDS;
  $("btnNext").classList.toggle("hidden", !isHost);
  $("btnNext").textContent = last ? "К финалу 🏁" : "Следующий раунд →";
  $("waitingResults").classList.toggle("hidden", isHost);
}

async function nextRound() {
  if (!state.isHost) return;
  const room = state.room;
  if (room.round >= ROUNDS) {
    await Backend.update(state.code, { status: "final" });
    return;
  }
  const next = room.round + 1;
  await Backend.update(state.code, {
    status: "playing",
    round: next,
    roundStartedAt: Date.now(),
    ["answers/" + next]: {}
  });
}

/* ============================================================================
   12. ФИНАЛ
   ============================================================================ */
function renderFinal() {
  const room = state.room;
  const list = playerList();
  const top3 = list.slice(0, 3);
  const order = [1, 0, 2]; // 2-е, 1-е, 3-е место
  const heights = ["52%", "78%", "38%"];
  const medals = ["🥈", "🥇", "🥉"];
  $("podium").innerHTML = order.map((idx, k) => {
    const p = top3[idx];
    if (!p) return "";
    return `<div class="podCol">
      <div class="podName">${escapeHtml(p.name)}</div>
      <div class="podAlt">${p.alt || 0} м</div>
      <div class="podBlock" style="height:${heights[k]}">${medals[k]}</div>
    </div>`;
  }).join("");

  $("finalList").innerHTML = list.map((p, i) => `
    <div class="resRow ${p.pid === state.pid ? "me" : ""}">
      <div class="resRank">${i + 1}</div>
      <div class="resMain">
        <div class="resName">${escapeHtml(p.name)}${p.pid === state.pid ? " (ты)" : ""}</div>
        <div class="resAnswer">${p.total || 0} очков</div>
      </div>
      <div class="resPts"><b>${p.alt || 0} м</b></div>
    </div>`).join("");

  const best = collectRareAnswers(room);
  $("rareAnswers").innerHTML = best.length
    ? best.map((h) => `<div class="rareRow">
        <span class="who">${escapeHtml(h.name)}</span>
        <span class="what">${escapeHtml(h.word)} · №${h.pos} · +${h.points}</span>
      </div>`).join("")
    : '<div class="rareRow"><span class="who">—</span><span class="what">Пока пусто</span></div>';

  const me = myPlayer();
  if (me) applySky(me.alt || 0, 8000);
}

/* ============================================================================
   14. TELEGRAM MINI APP
   ============================================================================ */
function initTelegram() {
  const tg = window.Telegram && window.Telegram.WebApp;
  if (!tg) return;
  try {
    tg.ready();
    tg.expand();
    if (tg.setHeaderColor) tg.setHeaderColor("#8fd3f4");
    if (tg.setBackgroundColor) tg.setBackgroundColor("#0b1026");
  } catch (e) { /* ignore */ }

  const user = tg.initDataUnsafe && tg.initDataUnsafe.user;
  if (user) {
    const nm = [user.first_name, user.last_name].filter(Boolean).join(" ") || user.username || "Игрок";
    if (!$("inpName").value) $("inpName").value = nm.slice(0, 16);
    $("tgBadge").classList.remove("hidden");
  }
}

function shareToTelegram() {
  const link = location.origin + location.pathname + "?room=" + state.code;
  const text = "Летим в «Высоту»! Отвечай реже всех и поднимайся выше. Код комнаты: " + state.code;
  const tg = window.Telegram && window.Telegram.WebApp;
  const url = "https://t.me/share/url?url=" + encodeURIComponent(link) + "&text=" + encodeURIComponent(text);
  if (tg && tg.openTelegramLink) tg.openTelegramLink(url);
  else window.open(url, "_blank");
}

/* ============================================================================
   15. УТИЛИТЫ UI
   ============================================================================ */
function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

/* Смена ника (в меню — поле имени, в лобби — кнопка «Сменить ник») */
function openRename() {
  modal("Сменить ник", `
    <label class="field"><span>Новое имя</span>
      <input id="renameInput" maxlength="16" value="${escapeHtml(state.name)}" autocomplete="off">
    </label>
    <button id="renameSave" class="btn btnPrimary">Сохранить</button>`);
  const inp = $("renameInput");
  if (inp) {
    inp.focus();
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") saveRename(); });
  }
  $("renameSave").addEventListener("click", saveRename);
}

async function saveRename() {
  const name = ($("renameInput").value || "").trim();
  if (!name) { toast("Введи имя", "warn"); return; }
  state.name = name;
  sessionStorage.setItem("vysota_name", name);
  $("inpName").value = name;
  if (state.code) {
    try { await Backend.update(state.code, { ["players/" + state.pid + "/name"]: name }); } catch (e) { /* ignore */ }
  }
  $("modal").classList.add("hidden");
  toast("Ник изменён", "good");
}

/* Поиск комнаты по коду с повтором — retained-сообщение брокера
   иногда приходит не с первого раза. */
async function findRoom(code) {
  for (let i = 0; i < 2; i++) {
    const room = await Backend.get(code);
    if (room) return room;
    if (i === 0) await new Promise((r) => setTimeout(r, 800));
  }
  return null;
}

/* Окно приглашения по ссылке: сразу просим имя и подключаем к комнате. */
function showInvite(code, room) {
  const players = Object.keys((room && room.players) || {}).filter((pid) => room.players[pid]);
  const host = room && room.players ? room.players[room.hostId] : null;
  modal("Приглашение в игру", `
    <p class="center">Комната <b>${escapeHtml(code)}</b>${host ? " · хозяин: " + escapeHtml(host.name) : ""}</p>
    <p class="muted center">В лобби уже ${players.length} ${players.length === 1 ? "игрок" : "игрока"}</p>
    <label class="field"><span>Твоё имя</span>
      <input id="inviteName" maxlength="16" placeholder="Небоискатель" autocomplete="off" value="${escapeHtml(state.name || "")}">
    </label>
    <button id="inviteJoin" class="btn btnPrimary">Присоединиться 🚀</button>`);
  $("modalClose").textContent = "Отмена";
  const inp = $("inviteName");
  const go = () => {
    const nm = (inp.value || "").trim();
    if (!nm) { toast("Введи имя", "warn"); inp.focus(); return; }
    state.name = nm;
    sessionStorage.setItem("vysota_name", nm);
    $("inpName").value = nm;
    $("modal").classList.add("hidden");
    joinRoom(code);
  };
  $("inviteJoin").addEventListener("click", go);
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  setTimeout(() => inp.focus(), 50);
}

/* ============================================================================
   16. ИНИЦИАЛИЗАЦИЯ И СОБЫТИЯ
   ============================================================================ */
async function boot() {
  state.pid = sessionStorage.getItem("vysota_pid") || uid();
  sessionStorage.setItem("vysota_pid", state.pid);
  state.name = sessionStorage.getItem("vysota_name") || "";
  if (state.name) $("inpName").value = state.name;

  initTelegram();
  await Backend.init();

  if (Backend.mode === "demo") {
    const note = document.querySelector(".demoNote");
    if (note) note.textContent = "Офлайн-режим: не удалось подключиться к сети синхронизации. Ссылка-приглашение синхронизирует только вкладки этого браузера.";
  }

  // Ссылка-приглашение ?room=КОД
  const params = new URLSearchParams(location.search);
  const roomParam = (params.get("room") || "").toUpperCase();
  if (roomParam) {
    $("inpCode").value = roomParam;
    const room = await findRoom(roomParam);
    if (room && room.status === "lobby") {
      if (state.name) joinRoom(roomParam);
      else showInvite(roomParam, room);
    } else if (room) {
      toast("Игра в этой комнате уже началась", "warn");
    } else if (Backend.mode === "demo") {
      modal("Нет связи", "Не удалось подключиться к серверу синхронизации. Проверь интернет и открой ссылку заново.");
    } else {
      toast("Комната не найдена — попроси новую ссылку", "warn");
    }
  }

  showScreen("screen-menu");
}

function bindEvents() {
  $("btnCreate").addEventListener("click", createRoom);
  $("btnJoin").addEventListener("click", () => joinRoom($("inpCode").value));
  $("inpCode").addEventListener("keydown", (e) => { if (e.key === "Enter") joinRoom($("inpCode").value); });
  $("inpName").addEventListener("input", () => {
    state.name = $("inpName").value.trim();
    sessionStorage.setItem("vysota_name", state.name);
  });
  $("btnStart").addEventListener("click", startGame);
  $("btnLeave").addEventListener("click", leaveRoom);
  $("btnRename").addEventListener("click", openRename);
  $("answerForm").addEventListener("submit", submitAnswer);
  $("btnNext").addEventListener("click", nextRound);
  // Хозяин вручную засчитывает/отменяет ответ игрока (сбрасываем _scored, чтобы пересчитать)
  $("resultsList").addEventListener("click", (e) => {
    const btn = e.target.closest(".btnAccept");
    if (!btn || !state.isHost || !state.room) return;
    const pid = btn.dataset.pid;
    const round = state.room.round;
    const undo = btn.classList.contains("undo");
    Backend.update(state.code, {
      ["answers/" + round + "/" + pid + "/manual"]: undo ? null : true,
      _scored: 0
    });
  });
  $("btnAgain").addEventListener("click", () => { if (state.isHost) startGame(); else toast("Ждём хозяина комнаты"); });
  $("btnToMenu").addEventListener("click", leaveRoom);
  $("btnShareTg").addEventListener("click", shareToTelegram);
  $("btnCopy").addEventListener("click", async () => {
    const link = $("inviteLink").value;
    try {
      await navigator.clipboard.writeText(link);
      toast("Ссылка скопирована", "good");
    } catch (e) {
      $("inviteLink").select();
      document.execCommand("copy");
      toast("Ссылка скопирована", "good");
    }
  });
  $("btnMute").addEventListener("click", () => {
    state.muted = !state.muted;
    $("btnMute").textContent = state.muted ? "🔇" : "🔊";
  });
  $("modalClose").addEventListener("click", () => $("modal").classList.add("hidden"));
  $("linkHow").addEventListener("click", (e) => {
    e.preventDefault();
    modal("Как играть", `
      <p>Каждый раунд — новая тема. Нужно назвать <b>самый редкий</b> правильный ответ из базы.</p>
      <ol>
        <li>Чем реже твой ответ в базе (№1 — самый банальный, №50 — самый редкий), тем больше очков: от 10 до 100.</li>
        <li>Если такой же ответ назвал кто-то ещё в комнате — у обоих <b>0 очков</b> и пометка «Совпадение!».</li>
        <li>Уникальный ответ приносит бонус <b>+${UNIQUE_BONUS}</b> очков.</li>
        <li>Очки умножаются на ${METERS_PER_POINT} и превращаются в <b>высоту полёта в метрах</b>.</li>
        <li>Всего ${ROUNDS} раундов. Кто выше всех — тот победил.</li>
      </ol>
      <p>Опечатки прощаются: «Санкт-Петербург», «питер» и «спб» — это один ответ.
      Можно писать коротко: «Охотское» вместо «Охотское море». Английские названия тоже
      понимаются: «Moscow» = «Москва».</p>
      <p>Если ответа нет в базе — напиши другой, попыток сколько угодно.</p>`);
  });
  window.addEventListener("beforeunload", () => {
    if (state.code) {
      try { Backend.update(state.code, { ["players/" + state.pid]: null }); } catch (e) { /* ignore */ }
    }
  });
}

bindEvents();
boot();
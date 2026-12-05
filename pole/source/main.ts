import './style.css';
import { fntFromPlanes, type FntJson, type PoleFonts } from './assets/fnt';
import { libFromSprites, type LibJson, type PoleLib, type SpritePixels } from './assets/lib';
import { decodeCp866 } from './encoding/cp866';
import { PwmAudio, WebAudioOutput } from './engine/audio';
import { GameInput } from './engine/input';
import { BorlandRng } from './engine/rng';
import { CanvasPresenter, Screen } from './engine/screen';
import { RealClock } from './engine/timing';
import type { Machine } from './engine/types';
import { fontPlaneFromRgba, rgbaToIndexed, type RgbaImage } from './assets/spriteImage';
import { LEAGUE_BUTTONS, createChgkDebug, parseQuestionsCsv, runChgk, type ChgkDebug, type ChgkImages, type ChgkQuestion } from './game/chgk';
import { defaultRenderSpec } from './spec';

const BASE = import.meta.env.BASE_URL;
const ASSETS = `${BASE}assets/`;

declare global {
  interface Window {
    __chgk?: {
      state: () => (ChgkDebug & { entry: number[] | null }) | null;
      ready: () => boolean;
      questions: () => number;
      key: (k: string) => void;
      pick: (n: number) => void;
    };
  }
}

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) {
  throw new Error('Missing #app root element');
}

app.innerHTML = `
  <main class="studio">
    <header class="masthead">
      <h1 class="wordmark" aria-label="Что? Где? Когда?">ЧТО?&nbsp;ГДЕ?&nbsp;<span class="wordmark-2">КОГДА?</span></h1>
    </header>

    <section id="play-view" class="play-panel">
      <div class="crt-frame">
        <canvas id="screen" width="640" height="350" aria-label="Игровой экран"></canvas>
      </div>

      <form id="entry-bar" autocomplete="off">
        <label for="entry-input" class="entry-label">Ответ:</label>
        <input id="entry-input" type="text" autocapitalize="characters" autocorrect="off"
          spellcheck="false" enterkeyhint="done" lang="ru" placeholder="Введите ответ" />
      </form>

      <div id="touch-controls" aria-label="Сенсорное управление">
        <button id="btn-space" type="button" class="key key-space">ДАЛЕЕ</button>
        <button id="btn-league-0" type="button" class="key key-league" hidden>ЛИГА ПРЕТЕНДЕНТОВ</button>
        <button id="btn-league-1" type="button" class="key key-league" hidden>ЛИГА ФАВОРИТОВ</button>
      </div>

      <div id="question-card" hidden><p class="qc-head"></p><p class="qc-text"></p></div>



      <div class="deck">
        <button id="restart-btn" type="button">Новая игра</button>
        <button id="sound-toggle" type="button">Звук: ВЫКЛ</button>
      </div>

      <p class="hint keys-hint">ПРОБЕЛ / клик / тап по экрану — начать, крутить волчок, дальше ·
        буквы + ENTER — название команды и ответ · Ctrl+S — звук · ESC — новая игра</p>
      <pre id="game-status" class="statusline">Загрузка ресурсов...</pre>
    </section>
  </main>
`;

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Missing required element: ${selector}`);
  }
  return element;
}

const canvas = requireElement<HTMLCanvasElement>('#screen');
const restartBtn = requireElement<HTMLButtonElement>('#restart-btn');
const soundToggleBtn = requireElement<HTMLButtonElement>('#sound-toggle');
const gameStatus = requireElement<HTMLPreElement>('#game-status');
const btnSpace = requireElement<HTMLButtonElement>('#btn-space');
const btnLeague = [requireElement<HTMLButtonElement>('#btn-league-0'), requireElement<HTMLButtonElement>('#btn-league-1')];
const entryBar = requireElement<HTMLFormElement>('#entry-bar');
const entryInput = requireElement<HTMLInputElement>('#entry-input');

const params = new URLSearchParams(window.location.search);
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const speedFactor = Math.max(0.1, Number.parseFloat(params.get('fast') ?? '1') || 1);

let spriteLib: PoleLib | null = null;
let fontPlanes: PoleFonts | null = null;
let questions: ChgkQuestion[] = [];
let images: ChgkImages | null = null;

const audioOutput = new WebAudioOutput();
let soundEnabled: boolean = params.get('sound') === '0' ? false : true;

interface RunHandle {
  controller: AbortController;
  input: GameInput;
  audio: PwmAudio;
  state: ChgkDebug;
}

let currentRun: RunHandle | null = null;
let runCounter = 0;

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
}

function updateSoundButton(): void {
  soundToggleBtn.textContent = `Звук: ${soundEnabled ? 'ВКЛ' : 'ВЫКЛ'}`;
}

function setSoundEnabled(value: boolean): void {
  soundEnabled = value;
  if (currentRun) {
    currentRun.audio.enabled = value;
  }
  if (value) {
    audioOutput.unlock().catch(() => {});
  }
  updateSoundButton();
}

function abortCurrentRun(reason: string): void {
  currentRun?.controller.abort(new DOMException(reason, 'AbortError'));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function gameLoop(): Promise<void> {
  for (;;) {
    runCounter += 1;
    const controller = new AbortController();
    const { signal } = controller;

    const screen = new Screen();
    if (spriteLib) screen.setSprites(spriteLib.sprites);
    if (fontPlanes) screen.setFonts(fontPlanes);

    const clock = new RealClock(speedFactor, signal);
    const rng = new BorlandRng(Number.isNaN(seedParam) ? (Date.now() ^ (runCounter << 16)) >>> 0 : seedParam >>> 0);
    const input = new GameInput(screen, clock, signal);
    const audio = new PwmAudio(clock, rng, audioOutput);
    audio.enabled = soundEnabled;
    input.onEscape = () => abortCurrentRun('escape-restart');
    input.onBossKey = () => setSoundEnabled(false);
    input.onToggleSound = () => setSoundEnabled(!soundEnabled);

    const machine: Machine = { screen, input, audio, clock, rng, signal };
    const state = createChgkDebug();
    currentRun = { controller, input, audio, state };

    const presenter = new CanvasPresenter(screen, canvas, defaultRenderSpec.palette, () => input.textEntry);
    presenter.start();
    gameStatus.textContent = `Вопросов в базе для игры: ${questions.length}. Нажмите ПРОБЕЛ или тапните по экрану.`;

    try {
      await runChgk({
        machine,
        questions,
        images: images!,
        spriteSize: (id) => {
          const sp = spriteLib!.sprites[id];
          return { width: sp.width, height: sp.height };
        },
        state,
      });
      gameStatus.textContent = 'Игра завершена. Новая игра...';
    } catch (error) {
      if (!signal.aborted) {
        const message = error instanceof Error ? error.message : String(error);
        gameStatus.textContent = `Ошибка игры: ${message} — перезапуск через 2 с.`;
        console.error(error);
        await sleep(1700);
      } else {
        gameStatus.textContent = 'Перезапуск...';
      }
    } finally {
      presenter.stop();
      currentRun = null;
    }
    await sleep(300);
  }
}

function unlockAudio(): void {
  audioOutput.unlock().catch(() => {});
}

document.addEventListener('keydown', (event) => {
  const run = currentRun;
  if (!run || isTypingTarget(event.target)) {
    return;
  }
  if (event.ctrlKey && (event.code === 'KeyS' || event.key === 's' || event.key === 'S')) {
    event.preventDefault();
    setSoundEnabled(!soundEnabled);
    return;
  }
  if (event.key === 'Escape') {
    run.input.onEscape?.();
    return;
  }
  if (run.state.scene === 'league' && run.state.pick === null) {
    const st = run.state;
    if (event.key === '1' || event.key === '2') st.pick = Number(event.key) - 1;
    else if (event.key.startsWith('Arrow')) {
      event.preventDefault();
      st.hover = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? 0 : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : st.hover;
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      st.pick = st.hover;
    }
    unlockAudio();
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    run.input.onBossKey?.();
    return;
  }
  if (event.key === ' ' || event.key === 'Enter' || event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Backspace') {
    event.preventDefault();
  }
  unlockAudio();
  run.input.handleKey(event.key, { alt: event.altKey, ctrl: event.ctrlKey });
});

document.addEventListener('keyup', (event) => {
  currentRun?.input.handleKeyUp(event.key);
});

/** Кнопка выбора лиги под точкой экрана (или -1). */
function leagueAt(event: PointerEvent): number {
  const r = canvas.getBoundingClientRect();
  const x = ((event.clientX - r.left) / r.width) * canvas.width;
  const y = ((event.clientY - r.top) / r.height) * canvas.height;
  return LEAGUE_BUTTONS.findIndex((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);
}

canvas.addEventListener('pointermove', (event) => {
  const st = currentRun?.state;
  if (st?.scene !== 'league' || st.pick !== null) return;
  const i = leagueAt(event);
  if (i >= 0) st.hover = i;
});

canvas.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  unlockAudio();
  const st = currentRun?.state;
  if (st?.scene === 'league') {
    const i = leagueAt(event);
    if (i >= 0 && st.pick === null) {
      st.hover = i;
      st.pick = i;
    }
    return;
  }
  currentRun?.input.pointerDown();
});

canvas.addEventListener('pointerup', () => {
  currentRun?.input.pointerUp();
});

// На телефоне тап по экрану во время ввода открывает клавиатуру.
canvas.addEventListener('click', () => {
  if (currentRun?.input.textEntry) focusEntry();
});

function focusEntry(): void {
  entryInput.focus({ preventScroll: true });
  entryBar.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// «Новая игра» — только если нажатие началось на самой кнопке (или с клавиатуры).
// Иначе на iPhone «хвост» тапа по ДАЛЕЕ мог попасть сюда после сдвига раскладки.
let restartArmed = false;
restartBtn.addEventListener('pointerdown', () => {
  restartArmed = true;
});
restartBtn.addEventListener('click', (event) => {
  const fromKeyboard = event.detail === 0;
  if (!restartArmed && !fromKeyboard) return;
  restartArmed = false;
  abortCurrentRun('manual-restart');
});
document.addEventListener(
  'pointerdown',
  (event) => {
    if (event.target !== restartBtn) restartArmed = false;
  },
  { capture: true },
);

soundToggleBtn.addEventListener('click', () => {
  setSoundEnabled(!soundEnabled);
});


// --------------------------------------------------- touch controls (Safari)

// Reveal the on-screen keys once a real touch happens (plus the CSS
// pointer:coarse media query for first paint).
window.addEventListener(
  'pointerdown',
  (event) => {
    if (event.pointerType === 'touch') {
      document.body.classList.add('touch');
    }
  },
  { capture: true },
);

/**
 * On-screen key with HOLD semantics: pointer down = key held (the game's
 * hand loops POLL the KeyPressed event, so a fire-and-release tap would be
 * consumed by nothing), pointer up/cancel = key released. Arrows auto-repeat
 * like a held keyboard key.
 */
function bindHoldKey(button: HTMLButtonElement, key: string, autoRepeat = false): void {
  let repeatTimer: number | null = null;
  const stopRepeat = (): void => {
    if (repeatTimer !== null) {
      window.clearTimeout(repeatTimer);
      repeatTimer = null;
    }
  };
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    unlockAudio();
    // Во время ввода ответа кнопка «ДАЛЕЕ» подтверждает ответ, а не ставит пробел.
    const te = currentRun?.input.textEntry;
    if (key === ' ' && te && te.bytes.length === 0) {
      focusEntry();
      return;
    }
    const k = key === ' ' && te ? 'Enter' : key;
    currentRun?.input.handleKey(k);
    if (k === 'Enter') currentRun?.input.handleKeyUp('Enter');
    if (autoRepeat) {
      stopRepeat();
      const tick = (): void => {
        currentRun?.input.handleKey(key);
        repeatTimer = window.setTimeout(tick, 130);
      };
      repeatTimer = window.setTimeout(tick, 380);
    }
  });
  const release = (): void => {
    stopRepeat();
    currentRun?.input.handleKeyUp(key);
  };
  button.addEventListener('pointerup', release);
  button.addEventListener('pointercancel', release);
  button.addEventListener('pointerleave', release);
}

bindHoldKey(btnSpace, ' ');
btnLeague.forEach((b, i) => {
  b.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    unlockAudio();
    const st = currentRun?.state;
    if (st?.scene === 'league' && st.pick === null) {
      st.hover = i;
      st.pick = i;
    }
  });
});

// ------------------------------------------- mobile text entry (iOS Safari)

/** Mirrors what the game has actually accepted into its CP866 buffer. */
let entryForwarded = '';
let entryWasActive = false;

const questionCard = requireElement<HTMLDivElement>('#question-card');
let shownQuestion: string | null = null;
// Кнопка: «ОТВЕТ», пока задан вопрос (минута и ввод ответа), иначе «ДАЛЕЕ».
const ANSWER_SCENES = new Set(['thinking', 'answer', 'answer-timer']);
window.setInterval(() => {
  const label = ANSWER_SCENES.has(currentRun?.state.scene ?? '') ? 'ОТВЕТ' : 'ДАЛЕЕ';
  if (btnSpace.textContent !== label) btnSpace.textContent = label;
  const choosing = currentRun?.state.scene === 'league' && currentRun.state.pick === null;
  if (btnSpace.hidden !== choosing) btnSpace.hidden = choosing;
  btnLeague.forEach((b) => {
    if (b.hidden !== !choosing) b.hidden = !choosing;
  });
}, 100);

window.setInterval(() => {
  const q = currentRun?.state.question ?? null;
  if (q === shownQuestion) return;
  shownQuestion = q;
  questionCard.hidden = q === null;
  if (q !== null) {
    const [head, ...rest] = q.split('\n');
    questionCard.querySelector('.qc-head')!.textContent = head;
    questionCard.querySelector('.qc-text')!.textContent = rest.join('\n');
  }
}, 150);

window.setInterval(() => {
  const entry = currentRun?.input.textEntry ?? null;
  const active = entry !== null;
  entryBar.classList.toggle('active', active);
  if (!active) {
    if (entryInput.value.length > 0) {
      entryInput.value = '';
    }
    entryForwarded = '';
    entryWasActive = false;
    return;
  }
  if (!entryWasActive) {
    entryWasActive = true;
    entryBar.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    // Android откроет клавиатуру сразу, iOS — по тапу на поле/экран/«ДАЛЕЕ».
    entryInput.focus({ preventScroll: true });
  }
  entryInput.maxLength = entry.maxLen;
  if (document.activeElement !== entryInput) {
    const accepted = decodeCp866(new Uint8Array(entry.bytes));
    entryInput.value = accepted;
    entryForwarded = accepted;
  }
}, 150);

entryInput.addEventListener('input', () => {
  const run = currentRun;
  const entry = run?.input.textEntry;
  if (!run || !entry) {
    return;
  }
  const next = entryInput.value;
  let common = 0;
  while (common < entryForwarded.length && common < next.length && entryForwarded[common] === next[common]) {
    common += 1;
  }
  for (let i = entryForwarded.length; i > common; i -= 1) {
    run.input.handleKey('Backspace');
  }
  for (const ch of next.slice(common)) {
    run.input.handleKey(ch);
  }
  // The game is authoritative (uppercase, CP866 filter, max length).
  const accepted = decodeCp866(new Uint8Array(entry.bytes));
  entryForwarded = accepted;
  if (entryInput.value !== accepted) {
    entryInput.value = accepted;
  }
});

entryBar.addEventListener('submit', (event) => {
  event.preventDefault();
  currentRun?.input.handleKey('Enter');
  currentRun?.input.handleKeyUp('Enter');
  entryInput.blur();
});


// ------------------------------------------------------------ asset loading

/** fetch с повторами: GitHub Pages иногда отвечает 502/503 на отдельные файлы. */
async function fetchRetry(path: string, tries = 4): Promise<Response> {
  let last: Response | null = null;
  for (let i = 0; i < tries; i += 1) {
    try {
      last = await fetch(path, i > 0 ? { cache: 'reload' } : undefined);
      if (last.ok || (last.status < 500 && last.status !== 429)) return last;
    } catch (e) {
      if (i === tries - 1) throw e;
    }
    await new Promise((r) => setTimeout(r, 400 * 2 ** i));
  }
  return last!;
}

async function fetchJsonAsset<T>(path: string): Promise<T> {
  const response = await fetchRetry(path);
  if (!response.ok) {
    throw new Error(`Failed to load ${path}: ${response.status}`);
  }
  return (await response.json()) as T;
}

/**
 * Fetches and decodes one of the lossless WebP asset images to raw RGBA.
 * Decoding must be exact for rgbaToIndexed to recover the palette indices;
 * createImageBitmap is asked to skip color-space conversion, with an
 * HTMLImageElement fallback for browsers that reject those options (the
 * images are untagged sRGB and fully opaque, so both paths decode 1:1).
 */
async function fetchWebpAsset(path: string): Promise<RgbaImage> {
  const response = await fetchRetry(path);
  if (!response.ok) {
    throw new Error(`Failed to load ${path}: ${response.status}`);
  }
  const blob = await response.blob();

  let source: ImageBitmap | HTMLImageElement;
  try {
    source = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  } catch {
    source = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      const url = URL.createObjectURL(blob);
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(`Failed to decode ${path}`));
      };
      image.src = url;
    });
  }

  const width = source.width;
  const height = source.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    throw new Error('2d canvas context unavailable for asset decoding');
  }
  context.drawImage(source, 0, 0);
  const imageData = context.getImageData(0, 0, width, height);
  return { width, height, rgba: new Uint8Array(imageData.data.buffer, 0, width * height * 4) };
}

async function fetchLibSprite(file: string): Promise<SpritePixels> {
  const image = await fetchWebpAsset(`${ASSETS}${file}`);
  return {
    width: image.width,
    height: image.height,
    pixels: rgbaToIndexed(image, defaultRenderSpec.palette),
  };
}


async function fetchBin(path: string): Promise<Uint8Array> {
  const response = await fetchRetry(path);
  if (!response.ok) {
    throw new Error(`Failed to load ${path}: ${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

async function loadAssets(): Promise<void> {
  const [libJson, fntJson, csvText, pub1, pub2, host, vobla, hostFull, hostFont, pub3] = await Promise.all([
    fetchJsonAsset<LibJson>(`${ASSETS}POLE2.LIB.json`),
    fetchJsonAsset<FntJson>(`${ASSETS}POLE.FNT.json`),
    fetchRetry(`${BASE}questions.csv`).then((r) => {
      if (!r.ok) throw new Error(`questions.csv: ${r.status}`);
      return r.text();
    }),
    fetchBin(`${ASSETS}chgk/pub1.bin`),
    fetchBin(`${ASSETS}chgk/pub2.bin`),
    fetchBin(`${ASSETS}chgk/host.bin`),
    fetchBin(`${ASSETS}chgk/vobla.bin`),
    fetchBin(`${ASSETS}chgk/hostfull.bin`),
    fetchBin(`${ASSETS}chgk/hostfont.bin`),
    fetchBin(`${ASSETS}chgk/pub3.bin`),
  ]);
  const [libSprites, fntAtlases] = await Promise.all([
    Promise.all(libJson.sprites.map((sprite) => fetchLibSprite(sprite.file))),
    Promise.all(fntJson.planes.map((plane) => fetchWebpAsset(`${ASSETS}${plane.file}`))),
  ]);
  spriteLib = libFromSprites(libJson, libSprites);
  fontPlanes = fntFromPlanes(
    fntJson,
    fntJson.planes.map((plane, i) => fontPlaneFromRgba(fntAtlases[i], plane.height)),
  );
  questions = parseQuestionsCsv(csvText);
  images = { pub1, pub2, host, vobla, hostFull, hostFont, pub3 };
  void gameLoop();
}

window.__chgk = {
  state: () => (currentRun ? { ...currentRun.state, entry: currentRun.input.textEntry ? [...currentRun.input.textEntry.bytes] : null } : null),
  ready: () => currentRun !== null,
  questions: () => questions.length,
  key: (k: string) => {
    currentRun?.input.handleKey(k);
    currentRun?.input.handleKeyUp(k);
  },
  pick: (n: number) => {
    const st = currentRun?.state;
    if (st?.scene === 'league') {
      st.hover = n;
      st.pick = n;
    }
  },
};

updateSoundButton();
loadAssets().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  gameStatus.textContent = `Ошибка загрузки ресурсов: ${message}`;
  console.error(error);
});

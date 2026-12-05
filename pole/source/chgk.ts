import { encodeCp866 } from '../encoding/cp866';
import type { GlyphHeight, Machine } from '../engine/types';
import { BACKBUF, INFINITE, SCREEN_W } from '../engine/types';

/**
 * «Что? Где? Когда?» (клон «Поля Чудес») — сценарий на движке pole-chudes-2 (DOS 640x350, EGA).
 * Вместо барабана — зеркальный стол ЧГК с волчком, вместо буквы — слово
 * за минуту, вместо Якубовича — свой ведущий, вместо студии — пивняк.
 */

export interface ChgkQuestion {
  question: string;
  /** Ответ в верхнем регистре, Ё заменена на Е, 3..16 символов А-Я/A-Z/0-9. */
  answer: string;
  /** Исходное написание ответа. */
  display: string;
  /** Доля взявших команд, 0..100 (больше — проще). */
  taken: number;
  tournament: string;
}

export interface ChgkImages {
  pub1: Uint8Array; // 640x336
  pub2: Uint8Array; // 640x336
  host: Uint8Array; // 152x153
  hostFull: Uint8Array; // 300x350
  hostFont: Uint8Array; // Terminus Bold 10x18, CP866, 256 x 18 x uint16 LE
  vobla: Uint8Array; // 640x350
  pub3: Uint8Array; // 640x350, экран выбора лиги
}

export interface ChgkDebug {
  scene: string;
  stage: number;
  answer: string;
  team: number;
  hall: number;
  sector: string;
  /** Текущий вопрос (дублируется обычным шрифтом под экраном). */
  question: string | null;
  results?: string[];
  /** Экран выбора лиги: подсвеченная кнопка и выбор (0 — претенденты, 1 — фавориты). */
  hover: number;
  pick: number | null;
  league?: 'easy' | 'hard';
  log: string[];
}

export interface ChgkContext {
  machine: Machine;
  questions: readonly ChgkQuestion[];
  images: ChgkImages;
  spriteSize: (id: number) => { width: number; height: number };
  state: ChgkDebug;
}

export function createChgkDebug(): ChgkDebug {
  return { scene: 'splash', stage: 0, answer: '', team: 0, hall: 0, sector: '', question: null, hover: 0, pick: null, log: [] };
}

// ------------------------------------------------------------------ constants

const CHARACTERS = [
  { id: 48, name: 'ИА-ИА' },
  { id: 49, name: 'КАРЛСОН' },
  { id: 51, name: 'КРОЛИК' },
  { id: 50, name: 'СОВА' },
  { id: 53, name: 'ПЯТАЧОК' },
  { id: 54, name: 'ВИННИ-ПУХ' },
  { id: 55, name: 'ФРЕКЕН БОК' },
  { id: 56, name: 'БАГИРА' },
];

/** 12 секторов-конвертов, по часовой стрелке от верхнего (сектор 1). */
const N_SECT = 12;
const SECT_ANG = (Math.PI * 2) / N_SECT;
/** Угол (по часовой от «вверх») начала сектора 0. */
const SECT0 = -SECT_ANG / 2;
/** Игра до 6 очков, максимум 11 вопросов. */
const WIN_SCORE = 6;
const ANSWER_SECONDS = 20;
const MAX_ROUNDS = 11;

/** Кнопки выбора лиги (экранные координаты) — общие с main.ts для тапов. */
export const LEAGUE_BUTTONS = [
  { x: 36, y: 214, w: 270, h: 88 },
  { x: 334, y: 214, w: 270, h: 88 },
];

// Геометрия стола (экранные координаты).
const TCX = 240;
const TCY = 244;
const TRX = 111;
const TRY = 78;
const THICK = 10;

// Табло.
const BOARD_X = 120;
const BOARD_W = 400;
const BOARD_Y = 4;
const BOARD_H = 54;
const CELL_Y = 31;

// Ведущий.
const HOST_X = 480;
const HOST_Y = 172;
const BUB_X = 476;
const BUB_Y = 129;
const BUB_W = 164;
const BUB_H = 43;

// Окно вопроса.
const QX = 4;
const QY = 62;
const QW = 470;
const QH = 272;

// Сиденья: якорь — середина низа спрайта.
const SEATS = [
  { bx: 190, by: 186, captionAbove: true },
  { bx: 292, by: 186, captionAbove: true },
  { bx: 64, by: 210, captionAbove: false },
  { bx: 64, by: 320, captionAbove: false },
  { bx: 418, by: 210, captionAbove: false },
  { bx: 418, by: 320, captionAbove: false },
];

const SCRATCH = 352 * SCREEN_W; // строки 352..399 — свободный буфер

function o(x: number, y: number): number {
  return y * SCREEN_W + x;
}

/** Приводит текст к тому, что есть в DOS-шрифте (CP866 без «ё»-глифа). */
export function noYo(text: string): string {
  return text
    .replace(/ё/g, 'е')
    .replace(/Ё/g, 'Е')
    .replace(/[«»„“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, '-')
    .replace(/…/g, '...');
}

function len866(text: string): number {
  return encodeCp866(text).length;
}

export function normalizeAnswer(text: string): string {
  return text.toUpperCase().replace(/Ё/g, 'Е');
}

// ------------------------------------------------------------------- game

interface Member {
  sprite: number;
  name: string;
}

class ChgkGame {
  private readonly m: Machine;
  private readonly ctx: ChgkContext;
  private readonly img: ChgkImages;
  private readonly hostTalkImg: Uint8Array;
  private table: { x0: number; y0: number; w: number; h: number; pix: Uint8Array } | null = null;

  private members: Member[] = [];
  private teamName = 'ЗНАТОКИ';
  private team = 0;
  private hall = 0;
  private played: boolean[] = new Array(N_SECT).fill(false);
  private boardTitle = '';
  /** Текст в строке табло (правильный ответ после ответа команды). */
  private boardText = '';
  private boardTextColor = 0;
  private cur = 0;
  private stage = 0;
  private arrowAngle = 0;
  private answer: Uint8Array = new Uint8Array(0);
  private league: 'easy' | 'hard' = 'hard';

  constructor(ctx: ChgkContext) {
    this.ctx = ctx;
    this.m = ctx.machine;
    this.img = ctx.images;
    this.hostTalkImg = makeTalkFrame(ctx.images.host);
  }

  private get s() {
    return this.m.screen;
  }

  private get buf() {
    return this.m.screen.buffer;
  }

  private delay(ms: number) {
    return this.m.clock.delay(ms);
  }

  private random(n: number) {
    return this.m.rng.random(n);
  }

  private waitKey(ms: number) {
    return this.m.input.waitKeyPressed(ms);
  }

  private scene(name: string) {
    this.ctx.state.scene = name;
    this.ctx.state.stage = this.stage;
    this.ctx.state.team = this.team;
    this.ctx.state.hall = this.hall;
  }

  private log(line: string) {
    this.ctx.state.log.push(line);
  }

  private drain() {
    while (this.m.input.pollKeyPressed()) {
      // сбрасываем накопленные нажатия
    }
  }

  // ------------------------------------------------------------ primitives

  /** Рисует на экране и в «чистой» копии сцены (BACKBUF). */
  private both(draw: (base: number) => void) {
    draw(0);
    draw(BACKBUF);
  }

  private blit(pix: Uint8Array, w: number, h: number, x: number, y: number, base = 0, tc = -1) {
    const b = this.buf;
    for (let r = 0; r < h; r += 1) {
      const dst = base + (y + r) * SCREEN_W + x;
      const src = r * w;
      if (tc < 0) {
        b.set(pix.subarray(src, src + w), dst);
      } else {
        for (let c = 0; c < w; c += 1) {
          const v = pix[src + c];
          if (v !== tc) b[dst + c] = v;
        }
      }
    }
  }

  private restore(x: number, y: number, w: number, h: number) {
    this.s.screenCopy(w, h, o(x, y), BACKBUF + o(x, y));
  }

  private box(x: number, y: number, w: number, h: number, fill: number, border: number, base = 0) {
    this.s.fillRect(base + o(x, y), h, w, border);
    this.s.fillRect(base + o(x + 1, y + 1), h - 2, w - 2, fill);
  }

  private printC(text: string, cx: number, y: number, color: number, gh: GlyphHeight, base = 0, span = 8) {
    text = noYo(text);
    const n = len866(text);
    this.s.print(text, base + o(Math.round(cx - (n * span) / 2), y), color, gh, span);
  }

  /** Текст с чёрной обводкой, как цифры на деньгах в оригинале. */
  private printOutlined(text: string, x: number, y: number, color: number, gh: GlyphHeight, base = 0, span = 8) {
    const c = base + o(x, y);
    for (const d of [-641, -639, 639, 641, -1, 1, -640, 640]) this.s.print(text, c + d, 0, gh, span);
    this.s.print(text, c, color, gh, span);
  }

  /** Крупный текст: печатает в буфер-черновик и масштабирует. */
  private printBig(text: string, x: number, y: number, scale: number, color: number, shadow = -1, base = 0) {
    const b = this.buf;
    const n = len866(text);
    const w = n * 8;
    for (let r = 0; r < 14; r += 1) b.fill(255, SCRATCH + r * SCREEN_W, SCRATCH + r * SCREEN_W + w);
    this.s.print(text, SCRATCH, 1, 14, 8);
    const put = (ox: number, oy: number, col: number) => {
      for (let r = 0; r < 14; r += 1) {
        for (let c = 0; c < w; c += 1) {
          if (b[SCRATCH + r * SCREEN_W + c] !== 1) continue;
          for (let dy = 0; dy < scale; dy += 1) {
            const row = base + (y + oy + r * scale + dy) * SCREEN_W + x + ox + c * scale;
            b.fill(col, row, row + scale);
          }
        }
      }
    };
    if (shadow >= 0) put(3, 3, shadow);
    put(0, 0, color);
  }

  /**
   * Шрифт реплик ведущего — Terminus Bold 10x18 (SIL OFL): чёткий и крупнее
   * DOS-шрифта 8x14, читается на телефоне. span 9 = без пустой правой колонки.
   * Если строка не помещается даже при span 9 — старый шрифт 8x14.
   */
  private printHost(text: string, cx: number, y: number, color: number, span: number) {
    text = noYo(text);
    const bytes = encodeCp866(text);
    if (span < 9) {
      this.s.print(text, o(Math.round(cx - (bytes.length * 8) / 2), y + 2), color, 14, 8);
      return;
    }
    const f = this.img.hostFont;
    const b = this.buf;
    const x0 = Math.round(cx - (bytes.length * span) / 2);
    bytes.forEach((ch, k) => {
      for (let r = 0; r < 18; r += 1) {
        const v = f[(ch * 18 + r) * 2] | (f[(ch * 18 + r) * 2 + 1] << 8);
        if (!v) continue;
        const row = (y + r) * SCREEN_W + x0 + k * span;
        for (let x = 0; x < span; x += 1) if ((v >> (9 - x)) & 1) b[row + x] = color;
      }
    });
  }

  /** Ширина символа для реплики: 10, 9 или 8 (запасной мелкий шрифт). */
  private hostSpan(lines: string[], maxW: number) {
    const n = Math.max(1, ...lines.map((l) => len866(noYo(l))));
    return n * 10 <= maxW ? 10 : n * 9 <= maxW ? 9 : 8;
  }

  private line(x1: number, y1: number, x2: number, y2: number, color: number, thick: number) {
    const b = this.buf;
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 1);
    const h = Math.floor(thick / 2);
    for (let i = 0; i <= steps; i += 1) {
      const x = Math.round(x1 + ((x2 - x1) * i) / steps);
      const y = Math.round(y1 + ((y2 - y1) * i) / steps);
      for (let dy = -h; dy <= h; dy += 1) {
        for (let dx = -h; dx <= h; dx += 1) b[o(x + dx, y + dy)] = color;
      }
    }
  }

  private disc(cx: number, cy: number, r: number, color: number) {
    const b = this.buf;
    for (let y = -r; y <= r; y += 1) {
      for (let x = -r; x <= r; x += 1) {
        if (x * x + y * y <= r * r + r) b[o(cx + x, cy + y)] = color;
      }
    }
  }

  // ------------------------------------------------------------- the table

  private buildTable() {
    const x0 = TCX - TRX - 2;
    const y0 = TCY - TRY - 2;
    const w = TRX * 2 + 5;
    const h = TRY * 2 + THICK + 5;
    const pix = new Uint8Array(w * h).fill(255);
    const at = (x: number, y: number) => (y - y0) * w + (x - x0);

    // Боковина (толщина столешницы).
    for (let y = y0; y < y0 + h; y += 1) {
      for (let x = x0; x < x0 + w; x += 1) {
        const u = (x - TCX) / TRX;
        const v = (y - TCY - THICK) / TRY;
        const v0 = (y - TCY) / TRY;
        if (u * u + v * v <= 1 && y >= TCY) {
          const lower = u * u + v * v > 0.93 ? 0 : 8;
          pix[at(x, y)] = lower;
        } else if (u * u + v0 * v0 <= 1 && y >= TCY) {
          pix[at(x, y)] = 8;
        }
      }
    }

    // Столешница.
    for (let y = y0; y < y0 + h; y += 1) {
      for (let x = x0; x < x0 + w; x += 1) {
        const u = (x - TCX) / TRX;
        const v = (y - TCY) / TRY;
        const r = Math.sqrt(u * u + v * v);
        if (r > 1) continue;
        let color: number;
        if (r > 0.975) color = 0;
        else if (r > 0.92) color = 8;
        else if (r > 0.9) color = 0;
        else if (r < 0.16) color = r > 0.145 ? 0 : 8;
        else {
          // Угол по часовой от «вверх».
          let a = Math.atan2(u, -v);
          if (a < 0) a += Math.PI * 2;
          const rel = (a - SECT0 + Math.PI * 4) % SECT_ANG;
          const dist = Math.min(rel, SECT_ANG - rel) * r * TRX;
          if (dist < 1.1) color = 0;
          else {
            // Зеркало: серая база с белыми бликами по диагонали.
            const k = (x * 2 + y * 3 + Math.round(r * 40)) % 53;
            color = k < 6 ? 15 : k < 8 ? 11 : 7;
            if (r > 0.86 && dist > 1.1) color = color === 7 ? 15 : color;
          }
        }
        pix[at(x, y)] = color;
      }
    }

    // Серые стрелки по часовой в каждом секторе.
    for (let k = 0; k < N_SECT; k += 1) {
      const mid = SECT0 + SECT_ANG * (k + 0.5);
      const pt = (a: number, rr: number): [number, number] => [TCX + Math.sin(a) * rr * TRX, TCY - Math.cos(a) * rr * TRY];
      const rr = 0.4;
      const tip = pt(mid + 0.17, rr);
      const b1 = pt(mid - 0.08, rr - 0.08);
      const b2 = pt(mid - 0.08, rr + 0.08);
      fillTri(pix, w, x0, y0, tip, b1, b2, 8);
      const t1 = pt(mid - 0.08, rr - 0.025);
      const t2 = pt(mid - 0.08, rr + 0.025);
      const t3 = pt(mid - 0.28, rr + 0.025);
      const t4 = pt(mid - 0.28, rr - 0.025);
      fillTri(pix, w, x0, y0, t1, t2, t3, 8);
      fillTri(pix, w, x0, y0, t1, t3, t4, 8);
    }
    this.table = { x0, y0, w, h, pix };
  }

  private drawTable(base: number) {
    if (!this.table) this.buildTable();
    const t = this.table!;
    this.blit(t.pix, t.w, t.h, t.x0, t.y0, base, 255);
    for (let k = 0; k < N_SECT; k += 1) this.drawEnvelope(k, base);
  }

  /** Конверт с номером сектора; сыгранный — перечёркнут красным крестом. */
  private drawEnvelope(k: number, base: number) {
    const mid = SECT0 + SECT_ANG * (k + 0.5);
    const W = 30;
    const H = 19;
    const x = Math.round(TCX + Math.sin(mid) * 0.7 * TRX - W / 2);
    const y = Math.round(TCY - Math.cos(mid) * 0.7 * TRY - H / 2);
    const b = this.buf;
    const played = this.played[k];
    this.box(x + 1, y + 1, W, H, 0, 0, base); // тень
    this.box(x, y, W, H, played ? 7 : 15, 0, base);
    // Клапан конверта: «V» от верхних углов к середине.
    for (let c = 1; c < W - 1; c += 1) {
      const yy = y + 1 + Math.round((Math.min(c, W - 1 - c) * 6) / (W / 2));
      b[base + yy * SCREEN_W + x + c] = 8;
    }
    const num = String(k + 1);
    const nx = Math.round(x + W / 2 - num.length * 4);
    this.s.print(num, base + o(nx, y + 9), played ? 8 : 0, 8, 8);
    this.s.print(num, base + o(nx + 1, y + 9), played ? 8 : 0, 8, 8);
    if (played) {
      for (let t = -3; t <= W + 2; t += 1) {
        const yy1 = y - 2 + Math.round(((t + 3) * (H + 4)) / (W + 6));
        const yy2 = y + H + 1 - Math.round(((t + 3) * (H + 4)) / (W + 6));
        for (let d = 0; d < 2; d += 1) {
          b[base + yy1 * SCREEN_W + x + t + d] = 12;
          b[base + yy2 * SCREEN_W + x + t + d] = 12;
        }
      }
    }
  }

  private drawArrow(angle: number) {
    const len = 0.62;
    const tx = TCX + Math.sin(angle) * len * TRX;
    const ty = TCY - Math.cos(angle) * len * TRY;
    const bx = TCX - Math.sin(angle) * 0.22 * TRX;
    const by = TCY + Math.cos(angle) * 0.22 * TRY;
    this.line(Math.round(bx), Math.round(by + 1), Math.round(tx), Math.round(ty + 1), 0, 3);
    this.line(Math.round(bx), Math.round(by), Math.round(tx), Math.round(ty), 4, 3);
    this.line(Math.round((tx + TCX) / 2), Math.round((ty + TCY) / 2), Math.round(tx), Math.round(ty), 12, 1);
    this.disc(Math.round(tx), Math.round(ty), 2, 14);
    this.disc(TCX, TCY, 6, 0);
    this.disc(TCX, TCY, 4, 14);
    this.disc(TCX, TCY, 1, 6);
  }

  private redrawArrowArea() {
    this.restore(TCX - TRX - 2, TCY - TRY - 2, TRX * 2 + 5, TRY * 2 + 5);
    this.drawArrow(this.arrowAngle);
  }

  private sectorAt(angle: number): number {
    let a = (angle - SECT0) % (Math.PI * 2);
    if (a < 0) a += Math.PI * 2;
    return Math.floor(a / SECT_ANG) % N_SECT;
  }

  private async spin(): Promise<number> {
    this.scene('spin');
    const start = this.arrowAngle;
    const target = start + Math.PI * 2 * (2 + this.random(2)) + this.random(N_SECT) * SECT_ANG + (this.random(60) / 100 - 0.3) * SECT_ANG;
    const frames = 110;
    let last = this.sectorAt(start);
    for (let f = 1; f <= frames; f += 1) {
      const t = f / frames;
      this.arrowAngle = start + (target - start) * (1 - Math.pow(1 - t, 3));
      this.redrawArrowArea();
      const sec = this.sectorAt(this.arrowAngle);
      if (sec !== last) {
        last = sec;
        await this.m.audio.sound(1200 - Math.round(t * 700), 3);
        await this.delay(Math.round(12 + t * 30));
      } else {
        await this.delay(Math.round(15 + t * 30));
      }
    }
    let k = 0;
    const ab = new Int16Array(8192);
    for (let n = 1; n <= 30; n += 1) k = this.m.audio.pwm(ab, k, 1000 - n * 30, Math.floor(n / 5) + Math.floor(n / 3));
    await this.m.audio.playWav(ab.subarray(0, k));
    const sec = this.sectorAt(this.arrowAngle);
    this.log(`spin:${sec + 1}`);
    return sec;
  }

  /** Плавно доводит волчок до середины сектора k (вперёд по часовой). */
  private async moveArrowTo(k: number) {
    const start = this.arrowAngle;
    let target = SECT0 + SECT_ANG * (k + 0.5);
    while (target < start - 1e-6) target += Math.PI * 2;
    const frames = 14;
    for (let f = 1; f <= frames; f += 1) {
      this.arrowAngle = start + ((target - start) * f) / frames;
      this.redrawArrowArea();
      await this.delay(25);
    }
    await this.m.audio.sound(900, 20);
  }

  // ---------------------------------------------------------- host / talk

  private drawHost(talk: boolean) {
    this.blit(talk ? this.hostTalkImg : this.img.host, 152, 153, HOST_X, HOST_Y);
  }

  private async hostSilent() {
    this.restore(BUB_X, BUB_Y, BUB_W, BUB_H);
    await this.m.audio.speechSound();
    this.drawHost(false);
  }

  private async hostTalk(line1: string, line2: string) {
    await this.m.audio.speechSound();
    for (let i = 2; i >= 0; i -= 1) {
      this.drawHost(true);
      await this.m.audio.speechSound();
      this.drawHost(false);
      await this.delay(this.random(2) * 120 + 80);
    }
    this.drawHost(true);
    this.restore(BUB_X, BUB_Y, BUB_W, BUB_H);
    this.box(BUB_X, BUB_Y, BUB_W, BUB_H, 14, 0);
    this.box(BUB_X + 2, BUB_Y + 2, BUB_W - 4, BUB_H - 4, 14, 6);
    line1 = noYo(line1);
    line2 = noYo(line2);
    const span = this.hostSpan([line1, line2], BUB_W - 8);
    const cx = BUB_X + BUB_W / 2;
    this.printHost(line1, cx, BUB_Y + 4, 0, span);
    this.printHost(line2, cx, BUB_Y + 21, 0, span);
    await this.m.audio.speechSound();
    this.drawHost(false);
    await this.delay(100);
    this.log(`host:${line1} ${line2}`);
  }

  private async say(line1: string, line2: string, wait = INFINITE) {
    await this.hostTalk(line1, line2);
    await this.waitKey(wait);
    await this.hostSilent();
  }

  /** Реплика игрока в пузыре над ним (спрайт 39 оригинала). */
  private help(text: string) {
    this.both((base) => {
      this.s.fillRect(base + o(0, 336), 14, SCREEN_W, 0);
      this.printC(text, 320, 339, 7, 8, base);
    });
  }

  // ------------------------------------------------------------- scene

  private drawBackground(base: number, pic: Uint8Array) {
    this.buf.set(pic, base);
    this.s.fillRect(base + o(0, 336), 14, SCREEN_W, 0);
  }

  private drawBoard(base: number) {
    this.box(BOARD_X, BOARD_Y, BOARD_W, BOARD_H, 7, 0, base);
    this.box(BOARD_X + 2, BOARD_Y + 2, BOARD_W - 4, BOARD_H - 4, 7, 8, base);
    const name = this.boardTitle;
    this.printC(name, 320, BOARD_Y + 5, 0, 14, base, 16);
    if (this.boardText) {
      this.s.fillRect(base + o(BOARD_X + 3, CELL_Y - 4), 25, BOARD_W - 6, 7);
      this.printC(this.boardText.slice(0, 48), 320, CELL_Y + 1, this.boardTextColor, 14, base);
    }
  }

  private async updateScore(which: 'team' | 'hall', animate: boolean) {
    const x = which === 'team' ? 4 : 524;
    const value = which === 'team' ? this.team : this.hall;
    const title = which === 'team' ? this.teamName : 'ВЕДУЩИЙ';
    const fill = which === 'team' ? 2 : 1;
    const draw = (base: number, flash: boolean) => {
      this.box(x, 4, 112, 54, 0, 0, base);
      this.box(x + 1, 5, 110, 52, flash ? 15 : fill, 7, base);
      this.printC(title.slice(0, 13), x + 56, 7, flash ? 0 : 15, 14, base);
      const text = String(value);
      this.printBig(text, Math.round(x + 56 - text.length * 8), 24, 2, flash ? 0 : 14, flash ? -1 : 0, base);
    };
    if (animate) {
      for (let i = 0; i < 4; i += 1) {
        draw(0, i % 2 === 0);
        await this.m.audio.sound(i % 2 ? 700 : 900, 40);
        await this.delay(80);
      }
    }
    this.both((base) => draw(base, false));
  }

  /** Логотип BODY IMPULSE вместо «Сникерса» оригинала. */
  private drawSponsor(x: number, y: number, base: number) {
    this.box(x, y, 86, 20, 15, 0, base);
    this.s.print('BI', base + o(x + 3, y + 3), 0, 14, 8);
    this.s.print('BI', base + o(x + 4, y + 3), 0, 14, 8);
    this.s.fillRect(base + o(x + 21, y + 3), 14, 1, 0);
    this.s.print('BODY', base + o(x + 25, y + 2), 0, 8, 8);
    this.s.print('IMPULSE', base + o(x + 25, y + 10), 0, 8, 8);
  }

  private drawMember(idx: number, base: number, active: boolean) {
    const mem = this.members[idx];
    const seat = SEATS[idx];
    const size = this.ctx.spriteSize(mem.sprite);
    const x = Math.round(seat.bx - size.width / 2);
    const y = seat.by - size.height;
    this.s.drawSprite(mem.sprite, base + o(x, y), 2);
    this.drawCaption(idx, base, active);
  }

  private captionRect(idx: number) {
    const seat = SEATS[idx];
    const mem = this.members[idx];
    const w = Math.max(64, len866(mem.name) * 8 + 8);
    const x = Math.round(seat.bx - w / 2);
    const y = seat.captionAbove ? seat.by - 64 - 14 : seat.by + 1;
    return { x, y, w, h: 12 };
  }

  private drawCaption(idx: number, base: number, active: boolean) {
    const r = this.captionRect(idx);
    this.box(r.x, r.y, r.w, r.h, active ? 4 : 7, 0, base);
    this.printC(this.members[idx].name, r.x + r.w / 2, r.y + 2, active ? 14 : 0, 8, base);
  }

  private setActive(idx: number) {
    for (let i = 0; i < this.members.length; i += 1) this.both((base) => this.drawCaption(i, base, i === idx));
    this.cur = idx;
  }

  private composeScene() {
    this.both((base) => {
      this.drawBackground(base, this.img.pub1);
      this.drawBoard(base);
      this.drawSponsor(17, 64, base);
      this.drawSponsor(537, 64, base);
    });
    for (let i = 0; i < this.members.length; i += 1) {
      this.both((base) => this.drawMember(i, base, false));
    }
    this.both((base) => this.drawTable(base));
    // Ведущий в рамке, как Якубович.
    this.both((base) => {
      this.box(HOST_X - 2, HOST_Y - 2, 156, 157, 0, 0, base);
    });
    this.blit(this.img.host, 152, 153, HOST_X, HOST_Y, BACKBUF);
    this.drawHost(false);
    this.drawArrow(this.arrowAngle);
  }

  // --------------------------------------------------------------- splash

  private async splash() {
    this.scene('splash');
    const s = this.s;
    const pic = this.img.vobla;
    s.fillRect(0, 350, SCREEN_W, 0);
    // Фон «выплывает» снизу вверх.
    for (let top = 350; top >= 0; top -= 5) {
      this.buf.set(pic.subarray(0, (350 - top) * SCREEN_W), top * SCREEN_W);
      if (top % 35 === 0) await this.m.audio.sound(200 + (350 - top), 4);
      await this.delay(12);
    }
    this.buf.set(pic.subarray(0, 350 * SCREEN_W), 0);
    await this.waitKey(800);

    // Заголовок «ОТ ЧГК» по буквам, как «КАПИТАЛШОУ» в оригинале.
    const title = '"ОТ ЧГК"';
    const scale = 4;
    let x = 390 - (title.length * 8 * scale) / 2;
    let freq = 0;
    for (const ch of title) {
      this.printBig(ch, x, 10, scale, 14, 0);
      x += 8 * scale;
      freq += 100;
      if (ch !== ' ') {
        await this.m.audio.sound(freq, 10);
        await this.delay(200);
      }
    }
    await this.delay(300);
    const sub = '20:00  МОСКВА';
    this.printOutlined(sub, 390 - len866(sub) * 8, 74, 15, 14, 0, 16);
    await this.m.audio.sound(800, 60);

    s.fillRect(o(0, 298), 52, SCREEN_W, 0);
    this.printC('ПРОБЕЛ, клик или тап по экрану - крутить волчок и дальше.', 320, 301, 7, 8);
    this.printC('На вопрос - минута на размышление, ПРОБЕЛ - ответить досрочно.', 320, 311, 7, 8);
    this.printC('Ответ набирается на клавиатуре, ВВОД - готово.', 320, 321, 7, 8);
    for (;;) {
      this.printC('НАЖМИТЕ ПРОБЕЛ ИЛИ ТАПНИТЕ ПО ЭКРАНУ, ЧТОБЫ НАЧАТЬ', 320, 337, 14, 8);
      if (await this.waitKey(600)) break;
      s.fillRect(o(0, 336), 12, SCREEN_W, 0);
      if (await this.waitKey(300)) break;
    }
  }

  // ------------------------------------------------------ league choice

  private drawLeagueButtons(hover: number) {
    const labels = [
      ['ПРЕТЕНДЕНТОВ', 'вопросы попроще'],
      ['ФАВОРИТОВ', 'вопросы посложнее'],
    ];
    LEAGUE_BUTTONS.forEach((r, i) => {
      const on = i === hover;
      const cx = r.x + r.w / 2;
      this.box(r.x + 4, r.y + 4, r.w, r.h, 0, 0);
      this.box(r.x, r.y, r.w, r.h, on ? 14 : 1, 15);
      this.box(r.x + 3, r.y + 3, r.w - 6, r.h - 6, on ? 14 : 1, on ? 6 : 9);
      this.printHost('ЛИГА', cx, r.y + 9, on ? 0 : 15, 10);
      const t = labels[i][0];
      this.printBig(t, Math.round(cx - len866(t) * 8), r.y + 30, 2, on ? 4 : 14, on ? -1 : 0);
      this.printC(labels[i][1], cx, r.y + 66, on ? 0 : 11, 14);
    });
  }

  /** Экран пивняка с выбором лиги: 1/2, стрелки + ВВОД, клик или тап по кнопке. */
  private async chooseLeague() {
    this.scene('league');
    const st = this.ctx.state;
    st.pick = null;
    st.hover = 0;
    const s = this.s;
    s.fillRect(0, 350, SCREEN_W, 0);
    this.buf.set(this.img.pub3, 0);
    const title = 'ВЫБЕРИТЕ ЛИГУ';
    this.printBig(title, 320 - len866(title) * 12, 40, 3, 14, 0);
    s.fillRect(o(0, 336), 14, SCREEN_W, 0);
    this.printC('1 или 2, стрелки и ВВОД, клик или тап по кнопке', 320, 339, 7, 8);
    let hover = -1;
    this.drain();
    for (;;) {
      if (st.hover !== hover) {
        hover = st.hover;
        this.drawLeagueButtons(hover);
        await this.m.audio.sound(600, 15);
      }
      if (st.pick !== null) break;
      await this.delay(40);
    }
    this.league = st.pick === 0 ? 'easy' : 'hard';
    st.league = this.league;
    this.drawLeagueButtons(st.pick);
    this.log(`league:${this.league}`);
    for (let i = 0; i < 3; i += 1) await this.m.audio.sound(700 + i * 120, 50);
    await this.delay(500);
    this.drain();
  }

  // -------------------------------------------------------- team intro

  private async intro() {
    this.scene('intro');
    const pool = CHARACTERS.map((c) => ({ ...c }));
    for (let i = 0; i < 60; i += 1) {
      const a = this.random(pool.length);
      const b = this.random(pool.length);
      [pool[a], pool[b]] = [pool[b], pool[a]];
    }
    this.members = pool.slice(0, 6).map((c) => ({ sprite: c.id, name: c.name }));
    this.answer = new Uint8Array(0);
    this.boardText = '';

    // Сцена без игроков, затем они выходят по одному.
    const saved = this.members;
    this.members = [];
    this.composeScene();
    this.members = saved;
    this.help('ПРОБЕЛ — дальше');
    await this.updateScore('team', false);
    await this.updateScore('hall', false);
    // Приветствие ведущего на весь экран, фразы по одной.
    this.scene('greeting');
    await this.hfEnter('talk');
    await this.hfSay('Время 20 часов 01 минута.');
    await this.hfSay('С вами ЧГК в пивняке!');
    await this.hfSay('Вы, конечно же, попытаетесь выиграть пиццу с одним сыром и массаж...');
    await this.hfSay('...но ничего не получится.');
    this.hfMode = 'laugh';
    this.hfStripes();
    await this.hfSay('Ха-ха-ха!');
    await this.hfLaugh(18, 'ХА-ХА-ХА!');
    await this.waitKey(600);
    this.hfExit();
    await this.chooseLeague();
    this.hfExit();
    this.scene('intro');
    await this.hostSilent();
    // Знатоки сразу за столом, без представления — сразу ввод названия.
    for (let i = 0; i < 6; i += 1) {
      this.both((base) => this.drawMember(i, base, false));
      this.both((base) => this.drawCaption(i, base, false));
    }
    this.both((base) => this.drawTable(base));
    this.drawArrow(this.arrowAngle);
    await this.hostSilent();
    await this.hostTalk('Как называется', 'ваша команда?');
    this.help('Наберите название команды и нажмите ВВОД (пусто — ЗНАТОКИ)');

    // Ввод названия прямо в табло.
    const ex = 320 - 6 * 8;
    this.s.fillRect(o(BOARD_X + 3, CELL_Y - 4), 25, BOARD_W - 6, 7);
    this.s.fillRect(o(ex - 4, CELL_Y - 1), 18, 12 * 8 + 8, 15);
    const input = this.m.input;
    this.drain();
    while (await input.waitEnter(0)) {
      // сброс
    }
    const entry = input.beginTextEntry(12, o(ex, CELL_Y + 1), 8, undefined, true);
    await input.waitEnter(INFINITE);
    input.endTextEntry();
    const typed = new Uint8Array(entry.bytes);
    if (typed.length > 0) {
      this.teamName = decode866(typed);
    }
    this.log(`team:${this.teamName}`);
    this.both((base) => this.drawBoard(base));
    await this.updateScore('team', false);
    await this.hostSilent();
    await this.say('Команда', this.teamName.slice(0, 19), 2500);
    this.drain();
  }

  // --------------------------------------------------------------- stage

  private async chooseQuestion(q: ChgkQuestion) {
    this.answer = encodeCp866(normalizeAnswer(q.answer));
    this.ctx.state.answer = q.answer;
    this.boardText = '';
    this.both((base) => this.drawBoard(base));
  }

  // ------------------------------------------------------ question panel

  private drawQuestionPanel(q: ChgkQuestion, num: number, stake: string) {
    const s = this.s;
    s.fillRect(o(QX, QY), QH, QW, 0);
    this.box(QX + 1, QY + 1, QW - 2, QH - 2, 1, 15);
    this.box(QX + 4, QY + 4, QW - 8, QH - 8, 1, 15);
    const head = ` ВОПРОС ${num} · ${stake} · СЧЁТ ${this.team}:${this.hall} `;
    const hw = len866(head) * 8;
    s.fillRect(o(QX + QW / 2 - hw / 2, QY + 1), 10, hw, 1);
    this.printC(head, QX + QW / 2, QY + 2, 14, 8);

    const text = noYo(q.question);
    const areaTop = QY + 16;
    const areaH = QH - 16 - 44;
    let lines = wrap(text, 56);
    let gh: GlyphHeight = 14;
    let lh = 15;
    if (lines.length * lh > areaH) {
      gh = 8;
      lh = 10;
      lines = wrap(text, 56);
    }
    const maxLines = Math.floor(areaH / lh);
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, 53)}...`;
    }
    const top = areaTop + Math.max(0, Math.floor((areaH - lines.length * lh) / 2));
    lines.forEach((ln, i) => s.print(ln, o(QX + 10, top + i * lh), 15, gh, 8));
    s.fillRect(o(QX + 8, QY + QH - 44), 1, QW - 16, 9);
  }

  private drawTimer(sec: number, total = 60, l1 = 'СЕКУНД НА РАЗМЫШЛЕНИЕ', l2 = 'ПРОБЕЛ — досрочный ответ') {
    const y = QY + QH - 40;
    const s = this.s;
    s.fillRect(o(QX + 8, y), 32, QW - 16, 1);
    const color = total < 60 ? (sec > 5 ? 14 : 12) : sec > 20 ? 10 : sec > 10 ? 14 : 12;
    this.printBig(String(sec).padStart(2, '0'), QX + 14, y + 2, 2, color, 0);
    s.print(l1, o(QX + 56, y + 4), 11, 8, 8);
    s.print(l2, o(QX + 56, y + 16), 7, 8, 8);
    const bw = 200;
    const bx = QX + QW - bw - 14;
    s.fillRect(o(bx - 1, y + 7), 14, bw + 2, 15);
    s.fillRect(o(bx, y + 8), 12, bw, 0);
    s.fillRect(o(bx, y + 8), 12, Math.round((bw * sec) / total), color);
  }

  private closePanel() {
    this.ctx.state.question = null;
    this.restore(QX, QY, QW, QH);
    this.redrawArrowArea();
    for (let i = 0; i < this.members.length; i += 1) this.drawCaption(i, 0, i === this.cur);
  }

  private async askQuestion(q: ChgkQuestion, stake: string): Promise<boolean> {
    this.scene('question');
    await this.hostTalk('Внимание,', 'вопрос!');
    this.drawQuestionPanel(q, this.stage + 1, stake);
    this.ctx.state.question = `Вопрос ${this.stage + 1} · ${stake.toLowerCase()} · счёт ${this.team}:${this.hall}\n${q.question}`;
    await this.m.audio.sound(440, 120);
    await this.hostSilent();
    await this.hostTalk('Время пошло!', 'У вас минута.');
    this.help('Минута на обсуждение. ПРОБЕЛ — досрочный ответ');
    this.drain();
    this.scene('thinking');
    let early = false;
    for (let sec = 60; sec > 0; sec -= 1) {
      this.drawTimer(sec);
      if (sec === 50) {
        await this.hostSilent();
      }
      if (sec <= 10) await this.m.audio.sound(sec === 10 ? 880 : 1200, sec === 10 ? 300 : 30);
      if (await this.waitKey(sec === 10 ? 700 : sec <= 10 ? 970 : 1000)) {
        early = true;
        break;
      }
    }
    if (!early) {
      this.drawTimer(0);
      for (let i = 0; i < 3; i += 1) {
        await this.m.audio.sound(700, 150);
        await this.delay(80);
      }
    }
    this.scene('answer');
    await this.hostSilent();
    await this.hostTalk(early ? 'Досрочный ответ!' : 'Время!', 'Ваш ответ?');
    this.help('20 секунд: наберите ответ и нажмите ОТВЕТ (или ВВОД)');

    // Ввод ответа в строку табло — сколько букв, не видно.
    const input = this.m.input;
    const maxLen = 30;
    const ex = 320 - maxLen * 4;
    this.s.fillRect(o(BOARD_X + 3, CELL_Y - 4), 25, BOARD_W - 6, 7);
    this.s.fillRect(o(ex - 4, CELL_Y - 1), 18, maxLen * 8 + 8, 15);
    this.drain();
    while (await input.waitEnter(0)) {
      // сброс
    }
    const entry = input.beginTextEntry(maxLen, o(ex, CELL_Y + 1), 8, undefined, true);
    // 20 секунд на набор ответа и ДАЛЕЕ/ВВОД, иначе — поражение.
    this.scene('answer-timer');
    let submitted = false;
    for (let sec = ANSWER_SECONDS; sec > 0; sec -= 1) {
      this.drawTimer(sec, ANSWER_SECONDS, 'СЕКУНД НА ОТВЕТ', 'затем ОТВЕТ или ВВОД');
      if (sec <= 5) await this.m.audio.sound(1200, 30);
      if (await input.waitEnter(sec <= 5 ? 970 : 1000)) {
        submitted = true;
        break;
      }
    }
    input.endTextEntry();
    if (!submitted) {
      this.drawTimer(0, ANSWER_SECONDS, 'ВРЕМЯ НА ОТВЕТ ВЫШЛО', 'Ответ не принят');
      for (let i = 0; i < 3; i += 1) {
        await this.m.audio.sound(300 - i * 60, 150);
        await this.delay(80);
      }
    }
    const squash = (b: Uint8Array) => normBytes(b).filter((c) => c !== 0x20 && c !== 0x2d);
    const typed = squash(new Uint8Array(entry.bytes));
    const want = squash(this.answer);
    const dist = editDistance(typed, want);
    const ok = submitted && typed.length > 0 && dist <= allowedTypos(want.length);
    this.log(`answer:${decode866(new Uint8Array(entry.bytes))}=${ok}${ok && dist > 0 ? ` (typos ${dist})` : ''}${submitted ? '' : ' (timeout)'}`);
    if (!submitted) {
      await this.hostTalk('Время вышло!', 'Ответа нет.');
    }
    await this.hostSilent();
    // Показ правильного ответа.
    this.boardText = `ОТВЕТ: ${this.ctx.state.answer}`;
    this.boardTextColor = ok ? 2 : 4;
    this.both((base) => this.drawBoard(base));
    for (let i = 0; i < 3; i += 1) await this.m.audio.sound(ok ? 700 + i * 150 : 300 - i * 60, 70);
    this.ctx.state.question = `${this.ctx.state.question ?? ''}\n\nПравильный ответ: ${this.ctx.state.answer}`;
    this.scene(ok ? 'reveal-ok' : 'reveal-wrong');
    await this.waitKey(3500);
    this.closePanel();
    return ok;
  }

  // --------------------------------------------------------------- round

  private nextMember() {
    this.setActive((this.cur + 1) % this.members.length);
  }

  private async playRound(qs: readonly ChgkQuestion[]) {
    this.scene('stage');
    this.boardTitle = `ВОПРОС ${this.stage + 1}`;
    this.answer = new Uint8Array(0);
    this.both((base) => this.drawBoard(base));
    this.redrawArrowArea();
    await this.hostTalk(`Вопрос ${this.stage + 1}.`, `Счёт ${this.team}:${this.hall}`);
    await this.m.audio.sound(220, 80);
    await this.waitKey(1800);
    await this.hostSilent();

    const mem = this.members[this.cur];
    this.help('ПРОБЕЛ / тап — крутить волчок');
    this.scene('await-spin');
    await this.hostTalk(`${mem.name},`, 'крутите волчок!');
    this.drain();
    await this.waitKey(INFINITE);
    await this.hostSilent();
    this.help('Волчок крутится...');
    let k = await this.spin();
    if (this.played[k]) {
      this.scene('played');
      await this.hostTalk(`Сектор ${k + 1} сыгран.`, 'Берём следующий!');
      await this.m.audio.sound(150, 200);
      while (this.played[k]) {
        k = (k + 1) % N_SECT;
        await this.moveArrowTo(k);
        await this.delay(250);
      }
      await this.waitKey(1200);
      await this.hostSilent();
    }
    this.ctx.state.sector = String(k + 1);
    const q = qs[k];
    this.boardTitle = `ВОПРОС ${this.stage + 1} · СЕКТОР ${k + 1}`;
    await this.chooseQuestion(q);
    this.redrawArrowArea();
    await this.hostTalk(`Сектор ${k + 1}!`, 'Вскрываем конверт');
    await this.waitKey(2000);
    await this.hostSilent();

    const ok = await this.askQuestion(q, `СЕКТОР ${k + 1}`);
    await this.hostSilent();
    // Шестое очко — сразу финальный экран, без реакции ведущего.
    if ((ok ? this.team : this.hall) + 1 >= WIN_SCORE) {
      if (ok) this.team += 1;
      else this.hall += 1;
      this.played[k] = true;
      return;
    }
    if (ok) {
      this.scene('correct');
      await this.hostReaction(true);
      this.team += 1;
      await this.updateScore('team', true);
      if (this.team === 3 && this.hall === 0) {
        this.boardText = '';
        this.boardTitle = `СЧЁТ ${this.team}:${this.hall}`;
        this.both((base) => this.drawBoard(base));
        await this.freezeGag();
      }
    } else {
      this.scene('wrong');
      await this.hostReaction(false);
      this.hall += 1;
      await this.updateScore('hall', true);
    }
    this.boardText = '';
    this.boardTitle = `СЧЁТ ${this.team}:${this.hall}`;
    this.both((base) => this.drawBoard(base));
    await this.waitKey(1200);
    await this.hostSilent();
    // Сектор сыгран — конверт перечёркивается.
    this.played[k] = true;
    this.both((base) => this.drawTable(base));
    this.drawArrow(this.arrowAngle);
    for (let i = 0; i < this.members.length; i += 1) this.drawCaption(i, 0, i === this.cur);
    await this.m.audio.sound(300, 60);
    this.nextMember();
  }

  // ------------------------------------------------- full-screen host

  private drawHostFull(dx: number, dy: number) {
    this.blit(this.img.hostFull, 300, 350, 10 + dx, dy);
  }

  // Полноэкранный ведущий: вход → реплики в пузыре по одной → смех/плач → выход.
  private hfMode: 'talk' | 'laugh' | 'cry' = 'talk';
  private hfTear = 0;

  private hfStripes() {
    const s = this.s;
    const col = this.hfMode === 'laugh' ? 4 : 1;
    for (let y = 0; y < 350; y += 1) s.fillRect(o(314, y), 1, SCREEN_W - 314, y % 4 === 0 ? col : 0);
  }

  /** Перерисовка ведущего: сдвиг, рот (0 — закрыт), слёзы. */
  private hfDraw(dx: number, dy: number, mouthOpen: number) {
    const s = this.s;
    s.fillRect(o(0, 0), 350, 314, 0);
    for (let y = 0; y < 350; y += 4) s.fillRect(o(0, y), 1, 6, this.hfMode === 'laugh' ? 4 : 1);
    this.drawHostFull(dx, dy);
    const mx = 10 + 178 + dx;
    const my = 216 + dy;
    if (mouthOpen > 0) this.mouth(mx, my, this.hfMode === 'laugh' ? 22 : 14, mouthOpen);
    if (this.hfMode === 'cry') {
      this.line(mx - 22, my + 6, mx - 8, my, 0, 2);
      this.line(mx + 8, my, mx + 22, my + 6, 0, 2);
      const f = this.hfTear;
      for (const tx of [10 + 136 + dx, 10 + 203 + dx]) {
        const ty = 158 + dy;
        const len = Math.min(120, f * 5);
        for (let k = 0; k < len; k += 2) {
          const wob = Math.round(Math.sin((k + tx) / 9) * 2);
          s.fillRect(o(tx + wob, ty + k), 2, 3, (k + f) % 6 < 3 ? 11 : 9);
        }
        const dropY = ty + ((f * 9) % 140);
        this.disc(tx + 1, dropY, 3, 11);
        this.disc(tx, dropY - 1, 1, 15);
      }
    }
  }

  private async hfEnter(mode: 'talk' | 'laugh' | 'cry') {
    this.hfMode = mode;
    this.hfTear = 0;
    const s = this.s;
    // Шторка: экран закрывается полосами сверху вниз.
    for (let y = 0; y < 350; y += 14) {
      s.fillRect(o(0, y), 14, SCREEN_W, 0);
      if (y % 42 === 0) await this.m.audio.sound(200 + y, 8);
      await this.delay(12);
    }
    this.hfStripes();
    // Ведущий выезжает слева.
    for (let x = -300; x <= 0; x += 30) {
      this.s.fillRect(o(0, 0), 350, 314, 0);
      this.blitClip(this.img.hostFull, 300, 350, 10 + x, 0);
      await this.delay(16);
    }
    this.hfDraw(0, 0, 0);
  }

  /** Копия blit с обрезкой по левому краю. */
  private blitClip(pix: Uint8Array, w: number, h: number, x: number, y: number) {
    const b = this.buf;
    const c0 = Math.max(0, -x);
    for (let r = 0; r < h; r += 1) {
      const dst = (y + r) * SCREEN_W + x + c0;
      b.set(pix.subarray(r * w + c0, r * w + w), dst);
    }
  }

  private bubbleRect(lines: number) {
    const h = lines * 22 + 20;
    return { x: 330, y: Math.max(14, 120 - h / 2), w: 300, h };
  }

  private drawBubble(r: { x: number; y: number; w: number; h: number }, scale: number) {
    const s = this.s;
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const w = Math.max(8, Math.round(r.w * scale));
    const h = Math.max(6, Math.round(r.h * scale));
    const x = Math.round(cx - w / 2);
    const y = Math.round(cy - h / 2);
    this.box(x + 3, y + 3, w, h, 0, 0); // тень
    this.box(x, y, w, h, 15, 0);
    this.box(x + 2, y + 2, w - 4, h - 4, 15, 0);
    if (scale >= 1) for (let i = 0; i < 14; i += 1) s.fillRect(o(r.x - 14 + i, r.y + 22 + i), 1, 14 - i, 15);
  }

  /** Одна фраза: пузырь вырастает, текст печатается с «речью» ведущего. */
  private async hfSay(text: string) {
    const lines = wrap(noYo(text), 28);
    const span = this.hostSpan(lines, 284);
    const r = this.bubbleRect(lines.length);
    const clear = () => this.hfStripes();
    for (const sc of [0.2, 0.45, 0.7, 0.9, 1]) {
      clear();
      this.drawBubble(r, sc);
      await this.delay(28);
    }
    this.log(`hostfull:${text}`);
    let shown = 0;
    const total = lines.reduce((n, l) => n + l.length, 0);
    let skip = false;
    while (shown < total) {
      shown += skip ? total : 1;
      let left = shown;
      lines.forEach((ln, i) => {
        const part = ln.slice(0, Math.max(0, Math.min(ln.length, left)));
        left -= ln.length;
        if (part) this.printHost(part.padEnd(ln.length, ' '), r.x + r.w / 2, r.y + 11 + i * 22, 0, span);
      });
      const ch = lines.join('')[shown - 1] ?? ' ';
      const talking = ch !== ' ' && shown % 3 !== 0;
      if (this.hfMode === 'cry') this.hfTear += 1;
      this.hfDraw(0, 0, talking ? 3 + (shown % 3) : 0);
      if (ch !== ' ' && shown % 2 === 0) await this.m.audio.sound(this.hfMode === 'cry' ? 260 + (shown % 4) * 15 : 420 + (shown % 5) * 40, 12);
      if (!skip && (await this.waitKey(32))) skip = true;
    }
    this.hfDraw(0, 0, 0);
    this.drain();
    await this.waitKey(1100 + total * 30);
  }

  private async hfLaugh(frames: number, shout: string) {
    const sc = len866(shout) > 10 ? 2 : 3;
    const sx = Math.round(480 - len866(shout) * 4 * sc);
    const sy = 270;
    for (let f = 0; f < frames; f += 1) {
      const dx = f % 2 === 0 ? -3 : 3;
      const dy = f % 4 < 2 ? 0 : 3;
      this.hfDraw(dx, dy, 5 + ((f * 5) % 8));
      this.s.fillRect(o(330, sy - 6), 54, 300, 0);
      if (f % 2 === 0) this.printBig(shout, sx + (f % 4 === 0 ? -2 : 2), sy - (f % 4) , sc, f % 4 === 0 ? 14 : 12, 4);
      await this.m.audio.sound(560 - (f % 6) * 45, 55);
      await this.delay(60);
    }
    this.hfDraw(0, 0, 0);
  }

  private async hfCry(frames: number, shout: string) {
    const sx = Math.round(480 - len866(shout) * 12);
    const sy = 270;
    for (let f = 0; f < frames; f += 1) {
      this.hfTear += 1;
      this.hfDraw(0, f % 6 === 0 ? 2 : 0, f % 3 === 0 ? 3 : 0);
      this.s.fillRect(o(330, sy - 6), 54, 300, 0);
      if (f % 3 !== 2) this.printBig(shout, sx, sy, 3, 11, 1);
      await this.m.audio.sound(f % 2 ? 330 : 290, 110);
      await this.delay(80);
    }
  }

  private hfExit() {
    this.restore(0, 0, SCREEN_W, 350);
    this.drawArrow(this.arrowAngle);
    for (let i = 0; i < this.members.length; i += 1) this.drawCaption(i, 0, i === this.cur);
    this.drain();
  }

  /** Реакция на ответ: смех при ошибке, плач при верном ответе. */
  private async hostReaction(ok: boolean) {
    if (this.league === 'easy') {
      if (ok) {
        await this.hfEnter('talk');
        await this.hfSay('Ура! Молодцы! Так держать!');
      } else {
        await this.hfEnter('cry');
        await this.hfCry(6, 'ЭХ...');
        await this.hfSay('Грустно... Не расстраивайтесь!');
      }
      await this.waitKey(800);
      this.hfExit();
      return;
    }
    if (ok) {
      await this.hfEnter('cry');
      await this.hfCry(8, 'У-У-У...');
      await this.hfSay('Как жаль...');
      await this.hfSay('Я написал плохой вопрос.');
      await this.hfCry(10, 'У-У-У...');
    } else {
      await this.hfEnter('laugh');
      await this.hfLaugh(10, 'ХА-ХА!');
      await this.hfSay('Ха-ха. Неправильно.');
      await this.hfSay('Вы лохи.');
      await this.hfSay('Крутите дальше, но вам это не поможет.');
      await this.hfLaugh(16, 'ХА-ХА!');
    }
    await this.waitKey(800);
    this.hfExit();
  }

  /** 3:0 в пользу знатоков — «у нас всё зависло». */
  private async glitch(ms: number) {
    const b = this.buf;
    const end = Date.now() + ms;
    let n = 0;
    while (Date.now() < end || n < 6) {
      for (let k = 0; k < 6; k += 1) {
        const y = this.random(330);
        const h = 2 + this.random(18);
        const dx = this.random(61) - 30;
        for (let r = y; r < Math.min(350, y + h); r += 1) {
          const row = r * SCREEN_W;
          b.copyWithin(row + Math.max(0, dx), row + Math.max(0, -dx), row + SCREEN_W - Math.abs(dx));
        }
      }
      if (n % 3 === 0) this.s.fillRect(o(this.random(560), this.random(330)), 4 + this.random(12), 20 + this.random(60), this.random(16));
      await this.m.audio.sound(60 + this.random(80), 20);
      await this.delay(40);
      n += 1;
    }
  }

  private async freezeGag() {
    this.scene('freeze');
    this.log('freeze');
    await this.glitch(900);
    this.s.fillRect(o(170, 150), 40, 300, 0);
    this.box(172, 152, 296, 36, 1, 15);
    this.printC('ПРОГРАММА НЕ ОТВЕЧАЕТ', 320, 163, 15, 14);
    await this.m.audio.sound(1000, 400);
    await this.waitKey(1500);
    const lines: [string, string][] = [
      ['У нас все зависло!', ''],
      ['Сейчас, сейчас...', ''],
      ['Ещё чуть-чуть...', ''],
    ];
    for (const [a, b2] of lines) {
      await this.hostTalk(a, b2);
      await this.waitKey(1600);
      await this.hostSilent();
      await this.glitch(500);
    }
    this.hfExit();
    for (let i = 0; i < 4; i += 1) await this.m.audio.sound(400 + i * 200, 40);
    await this.hostTalk('Ну вот,', 'начали!');
    await this.waitKey(2000);
    await this.hostSilent();
  }

  /** Открытый в хохоте рот. */
  private mouth(cx: number, cy: number, rx: number, ry: number) {
    const b = this.buf;
    for (let y = -ry; y <= ry; y += 1) {
      for (let x = -rx; x <= rx; x += 1) {
        const d = (x * x) / (rx * rx) + (y * y) / (ry * ry);
        if (d > 1) continue;
        let c = d > 0.7 ? 4 : 0;
        if (d <= 0.7 && y < -ry * 0.35) c = (x + 64) % 6 === 0 ? 7 : 15; // зубы
        else if (d <= 0.7 && y > ry * 0.3) c = 12; // язык
        b[(cy + y) * SCREEN_W + cx + x] = c;
      }
    }
  }

  // ---------------------------------------------------------------- final

  private drawPizza(cx: number, top: number) {
    const buf = this.buf;
    const w = 90;
    const h = 100;
    fillTri(buf, SCREEN_W, 0, 0, [cx - w / 2, top + 8], [cx + w / 2, top + 8], [cx, top + h], 6);
    fillTri(buf, SCREEN_W, 0, 0, [cx - w / 2 + 6, top + 12], [cx + w / 2 - 6, top + 12], [cx, top + h - 8], 14);
    // Сыр: светлые подтёки, больше ничего — «с одним сыром».
    for (let i = 0; i < 9; i += 1) {
      const px = cx - 22 + ((i * 37) % 44);
      const py = top + 22 + ((i * 23) % 40);
      this.disc(px, py, 3, 15);
    }
    // Корочка.
    for (let y = 0; y < 10; y += 1) s4(buf, cx - w / 2 - 2, top + y, w + 4, y < 2 || y > 7 ? 4 : 6);
    function s4(b: Uint8Array, x: number, y: number, ww: number, c: number) {
      b.fill(c, y * SCREEN_W + x, y * SCREEN_W + x + ww);
    }
  }

  private async finale() {
    this.scene('final');
    const win = this.team > this.hall;
    this.log(`final:${this.team}:${this.hall}`);
    if (this.league === 'easy') {
      await this.finaleEasy(win);
    } else if (!win) {
      this.scene('final-lose');
      await this.hfEnter('laugh');
      await this.hfSay(`Счёт ${this.team}:${this.hall}. Я же говорил!`);
      await this.hfLaugh(16, 'ХА-ХА!');
      this.s.fillRect(0, 350, SCREEN_W, 0);
      for (let y = 0; y < 350; y += 4) this.s.fillRect(o(0, y), 1, SCREEN_W, 4);
      this.drawHostFull(0, 0);
      this.mouth(10 + 178, 216, 22, 12);
      this.printBig('ПРИХОДИТЕ', 330, 70, 3, 14, 4);
      this.printBig('ЕЩЕ!', 400, 120, 3, 14, 4);
      this.box(340, 200, 280, 40, 0, 7);
      this.printC(`${this.teamName}  ${this.team} : ${this.hall}  ВЕДУЩИЙ`.slice(0, 34), 480, 213, 15, 14);
      this.printC('ПРОБЕЛ — новая игра', 480, 320, 7, 8);
      for (let i = 0; i < 10; i += 1) await this.m.audio.sound(500 - (i % 5) * 50, 70);
    } else {
      this.scene('final-win');
      const s = this.s;
      s.fillRect(0, 350, SCREEN_W, 0);
      this.buf.set(this.img.pub2, 0);
      // Сертификат.
      this.box(40, 18, 560, 316, 6, 14);
      this.box(46, 24, 548, 304, 15, 6);
      this.box(50, 28, 540, 296, 15, 14);
      this.printBig('СЕРТИФИКАТ', 320 - 5 * 24, 38, 3, 4, 14);
      this.printC('ВЫДАН КОМАНДЕ', 320, 90, 8, 8, 0, 8);
      this.printC(this.teamName, 320, 102, 1, 14, 0, 16);
      this.printC(`за победу над ведущим со счётом ${this.team}:${this.hall}`, 320, 122, 0, 8);
      this.printC('ДАЁТ ПРАВО НА:', 380, 150, 4, 14);
      this.printC('1. КУСОК ПИЦЦЫ', 380, 176, 0, 14);
      this.printC('С ОДНИМ СЫРОМ', 380, 194, 0, 14);
      this.printC('2. ПОСЕЩЕНИЕ', 380, 222, 0, 14);
      this.printC('МАССАЖНОГО САЛОНА', 380, 240, 0, 14);
      this.drawPizza(150, 150);
      this.drawSponsor(477, 290, 0);
      s.fillRect(o(80, 304), 1, 140, 0);
      this.printC('ВЕДУЩИЙ', 150, 308, 8, 8);
      this.printC('ПРОБЕЛ — новая игра', 320, 338, 15, 8);
      s.fillRect(o(0, 336), 1, SCREEN_W, 0);
      for (let i = 0; i < 8; i += 1) await this.m.audio.sound(500 + i * 100, 60);
    }
    this.drain();
    await this.waitKey(INFINITE);
    await this.resultsTable();
  }

  /** Деревянная медаль: дерево с годичными кольцами, лента, надпись. */
  private drawMedal(cx: number, cy: number, r: number) {
    this.line(cx - 34, cy - r - 46, cx - 10, cy - r + 6, 1, 16);
    this.line(cx + 34, cy - r - 46, cx + 10, cy - r + 6, 12, 16);
    this.line(cx - 34, cy - r - 46, cx - 10, cy - r + 6, 9, 4);
    this.line(cx + 34, cy - r - 46, cx + 10, cy - r + 6, 15, 4);
    this.disc(cx + 3, cy + 3, r, 0);
    this.disc(cx, cy, r, 0);
    this.disc(cx, cy, r - 2, 4);
    const b = this.buf;
    for (let y = -r + 3; y <= r - 3; y += 1) {
      for (let x = -r + 3; x <= r - 3; x += 1) {
        const d = Math.sqrt(x * x + y * y);
        if (d > r - 3) continue;
        const ring = Math.sin(Math.sqrt((x + 9) * (x + 9) * 0.6 + (y - 5) * (y - 5) * 1.8) / 2.2 + Math.sin(y / 5) * 0.6);
        let c = ring > 0.55 ? 6 : ring < -0.8 ? 8 : 4;
        if (d > r - 9) c = (x + y) & 1 ? 6 : 4;
        b[(cy + y) * SCREEN_W + cx + x] = c;
      }
    }
    this.disc(cx, cy, r - 15, 6);
    this.disc(cx, cy, r - 17, 4);
    this.printOutlined('ЧГК', cx - 12, cy - 20, 14, 8);
    const sc = `${this.team}:${this.hall}`;
    this.printBig(sc, cx - len866(sc) * 8, cy - 9, 2, 14, 0);
  }

  /** Финал Лиги претендентов: медаль и приглашение в фавориты или «попробуйте ещё». */
  private async finaleEasy(win: boolean) {
    const s = this.s;
    if (win) {
      this.scene('final-win');
      await this.hfEnter('talk');
      await this.hfSay('Поздравляю! Вы выиграли деревянную медаль!');
      await this.hfSay('А теперь попробуйте Лигу фаворитов!');
    } else {
      this.scene('final-lose');
      await this.hfEnter('cry');
      await this.hfCry(6, 'ЭХ...');
      await this.hfSay('Не расстраивайтесь, попробуйте ещё!');
    }
    s.fillRect(0, 350, SCREEN_W, 0);
    for (let y = 0; y < 350; y += 4) s.fillRect(o(0, y), 1, SCREEN_W, 1);
    this.drawHostFull(0, 0);
    if (win) {
      this.mouth(10 + 178, 216, 14, 7);
      this.printBig('ДЕРЕВЯННАЯ', 480 - 120, 8, 3, 14, 4);
      this.printBig('МЕДАЛЬ', 480 - 72, 52, 3, 14, 4);
      this.drawMedal(480, 184, 46);
      this.box(334, 240, 292, 26, 0, 7);
      this.printC(`${this.teamName}  ${this.team} : ${this.hall}  ВЕДУЩИЙ`.slice(0, 34), 480, 246, 15, 14);
      this.printHost('Попробуйте теперь', 480, 274, 15, 10);
      this.printHost('ЛИГУ ФАВОРИТОВ!', 480, 294, 14, 10);
    } else {
      this.printHost('Не расстраивайтесь!', 480, 40, 15, 10);
      this.printBig('ПОПРОБУЙТЕ', 480 - 120, 80, 3, 14, 1);
      this.printBig('ЕЩЕ!', 480 - 48, 130, 3, 14, 1);
      this.box(334, 210, 292, 40, 0, 7);
      this.printC(`${this.teamName}  ${this.team} : ${this.hall}  ВЕДУЩИЙ`.slice(0, 34), 480, 223, 15, 14);
    }
    this.printC('ПРОБЕЛ — новая игра', 480, 324, 7, 8);
    for (let i = 0; i < 8; i += 1) await this.m.audio.sound(win ? 500 + i * 80 : 400 - i * 25, 60);
  }

  // -------------------------------------------------------- results

  private async resultsTable() {
    this.scene('results');
    const lg = this.league === 'easy' ? 'e' : 'h';
    const entry: ResultEntry = { t: this.teamName, a: this.team, b: this.hall, d: Date.now(), l: lg };
    const all = loadResults();
    all.push(entry);
    saveResults(all);
    const sorted = sortResults(all.filter((r) => (r.l ?? 'h') === lg));
    const rank = sorted.indexOf(entry);
    this.ctx.state.results = sorted.map((r) => `${r.t} ${r.a}:${r.b}`);
    this.log(`results:${rank + 1}/${sorted.length}`);
    const s = this.s;
    s.fillRect(0, 350, SCREEN_W, 0);
    this.buf.set(this.img.pub2, 0);
    this.box(30, 8, 580, 334, 1, 15);
    this.box(34, 12, 572, 326, 1, 15);
    this.printC(lg === 'e' ? 'РЕЗУЛЬТАТЫ · ЛИГА ПРЕТЕНДЕНТОВ' : 'РЕЗУЛЬТАТЫ · ЛИГА ФАВОРИТОВ', 320, 20, 14, 14, 0, 16);
    const cols = { n: 52, t: 92, sc: 400, d: 470 };
    const hy = 46;
    s.print('#', o(cols.n, hy), 11, 8, 8);
    s.print('КОМАНДА', o(cols.t, hy), 11, 8, 8);
    s.print('СЧЕТ', o(cols.sc, hy), 11, 8, 8);
    s.print('ДАТА', o(cols.d, hy), 11, 8, 8);
    s.fillRect(o(44, hy + 11), 1, 552, 11);
    const maxRows = 14;
    let rows = sorted.slice(0, maxRows).map((r, i) => ({ r, i }));
    if (rank >= maxRows) rows = [...rows.slice(0, maxRows - 1), { r: entry, i: rank }];
    rows.forEach(({ r, i }, k) => {
      const y = hy + 16 + k * 18;
      const me = r === entry;
      if (me) s.fillRect(o(44, y - 3), 17, 552, 14);
      const col = me ? 0 : r.a > r.b ? 10 : 15;
      const dt = new Date(r.d);
      const dd = `${String(dt.getDate()).padStart(2, '0')}.${String(dt.getMonth() + 1).padStart(2, '0')}.${String(dt.getFullYear()).slice(2)} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      s.print(String(i + 1), o(cols.n, y), col, 14, 8);
      s.print(noYo(r.t).slice(0, 36), o(cols.t, y), col, 14, 8);
      s.print(`${r.a}:${r.b}`, o(cols.sc + 4, y), col, 14, 8);
      s.print(dd, o(cols.d, y), col, 8, 8);
    });
    this.printC(`Ваше место: ${rank + 1} из ${sorted.length}.  ПРОБЕЛ — новая игра`, 320, 326, 7, 8);
    for (let i = 0; i < 5; i += 1) await this.m.audio.sound(700 + i * 90, 40);
    this.drain();
    await this.waitKey(INFINITE);
  }

  async run() {
    await this.splash();
    await this.intro();
    // Каждому из 12 секторов — свой вопрос.
    const byLeague = this.ctx.questions.filter((q) => (this.league === 'easy' ? q.taken > 50 : q.taken <= 50));
    const qs = pickQuestions(byLeague.length >= N_SECT ? byLeague : this.ctx.questions, N_SECT, (n) => this.random(n));
    this.played = new Array(N_SECT).fill(false);
    this.both((base) => this.drawTable(base));
    this.drawArrow(this.arrowAngle);
    this.setActive(0);
    for (this.stage = 0; this.stage < MAX_ROUNDS; this.stage += 1) {
      if (this.team >= WIN_SCORE || this.hall >= WIN_SCORE) break;
      await this.playRound(qs);
    }
    await this.finale();
  }
}

// -------------------------------------------------------------- helpers

interface ResultEntry {
  t: string;
  a: number;
  b: number;
  d: number;
  /** Лига: e — претенденты, h (или нет поля) — фавориты. */
  l?: 'e' | 'h';
}

const RESULTS_KEY = 'chgk-pivnyak-results-v1';

function loadResults(): ResultEntry[] {
  try {
    const raw = globalThis.localStorage?.getItem(RESULTS_KEY);
    const arr = raw ? (JSON.parse(raw) as ResultEntry[]) : [];
    return Array.isArray(arr) ? arr.filter((r) => typeof r.a === 'number' && typeof r.b === 'number') : [];
  } catch {
    return [];
  }
}

function saveResults(list: ResultEntry[]) {
  try {
    globalThis.localStorage?.setItem(RESULTS_KEY, JSON.stringify(list.slice(-500)));
  } catch {
    // хранилище недоступно — таблица только на эту игру
  }
}

/** 6:0, 6:1 … 6:5, 5:6, 4:6 … 0:6; при равенстве — кто раньше. */
export function sortResults(list: readonly ResultEntry[]): ResultEntry[] {
  return [...list].sort((x, y) => y.a - x.a || x.b - y.b || x.d - y.d);
}


function fillTri(pix: Uint8Array, w: number, x0: number, y0: number, a: [number, number], b: [number, number], c: [number, number], color: number) {
  const minX = Math.floor(Math.min(a[0], b[0], c[0]));
  const maxX = Math.ceil(Math.max(a[0], b[0], c[0]));
  const minY = Math.floor(Math.min(a[1], b[1], c[1]));
  const maxY = Math.ceil(Math.max(a[1], b[1], c[1]));
  const sign = (p: [number, number], q: [number, number], r: [number, number]) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const p: [number, number] = [x + 0.5, y + 0.5];
      const d1 = sign(p, a, b);
      const d2 = sign(p, b, c);
      const d3 = sign(p, c, a);
      const neg = d1 < 0 || d2 < 0 || d3 < 0;
      const pos = d1 > 0 || d2 > 0 || d3 > 0;
      if (!(neg && pos)) {
        const idx = (y - y0) * w + (x - x0);
        if (idx >= 0 && idx < pix.length && pix[idx] !== 255 && pix[idx] !== 0) pix[idx] = color;
      }
    }
  }
}

/** Кадр «говорит»: приоткрытый рот на фото ведущего. */
function makeTalkFrame(host: Uint8Array): Uint8Array {
  const out = new Uint8Array(host);
  const cx = 85;
  const cy = 104;
  for (let y = -4; y <= 4; y += 1) {
    for (let x = -11; x <= 11; x += 1) {
      const e = (x * x) / 121 + (y * y) / 16;
      if (e <= 1) out[(cy + y) * 152 + cx + x] = e > 0.6 ? 4 : 0;
    }
  }
  return out;
}

function decode866(bytes: Uint8Array): string {
  try {
    return new TextDecoder('ibm866').decode(bytes);
  } catch {
    let s = '';
    for (const b of bytes) {
      if (b >= 0x80 && b <= 0x9f) s += String.fromCharCode(0x410 + b - 0x80);
      else if (b >= 0xa0 && b <= 0xaf) s += String.fromCharCode(0x430 + b - 0xa0);
      else if (b >= 0xe0 && b <= 0xef) s += String.fromCharCode(0x440 + b - 0xe0);
      else if (b === 0xf0) s += 'Ё';
      else s += String.fromCharCode(b);
    }
    return s;
  }
}

/** Ё→Е, строчные → прописные (для CP866). */
function normBytes(bytes: Uint8Array): number[] {
  return [...bytes].map((b) => {
    if (b === 0xf0 || b === 0xf1) return 0x85;
    if (b >= 0xa0 && b <= 0xaf) return b - 0x20;
    if (b >= 0xe0 && b <= 0xef) return b - 0x50;
    if (b >= 0x61 && b <= 0x7a) return b - 0x20;
    return b;
  });
}

/**
 * Сколько опечаток прощается: до 4 букв — ни одной, 5–7 — одна,
 * 8–12 — две, длиннее — три.
 */
export function allowedTypos(len: number): number {
  return len <= 4 ? 0 : len <= 7 ? 1 : len <= 12 ? 2 : 3;
}

/** Расстояние Дамерау — Левенштейна: замена, пропуск, лишняя буква, перестановка соседних. */
export function editDistance(a: readonly number[], b: readonly number[]): number {
  const n = a.length;
  const m = b.length;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[n][m];
}

function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\n+/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      let wd = word;
      while (wd.length > width) {
        if (line) {
          out.push(line);
          line = '';
        }
        out.push(wd.slice(0, width));
        wd = wd.slice(width);
      }
      if (!line) line = wd;
      else if (line.length + 1 + wd.length <= width) line += ` ${wd}`;
      else {
        out.push(line);
        line = wd;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

function pickQuestions(all: readonly ChgkQuestion[], n: number, random: (n: number) => number): ChgkQuestion[] {
  const pool = [...all];
  const chosen: ChgkQuestion[] = [];
  while (chosen.length < n && pool.length > 0) {
    const i = random(pool.length);
    chosen.push(pool[i]);
    pool.splice(i, 1);
  }
  return chosen;
}

// ------------------------------------------------------------------ CSV

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function cleanText(text: string): string {
  return text
    .replace(/\u0301/g, '')
    .replace(/[«»„“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, '-')
    .replace(/…/g, '...')
    .replace(/\u00a0/g, ' ')
    .replace(/[^\S\n]+/g, ' ')
    .trim();
}

export function parseQuestionsCsv(text: string): ChgkQuestion[] {
  const rows = parseCsv(text.replace(/^\ufeff/, ''));
  const out: ChgkQuestion[] = [];
  for (const r of rows.slice(1)) {
    if (r.length < 7) continue;
    const [tournament, , , question, rawAnswer, difficulty, handout] = r;
    if (handout.trim() === '1') continue;
    let a = rawAnswer.replace(/\[[^\]]*\]/g, '').replace(/\([^)]*\)/g, '').replace(/\u0301/g, '');
    a = a.trim().replace(/[.!]+$/, '').replace(/^"|"$/g, '').trim();
    a = a.replace(/\s+/g, ' ').replace(/\s*-\s*/g, '-');
    if (!/^[A-Za-zА-Яа-яЁё0-9]+(?:[ -][A-Za-zА-Яа-яЁё0-9]+){0,3}$/.test(a)) continue;
    if (a.length < 3 || a.length > 23) continue;
    if ((a.match(/[A-Za-zА-Яа-яЁё]/g) ?? []).length < 3) continue;
    const q = cleanText(question).replace(/^\d+\.\s+/, '');
    if (q.length < 20 || q.length > 900) continue;
    if (/раздат/i.test(q)) continue;
    const nums = (difficulty.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    const taken = nums.length ? nums.reduce((s, x) => s + x, 0) / nums.length : 50;
    const enc = encodeCp866(normalizeAnswer(a));
    if (enc.some((b) => b < 0x30 && b !== 0x20 && b !== 0x2d)) continue;
    out.push({ question: q, answer: normalizeAnswer(a), display: a, taken, tournament });
  }
  return out;
}

export async function runChgk(ctx: ChgkContext): Promise<void> {
  if (ctx.questions.length === 0) throw new Error('Нет вопросов');
  await new ChgkGame(ctx).run();
}

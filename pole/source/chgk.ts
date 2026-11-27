import { encodeCp866 } from '../encoding/cp866';
import type { GlyphHeight, Machine } from '../engine/types';
import { BACKBUF, INFINITE, SCREEN_W } from '../engine/types';

/**
 * «Поле Чудес: ЧГК» — сценарий на движке pole-chudes-2 (DOS 640x350, EGA).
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
  vobla: Uint8Array; // 640x350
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
  return { scene: 'splash', stage: 0, answer: '', team: 0, hall: 0, sector: '', question: null, log: [] };
}

// ------------------------------------------------------------------ constants

const S = {
  ICON_PLUS: 4,
  ICON_5: 5,
  ICON_10: 6,
  ICON_15: 7,
  ICON_20: 8,
  ICON_DEATH: 9,
  ICON_X2: 10,
  ICON_X4: 11,
  ICON_ZERO: 12,
  ICON_PRIZE: 13,
  ICON_25: 14,
  ICON_50: 15,
  LETTER_BACK1: 18,
  HAND: 29,
  MONEY: 30,
  SPEECH_BUBBLE: 35,
  BOX_CLOSED: 36,
  BOX_OPENED: 37,
  BOX_MONEY: 38,
  SPEECH_BUBBLE2: 39,
} as const;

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

const STAGE_NAMES = ['1/64 ФИНАЛА', '1/32 ФИНАЛА', '1/16 ФИНАЛА', '1/8 ФИНАЛА', '1/4 ФИНАЛА', 'ПОЛУФИНАЛ', 'ФИНАЛ', 'СУПЕРФИНАЛ'];

type SectorKind = 'value' | 'x2' | 'x4' | 'bankrupt' | 'zero' | 'plus' | 'prize';
interface Sector {
  kind: SectorKind;
  value: number;
  icon: number;
  label: string;
}

/** 13 секторов, как на столе ЧГК; по часовой стрелке от верхнего. */
const SECTORS: readonly Sector[] = [
  { kind: 'x2', value: 0, icon: S.ICON_X2, label: 'x2' },
  { kind: 'value', value: 15, icon: S.ICON_15, label: '15' },
  { kind: 'bankrupt', value: 0, icon: S.ICON_DEATH, label: 'БАНКРОТ' },
  { kind: 'value', value: 20, icon: S.ICON_20, label: '20' },
  { kind: 'plus', value: 10, icon: S.ICON_PLUS, label: 'ПЛЮС' },
  { kind: 'value', value: 5, icon: S.ICON_5, label: '5' },
  { kind: 'zero', value: 0, icon: S.ICON_ZERO, label: 'НОЛЬ' },
  { kind: 'value', value: 10, icon: S.ICON_10, label: '10' },
  { kind: 'value', value: 25, icon: S.ICON_25, label: '25' },
  { kind: 'prize', value: 30, icon: S.ICON_PRIZE, label: 'ПРИЗ' },
  { kind: 'value', value: 50, icon: S.ICON_50, label: '50' },
  { kind: 'x4', value: 0, icon: S.ICON_X4, label: 'x4' },
  { kind: 'value', value: 10, icon: S.ICON_10, label: '10' },
];
const N_SECT = SECTORS.length;
const SECT_ANG = (Math.PI * 2) / N_SECT;
/** Угол (по часовой от «вверх») начала сектора 0. */
const SECT0 = -SECT_ANG / 2;

const MONEY_LADDER = [
  { word: 'СТО', pts: 10 },
  { word: 'ТЫЩУ', pts: 20 },
  { word: 'СТО ТЫЩ', pts: 50 },
  { word: 'МИЛЛИОН', pts: 100 },
];

const PUB_PRIZES = [
  'КРУЖКУ ПИВА',
  'СЕТ ГРЕНОК',
  'ВОБЛУ',
  'ТАРЕЛКУ РАКОВ',
  'ПИВНУЮ КЕГУ',
  'ОТКРЫВАШКУ',
  'ПОДСТАВКУ',
  'СУШЕНЫЕ КАЛЬМАРЫ',
  'ЧИПСЫ',
  'ФИСТАШКИ',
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
const BUBBLE_OFS = 142 * SCREEN_W + 479;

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
  private cur = 0;
  private stage = 0;
  private streak = 0;
  private arrowAngle = 0;
  private answer: Uint8Array = new Uint8Array(0);
  private opened: boolean[] = [];
  private prizes: string[] = [];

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
  private printBig(text: string, x: number, y: number, scale: number, color: number, shadow = -1) {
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
            const row = (y + oy + r * scale + dy) * SCREEN_W + x + ox + c * scale;
            b.fill(col, row, row + scale);
          }
        }
      }
    };
    if (shadow >= 0) put(3, 3, shadow);
    put(0, 0, color);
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
    for (let k = 0; k < N_SECT; k += 1) {
      const mid = SECT0 + SECT_ANG * (k + 0.5);
      const ix = Math.round(TCX + Math.sin(mid) * 0.72 * TRX - 10);
      const iy = Math.round(TCY - Math.cos(mid) * 0.72 * TRY - 8);
      this.s.drawSprite(SECTORS[k].icon, base + o(ix, iy), 7);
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

  private async spin(): Promise<Sector> {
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
    const sector = SECTORS[this.sectorAt(this.arrowAngle)];
    this.ctx.state.sector = sector.label;
    this.log(`spin:${sector.label}`);
    return sector;
  }

  // ---------------------------------------------------------- host / talk

  private drawHost(talk: boolean) {
    this.blit(talk ? this.hostTalkImg : this.img.host, 152, 153, HOST_X, HOST_Y);
  }

  private async hostSilent() {
    this.restore(479, 142, 161, 30);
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
    this.restore(479, 142, 161, 30);
    this.s.drawSprite(S.SPEECH_BUBBLE, BUBBLE_OFS, 1);
    line1 = noYo(line1);
    line2 = noYo(line2);
    this.s.print(line1, 145 * SCREEN_W + 558 - (len866(line1) << 2), 0, 14, 8);
    this.s.print(line2, 158 * SCREEN_W + 558 - (len866(line2) << 2), 0, 14, 8);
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
  private async memberTalk(idx: number, text: string) {
    text = noYo(text);
    const seat = SEATS[idx];
    const x = Math.max(0, Math.min(640 - 84, seat.bx - 42));
    const y = seat.by - 64 - 40;
    this.s.drawSprite(S.SPEECH_BUBBLE2, o(x, y), 2);
    this.s.print(text, o(x + 42 - (len866(text) << 2), y + 8), 0, 14, 8);
    await this.waitKey(1200);
    this.restore(x, y, 84, 39);
    this.redrawArrowArea();
  }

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
    const name = STAGE_NAMES[this.stage];
    this.printC(name, 320, BOARD_Y + 5, 0, 14, base, 16);
    this.drawCells(base);
  }

  private cellX(i: number): number {
    return 320 - this.answer.length * 8 + i * 16 + 1;
  }

  private drawCells(base: number) {
    const n = this.answer.length;
    if (n === 0) return;
    this.s.fillRect(base + o(this.cellX(0) - 2, CELL_Y - 2), 23, n * 16 + 2, 0);
    for (let i = 0; i < n; i += 1) {
      const x = this.cellX(i);
      if (this.answer[i] === 0x20) continue; // пробел между словами — пустой промежуток
      this.s.fillRect(base + o(x, CELL_Y), 19, 14, this.opened[i] ? 7 : 8);
      if (this.opened[i]) this.s.print(this.answer.subarray(i, i + 1), base + o(x + 3, CELL_Y + 2), 0, 14, 8);
    }
  }

  private async updateScore(which: 'team' | 'hall', animate: boolean) {
    const x = which === 'team' ? 4 : 524;
    const value = which === 'team' ? this.team : this.hall;
    const title = which === 'team' ? this.teamName : 'ЗАЛ';
    const draw = (base: number) => {
      this.box(x, 4, 112, 54, 7, 0, base);
      this.printC(title, x + 56, 6, which === 'team' ? 1 : 4, 14, base);
    };
    this.both(draw);
    const mx = x + 20;
    const my = 26;
    if (value === 0) {
      this.both((base) => this.drawSponsor(x + 14, my + 4, base));
      return;
    }
    if (animate) {
      const n = Math.min(value, 40);
      for (let i = 1; i <= n; i += 1) {
        this.s.drawSprite(S.MONEY, o(mx + this.random(9) - 4, my + this.random(5) - 2), 1);
        await this.m.audio.sound(this.random(10) + 50, 2);
      }
      this.restore(x, 4, 112, 54);
    }
    this.both((base) => {
      this.s.drawSprite(S.MONEY, base + o(mx, my), 1);
      const text = String(value);
      this.printOutlined(text, mx + 36 - (text.length << 2), my + 5, 15, 14, base);
    });
    this.scene(this.ctx.state.scene);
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
    this.printC('Стрелки влево/вправо - рука. На вопрос - минута, ПРОБЕЛ - досрочно.', 320, 311, 7, 8);
    this.printC('Ответ набирается на клавиатуре (пробелы ставятся сами), ВВОД - готово.', 320, 321, 7, 8);
    for (;;) {
      this.printC('НАЖМИТЕ ПРОБЕЛ ИЛИ ТАПНИТЕ ПО ЭКРАНУ, ЧТОБЫ НАЧАТЬ', 320, 337, 14, 8);
      if (await this.waitKey(600)) break;
      s.fillRect(o(0, 336), 12, SCREEN_W, 0);
      if (await this.waitKey(300)) break;
    }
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
    this.opened = [];

    // Сцена без игроков, затем они выходят по одному.
    const saved = this.members;
    this.members = [];
    this.composeScene();
    this.members = saved;
    this.help('ПРОБЕЛ — дальше');
    await this.updateScore('team', false);
    await this.updateScore('hall', false);
    await this.hostTalk('Добрый вечер!', 'Москва, 20:00.');
    await this.waitKey(2500);
    await this.hostSilent();
    await this.hostTalk('В эфире игра', '"ОТ ЧГК"!');
    await this.waitKey(2500);
    await this.hostSilent();
    await this.hostTalk('Представляю', 'команду знатоков!');

    // Игроки выходят из-под стола: сначала рисуем их, потом поверх — стол.
    for (let i = 0; i < 6; i += 1) {
      this.both((base) => this.drawMember(i, base, false));
      this.both((base) => this.drawTable(base));
      this.drawArrow(this.arrowAngle);
      const r = this.captionRect(i);
      for (let b = 3; b >= 0; b -= 1) {
        this.box(r.x, r.y, r.w, r.h, b & 1 ? 4 : 7, 0);
        this.printC(this.members[i].name, r.x + r.w / 2, r.y + 2, b & 1 ? 14 : 0, 8);
        await this.m.audio.sound(b * 10 + 100, 20);
        await this.delay(100);
      }
      this.both((base) => this.drawCaption(i, base, false));
      await this.m.audio.sound(50, 60);
      await this.delay(250);
    }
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
    this.opened = [...this.answer].map((b) => b === 0x20 || b === 0x2d);
    this.ctx.state.answer = q.answer;
    this.both((base) => this.drawBoard(base));
  }

  private async openCell(i: number, color = 0) {
    const x = this.cellX(i);
    for (let st = 0; st < 3; st += 1) {
      this.s.fillRect(o(x, CELL_Y), 19, 14, [15, 7, 15][st]);
      await this.m.audio.sound(300 + st * 150, 25);
    }
    this.opened[i] = true;
    this.both((base) => {
      this.s.fillRect(base + o(x, CELL_Y), 19, 14, 7);
      this.s.print(this.answer.subarray(i, i + 1), base + o(x + 3, CELL_Y + 2), color, 14, 8);
    });
  }

  /** Выбор одного из двух вариантов рукой (◀ ▶ + ПРОБЕЛ). */
  private async choose(title: string, left: string, right: string): Promise<number> {
    this.scene('choose');
    const x = 128;
    const y = 238;
    const w = 224;
    const h = 64;
    this.box(x, y, w, h, 1, 15);
    this.box(x + 2, y + 2, w - 4, h - 4, 1, 15);
    this.printC(title, x + w / 2, y + 6, 14, 14);
    const lx = x + w / 4;
    const rx = x + (3 * w) / 4;
    this.box(lx - 48, y + 24, 96, 16, 7, 0);
    this.box(rx - 48, y + 24, 96, 16, 7, 0);
    this.printC(left, lx, y + 25, 0, 14);
    this.printC(right, rx, y + 25, 0, 14);
    const handY = y + 40;
    this.s.screenCopy(SCREEN_W, 26, SCRATCH, o(0, handY));
    this.help('СТРЕЛКИ ВЛЕВО/ВПРАВО — выбор, ПРОБЕЛ — подтвердить');
    const hand = this.m.input.hand;
    hand.min = 0;
    hand.max = 1;
    hand.step = 1;
    hand.ofs = 0;
    hand.prev = 0;
    this.drain();
    let last = -1;
    for (;;) {
      if (hand.ofs !== last) {
        last = hand.ofs;
        this.s.screenCopy(SCREEN_W, 26, o(0, handY), SCRATCH);
        this.s.drawSprite(S.HAND, o((last === 0 ? lx : rx) - 7, handY), 2);
        await this.m.audio.sound(900, 3);
      }
      if (await this.waitKey(30)) break;
    }
    const result = hand.ofs;
    this.restore(x, y, w, h + 26);
    this.redrawArrowArea();
    for (let i = 0; i < this.members.length; i += 1) this.drawCaption(i, 0, i === this.cur);
    this.log(`choose:${title}=${result === 0 ? left : right}`);
    return result;
  }

  private async pickCell(): Promise<number> {
    this.scene('pick-cell');
    const handY = CELL_Y + 20;
    this.s.screenCopy(SCREEN_W, 26, SCRATCH, o(0, handY));
    const hand = this.m.input.hand;
    hand.min = 0;
    hand.max = this.answer.length - 1;
    hand.step = 1;
    hand.ofs = 0;
    this.help('СТРЕЛКИ — выбрать клетку, ПРОБЕЛ — открыть букву');
    this.drain();
    let last = -1;
    for (;;) {
      if (hand.ofs !== last) {
        last = hand.ofs;
        this.s.screenCopy(SCREEN_W, 26, o(0, handY), SCRATCH);
        this.s.drawSprite(S.HAND, o(this.cellX(last), handY), 2);
      }
      if (await this.waitKey(30)) {
        if (this.opened[hand.ofs]) await this.m.audio.sound(1000, 32);
        else break;
      }
    }
    this.s.screenCopy(SCREEN_W, 26, o(0, handY), SCRATCH);
    return hand.ofs;
  }

  // ------------------------------------------------------ question panel

  private drawQuestionPanel(q: ChgkQuestion, num: number, stake: string) {
    const s = this.s;
    s.fillRect(o(QX, QY), QH, QW, 0);
    this.box(QX + 1, QY + 1, QW - 2, QH - 2, 1, 15);
    this.box(QX + 4, QY + 4, QW - 8, QH - 8, 1, 15);
    const head = ` ВОПРОС ${num} ИЗ 8 · НА КОНУ: ${stake} `;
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

  private drawTimer(sec: number) {
    const y = QY + QH - 40;
    const s = this.s;
    s.fillRect(o(QX + 8, y), 32, QW - 16, 1);
    const color = sec > 20 ? 10 : sec > 10 ? 14 : 12;
    this.printBig(String(sec).padStart(2, '0'), QX + 14, y + 2, 2, color, 0);
    s.print('СЕКУНД НА РАЗМЫШЛЕНИЕ', o(QX + 56, y + 4), 11, 8, 8);
    s.print('ПРОБЕЛ — досрочный ответ', o(QX + 56, y + 16), 7, 8, 8);
    const bw = 200;
    const bx = QX + QW - bw - 14;
    s.fillRect(o(bx - 1, y + 7), 14, bw + 2, 15);
    s.fillRect(o(bx, y + 8), 12, bw, 0);
    s.fillRect(o(bx, y + 8), 12, Math.round((bw * sec) / 60), color);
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
    this.ctx.state.question = `Вопрос ${this.stage + 1} из 8 · на кону: ${stake}\n${q.question}`;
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
    this.help('Наберите ответ в клетках табло и нажмите ВВОД');

    // Ввод ответа прямо в клетки табло (как «Назовите слово целиком»).
    const input = this.m.input;
    for (let i = 0; i < this.answer.length; i += 1) {
      if (!this.opened[i]) this.s.fillRect(o(this.cellX(i), CELL_Y), 19, 14, 7);
      else if (this.answer[i] === 0x2d) this.s.fillRect(o(this.cellX(i), CELL_Y), 19, 14, 7);
    }
    this.drain();
    while (await input.waitEnter(0)) {
      // сброс
    }
    const seps = new Map<number, number>();
    this.answer.forEach((b, i) => {
      if (b === 0x20 || b === 0x2d) seps.set(i, b);
    });
    const entry = input.beginTextEntry(this.answer.length, o(this.cellX(0) + 3, CELL_Y + 2), 16, seps.size ? seps : undefined);
    await input.waitEnter(INFINITE);
    input.endTextEntry();
    const typed = normBytes(new Uint8Array(entry.bytes));
    const want = normBytes(this.answer);
    const ok = typed.length === want.length && typed.every((b, i) => b === want[i]);
    this.log(`answer:${decode866(new Uint8Array(entry.bytes))}=${ok}`);
    await this.hostSilent();
    // Показ правильного ответа.
    this.both((base) => this.drawCells(base));
    for (let i = 0; i < this.answer.length; i += 1) {
      if (!this.opened[i]) await this.openCell(i, ok ? 0 : 4);
    }
    this.closePanel();
    return ok;
  }

  // ---------------------------------------------------------------- prize

  private async prizeSector(): Promise<'play' | 'done'> {
    await this.hostTalk('Сектор ПРИЗ', 'на столе!');
    await this.waitKey(2000);
    await this.hostSilent();
    await this.hostTalk('Приз берёте', 'или играете?');
    const c = await this.choose('ПРИЗ ИЛИ ИГРА?', 'ПРИЗ', 'ИГРАЕМ');
    await this.hostSilent();
    if (c === 1) {
      await this.memberTalk(this.cur, 'Играем!');
      await this.say('Играем за', '30 очков!', 2500);
      return 'play';
    }
    await this.memberTalk(this.cur, 'Приз!');
    for (const step of MONEY_LADDER) {
      await this.hostTalk(`Даю ${step.word}`, 'за чёрный ящик!');
      const d = await this.choose(`${step.word} (+${step.pts})`, 'ДЕНЬГИ', 'ПРИЗ');
      await this.hostSilent();
      if (d === 0) {
        await this.memberTalk(this.cur, 'Деньги!');
        this.team += step.pts;
        await this.updateScore('team', true);
        await this.say('Деньги ваши!', `+${step.pts} очков`);
        return 'done';
      }
      await this.memberTalk(this.cur, 'Приз!');
    }
    const prize = PUB_PRIZES[this.random(PUB_PRIZES.length)];
    this.prizes.push(prize);
    await this.hostTalk('Внесите приз!', 'Вы выиграли');
    await this.waitKey(1500);
    await this.hostSilent();
    for (let i = 0; i < 6; i += 1) await this.m.audio.sound(400 + i * 120, 40);
    await this.say(prize.slice(0, 19), 'Поздравляю!');
    return 'done';
  }

  // ------------------------------------------------------------- box game

  private async boxGame() {
    this.scene('box-game');
    await this.hostTalk('3 ответа подряд!', 'Внесите шкатулки!');
    const y = 192;
    const lx = 186;
    const rx = 248;
    const area = () => this.restore(150, 130, 180, 110);
    for (let i = 20; i >= 0; i -= 1) {
      await this.m.audio.sound(1000 - i * 30, 10);
      area();
      this.drawArrow(this.arrowAngle);
      this.s.drawSprite(S.BOX_OPENED, o(lx, y - 5 - i * 2), 7);
      this.s.drawSprite(S.BOX_OPENED, o(rx, y - 5 - i * 2), 7);
      this.s.drawSprite(S.BOX_MONEY, o(rx + 3, y - 18 - i * 2), 7);
      await this.delay(25);
    }
    await this.waitKey(2500);
    area();
    this.drawArrow(this.arrowAngle);
    this.s.drawSprite(S.BOX_CLOSED, o(lx, y), 7);
    await this.m.audio.sound(1000, 10);
    this.s.drawSprite(S.BOX_CLOSED, o(rx, y), 7);
    await this.m.audio.sound(500, 10);
    await this.waitKey(1200);
    const k = this.random(20) + 10;
    for (let i = k; i >= 0; i -= 1) {
      await this.m.audio.sound(this.random(100) + 50, 10);
      await this.delay(50);
      area();
      this.drawArrow(this.arrowAngle);
      if ((i & 1) === 0) {
        this.s.drawSprite(S.BOX_CLOSED, o(lx, y), 7);
        this.s.drawSprite(S.BOX_CLOSED, o(rx, y), 7);
      } else {
        this.s.drawSprite(S.BOX_CLOSED, o(lx + 26, y + 5), 7);
        this.s.drawSprite(S.BOX_CLOSED, o(rx - 26, y - 5), 7);
      }
    }
    await this.hostSilent();
    await this.hostTalk('Где деньги?', 'Выбирайте!');
    const choice = await this.choose('ГДЕ ДЕНЬГИ?', 'ЛЕВАЯ', 'ПРАВАЯ');
    await this.hostSilent();
    const money = k & 1;
    area();
    this.drawArrow(this.arrowAngle);
    this.s.drawSprite(S.BOX_CLOSED, o(lx, y), 7);
    this.s.drawSprite(S.BOX_CLOSED, o(rx, y), 7);
    this.s.drawSprite(S.BOX_OPENED, o(lx, y - 5), 7);
    this.s.drawSprite(S.BOX_OPENED, o(rx, y - 5), 7);
    this.s.drawSprite(S.BOX_MONEY, o((money === 0 ? lx : rx) + 3, y - 18), 7);
    if (choice === money) {
      await this.hostTalk('Браво!!!', 'Вы угадали! +100');
      this.team += 100;
    } else {
      await this.hostTalk('Увы! Эта', 'шкатулка пуста!');
    }
    await this.waitKey(INFINITE);
    await this.hostSilent();
    area();
    this.drawArrow(this.arrowAngle);
    await this.updateScore('team', true);
    this.streak = 0;
  }

  // --------------------------------------------------------------- stage

  private nextMember() {
    this.setActive((this.cur + 1) % this.members.length);
  }

  private async playStage(q: ChgkQuestion) {
    this.scene('stage');
    await this.chooseQuestion(q);
    this.redrawArrowArea();
    await this.hostTalk('Начинаем', `${STAGE_NAMES[this.stage]}!`);
    await this.m.audio.sound(220, 80);
    await this.waitKey(1800);
    await this.hostSilent();
    {
      const words = this.ctx.state.answer.split(/[ -]/).length;
      const letters = [...this.answer].filter((b) => b !== 0x20 && b !== 0x2d).length;
      if (words > 1) await this.hostTalk(`Ответ из ${words} слов,`, `всего ${letters} ${plural(letters, 'буква', 'буквы', 'букв')}`);
      else await this.hostTalk('Загадано слово', `из ${letters} ${plural(letters, 'буквы', 'букв', 'букв')}`);
    }
    await this.waitKey(2000);
    await this.hostSilent();

    for (;;) {
      const mem = this.members[this.cur];
      this.help('ПРОБЕЛ / тап — крутить волчок');
      this.scene('await-spin');
      await this.hostTalk(`${mem.name},`, 'крутите волчок!');
      this.drain();
      await this.waitKey(INFINITE);
      await this.hostSilent();
      this.help('Волчок крутится...');
      const sector = await this.spin();
      let stake = 0;
      let mult = 1;

      if (sector.kind === 'bankrupt') {
        this.scene('bankrupt');
        await this.hostTalk('БАНКРОТ!', 'Счёт сгорает!');
        await this.m.audio.sound(80, 400);
        this.team = 0;
        await this.updateScore('team', false);
        await this.waitKey(2500);
        await this.hostSilent();
        await this.say('Переход хода!', '');
        this.nextMember();
        continue;
      }
      if (sector.kind === 'zero') {
        this.scene('zero');
        await this.say('Сектор НОЛЬ!', 'Переход хода!', 3000);
        this.nextMember();
        continue;
      }
      let stakeText = '';
      if (sector.kind === 'prize') {
        const r = await this.prizeSector();
        if (r === 'done') {
          this.streak = 0;
          this.nextMember();
          return;
        }
        stake = 30;
        stakeText = '30 ОЧКОВ';
      } else if (sector.kind === 'plus') {
        this.scene('plus');
        await this.hostTalk('Сектор ПЛЮС!', 'Откройте букву!');
        const cell = await this.pickCell();
        await this.hostSilent();
        await this.openCell(cell);
        stake = 10;
        stakeText = '10 ОЧКОВ';
      } else if (sector.kind === 'x2' || sector.kind === 'x4') {
        mult = sector.kind === 'x2' ? 2 : 4;
        await this.say(`Сектор x${mult}!`, 'Удвоим счёт?'.replace('Удвоим', mult === 2 ? 'Удвоим' : 'Учетверим'), 2500);
        stake = 10;
        stakeText = `СЧЁТ x${mult}`;
      } else {
        stake = sector.value;
        await this.say(`${stake} очков`, 'на кону!', 2000);
        stakeText = `${stake} ОЧКОВ`;
      }

      const ok = await this.askQuestion(q, stakeText);
      if (ok) {
        this.scene('correct');
        await this.hostTalk('Вы совершенно', 'правы!!');
        for (let i = 0; i < 4; i += 1) await this.m.audio.sound(600 + i * 200, 40);
        if (mult > 1) this.team = Math.max(this.team * mult, stake * mult);
        else this.team += stake;
        await this.updateScore('team', true);
        this.streak += 1;
        await this.waitKey(3000);
        await this.hostSilent();
        if (this.streak >= 3) await this.boxGame();
      } else {
        this.scene('wrong');
        await this.hostTalk('Неправильно!', 'Очки уходят залу');
        await this.m.audio.sound(120, 300);
        this.hall += mult > 1 ? stake * mult : stake;
        await this.updateScore('hall', true);
        this.streak = 0;
        await this.waitKey(INFINITE);
        await this.hostSilent();
      }
      this.nextMember();
      return;
    }
  }

  private async finale() {
    this.scene('final');
    await this.hostTalk('Игра окончена!', 'Подводим итоги');
    await this.waitKey(2500);
    await this.hostSilent();
    const win = this.team > this.hall;
    const draw = this.team === this.hall;
    this.s.fillRect(0, 350, SCREEN_W, 0);
    this.buf.set(this.img.pub2, 0);
    this.box(60, 40, 520, 250, 1, 15);
    this.box(64, 44, 512, 242, 1, 15);
    this.printC('ИТОГИ ИГРЫ', 320, 54, 14, 14, 0, 16);
    this.printC(this.teamName, 190, 90, 11, 14);
    this.printC('ЗАЛ', 450, 90, 12, 14);
    const a = String(this.team);
    const b = String(this.hall);
    this.printBig(a, Math.round(190 - a.length * 16), 112, 4, 15, 0);
    this.printBig(':', 312, 112, 4, 15, 0);
    this.printBig(b, Math.round(450 - b.length * 16), 112, 4, 15, 0);
    const verdict = draw ? 'НИЧЬЯ!' : win ? 'ПОБЕДИЛИ ЗНАТОКИ!' : 'ПОБЕДИЛ ЗАЛ!';
    this.printC(verdict, 320, 190, win ? 10 : 12, 14, 0, 16);
    if (this.prizes.length > 0) {
      this.printC('ПРИЗЫ:', 320, 220, 14, 8);
      this.printC(this.prizes.join(', ').slice(0, 60), 320, 232, 15, 8);
    }
    this.printC('ПРОБЕЛ — новая игра', 320, 266, 7, 8);
    this.s.fillRect(o(0, 336), 14, SCREEN_W, 0);
    for (let i = 0; i < 8; i += 1) await this.m.audio.sound(win ? 500 + i * 100 : 600 - i * 60, 60);
    this.log(`final:${this.team}:${this.hall}`);
    this.drain();
    await this.waitKey(INFINITE);
  }

  async run() {
    await this.splash();
    await this.intro();
    const qs = pickQuestions(this.ctx.questions, 8, (n) => this.random(n));
    this.setActive(0);
    for (this.stage = 0; this.stage < qs.length; this.stage += 1) {
      await this.playStage(qs[this.stage]);
    }
    await this.finale();
  }
}

// -------------------------------------------------------------- helpers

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
function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function normBytes(bytes: Uint8Array): number[] {
  return [...bytes].map((b) => {
    if (b === 0xf0 || b === 0xf1) return 0x85;
    if (b >= 0xa0 && b <= 0xaf) return b - 0x20;
    if (b >= 0xe0 && b <= 0xef) return b - 0x50;
    if (b >= 0x61 && b <= 0x7a) return b - 0x20;
    return b;
  });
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
  return chosen.sort((a, b) => b.taken - a.taken);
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

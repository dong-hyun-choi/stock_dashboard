import type { HoldingsState } from '../data/holdings';
import { rowValueKRW } from '../data/holdings';

/**
 * 오늘 수익률: 하루의 시작 = 가장 최근 미국 정규장 개장 (평일 뉴욕 09:30, 휴장일은 고려하지 않음).
 * 종목마다 그 시각 전에 끝난 마지막 정규장 종가를 기준가로 하고 (미국 = 전날 새벽 종가, 국내 = 전날 오후 종가),
 * 조회(동기화) 시각의 평가금 + 현금과 비교한다. 환율은 양쪽 모두 지금 환율.
 */

const NY = 'America/New_York';
const SEOUL = 'Asia/Seoul';
/** 통화 → 그 시장의 정규장 마감 (현지 시각, 분) */
const SESSION = { KRW: { tz: SEOUL, close: 15 * 60 + 30 }, USD: { tz: NY, close: 16 * 60 } } as const;
const US_OPEN = 9 * 60 + 30;

function localParts(at: Date, timeZone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** 그 시장의 현지 날짜(YYYYMMDD) · 시각(분) → 그 순간 */
export function zonedInstant(ymd: string, minutes: number, timeZone: string): Date {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(4, 6));
  const d = Number(ymd.slice(6, 8));
  const want = Date.UTC(y, m - 1, d, 0, minutes);
  let t = want;
  for (let i = 0; i < 2; i++) {
    const p = localParts(new Date(t), timeZone);
    t += want - Date.UTC(p.y, p.m - 1, p.d, 0, p.minutes);
  }
  return new Date(t);
}

/** now 이전(같거나 앞)의 평일 중 현지 minutes 시각이 가장 늦은 순간 */
function lastWeekdayAt(now: Date, minutes: number, timeZone: string): Date {
  const p = localParts(now, timeZone);
  for (let i = 0; i < 8; i++) {
    const day = new Date(Date.UTC(p.y, p.m - 1, p.d - i));
    const wd = day.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const t = zonedInstant(day.toISOString().slice(0, 10).replace(/-/g, ''), minutes, timeZone);
    if (t <= now) return t;
  }
  return now;
}

/** 하루의 시작: 가장 최근 미국 정규장 개장 */
export const dayStart = (now: Date) => lastWeekdayAt(now, US_OPEN, NY);

export interface DayChange {
  start: Date;
  /** 기준 평가금 (기준가 × 수량 + 현금) */
  base: number;
  /** 조회 시각 평가금 + 현금 */
  value: number;
  profit: number;
  rate: number;
  /** 기준가를 몰라 등락 없이 계산한 종목 수 */
  missing: number;
}

export function dayChange(h: HoldingsState, usdKrw: number, now: Date): DayChange | null {
  const start = dayStart(now);
  let base = 0;
  let value = 0;
  let missing = 0;
  let known = 0;
  for (const r of h.rows) {
    const v = rowValueKRW(r, usdKrw);
    value += v;
    const s = SESSION[r.currency];
    let ref: number | null = null;
    if (r.close && r.price != null) {
      // 받아 둔 종가가 끝난 순간 (날짜가 없으면 조회 시각 기준 마지막 평일 마감)
      const ended = r.closeDate ? zonedInstant(r.closeDate, s.close, s.tz) : lastWeekdayAt(now, s.close, s.tz);
      // 그 종가가 하루 시작 뒤에 끝났으면 오늘 안의 종가 → 그 전날 종가가 기준
      ref = ended > start ? (r.closeChange != null ? r.close / (1 + r.closeChange) : null) : r.close;
    }
    if (ref === null) {
      base += v;
      missing++;
    } else {
      base += r.quantity * ref * (r.currency === 'USD' ? usdKrw : 1);
      known++;
    }
  }
  if (!known) return null;
  const cash = h.cash.reduce((s, c) => s + c.amount * (c.currency === 'USD' ? usdKrw : 1), 0);
  base += cash;
  value += cash;
  return { start, base, value, profit: value - base, rate: base > 0 ? value / base - 1 : 0, missing };
}

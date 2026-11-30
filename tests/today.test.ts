import { describe, expect, it } from 'vitest';
import { dayChange, dayStart, zonedInstant } from '../src/domain/today';
import { emptyHoldings, type HoldingRow } from '../src/data/holdings';

const row = (r: Partial<HoldingRow>): HoldingRow => ({ account: 'A', code: 'X', name: 'X', currency: 'KRW', quantity: 1, avgPrice: 0, price: null, ...r });
const book = (rows: HoldingRow[], cash = 0) => ({ ...emptyHoldings(), rows, cash: cash ? [{ account: 'A', currency: 'KRW' as const, amount: cash }] : [] });

describe('오늘 수익률 (하루 = 미국장 개장부터)', () => {
  it('현지 시각 → 순간 (서머타임 포함)', () => {
    expect(zonedInstant('20261201', 9 * 60 + 30, 'America/New_York').toISOString()).toBe('2026-12-01T14:30:00.000Z');
    expect(zonedInstant('20260701', 9 * 60 + 30, 'America/New_York').toISOString()).toBe('2026-07-01T13:30:00.000Z');
    expect(zonedInstant('20261201', 15 * 60 + 30, 'Asia/Seoul').toISOString()).toBe('2026-12-01T06:30:00.000Z');
  });

  it('하루 시작: 가장 최근 평일 뉴욕 09:30 (주말은 금요일)', () => {
    expect(dayStart(new Date('2026-12-02T05:00:00Z')).toISOString()).toBe('2026-12-01T14:30:00.000Z'); // 화 14:00 KST → 월 23:30 KST
    expect(dayStart(new Date('2026-12-01T14:00:00Z')).toISOString()).toBe('2026-11-30T14:30:00.000Z'); // 개장 30분 전 → 전날 개장
    expect(dayStart(new Date('2026-12-06T03:00:00Z')).toISOString()).toBe('2026-12-04T14:30:00.000Z'); // 일요일 → 금요일
  });

  it('국내 장중(수 14:00 KST): 미국은 전날 새벽 종가, 국내는 전날 오후 종가 대비, 현금 포함', () => {
    const h = book(
      [
        // 미국: 화 16:00 뉴욕(수 06:00 KST)에 끝난 종가 110 (+10%) → 하루 시작(화 23:30 KST) 뒤라 기준은 그 전날 종가 100
        row({ code: 'US', currency: 'USD', price: 121, close: 110, closeChange: 0.1, closeDate: '20261201' }),
        // 국내: 화 15:30 KST 종가 200 → 하루 시작 전이라 기준 200
        row({ code: 'KR', quantity: 10, price: 210, close: 200, closeChange: 0.05, closeDate: '20261201' }),
      ],
      1000,
    );
    const d = dayChange(h, 1000, new Date('2026-12-02T05:00:00Z'))!;
    expect(d.base).toBeCloseTo(100 * 1000 + 2000 + 1000, 6);
    expect(d.value).toBe(121 * 1000 + 2100 + 1000);
    expect(d.profit).toBeCloseTo(21100, 6);
    expect(d.rate).toBeCloseTo(124100 / 103000 - 1, 12);
    expect(d.missing).toBe(0);
  });

  it('미국 장중(수 00:30 KST): 미국은 직전 종가, 국내는 오늘 오후 종가(= 변동 없음)', () => {
    const h = book([
      row({ code: 'US', currency: 'USD', price: 105, close: 100, closeChange: 0.02, closeDate: '20261130' }),
      row({ code: 'KR', price: 210, close: 210, closeChange: 0.05, closeDate: '20261201' }),
    ]);
    const d = dayChange(h, 1000, new Date('2026-12-01T15:30:00Z'))!;
    expect(d.base).toBe(100 * 1000 + 210);
    expect(d.value).toBe(105 * 1000 + 210);
  });

  it('종가 날짜가 없으면 조회 시각 기준 마지막 마감으로, 종가가 없으면 변동 없음, 하나도 없으면 null', () => {
    const now = new Date('2026-12-02T05:00:00Z');
    const d = dayChange(book([row({ code: 'US', currency: 'USD', price: 121, close: 110, closeChange: 0.1 }), row({ code: 'N', price: 50 })]), 1000, now)!;
    expect(d.base).toBeCloseTo(100 * 1000 + 50, 6);
    expect(d.missing).toBe(1);
    expect(dayChange(book([row({ price: 50 })]), 1000, now)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { applyPhoto, cleanName, guessAccountByTotal, matchHoldings, parseAccountScreen } from '../src/data/photoKakao';
import { emptyHoldings, type HoldingsState } from '../src/data/holdings';

// 카카오페이증권 화면을 실제 OCR 한 결과의 모양(아이콘 찌꺼기, '주'→'%'·숫자, '원'→'%'·숫자, 쉼표 누락, 겹쳐 읽힌 이름)을
// 흉내 낸 가상 값. 계좌번호 · 금액은 모두 임의.

/** RIA 계좌 화면, 위쪽 요약부터 길게 찍은 것 (계좌 이름 'RIA' 를 못 읽음) */
const RIA_FULL = `1:31 ERE -                       N24 RIN 56)
}  "Ca 블   i
화면 캡처가 감지되었어요.
주문 HZ                    수문1 >
미ㅅ계좌 020-12-000000          13:31 기준
10,505,700원
임시 보유 달러                          $12.50
수문 가능 =o                         6,192원
가져오기              재투자하기
예상 절세금액                                 >
y 2   1,110,080
* 미스계좌로 o}7l 금액
세액공제도 챙겼나요?                    Pd
연금저축 시작하기
보유주식 평가금액
10,482,040원
-1.70%(180,030원)
전체 4 가져온 미국주식 재투자한 한국주스
~  하이닉스             8,000,000원
8주                  -2.07%(170,000원)
내 평균 1021,250원
EO! KODEX 은행           2,000,000%
— 140%                   16.67% (4.636%)
내 T+ 14,2852
asm KODEX ZAITR        400,000원
173                   +8.25%(36,125원)
내 평균 25,755원
wo.  GLD                            $58.60
0.176%                    -2.02%($1.21)
내 평균 $339.91
주문내역               >
띠미이지                                     N`;

/** RIA 계좌 화면, 종목 목록만 찍은 것 */
const RIA_SHORT = `113 소@의 ㆍ                       Nf Fell
< RIA                               관리 A
주문 진행 중 …                    주문1 >
보유주식 평가금액
10,482,040원
-1.70%(180,030원)
전체 4 가져온 미국주식 재투자한 한국주스
평가금액 =~                              $ 원
LS  하이닉스             8,000,000원
8주                 -2.07%(170,000원)
내 평균 1021,250원`;

/** 주식계좌 화면: 오른쪽 금액이 현재가, 미국 종목도 원화 표시, 이름이 겹쳐 읽히고 수량 · 금액이 자주 깨짐 */
const STOCK_ACCOUNT = `1:34 B®[3 ㆍ                     NE Zeal @
@ 정규장                              Q =
주식계좌                               계좌보기
원화                  달러
1,657원              $1,607.75
보유주식
전체5 _한국ㅣ 미국 4
평가금액 =.                6 원 평가금현재가
알파벳 A
갈파벳                             «0.54%
59.2272                          306 ree
내 평균 271,084원                      HITE
GLD
«0.37%
Si                               424.6152
내 HF 452.304                      PIE
5하이닉스                             5
«5.17%
25                             1,201,000
내 평균 1114,000원                 0
SKo}lOo|=! A (ADR
tO]! A (ADR)                 5.43%
1%                                     169.2228
내 평균 234,717원                      Saale
앤트로픽
=     로                          ㅜ].93%
0.047주                                  이
내 평균 125,638원                        는 슬슬
주문내역                >
매매일지                                 >`;

function holdings(): HoldingsState {
  const h = emptyHoldings();
  h.rows = [
    { account: 'RIA', code: '000660', name: 'SK하이닉스', currency: 'KRW', quantity: 8, avgPrice: 1_021_250, price: 980_000 },
    { account: 'RIA', code: '091170', name: 'KODEX 은행', currency: 'KRW', quantity: 140, avgPrice: 14_285, price: 14_000 },
    { account: 'RIA', code: '278540', name: 'KODEX 코스피TR', currency: 'KRW', quantity: 17, avgPrice: 25_755, price: 23_000 },
    { account: 'RIA', code: 'GLD', name: 'SPDR 골드', currency: 'USD', quantity: 0.176, avgPrice: 339.91, price: 330 },
    { account: '종합', code: 'GOOGL', name: '알파벳 A', currency: 'USD', quantity: 59.227, avgPrice: 190, price: 270 },
    { account: '종합', code: 'GLD', name: 'SPDR 골드', currency: 'USD', quantity: 8, avgPrice: 320, price: 300 },
    { account: '종합', code: '000660', name: 'SK하이닉스', currency: 'KRW', quantity: 2, avgPrice: 1_114_000, price: 1_150_000 },
    { account: '종합', code: 'HXSCL', name: 'SK하이닉스(ADR)', currency: 'USD', quantity: 1, avgPrice: 165, price: 122 },
    { account: '종합', code: 'ANTH', name: '앤트로픽', currency: 'USD', quantity: 0.047, avgPrice: 92, price: 95 },
  ];
  h.cash = [{ account: '종합', currency: 'KRW', amount: 5000 }];
  return h;
}

const ACCOUNTS = ['종합', 'ISA', 'RIA'];
const FX = 1400;

describe('RIA 계좌 화면 (평가금 표시)', () => {
  it('총액 · 현금 · 종목 네 개 (손익 부호는 수익률 쪽, 평균단가, 소수점 수량, 달러 종목)', () => {
    const r = parseAccountScreen(RIA_FULL, ACCOUNTS);
    expect(r).toMatchObject({ account: null, total: 10_505_700, cashKRW: 6192, cashUSD: 12.5, valueMode: 'total' });
    expect(r.rows.map((x) => [x.ocrName, x.unit, x.quantity, x.value, x.price, x.avgPrice, x.pnl])).toEqual([
      ['하이닉스', 'KRW', 8, 8_000_000, 1_000_000, 1_021_250, -170_000],
      ['KODEX 은행', 'KRW', 140, 2_000_000, 14285.71, 14_285, null], // '원'→'%', '주'→'%', 손익 부호 못 읽음, 14,2852 → 14,285
      ['KODEX ZAITR', 'KRW', 173, 400_000, 2312.14, 25_755, 36_125], // '17주' → '173'
      ['GLD', 'USD', 0.176, 58.6, 332.95, 339.91, -1.21],
    ]);
    expect(r.rows[2].qtyNoUnit).toBe(true);
  });

  it('계좌를 못 읽으면 총액이 가까운 계좌로', () => {
    const r = parseAccountScreen(RIA_FULL, ACCOUNTS);
    expect(guessAccountByTotal(r.total, { RIA: 10_400_000, 종합: 50_000_000 })).toBe('RIA');
  });

  it("보유 종목과 맞추기: 이름 · 코드 · 수량('173' 은 17주로 고침)", () => {
    const r = matchHoldings({ ...parseAccountScreen(RIA_FULL, ACCOUNTS), account: 'RIA' }, holdings(), FX);
    expect(r.rows.map((x) => [x.code, x.matched, x.quantity, x.price])).toEqual([
      ['000660', 'name', 8, 1_000_000],
      ['091170', 'name', 140, 14285.71],
      ['278540', 'quantity', 17, 23529.41],
      ['GLD', 'name', 0.176, 332.95],
    ]);
  });

  it('적용: 평균단가를 매입단가로, 원화 종목은 매입금액도, 달러 종목은 달러 단가만. 현금 둘 다 반영', () => {
    const h = holdings();
    const m = matchHoldings({ ...parseAccountScreen(RIA_FULL, ACCOUNTS), account: 'RIA' }, h, FX);
    const next = applyPhoto(h, 'RIA', m.rows, m.cashKRW, m.cashUSD, FX);
    expect(next.rows.filter((x) => x.account === 'RIA').map((x) => [x.code, x.currency, x.quantity, x.price, x.avgPrice, x.costKRW])).toEqual([
      ['000660', 'KRW', 8, 1_000_000, 1_021_250, 8_170_000],
      ['091170', 'KRW', 140, 14285.71, 14_285, 1_999_900],
      ['278540', 'KRW', 17, 23529.41, 25_755, 437_835],
      ['GLD', 'USD', 0.176, 332.95, 339.91, undefined],
    ]);
    expect(next.rows.filter((x) => x.account !== 'RIA')).toEqual(h.rows.filter((x) => x.account !== 'RIA'));
    expect(next.cash.filter((c) => c.account === 'RIA')).toEqual([
      { account: 'RIA', currency: 'KRW', amount: 6192 },
      { account: 'RIA', currency: 'USD', amount: 12.5 },
    ]);
  });

  it('종목 목록만 찍은 화면: 계좌 이름 · 평가금 합계를 읽고, 현금은 예전 값 유지', () => {
    const r = parseAccountScreen(RIA_SHORT, ACCOUNTS);
    expect(r).toMatchObject({ account: 'RIA', total: 10_482_040, cashKRW: null, cashUSD: null });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ ocrName: '하이닉스', quantity: 8, value: 8_000_000, avgPrice: 1_021_250 });
    const h = holdings();
    h.cash.push({ account: 'RIA', currency: 'KRW', amount: 777 });
    const next = applyPhoto(h, 'RIA', matchHoldings(r, h, FX).rows, r.cashKRW, r.cashUSD, FX);
    expect(next.cash.filter((c) => c.account === 'RIA')).toEqual([{ account: 'RIA', currency: 'KRW', amount: 777 }]);
  });
});

describe('주식계좌 화면 (현재가 표시 · 미국 종목도 원화)', () => {
  it('원화 · 달러 현금, 현재가 화면으로 판정, 깨진 수량 · 금액은 비움', () => {
    const r = parseAccountScreen(STOCK_ACCOUNT, ACCOUNTS);
    expect(r).toMatchObject({ account: null, total: null, cashKRW: 1657, cashUSD: 1607.75, valueMode: 'price' });
    expect(r.rows.map((x) => [x.ocrName, x.unit, x.quantity, x.price, x.avgPrice, x.pnl])).toEqual([
      ['알파벳 A', 'KRW', 59.227, null, 271_084, null], // '69.227주' → '59.2272', 현재가 못 읽음
      ['GLD', 'KRW', null, 424_615, 452_304, null], // '8주' → 'Si', 424.6152 → 424,615
      ['5하이닉스 5', 'KRW', 25, 1_201_000, 1_114_000, null], // '2주' → '25'
      ['SKo}lOo|=! A (ADR', 'KRW', 1, 169_222, 234_717, null],
      ['앤트로픽', 'KRW', 0.047, null, 125_638, null],
    ]);
  });

  it('보유 종목과 맞추고 빈 수량 · 현재가는 예전 값으로 채움', () => {
    const r = matchHoldings({ ...parseAccountScreen(STOCK_ACCOUNT, ACCOUNTS), account: '종합' }, holdings(), FX);
    expect(r.rows.map((x) => [x.code, x.matched, x.quantity, x.price, x.qtyGuessed ?? false, x.priceGuessed ?? false])).toEqual([
      ['GOOGL', 'name', 59.227, 378_000, false, true],
      ['GLD', 'name', 8, 424_615, true, false],
      ['000660', 'name', 2, 1_201_000, false, false],
      ['HXSCL', 'quantity', 1, 169_222, false, false],
      ['ANTH', 'name', 0.047, 133_000, false, true],
    ]);
    expect(r.rows[2].value).toBe(2_402_000);
  });

  it('적용: 원화로 읽은 미국 종목은 환율로 달러 단가를 내고 원화 매입금액은 읽은 값 그대로', () => {
    const h = holdings();
    const m = matchHoldings({ ...parseAccountScreen(STOCK_ACCOUNT, ACCOUNTS), account: '종합' }, h, FX);
    const next = applyPhoto(h, '종합', m.rows, m.cashKRW, m.cashUSD, FX);
    const rows = next.rows.filter((x) => x.account === '종합');
    expect(rows.map((x) => [x.code, x.currency, x.quantity, x.price, x.avgPrice, x.costKRW])).toEqual([
      ['GOOGL', 'USD', 59.227, 270, 193.63, Math.round(271_084 * 59.227)],
      ['GLD', 'USD', 8, 303.3, 323.07, 452_304 * 8],
      ['000660', 'KRW', 2, 1_201_000, 1_114_000, 2_228_000],
      ['HXSCL', 'USD', 1, 120.87, 167.66, 234_717],
      ['ANTH', 'USD', 0.047, 95, 89.74, Math.round(125_638 * 0.047)],
    ]);
    expect(next.cash.filter((c) => c.account === '종합')).toEqual([
      { account: '종합', currency: 'KRW', amount: 1657 },
      { account: '종합', currency: 'USD', amount: 1607.75 },
    ]);
  });
});

describe('이름 정리', () => {
  it('아이콘 찌꺼기는 떼고 실제 이름 앞부분은 남긴다', () => {
    expect(cleanName('LS  하이닉스 ')).toBe('하이닉스');
    expect(cleanName('EO! KODEX 은행')).toBe('KODEX 은행');
    expect(cleanName('asm KODEX ZAITR ')).toBe('KODEX ZAITR');
    expect(cleanName('wo.  GLD')).toBe('GLD');
    expect(cleanName('~  하이닉스')).toBe('하이닉스');
    expect(cleanName('ACE 미국S&P500')).toBe('ACE 미국S&P500');
    expect(cleanName('알파벳 A')).toBe('알파벳 A');
    expect(cleanName('-1.70%(')).toBe('');
    expect(cleanName('=     로   ')).toBe('');
  });
});

describe('다른 계좌 종목과의 오인 방지', () => {
  it("이 계좌에 없는 종목이 다른 계좌의 'TIGER 미국…' 종목과 맞춰지지 않는다", () => {
    const h = holdings();
    h.rows.push({ account: 'ISA', code: '360750', name: 'TIGER 미국S&P500', currency: 'KRW', quantity: 7, avgPrice: 9000, price: 9000 });
    const parsed = {
      account: 'RIA',
      total: null,
      cashKRW: null,
      cashUSD: null,
      valueMode: 'total' as const,
      rows: [{ name: 'TIGER 미국나스닥100레버리지', ocrName: 'TIGER 미국나스닥100레버리지', code: '', currency: 'KRW' as const, unit: 'KRW' as const, quantity: 20, value: 250_000, price: 12_500, avgPrice: null, pnl: null, matched: null }],
    };
    expect(matchHoldings(parsed, h, FX).rows[0].matched).toBeNull();
  });
});

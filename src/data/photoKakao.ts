import type { Currency } from '../types';
import { holdingKey, rowValueKRW, type HoldingRow, type HoldingsState } from './holdings';

// ─────────────────────────────────────────────────────────────
// 카카오페이증권 계좌 화면 캡처(OCR 글자) → 종목 · 수량 · 현재가(또는 평가금) · 평균단가 · 현금
//
//  화면 두 가지 (위쪽 요약은 스크롤에 따라 없을 수 있다):
//   RIA 등 계좌 화면:  [계좌 이름] … [계좌 총액]원 / 임시 보유 달러 $x / 주문 가능 원화 x원
//                     보유주식 평가금액 / [평가금]원 / ±x%(손익원)
//                     전체 N …
//                     종목마다:  [아이콘] 이름   평가금원      (달러 종목은 $금액)
//                               수량주   ±x%(손익원)
//                               내 평균 평균단가원
//   주식계좌 화면:     주식계좌 / 원화 달러 / x원 $x
//                     보유주식 / 전체 N 한국 N 미국 N / 평가금액 순  $ 원  평가금|현재가
//                     종목마다:  이름            ▲x%
//                               수량주          [평가금 또는 현재가]원
//                               내 평균 평균단가원
//  오른쪽 금액이 평가금인지 현재가인지는 평균단가와 비교해 화면 단위로 정한다.
//  달러 종목이 원화로 표시된 경우(단위 토글 '원')는 적용 때 환율로 종목 통화로 바꾼다.
//
//  OCR 은 '원'→'%'·숫자, '주'→'%'·'5', 쉼표 누락(1326,588), 아이콘을 글자로 읽는 오류를 자주 내므로
//  숫자와 줄 모양으로 읽고, 종목 이름은 지금 보유 종목과 비슷한 이름 → 같은 수량 → 비슷한 단가 순으로 맞춘다.
//  평균단가를 읽으면 그 값을 매입단가로 쓰고, 못 읽으면 손익(부호는 수익률 쪽) → 예전 매입단가 순으로 쓴다.
// ─────────────────────────────────────────────────────────────

export interface PhotoRow {
  name: string;
  /** 지금 보유 종목과 맞춘 경우 그 종목의 코드 · 통화 */
  code: string;
  currency: Currency;
  /** 화면 금액의 단위 (카카오는 미국 종목도 '원' 토글이면 원화로 보여 준다) */
  unit: Currency;
  quantity: number | null;
  /** 평가금 (unit 단위) = 수량 × 현재가. 평가금 화면이면 읽은 값, 현재가 화면이면 계산값 */
  value: number | null;
  /** 현재가 (unit 단위). 현재가 화면이면 읽은 값, 평가금 화면이면 계산값. 못 읽으면 null */
  price: number | null;
  /** 평균 매입 단가 (unit 단위), 못 읽으면 null */
  avgPrice: number | null;
  /** 평가손익 (unit 단위), 못 읽으면 null — 평균단가가 없을 때만 쓴다 */
  pnl: number | null;
  /** OCR 원문 이름 (확인용) */
  ocrName: string;
  /** name/quantity/value: 지금 보유 종목과 맞춤 · list: NH 종목 목록에서 찾음 */
  matched: 'name' | 'quantity' | 'value' | 'list' | null;
  /** 수량을 못 읽어 예전 보유 수량을 넣음 */
  qtyGuessed?: boolean;
  /** 현재가를 못 읽어 예전 현재가(없으면 평균단가)를 넣음 — "② 최신 정보 가져오기"로 맞추면 된다 */
  priceGuessed?: boolean;
  /** 수량 숫자 뒤에 '주'가 없었음 (OCR 이 '주'를 숫자로 읽었을 수 있음: 2주 → 25) */
  qtyNoUnit?: boolean;
  /** 종목 목록에서 앞부분이 같은 종목이 여러 개일 때 고를 후보 */
  candidates?: { code: string; name: string; market?: 'KR' | 'US' }[];
}

export interface PhotoResult {
  account: string | null;
  /** 화면 총액 (원). 위쪽까지 찍었으면 계좌 총액(현금 포함), 아니면 보유주식 평가금액. 주식계좌 화면에는 없다 */
  total: number | null;
  rows: PhotoRow[];
  /** 주문 가능 원화. 화면에 없으면 null (적용 때 예전 값 유지) */
  cashKRW: number | null;
  /** 보유 달러. 화면에 없으면 null */
  cashUSD: number | null;
  /** 오른쪽 금액: 평가금(total) 또는 현재가(price) */
  valueMode: 'total' | 'price';
}

// ─── 숫자 읽기 ───

/**
 * 원화 금액: 쉼표(또는 점)로 묶인 숫자. OCR 오류를 감안해
 *  - 앞 묶음은 6자리까지 (쉼표 누락: 1326,588 → 1,326,588)
 *  - 마지막 묶음이 4자리면 끝 숫자는 '원'을 잘못 읽은 것 (14,2852 → 14,285)
 *  - '원' 바로 앞의 1~3자리 숫자 (0원, 500원)
 */
const WON = /\d{1,6}(?:[,.]\d{3,4})+|\d{1,3}(?=\s*원)/g;
/** 달러 금액: $58.60 · $1,234.56 */
const USD = /\$\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)/g;

function wonNum(s: string): number {
  const g = s.split(/[,.]/);
  if (g.length > 1 && g[g.length - 1].length === 4) g[g.length - 1] = g[g.length - 1].slice(0, 3);
  return Number(g.join(''));
}
const usdNum = (s: string) => Number(s.replace(/,/g, ''));

interface Amount {
  value: number;
  unit: Currency;
  index: number;
}
/** 줄에서 첫 금액: 달러가 있으면 달러, 아니면 원 */
function firstAmount(line: string): Amount | null {
  const usd = new RegExp(USD.source).exec(line);
  if (usd) return { value: usdNum(usd[1]), unit: 'USD', index: usd.index };
  const won = new RegExp(WON.source).exec(line);
  return won ? { value: wonNum(won[0]), unit: 'KRW', index: won.index } : null;
}

/** '±x%(손익)' — 부호는 수익률 쪽에만 붙는다. 부호를 못 읽었으면 0% 일 때만 0, 아니면 null */
const PCT = /([+\-−])?\s*(\d+(?:[.,]\d+)?)\s*%\s*\(\s*(\$\s*\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d{1,6}(?:[,.]\d{3,4})+|\d{1,3}(?=\s*원))/;
function readPnl(s: string): number | null {
  const m = PCT.exec(s);
  if (!m) return null;
  const amount = m[3].startsWith('$') ? usdNum(m[3].slice(1).trim()) : wonNum(m[3]);
  if (m[1]) return /^[\-−]/.test(m[1]) ? -amount : amount;
  return Number(m[2].replace(',', '.')) === 0 ? 0 : null;
}

/**
 * 수량 줄: 앞에 글자 없이 숫자로 시작 (32주, 463%, 0.176주, — 463%, 69.2272).
 * 소수 둘째 자리까지만 있고 % 가 붙으면 수익률(0.54%), 쉼표 숫자에 단위가 없으면 금액(1,301,000)
 */
const QTY = /^[^\dA-Za-z가-힣+\-−]{0,4}(\d{1,3}(?:,\d{3})+|\d+(?:\.\d{1,3})?)(\d*)\s*([주%&])?/;
function readQty(line: string): { quantity: number; end: number; unit: boolean } | null {
  const m = QTY.exec(line);
  if (!m) return null;
  const num = m[1];
  const unit = m[3];
  const rest = line.slice(m.index + m[0].length);
  if (/^\d+\.\d{2}$/.test(num) && unit === '%' && !m[2]) return null; // 0.54% 수익률
  if (num.includes(',') && !unit) return null; // 금액
  if (/^\s*\(/.test(rest)) return null; // 16.67% (…)
  return { quantity: Number(num.replace(/,/g, '')), end: m.index + m[0].length, unit: unit === '주' };
}

// ─── 글자 읽기 ───

export const norm = (s: string) => s.replace(/[\s()·.,|_\-]/g, '').toUpperCase();
export function similarity(a: string, b: string): number {
  const A = norm(a);
  const B = norm(b);
  if (!A || !B) return 0;
  if (A === B) return 1;
  const grams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1);
    return m;
  };
  const ga = grams(A);
  const gb = grams(B);
  let inter = 0;
  for (const [g, n] of ga) inter += Math.min(n, gb.get(g) ?? 0);
  return (2 * inter) / (A.length - 1 + B.length - 1 || 1);
}

/** 앱이 긴 이름을 '…'로 줄인 경우: 줄이기 전 앞부분이 보유 종목 이름의 앞부분과 같으면 맞춘다 */
function prefixScore(ocr: string, name: string): number {
  if (!/(\.{1,3}|…)\s*$/.test(ocr.trim())) return 0;
  const head = norm(ocr.replace(/(\.{1,3}|…)\s*$/, ''));
  return head.length >= 6 && norm(name).startsWith(head) ? 0.95 : 0;
}

/**
 * 종목 아이콘을 글자로 읽은 찌꺼기 제거: 'LS 하이닉스', 'EO! KODEX 은행', 'asm KODEX', 'wo. GLD', '~ 하이닉스'
 * (대문자 3자 이상 'ACE', 'SOL' 같은 실제 이름 앞부분은 남긴다). 글자가 2자 이상 없으면 이름이 아니다
 */
export function cleanName(s: string): string {
  const t = s
    .replace(/[«»▲▼원%&¥!$~]+\s*$/, '')
    .replace(/^[^A-Za-z가-힣\d]+/, '')
    .replace(/^(?:[A-Z]{1,2}|[a-z]{1,3}|[A-Za-z]{1,3}[.!~:]|[가-힣ㄱ-ㅎㅏ-ㅣ])\s+(?=\S{2,})/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return /[A-Za-z가-힣]{2,}/.test(t) ? t : '';
}

function detectAccount(lines: string[], accounts: string[]): string | null {
  const head = lines.join(' ');
  const byName = [...accounts].sort((a, b) => b.length - a.length).find((a) => head.includes(a));
  if (byName) return byName;
  const alias: [RegExp, string][] = [
    [/\bR[1Il]A\b/i, 'RIA'],
    [/IRP/i, 'IRP'],
    [/ISA/i, 'ISA'],
  ];
  for (const [re, name] of alias) if (re.test(head) && accounts.includes(name)) return name;
  return null;
}

/** 종목 목록이 시작되는 줄 (위쪽 요약 · 광고 줄과 구분) */
const SECTION_START = /^전체\s*\d|^보유주식|평가금액\s*(순|보기|[=.~])/;
const SECTION_END = /주문내역|매매일지|받은\s*배당|인기래요/;
const AVG_LINE = /^내\s|평균|T\+/;

type Block = { name: string; unit: Currency; amount: number | null; quantity: number | null; qtyUnit: boolean; avgPrice: number | null; pnl: number | null };

export function parseAccountScreen(text: string, accounts: string[]): PhotoResult {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  let start = lines.findIndex((l) => SECTION_START.test(l));
  const headLines = start > 0 ? lines.slice(0, start) : lines.slice(0, 3);
  if (start < 0) start = 0; // 머리글 없이 종목만 찍은 화면
  const res: PhotoResult = { account: detectAccount(headLines, accounts), total: null, rows: [], cashKRW: null, cashUSD: null, valueMode: 'total' };

  // 위쪽: 계좌 총액(첫 큰 금액) · 현금 (임시 보유 달러 $x / 주문 가능 원화 x원 / '원화 달러' 다음 줄의 x원 $x)
  let prev = '';
  for (const l of lines.slice(0, start)) {
    const usd = new RegExp(USD.source).exec(l);
    const won = l.replace(USD, ' ').match(WON);
    if (usd && won) {
      res.cashKRW = wonNum(won[won.length - 1]);
      res.cashUSD = usdNum(usd[1]);
    } else if (usd && /달러/.test(l + prev)) res.cashUSD = usdNum(usd[1]);
    else if (won && /가능|원화/.test(l + prev)) res.cashKRW = wonNum(won[won.length - 1]);
    else if (res.total === null && won && !usd) {
      const v = wonNum(won[0]);
      if (v >= 1000) res.total = v;
    }
    prev = l;
  }

  const blocks: Block[] = [];
  let cur: Block | null = null;
  const flush = () => {
    if (cur) blocks.push(cur);
    cur = null;
  };

  for (const raw of lines.slice(start)) {
    if (SECTION_END.test(raw)) break;
    if (SECTION_START.test(raw)) continue;
    const c = cur as Block | null;

    // 내 평균 1,326,588원 / 내 평균 $339.91 — 종목 묶음의 마지막 줄
    if (c && AVG_LINE.test(raw)) {
      const a = firstAmount(raw);
      if (a && c.avgPrice === null) c.avgPrice = a.value;
      flush();
      continue;
    }
    // 32주  -2.07%(882,828원) / 25  1,301,000
    const q = c && c.quantity === null ? readQty(raw) : null;
    if (c && q) {
      c.quantity = q.quantity;
      c.qtyUnit = q.unit;
      const rest = raw.slice(q.end);
      c.pnl = readPnl(rest);
      const a = firstAmount(rest.replace(PCT, ' '));
      if (a && c.amount === null) [c.amount, c.unit] = [a.value, a.unit];
      continue;
    }
    const a = firstAmount(raw);
    const name = cleanName(a ? raw.slice(0, a.index) : raw);
    if (name && (!c || c.quantity !== null)) {
      // 종목 줄 (이름, 금액이 같이 있을 수도)
      flush();
      cur = { name, unit: a?.unit ?? 'KRW', amount: a?.value ?? null, quantity: null, qtyUnit: false, avgPrice: null, pnl: null };
      continue;
    }
    if (c) {
      // 묶음 안의 나머지 줄: 다른 줄로 밀린 금액 · 수익률 (이름이 또 보이면 겹쳐 읽힌 것 → 무시)
      if (a && c.amount === null) [c.amount, c.unit] = [a.value, a.unit];
      if (c.pnl === null) c.pnl = readPnl(raw);
    } else if (a && res.total === null && !blocks.length && a.unit === 'KRW' && a.value >= 1000) {
      res.total = a.value; // 머리글 바로 아래의 평가금 합계
    }
  }
  flush();

  // 오른쪽 금액이 평가금인지 현재가인지: 평균단가와 비교해 더 가까운 쪽으로 (화면 전체가 같은 설정)
  let totalVotes = 0;
  let priceVotes = 0;
  for (const b of blocks) {
    if (!b.amount || !b.avgPrice) continue;
    const asPrice = Math.abs(Math.log(b.amount / b.avgPrice));
    const asTotal = b.quantity ? Math.abs(Math.log(b.amount / b.quantity / b.avgPrice)) : Infinity;
    if (asTotal < asPrice) totalVotes++;
    else if (asPrice < asTotal) priceVotes++;
  }
  res.valueMode = priceVotes > totalVotes ? 'price' : 'total';

  res.rows = blocks.map((b) => {
    const pnl = res.valueMode === 'total' ? b.pnl : null; // 현재가 화면의 ±x% 는 등락률이라 손익이 아니다
    const row: PhotoRow = { name: b.name, ocrName: b.name, code: '', currency: b.unit, unit: b.unit, quantity: b.quantity, value: null, price: null, avgPrice: b.avgPrice, pnl, matched: null, qtyNoUnit: b.quantity !== null && !b.qtyUnit };
    if (res.valueMode === 'price') row.price = b.amount;
    else row.value = b.amount;
    return derive(row, res.valueMode);
  });
  return res;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** 평가금 ↔ 현재가 중 읽은 쪽에서 다른 쪽을 계산 */
export function derive(row: PhotoRow, mode: PhotoResult['valueMode']): PhotoRow {
  const q = row.quantity;
  if (mode === 'price') return { ...row, value: q && row.price !== null ? r2(row.price * q) : null };
  return { ...row, price: q && row.value !== null ? r2(row.value / q) : null };
}

/** 계좌를 못 읽었으면 총액이 가장 가까운 계좌로 */
export function guessAccountByTotal(total: number | null, totals: Record<string, number>): string | null {
  if (!total) return null;
  let best: string | null = null;
  let diff = Infinity;
  for (const [a, t] of Object.entries(totals)) {
    const d = Math.abs(t - total) / Math.max(total, 1);
    if (d < diff) [best, diff] = [a, d];
  }
  return diff < 0.15 ? best : null;
}

/** 보유 종목의 단가(종목 통화)를 화면 단위로 */
function holdingPriceIn(r: HoldingRow, unit: Currency, usdKrw: number): number | null {
  const p = r.price ?? r.avgPrice;
  if (r.currency === unit) return p;
  if (!usdKrw) return null;
  return r.currency === 'USD' ? p * usdKrw : p / usdKrw;
}

/** 읽은 종목을 지금 보유 종목(그 계좌 우선, 그다음 전체)과 맞춘다 */
export function matchHoldings(res: PhotoResult, h: HoldingsState, usdKrw = 0): PhotoResult {
  const inAccount = h.rows.filter((r) => r.account === res.account);
  const pool = [...inAccount, ...h.rows.filter((r) => r.account !== res.account)];
  const used = new Set<HoldingRow>();
  const take = (row: PhotoRow, r: HoldingRow, how: PhotoRow['matched']): PhotoRow => {
    used.add(r);
    let out: PhotoRow = { ...row, name: r.name, code: r.code, currency: r.currency, matched: how };
    if (out.quantity === null) {
      out.quantity = r.quantity;
      out.qtyGuessed = true;
    } else if (out.qtyNoUnit && out.quantity !== r.quantity && Math.floor(out.quantity / 10) === r.quantity) {
      out.quantity = r.quantity; // '2주' 를 '25' 로 읽은 경우
    }
    out = derive(out, res.valueMode);
    if (out.price === null) {
      const p = holdingPriceIn(r, row.unit, usdKrw);
      if (p !== null) {
        out.price = r2(p);
        out.priceGuessed = true;
        out = derive(out, 'price');
      }
    }
    return out;
  };
  const near = (a: number, b: number, tol: number) => b > 0 && Math.abs(a - b) / b < tol;
  // 1) 이름 (미국 종목은 티커가 그대로 보이므로 코드와도 비교)
  let rows = res.rows.map((row) => {
    let best: HoldingRow | null = null;
    let score = 0;
    for (const r of pool) {
      if (used.has(r) && r.account === res.account) continue;
      const s = Math.max(similarity(row.ocrName, r.name), r.code ? similarity(row.ocrName, r.code) : 0, prefixScore(row.ocrName, r.name));
      if (s > score) [best, score] = [r, s];
    }
    // 'TIGER 미국…'처럼 앞부분만 같은 다른 종목과 맞추지 않도록 충분히 비슷할 때만.
    // 이름이 깨졌으면 아래 수량 · 단가 맞추기와 종목 목록 검색이 이어받는다
    return best && score >= 0.6 ? take(row, best, 'name') : row;
  });
  // 2) 같은 계좌의 같은 수량 ('주'를 숫자로 읽은 173 → 17 도), 3) 같은 평균단가, 4) 비슷한 현재가
  rows = rows.map((row) => {
    if (row.matched) return row;
    const free = inAccount.filter((r) => !used.has(r));
    const qty = row.quantity;
    const q = qty === null ? undefined : (free.find((r) => r.quantity === qty) ?? (row.qtyNoUnit ? free.find((r) => r.quantity === Math.floor(qty / 10)) : undefined));
    if (q) return take(row, q, 'quantity');
    const a = free.find((r) => {
      const p = row.avgPrice ? (r.currency === row.unit ? r.avgPrice : usdKrw ? (r.currency === 'USD' ? r.avgPrice * usdKrw : r.avgPrice / usdKrw) : null) : null;
      return p !== null && near(row.avgPrice!, p, 0.01);
    });
    if (a) return take(row, a, 'value');
    const v = free.find((r) => {
      const p = row.price ? holdingPriceIn(r, row.unit, usdKrw) : null;
      return p !== null && near(row.price!, p, 0.03);
    });
    return v ? take(row, v, 'value') : row;
  });
  return { ...res, rows };
}

/**
 * 확인한 결과로 그 계좌의 종목 · 현금을 바꾼다.
 * 매입단가: 읽은 평균단가 → 손익으로 계산 → 예전 매입단가 → 현재가 순. 현금을 둘 다 못 읽었으면 예전 값 유지.
 * 화면 단위가 종목 통화와 다르면(미국 종목을 원화로 표시) 환율로 바꾸되, 원화 매입금액은 읽은 값 그대로 둔다.
 */
export function applyPhoto(h: HoldingsState, account: string, rows: PhotoRow[], cashKRW: number | null, cashUSD: number | null, usdKrw: number): HoldingsState {
  const old = new Map(h.rows.filter((r) => r.account === account).map((r) => [holdingKey(r), r]));
  const next: HoldingRow[] = rows
    .filter((r) => r.name.trim() && r.quantity && r.quantity > 0 && r.price && r.price > 0)
    .map((r) => {
      const qty = r.quantity!;
      const prev = old.get(holdingKey({ code: r.code, name: r.name }));
      const toInst = (amt: number) => (r.unit === r.currency ? amt : r.unit === 'KRW' ? amt / usdKrw : amt * usdKrw);
      const toKRW = (amt: number) => (r.unit === 'KRW' ? amt : amt * usdKrw);
      let avgPrice: number;
      let costKRW: number | undefined;
      if (r.avgPrice !== null && r.avgPrice > 0) {
        avgPrice = r2(toInst(r.avgPrice));
        costKRW = r.currency === 'USD' && r.unit === 'USD' ? undefined : Math.round(toKRW(r.avgPrice * qty));
      } else if (r.pnl !== null) {
        const cost = r.price! * qty - r.pnl;
        avgPrice = r2(toInst(cost / qty));
        costKRW = Math.round(toKRW(cost));
      } else if (prev) {
        avgPrice = prev.avgPrice;
        costKRW = prev.costKRW != null && prev.costKRW > 0 ? Math.round((prev.costKRW / prev.quantity) * qty) : undefined;
      } else {
        avgPrice = r2(toInst(r.price!));
        costKRW = undefined;
      }
      const row: HoldingRow = { account, code: r.code.trim().toUpperCase(), name: r.name.trim(), currency: r.currency, quantity: qty, price: r2(toInst(r.price!)), avgPrice };
      if (costKRW !== undefined) row.costKRW = costKRW;
      return row;
    });
  const cash = h.cash.filter((c) => c.account !== account);
  if (cashKRW === null && cashUSD === null) cash.push(...h.cash.filter((c) => c.account === account));
  else {
    cash.push({ account, currency: 'KRW', amount: cashKRW ?? 0 });
    if (cashUSD) cash.push({ account, currency: 'USD', amount: cashUSD });
  }
  return { ...h, rows: [...h.rows.filter((r) => r.account !== account), ...next], cash, asOf: new Date().toISOString() };
}

/** 한 종목의 평가금 (원) */
export function rowValueWon(r: PhotoRow, usdKrw: number): number {
  const v = r.value ?? (r.quantity ?? 0) * (r.price ?? 0);
  return v * (r.unit === 'USD' ? usdKrw : 1);
}

/** 확인 화면용: 읽은 합계(원)와 화면 총액 비교 */
export function photoTotal(rows: PhotoRow[], cashKRW: number | null, cashUSD: number | null, usdKrw: number): number {
  return rows.reduce((s, r) => s + rowValueWon(r, usdKrw), 0) + (cashKRW ?? 0) + (cashUSD ?? 0) * usdKrw;
}

export { rowValueKRW };

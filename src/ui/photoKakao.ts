import type { PhotoResult, PhotoRow } from '../data/photoKakao';
import { derive, photoTotal } from '../data/photoKakao';
import { escapeHtml } from '../format';

// ─────────────────────────────────────────────────────────────
// 카카오페이증권 계좌 화면 캡처 → 글자 인식(OCR) → 확인 화면.
// 사진은 이 브라우저 안에서만 읽는다 (서버로 보내지 않음).
// 글자 인식 엔진 · 한글 데이터는 처음 한 번 CDN 에서 내려받아 브라우저에 저장된다.
// ─────────────────────────────────────────────────────────────

type Worker = { recognize(img: File): Promise<{ data: { text: string } }> };
let workerPromise: Promise<Worker> | null = null;

export async function recognizeImages(files: File[], onProgress: (msg: string) => void): Promise<string[]> {
  if (!workerPromise) {
    onProgress('글자 인식 준비 중… (처음 한 번은 한글 인식 데이터를 내려받아 조금 걸립니다)');
    workerPromise = import('tesseract.js').then((m) => m.createWorker(['kor', 'eng']) as unknown as Promise<Worker>);
    workerPromise.catch(() => (workerPromise = null));
  }
  const worker = await workerPromise;
  const out: string[] = [];
  for (const [i, f] of files.entries()) {
    onProgress(`사진 읽는 중… ${i + 1} / ${files.length}`);
    out.push((await worker.recognize(f)).data.text);
  }
  return out;
}

/** 입력 칸 값: 원화는 정수, 달러 · 수량은 소수 그대로 */
const num = (n: number | null, unit: 'KRW' | 'USD' | 'qty') => (n === null ? '' : unit === 'KRW' ? String(Math.round(n)) : String(n));
const fmt = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`;

export interface ReviewedAccount {
  account: string;
  rows: PhotoRow[];
  cashKRW: number | null;
  cashUSD: number | null;
}

/** 읽은 결과를 표로 보여주고, 고친 값으로 onApply. 계좌를 고르지 않은 화면은 건너뛴다 */
export function openPhotoReview(results: PhotoResult[], accounts: string[], usdKrw: number, onApply: (list: ReviewedAccount[]) => void): void {
  let dlg = document.getElementById('photo-dialog') as HTMLDialogElement | null;
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'photo-dialog';
    dlg.className = 'dialog wide';
    document.body.appendChild(dlg);
  }
  const matchLabel: Record<string, string> = { name: '이름', quantity: '수량', value: '단가', list: '종목 목록' };
  const pick = (r: PhotoRow) =>
    r.candidates && r.candidates.length > 1
      ? `<select name="pick" class="pick" aria-label="같은 앞부분의 종목 중 고르기">${r.candidates
          .map((c) => `<option value="${escapeHtml(c.code)}" data-name="${escapeHtml(c.name)}" ${c.code === r.code ? 'selected' : ''}>${escapeHtml(c.name)} (${escapeHtml(c.code)}${c.market === 'US' ? ' · 미국' : ''})</option>`)
          .join('')}</select><small class="ocr">앞부분이 같은 종목 ${r.candidates.length}개 — 맞는 종목을 고르세요</small>`
      : '';
  const notes = (r: PhotoRow) => {
    const n: string[] = [];
    if (r.ocrName && r.ocrName !== r.name) n.push(`읽은 글자: ${escapeHtml(r.ocrName)}`);
    if (r.qtyGuessed) n.push('수량을 못 읽어 예전 수량을 넣음');
    if (r.priceGuessed) n.push('현재가를 못 읽어 예전 값을 넣음');
    return n.length ? `<small class="ocr">${n.join(' · ')}</small>` : '';
  };
  const unitSel = (r: PhotoRow) =>
    `<select name="unit" class="pick" aria-label="금액 단위"><option value="KRW" ${r.unit === 'KRW' ? 'selected' : ''}>원</option><option value="USD" ${r.unit === 'USD' ? 'selected' : ''}>$</option></select>`;
  const rowHtml = (r: PhotoRow, si: number, ri: number, mode: PhotoResult['valueMode']) => `<tr data-s="${si}" data-r="${ri}">
      <td><input name="name" value="${escapeHtml(r.name)}" aria-label="종목 이름" />${pick(r)}${notes(r)}</td>
      <td><input name="code" value="${escapeHtml(r.code)}" aria-label="종목코드" class="code-in" /></td>
      <td><input name="quantity" inputmode="decimal" value="${num(r.quantity, 'qty')}" aria-label="수량" class="num" /></td>
      <td><input name="amount" inputmode="decimal" value="${num(mode === 'price' ? r.price : r.value, r.unit)}" aria-label="${mode === 'price' ? '현재가' : '평가금'}" class="num" /></td>
      <td><input name="avgPrice" inputmode="decimal" value="${num(r.avgPrice, r.unit)}" aria-label="평균단가" class="num" placeholder="모름" /></td>
      <td>${unitSel(r)}</td>
      <td>${
        r.matched === 'list'
          ? `<span class="chip warn" title="보유하지 않은 종목 — NH 종목 목록에서 찾음">새 종목</span>`
          : r.matched
            ? `<span class="chip" title="지금 보유 종목과 ${matchLabel[r.matched]}(으)로 맞춤">${matchLabel[r.matched]}</span>`
            : '<span class="chip warn" title="종목 목록에서도 찾지 못함 — 이름 · 코드를 확인하세요">확인 필요</span>'
      }</td>
      <td><button type="button" class="mini danger" data-del aria-label="이 줄 빼기">✕</button></td>
    </tr>`;
  const section = (res: PhotoResult, si: number) => {
    const sum = photoTotal(res.rows, res.cashKRW, res.cashUSD, usdKrw);
    const ok = res.total !== null && Math.abs(sum - res.total) <= Math.max(1000, res.total * 0.002);
    return `<section class="photo-sec" data-s="${si}" data-mode="${res.valueMode}">
      <div class="photo-head">
        <label class="field inline"><span>계좌</span><select name="account">
          <option value="">— 고르세요 (건너뜀) —</option>
          ${accounts.map((a) => `<option value="${escapeHtml(a)}" ${a === res.account ? 'selected' : ''}>${escapeHtml(a)}</option>`).join('')}
        </select></label>
        <span class="hint">화면 총액 ${res.total !== null ? fmt(res.total) : '없음'} · 읽은 합계 <b class="sum">${fmt(sum)}</b>
          ${res.total !== null ? `<span class="chip ${ok ? 'ok' : 'warn'} check">${ok ? '일치' : '확인 필요'}</span>` : ''}</span>
      </div>
      <div class="table-wrap"><table class="data photo-table">
        <thead><tr><th class="left">종목</th><th class="left">코드</th><th>수량</th><th>${res.valueMode === 'price' ? '현재가' : '평가금'}</th><th>평균단가</th><th>단위</th><th></th><th></th></tr></thead>
        <tbody>${res.rows.map((r, ri) => rowHtml(r, si, ri, res.valueMode)).join('')}</tbody>
      </table></div>
      <div class="photo-foot">
        <button type="button" class="btn" data-add="${si}">+ 줄 추가</button>
        <label class="field inline"><span>현금(원)</span><input name="cashKRW" inputmode="numeric" class="num" value="${num(res.cashKRW, 'KRW')}" placeholder="그대로" /></label>
        <label class="field inline"><span>달러($)</span><input name="cashUSD" inputmode="decimal" class="num" value="${num(res.cashUSD, 'USD')}" placeholder="그대로" /></label>
      </div>
    </section>`;
  };

  dlg.innerHTML = `<form method="dialog" class="dialog-form" novalidate>
      <h3>사진으로 계좌 업데이트 — 확인</h3>
      <p class="hint">사진에서 읽은 값입니다. 틀린 칸은 고쳐 주세요. 적용하면 고른 계좌의 종목을 이 값으로 <b>통째로 바꿉니다</b>.
        금액 칸은 화면 설정에 따라 평가금 또는 현재가이고, 미국 종목을 원화로 찍었으면 단위를 '원'으로 두면 환율로 바꿉니다.
        평균단가가 빈 종목은 예전 매입단가를, 현금 칸이 비어 있으면 예전 현금을 유지합니다.</p>
      ${results.map(section).join('')}
      <p class="form-error" role="alert"></p>
      <div class="dialog-actions">
        <button type="button" class="btn" value="cancel">취소</button>
        <button type="submit" class="btn primary">적용</button>
      </div>
    </form>`;
  const form = dlg.querySelector('form')!;
  const err = dlg.querySelector<HTMLElement>('.form-error')!;
  const parse = (v: string) => {
    const t = v.replace(/[,\s원$]/g, '');
    if (!t) return null;
    const n = Number(t);
    if (!Number.isFinite(n)) throw new Error(`숫자가 아닙니다: ${v}`);
    return n;
  };
  const read = (si: number): ReviewedAccount => {
    const sec = form.querySelector<HTMLElement>(`section[data-s="${si}"]`)!;
    const mode = results[si].valueMode;
    const rows: PhotoRow[] = [...sec.querySelectorAll<HTMLTableRowElement>('tbody tr')].map((tr) => {
      const v = (n: string) => tr.querySelector<HTMLInputElement>(`input[name="${n}"]`)!.value;
      const orig = results[si].rows[Number(tr.dataset.r)];
      const code = v('code').trim().toUpperCase();
      const unit = tr.querySelector<HTMLSelectElement>('select[name="unit"]')!.value as PhotoRow['unit'];
      const amount = parse(v('amount'));
      const row: PhotoRow = {
        name: v('name').trim(),
        code,
        currency: orig && orig.code === code ? orig.currency : /^[A-Z.]{1,6}$/.test(code) ? 'USD' : 'KRW',
        unit,
        quantity: parse(v('quantity')),
        value: mode === 'price' ? null : amount,
        price: mode === 'price' ? amount : null,
        avgPrice: parse(v('avgPrice')),
        pnl: orig?.pnl ?? null,
        ocrName: orig?.ocrName ?? '',
        matched: orig?.matched ?? null,
      };
      return derive(row, mode);
    });
    const g = (n: string) => parse(sec.querySelector<HTMLInputElement>(`input[name="${n}"]`)!.value);
    return { account: sec.querySelector<HTMLSelectElement>('select[name="account"]')!.value, rows, cashKRW: g('cashKRW'), cashUSD: g('cashUSD') };
  };
  const refresh = (si: number) => {
    try {
      const r = read(si);
      const sec = form.querySelector<HTMLElement>(`section[data-s="${si}"]`)!;
      const sum = photoTotal(r.rows, r.cashKRW, r.cashUSD, usdKrw);
      const total = results[si].total;
      sec.querySelector('.sum')!.textContent = fmt(sum);
      const chip = sec.querySelector('.check');
      if (chip && total !== null) {
        const ok = Math.abs(sum - total) <= Math.max(1000, total * 0.002);
        chip.textContent = ok ? '일치' : '확인 필요';
        chip.className = `chip ${ok ? 'ok' : 'warn'} check`;
      }
    } catch {
      /* 숫자 입력 중 */
    }
  };
  form.onchange = (e) => {
    const sel = e.target as HTMLSelectElement;
    if (sel.name !== 'pick') return;
    const tr = sel.closest('tr')!;
    const opt = sel.selectedOptions[0];
    tr.querySelector<HTMLInputElement>('input[name="name"]')!.value = opt.dataset.name ?? '';
    tr.querySelector<HTMLInputElement>('input[name="code"]')!.value = opt.value;
  };
  form.oninput = (e) => {
    const sec = (e.target as HTMLElement).closest<HTMLElement>('section[data-s]');
    if (sec) refresh(Number(sec.dataset.s));
  };
  form.onclick = (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-del]')) {
      const tr = t.closest('tr')!;
      const si = Number(tr.dataset.s);
      tr.remove();
      refresh(si);
    }
    const add = t.closest<HTMLElement>('[data-add]');
    if (add) {
      const si = Number(add.dataset.add);
      const body = form.querySelector(`section[data-s="${si}"] tbody`)!;
      body.insertAdjacentHTML(
        'beforeend',
        rowHtml({ name: '', code: '', currency: 'KRW', unit: 'KRW', quantity: null, value: null, price: null, avgPrice: null, pnl: null, ocrName: '', matched: null }, si, -1, results[si].valueMode),
      );
    }
  };
  dlg.querySelector<HTMLButtonElement>('button[value="cancel"]')!.onclick = () => dlg!.close();
  form.onsubmit = (e) => {
    e.preventDefault();
    try {
      const list = results.map((_, si) => read(si)).filter((r) => r.account);
      if (!list.length) throw new Error('적용할 계좌를 하나 이상 고르세요');
      const dup = list.map((r) => r.account).find((a, i, all) => all.indexOf(a) !== i);
      if (dup) throw new Error(`'${dup}' 계좌가 두 번 골라졌습니다. 사진마다 다른 계좌를 고르세요`);
      for (const r of list) {
        for (const row of r.rows) {
          if (!row.name) throw new Error(`${r.account}: 종목 이름이 빈 줄이 있습니다 (필요 없으면 ✕로 빼세요)`);
          if (!(row.quantity && row.quantity > 0) || !(row.price && row.price > 0)) throw new Error(`${r.account} · ${row.name}: 수량과 금액을 확인하세요`);
        }
      }
      onApply(list);
      dlg!.close();
    } catch (ex) {
      err.textContent = ex instanceof Error ? ex.message : String(ex);
    }
  };
  dlg.showModal();
}

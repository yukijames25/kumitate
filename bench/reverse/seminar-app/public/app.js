'use strict';

const listEl = document.getElementById('list');
const statusEl = document.getElementById('status');

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function fetchBooks() {
  const res = await fetch('/api/books');
  if (!res.ok) throw new Error('failed to load');
  return await res.json();
}

function render(books) {
  if (!books.length) {
    listEl.innerHTML = '<div class="empty">まだ本がありません。右上から登録してください。</div>';
    statusEl.textContent = '0 冊';
    return;
  }
  statusEl.textContent = `${books.length} 冊`;
  listEl.innerHTML = books.map((b) => {
    const borrowed = b.borrower != null;
    const statusHtml = borrowed
      ? `<div class="status-line status-borrowed">貸出中: ${escapeHtml(b.borrower)}（返却期限 ${escapeHtml(b.dueDate)}）</div>`
      : `<div class="status-line status-available">貸出可</div>`;
    const actionHtml = borrowed
      ? `<button class="secondary" data-action="return" data-id="${escapeHtml(b.id)}">返す</button>`
      : `<input type="text" placeholder="借りる人の名前" data-input-for="${escapeHtml(b.id)}" />
         <button data-action="borrow" data-id="${escapeHtml(b.id)}">借りる</button>`;
    return `
      <div class="book">
        <h2>${escapeHtml(b.title)}</h2>
        <div class="author">${escapeHtml(b.author)}</div>
        ${statusHtml}
        <div class="actions">${actionHtml}</div>
      </div>
    `;
  }).join('');
}

async function reload() {
  try {
    const books = await fetchBooks();
    render(books);
  } catch (e) {
    statusEl.textContent = '読み込みに失敗しました';
  }
}

async function borrow(id) {
  const input = document.querySelector(`[data-input-for="${CSS.escape(id)}"]`);
  const name = input ? input.value.trim() : '';
  if (!name) {
    alert('借りる人の名前を入力してください');
    return;
  }
  const res = await fetch('/api/loans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookId: id, borrower: name })
  });
  if (res.status === 409) {
    alert('この本はすでに貸出中です');
  } else if (!res.ok) {
    alert('借りられませんでした');
  }
  await reload();
}

async function returnBook(id) {
  const res = await fetch('/api/returns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookId: id })
  });
  if (!res.ok) {
    alert('返却できませんでした');
  }
  await reload();
}

listEl.addEventListener('click', (ev) => {
  const btn = ev.target.closest('button[data-action]');
  if (!btn) return;
  const action = btn.getAttribute('data-action');
  const id = btn.getAttribute('data-id');
  btn.disabled = true;
  if (action === 'borrow') borrow(id).finally(() => { btn.disabled = false; });
  else if (action === 'return') returnBook(id).finally(() => { btn.disabled = false; });
});

reload();

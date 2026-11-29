'use strict';

function canBorrow(book) {
  if (!book) return false;
  return book.borrower === null || book.borrower === undefined;
}

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function dueDateFrom(date) {
  const base = date instanceof Date ? new Date(date.getTime()) : new Date(date);
  if (isNaN(base.getTime())) {
    throw new Error('invalid date');
  }
  base.setDate(base.getDate() + 14);
  const y = base.getFullYear();
  const m = pad2(base.getMonth() + 1);
  const d = pad2(base.getDate());
  return `${y}-${m}-${d}`;
}

module.exports = { canBorrow, dueDateFrom };

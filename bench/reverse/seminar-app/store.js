'use strict';

const fs = require('fs');
const path = require('path');

function dataFilePath() {
  return process.env.DATA_FILE || path.join('data', 'books.json');
}

function load() {
  const file = dataFilePath();
  if (!fs.existsSync(file)) {
    return [];
  }
  const raw = fs.readFileSync(file, 'utf8').trim();
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed;
}

function save(books) {
  const file = dataFilePath();
  const dir = path.dirname(file);
  if (dir && dir !== '.' && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(file, JSON.stringify(books, null, 2), 'utf8');
}

module.exports = { load, save };

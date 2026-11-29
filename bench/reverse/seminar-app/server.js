'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const rules = require('./rules');
const store = require('./store');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload)
  });
  res.end(payload);
}

function sendText(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch (e) {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  // prevent traversal
  const safe = path.normalize(urlPath).replace(/^[\\/]+/, '');
  const filePath = path.join(PUBLIC_DIR, safe);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    return sendText(res, 403, 'forbidden');
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      return sendText(res, 404, 'not found');
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': stat.size
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

async function handleApi(req, res, url) {
  if (url.pathname === '/api/books' && req.method === 'GET') {
    const books = store.load();
    return sendJson(res, 200, books);
  }

  if (url.pathname === '/api/books' && req.method === 'POST') {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const author = typeof body.author === 'string' ? body.author.trim() : '';
    if (!title || !author) {
      return sendJson(res, 400, { error: 'title and author are required' });
    }
    const books = store.load();
    const book = {
      id: crypto.randomUUID(),
      title,
      author,
      borrower: null,
      dueDate: null
    };
    books.push(book);
    store.save(books);
    return sendJson(res, 201, book);
  }

  if (url.pathname === '/api/loans' && req.method === 'POST') {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
    const bookId = body.bookId;
    const borrower = typeof body.borrower === 'string' ? body.borrower.trim() : '';
    if (!bookId || !borrower) {
      return sendJson(res, 400, { error: 'bookId and borrower are required' });
    }
    const books = store.load();
    const idx = books.findIndex((b) => b.id === bookId);
    if (idx < 0) {
      return sendJson(res, 404, { error: 'book not found' });
    }
    const book = books[idx];
    if (!rules.canBorrow(book)) {
      return sendJson(res, 409, { error: 'already borrowed' });
    }
    book.borrower = borrower;
    book.dueDate = rules.dueDateFrom(new Date());
    books[idx] = book;
    store.save(books);
    return sendJson(res, 200, book);
  }

  if (url.pathname === '/api/returns' && req.method === 'POST') {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
    const bookId = body.bookId;
    if (!bookId) {
      return sendJson(res, 400, { error: 'bookId is required' });
    }
    const books = store.load();
    const idx = books.findIndex((b) => b.id === bookId);
    if (idx < 0) {
      return sendJson(res, 404, { error: 'book not found' });
    }
    const book = books[idx];
    book.borrower = null;
    book.dueDate = null;
    books[idx] = book;
    store.save(books);
    return sendJson(res, 200, book);
  }

  return sendJson(res, 404, { error: 'not found' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else if (req.method === 'GET') {
      serveStatic(req, res);
    } else {
      sendText(res, 405, 'method not allowed');
    }
  } catch (e) {
    sendJson(res, 500, { error: 'internal server error' });
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`seminar-app listening on port ${PORT}`);
  });
}

module.exports = server;

'use strict';

const http = require('node:http');
const fsp = require('node:fs/promises');
const path = require('node:path');

const { LANGUAGES, judgeSubmission, availableLanguages, getLanguageAvailability } = require('./judge');
const { problems, getProblem } = require('./problems');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY_BYTES = 256 * 1024;
const MAX_CODE_CHARS = 100 * 1024;
const DEFAULT_PORT = 3000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;

    const fail = (statusCode, message) => {
      if (done) return;
      done = true;
      const err = new Error(message);
      err.statusCode = statusCode;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        // Stop buffering but keep the socket alive so the 413 response reaches the client.
        chunks.length = 0;
        fail(413, 'Request body is too large.');
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      let parsed;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        parsed = text ? JSON.parse(text) : null;
      } catch {
        fail(400, 'Request body is not valid JSON.');
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        fail(400, 'Request body must be a JSON object.');
        return;
      }
      done = true;
      resolve(parsed);
    });
    req.on('error', (err) => fail(400, err.message));
  });
}

async function serveStatic(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  const relative = decoded === '/' ? '/index.html' : decoded;
  const filePath = path.resolve(PUBLIC_DIR, `.${relative}`);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let data;
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) throw new Error('not a file');
    data = await fsp.readFile(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const type = MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': data.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:",
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

function buildConfig(problem) {
  return {
    problem: {
      id: problem.id,
      title: problem.title,
      difficulty: problem.difficulty,
    },
    languages: availableLanguages().map(({ id, label }) => ({ id, label })),
    testCount: problem.tests.length,
    sampleCount: problem.tests.filter((t) => t.sample).length,
  };
}

async function handleJudge(req, res, options) {
  const body = await readJsonBody(req);
  const problem = getProblem(body.problemId) || problems[0];
  const mode = body.mode === 'run' ? 'run' : 'submit';

  const availabilityError = getLanguageAvailability(body.language);
  if (availabilityError) {
    sendJson(res, 400, {
      error: LANGUAGES[body.language]
        ? `${LANGUAGES[body.language].label} is not available on this server: ${availabilityError}`
        : availabilityError,
    });
    return;
  }
  if (typeof body.code !== 'string' || body.code.trim().length === 0) {
    sendJson(res, 400, { error: 'Code must be a non-empty string.' });
    return;
  }
  if (body.code.length > MAX_CODE_CHARS) {
    sendJson(res, 400, { error: `Code is too long (limit: ${MAX_CODE_CHARS} characters).` });
    return;
  }

  const indexed = problem.tests.map((test, index) => ({ ...test, index }));
  const tests = mode === 'run' ? indexed.filter((t) => t.sample) : indexed;

  const result = await judgeSubmission({
    language: body.language,
    code: body.code,
    tests,
    limits: options.judgeLimits,
    stopOnFirstFailure: mode === 'submit',
  });

  sendJson(res, 200, {
    mode,
    problemId: problem.id,
    ...result,
  });
}

function createAppServer(options = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const { pathname } = url;

      if (req.method === 'GET' && pathname === '/api/config') {
        sendJson(res, 200, buildConfig(problems[0]));
        return;
      }
      if (req.method === 'POST' && pathname === '/api/judge') {
        await handleJudge(req, res, options);
        return;
      }
      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'Unknown API endpoint.' });
        return;
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        await serveStatic(req, res, pathname);
        return;
      }
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD, POST' });
      res.end('Method not allowed');
    } catch (err) {
      const statusCode = Number.isInteger(err && err.statusCode) ? err.statusCode : 500;
      if (statusCode >= 500) console.error('[codetrack] request failed:', err);
      if (!res.headersSent) {
        sendJson(res, statusCode, {
          error: statusCode >= 500 ? 'Internal judge error.' : err.message,
        });
      } else {
        res.end();
      }
    }
  });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const host = process.env.HOST || '127.0.0.1';
  const server = createAppServer();
  server.listen(port, host, () => {
    console.log(`CodeTrack is running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
    console.log(`Loaded problem "${problems[0].title}" with ${problems[0].tests.length} tests.`);
  });
}

module.exports = { createAppServer };

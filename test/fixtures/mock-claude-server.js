'use strict';
// A stand-in for Anthropic's Messages API (POST /v1/messages, streaming), for tests: it answers
// "Claude says: <the last user text>" and keeps each request so tests can check what was sent
// (GET /requests). Also a stand-in OpenAI-compatible API (POST /openai/chat/completions).
// Start: node mock-claude-server.js <port>   or require it and call start(port).
const http = require('http');

function start(port = 0) {
  const requests = [];
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/requests') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(requests)); return; }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let j = {};
      try { j = JSON.parse(body || '{}'); } catch { /* bad */ }
      requests.push({ url: req.url, headers: req.headers, body: j });
      const key = req.headers['x-api-key'] || String(req.headers.authorization || '').replace(/^Bearer /, '');
      if (key !== 'test-key') { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })); return; }
      const last = [...(j.messages || [])].reverse().find((m) => m.role === 'user');
      const lastText = last ? (typeof last.content === 'string' ? last.content : last.content.filter((b) => b.type === 'text').map((b) => b.text).join(' ')) : '';
      const images = last && Array.isArray(last.content) ? last.content.filter((b) => b.type === 'image' || b.type === 'image_url').length : 0;
      if (req.method === 'GET' && req.url.startsWith('/openai/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: ['models/gemini-test-pro', 'models/gemini-test-flash', 'models/text-embedding-test', 'models/gemini-test-flash-image', 'models/imagen-test'].map((id) => ({ id, object: 'model' })) }));
        return;
      }
      if (req.url.startsWith('/v1/messages')) {
        const fmt = j.output_config && j.output_config.format;
        const text = fmt ? '{"queries":["claude query"]}' : `Claude says: ${lastText.slice(-200)}${images ? ` (${images} image)` : ''}`;
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
        ev('message_start', { message: { id: 'msg_test', type: 'message', role: 'assistant', model: j.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 0 } } });
        ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
        for (const w of text.match(/\S+\s*/g) || []) ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: w } });
        ev('content_block_stop', { index: 0 });
        ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 50 } });
        ev('message_stop', {});
        res.end();
        return;
      }
      if (req.url.startsWith('/openai/chat/completions')) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const text = `Other AI says: ${lastText.slice(-200)}`;
        for (const w of text.match(/\S+\s*/g) || []) res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: w } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 300, completion_tokens: 20 } })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(404); res.end();
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, port: server.address().port, requests })));
}

if (require.main === module) start(Number(process.argv[2]) || 0).then((s) => console.log(`mock claude on ${s.port}`));
module.exports = { start };

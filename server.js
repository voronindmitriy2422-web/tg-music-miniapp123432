const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;
const BASE_URL = 'https://sefon.pro';

app.use(cors());
app.use(express.json());

const searchCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;

const httpClient = axios.create({
  timeout: 10000,
  headers: {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
    'Referer': BASE_URL + '/',
  },
});

function parseSearchHtml(html) {
  const $ = cheerio.load(html);
  const tracks = [];

  $('.track, .song, [data-url], [data-mp3]').each((index, el) => {
    const node = $(el);
    const title =
      node.find('.title, .track-title, .song-name, a').first().text().trim() ||
      `Трек ${index + 1}`;
    const artist =
      node.find('.artist, .track-artist, .singer').first().text().trim() ||
      'Неизвестный исполнитель';
    const rawUrl =
      node.attr('data-url') ||
      node.attr('data-mp3') ||
      node.find('[data-url], [data-mp3]').attr('data-url') ||
      node.find('[data-url], [data-mp3]').attr('data-mp3') ||
      node.find('a[href*=".mp3"]').attr('href') ||
      '';

    if (rawUrl) {
      const fullUrl = rawUrl.startsWith('http')
        ? rawUrl
        : new URL(rawUrl, BASE_URL).toString();

      tracks.push({
        id: String(index + 1),
        title,
        artist,
        streamUrl: `/api/stream?url=${encodeURIComponent(fullUrl)}`,
      });
    }
  });

  return tracks;
}

app.get('/api/search', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (!q) {
      return res.status(400).json({ error: 'Параметр q обязателен' });
    }

    const cacheKey = q.toLowerCase();
    const cached = searchCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return res.json({ query: q, tracks: cached.data, cached: true });
    }

    const searchUrl = `${BASE_URL}/search/?q=${encodeURIComponent(q)}`;
    const response = await httpClient.get(searchUrl);
    const tracks = parseSearchHtml(response.data);

    searchCache.set(cacheKey, { ts: Date.now(), data: tracks });
    res.json({ query: q, tracks, cached: false });
  } catch (err) {
    console.error('Search error:', err.message);
    res.status(502).json({ error: 'Не удалось получить результаты поиска' });
  }
});

app.get('/api/stream', async (req, res) => {
  try {
    const targetUrl = req.query.url;
    if (!targetUrl) {
      return res.status(400).send('Missing url');
    }

    const parsed = new URL(targetUrl);
    if (!parsed.hostname.endsWith('sefon.pro') && !parsed.hostname.includes('sefon')) {
      return res.status(403).send('Forbidden host');
    }

    const forwardHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Referer': BASE_URL + '/',
    };
    if (req.headers.range) {
      forwardHeaders.Range = req.headers.range;
    }

    const upstream = await axios.get(targetUrl, {
      headers: forwardHeaders,
      responseType: 'stream',
      timeout: 15000,
    });

    res.status(upstream.status);
    if (upstream.headers['content-type']) {
      res.setHeader('Content-Type', upstream.headers['content-type']);
    }
    if (upstream.headers['content-length']) {
      res.setHeader('Content-Length', upstream.headers['content-length']);
    }
    if (upstream.headers['accept-ranges']) {
      res.setHeader('Accept-Ranges', upstream.headers['accept-ranges']);
    }
    if (upstream.headers['content-range']) {
      res.setHeader('Content-Range', upstream.headers['content-range']);
    }

    upstream.data.pipe(res);
  } catch (err) {
    console.error('Stream error:', err.message);
    if (!res.headersSent) {
      res.status(502).send('Stream error');
    }
  }
});

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
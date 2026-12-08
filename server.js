const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const ytDlp = require('yt-dlp-exec');

// Подключаем ffmpeg-static — yt-dlp подхватит его через PATH
const ffmpegPath = require('ffmpeg-static');
process.env.PATH = path.dirname(ffmpegPath) + path.delimiter + process.env.PATH;

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Путь к cookies — файл лежит рядом с server.js
const COOKIES_PATH = path.join(__dirname, 'cookies.txt');
const hasCookies = fs.existsSync(COOKIES_PATH);

console.log(hasCookies
  ? '✅ cookies.txt найден — YouTube будет считать нас авторизованным пользователем'
  : '⚠️  cookies.txt не найден — YouTube может запросить подтверждение «я не бот»'
);

// Общие опции для yt-dlp
function baseOpts() {
  const opts = {
    noWarnings: true,
    noPlaylist: true,
    quiet: true,
    // Имитируем обычный браузер
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    // Обходим ограничения по скорости
    retries: 3,
    fragmentRetries: 3,
  };
  if (hasCookies) opts.cookies = COOKIES_PATH;
  return opts;
}

// Метаданные без скачивания
app.post('/api/info', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'URL не указан' });

  try {
    const info = await ytDlp(url, {
      ...baseOpts(),
      dumpSingleJson: true,
      skipDownload: true,
    });

    res.json({
      title: info.title,
      duration: info.duration,
      thumbnail: info.thumbnail,
      uploader: info.uploader,
      webpage_url: info.webpage_url,
    });
  } catch (err) {
    console.error('info error:', err.stderr || err.message);
    res.status(502).json({
      error: 'Не удалось получить данные. ' + (err.stderr || err.message).split('\n').slice(-3).join(' '),
    });
  }
});

// Скачивание
app.post('/api/download', async (req, res) => {
  const { url, quality } = req.body;
  if (!url) return res.status(400).json({ error: 'URL не указан' });

  // quality: '1080' | '720' | '480' | 'audio'
  const maxH = quality === 'audio' ? null : parseInt(quality) || 1080;

  const format = quality === 'audio'
    ? 'bestaudio/best'
    : `bestvideo[height<=${maxH}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${maxH}][ext=mp4]/best`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdl-'));

  try {
    await ytDlp(url, {
      ...baseOpts(),
      output: path.join(tmpDir, '%(title).100s.%(ext)s'),
      format,
      mergeOutputFormat: quality === 'audio' ? undefined : 'mp4',
      // Для аудио — извлекаем звук в m4a
      extractAudio: quality === 'audio',
      audioFormat: quality === 'audio' ? 'm4a' : undefined,
    });

    const files = fs.readdirSync(tmpDir);
    if (files.length === 0) throw new Error('Файл не найден после загрузки');

    // Предпочитаем mp4/m4a
    const preferred =
      files.find(f => f.endsWith('.mp4')) ||
      files.find(f => f.endsWith('.m4a')) ||
      files[0];
    const filepath = path.join(tmpDir, preferred);

    const safeName = preferred.replace(/[^\w\s.\-()]/g, '_');

    res.download(filepath, safeName, (err) => {
      fs.rm(tmpDir, { recursive: true, force: true }, () => {});
      if (err && !res.headersSent) {
        res.status(500).json({ error: 'Ошибка отправки файла' });
      }
    });
  } catch (err) {
    fs.rm(tmpDir, { recursive: true, force: true }, () => {});
    console.error('download error:', err.stderr || err.message);
    res.status(502).json({
      error: 'Ошибка загрузки. ' + (err.stderr || err.message).split('\n').slice(-3).join(' '),
    });
  }
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🚀 Сервер запущен: http://127.0.0.1:${PORT}\n`);
});

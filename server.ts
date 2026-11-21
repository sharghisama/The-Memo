import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  analyzeMinutesWithAi,
  parseActionsWithAi,
  parseMinutesWithAi,
  toPersianDigitsServer,
  transcribeAudioWithAi,
} from './server/aiHandlers.ts';
import { generateMinutesPdfBuffer } from './server/pdfGenerator.ts';
import type {
  MeetingMinutesData,
  MinutesApproval,
  TemplateConfig,
} from './src/types/minutes.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/parse-minutes', async (req, res) => {
    const result = await parseMinutesWithAi(
      req.body as Record<string, unknown>,
      process.env.GEMINI_API_KEY
    );
    res.status(result.status).json(result.body);
  });

  app.post('/api/parse-actions', async (req, res) => {
    const result = await parseActionsWithAi(
      req.body as Record<string, unknown>,
      process.env.GEMINI_API_KEY
    );
    res.status(result.status).json(result.body);
  });

  app.post('/api/analyze-minutes', async (req, res) => {
    const result = await analyzeMinutesWithAi(
      req.body as Record<string, unknown>,
      process.env.GEMINI_API_KEY
    );
    res.status(result.status).json(result.body);
  });

  app.post('/api/transcribe-audio', async (req, res) => {
    const result = await transcribeAudioWithAi(
      req.body as Record<string, unknown>,
      process.env.GEMINI_API_KEY
    );
    res.status(result.status).json(result.body);
  });

  app.post('/api/export-pdf', async (req, res) => {
    try {
      const data = req.body?.data as MeetingMinutesData | undefined;
      const config = req.body?.config as TemplateConfig | undefined;
      const approvals = Array.isArray(req.body?.approvals)
        ? (req.body.approvals as MinutesApproval[])
        : undefined;
      const rawFileName =
        typeof req.body?.fileName === 'string' && req.body.fileName.trim()
          ? req.body.fileName.trim()
          : data?.title || 'صورت-جلسه';

      if (!data || !config) {
        res.status(400).json({ error: 'اطلاعات صورت‌جلسه یا تنظیمات قالب ارسال نشده است.' });
        return;
      }

      const pdfBuffer = await generateMinutesPdfBuffer(data, config, approvals);
      const safeTitle =
        toPersianDigitsServer(rawFileName)
          .replace(/[\\/:*?"<>|]/g, '')
          .trim()
          .slice(0, 60) || 'minutes';
      const encodedName = encodeURIComponent(`${safeTitle}.pdf`);

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="minutes.pdf"; filename*=UTF-8''${encodedName}`
      );
      res.setHeader('Content-Length', String(pdfBuffer.length));
      res.send(pdfBuffer);
    } catch (err: unknown) {
      console.error('Error in /api/export-pdf:', err);
      const message =
        err instanceof Error ? err.message : 'خطا در تولید فایل PDF در سرور';
      res.status(500).json({ error: message });
    }
  });

  // Ensure unknown /api/* routes return JSON instead of falling through to index.html
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'مسیر درخواست‌شده در سرور یافت نشد.' });
  });

  // Always return JSON for Express body-parser / middleware errors (e.g., 413 payload too large)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api')) {
      next(err);
      return;
    }
    const status =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;

    if (status === 413) {
      res.status(413).json({
        error: 'حجم داده‌های ارسالی بیش از حد مجاز سرور است. لطفاً تعداد صورت‌جلسات انتخابی را کمتر کنید.',
      });
      return;
    }

    const message =
      err instanceof Error ? err.message : 'خطای داخلی در پردازش درخواست سرور رخ داد.';
    res.status(status).json({ error: message });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();

import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { serverConfig } from './server/config.ts';
import {
  apiNotFoundHandler,
  attachRequestId,
  errorHandler,
  requestLogger,
} from './server/middleware/errorHandler.ts';
import { apiRateLimiter } from './server/middleware/rateLimit.ts';
import { authRouter } from './server/routes/auth.ts';
import { capabilitiesRouter } from './server/routes/capabilities.ts';
import { engineRouter } from './server/routes/engine.ts';
import { healthRouter } from './server/routes/health.ts';
import { validationRouter } from './server/routes/validation.ts';

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers tuned to allow Vite preview and Firebase popup auth
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    })
  );

  // Restricted CORS: never wildcard on authenticated endpoints
  const allowedOrigins = new Set<string>();
  if (serverConfig.appUrl) {
    try {
      allowedOrigins.add(new URL(serverConfig.appUrl).origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (
          allowedOrigins.has(origin) ||
          origin.endsWith('.run.app') ||
          origin.startsWith('http://localhost:') ||
          origin.startsWith('http://127.0.0.1:')
        ) {
          callback(null, true);
          return;
        }
        callback(new Error('Origin not allowed by CORS policy.'));
      },
      credentials: false,
      allowedHeaders: ['Content-Type', 'Authorization'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    })
  );

  app.use(express.json({ limit: '256kb' }));
  app.use(attachRequestId);
  app.use(requestLogger);

  // API routes
  app.use('/api', apiRateLimiter);
  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/validate', validationRouter);
  app.use('/api/capabilities', capabilitiesRouter);
  app.use('/api/engine', engineRouter);
  app.use('/api', apiNotFoundHandler);

  // Frontend serving: Vite middleware in development, static dist in production
  const isProd = serverConfig.nodeEnv === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.use(errorHandler);

  app.listen(serverConfig.port, '0.0.0.0', () => {
    console.log(`Z-Test server listening on http://0.0.0.0:${serverConfig.port}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start Z-Test server:', err);
  process.exit(1);
});

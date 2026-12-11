import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { errorHandler } from './middleware/error';
import { authRouter } from './routes/auth';
import { conversationsRouter } from './routes/conversations';
import { documentsRouter } from './routes/documents';

export function createApp(): express.Express {
  const app = express();

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/conversations', conversationsRouter);

  app.use(errorHandler);
  return app;
}

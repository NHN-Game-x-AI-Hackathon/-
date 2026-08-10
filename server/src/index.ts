import { llmEnabled } from './ai/client';
import { buildApp } from './app';

const port = Number(process.env.PORT ?? 3000);
const app = await buildApp();

app
  .listen({ port, host: '0.0.0.0' })
  .then(() => {
    app.log.info(`sinsakkyo api ready on :${port}`);
    if (!llmEnabled())
      app.log.warn('OPENAI_API_KEY 없음 — 캐시 전용 모드. 새 조합은 만들어지지 않는다');
  })
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });

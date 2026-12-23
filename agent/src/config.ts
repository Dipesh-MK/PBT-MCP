import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config();

export const agentConfig = {
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || '0.0.0.0',
  dataFile: path.resolve('./data/agent-state.json'),
  ollamaUrl: (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, ''),
  defaultPlannerModel: process.env.DEFAULT_PLANNER_MODEL || 'llama3.1:8b',
  defaultAuthorizerModel: process.env.DEFAULT_AUTHORIZER_MODEL || 'llama3.1:8b',
  defaultSynthesizerModel: process.env.DEFAULT_SYNTHESIZER_MODEL || 'llama3.1:8b',
  scanPorts: (process.env.SCAN_PORTS || '3456,3457,3000,3001,5000,8000,8080')
    .split(',')
    .map((p) => Number(p.trim()))
    .filter((n) => Number.isInteger(n) && n > 0 && n < 65536),
};

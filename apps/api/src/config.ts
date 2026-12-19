/**
 * NetReplay API Configuration Module
 *
 * Centralizes environment variable resolution with safe local defaults.
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// Load .env if present
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const version: string = createRequire(import.meta.url)('../package.json').version;

function invalid(name: string, expected: string): never {
  throw new Error('Invalid ' + name + '. Expected ' + expected);
}

function integer(name: string, fallback: number, max: number): number {
  const raw = process.env[name] ?? String(fallback);
  if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > max) {
    invalid(name, 'an integer from 1 to ' + max);
  }
  return Number(raw);
}

function origin(name: string, raw: string, allowed: string[]): void {
  let url: URL;
  try { url = new URL(raw); } catch { invalid(name, 'a local HTTP origin'); }
  if (!['http:', 'https:'].includes(url.protocol) || !allowed.includes(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    invalid(name, 'a local HTTP origin without credentials, path or query');
  }
}

export interface AppConfig {
  env: string;
  port: number;
  host: string;
  databaseUrl: string;
  toxiproxyControlUrl: string;
  toxiproxyProxyName: string;
  testTargetDirectUrl: string;
  testTargetProxyUrl: string;
  logLevel: string;
  maxConcurrentRuns: number;
  corsOrigins: string[];
  requestBodyLimit: number;
  connectionTimeoutMs: number;
}

const defaultDbPath = path.resolve(__dirname, '..', 'prisma', 'dev.db');

export const config: AppConfig = {
  env: process.env.NODE_ENV || 'development',
  port: integer(process.env.API_PORT === undefined && process.env.PORT !== undefined ? 'PORT' : 'API_PORT', 3100, 65535),
  host: process.env.API_HOST || process.env.HOST || '127.0.0.1',
  databaseUrl: process.env.DATABASE_URL || `file:${defaultDbPath}`,
  toxiproxyControlUrl: process.env.TOXIPROXY_CONTROL_URL || 'http://127.0.0.1:8474',
  toxiproxyProxyName: process.env.TOXIPROXY_PROXY_NAME || 'netreplay-demo',
  testTargetDirectUrl: process.env.TEST_TARGET_DIRECT_URL || 'http://127.0.0.1:3000',
  testTargetProxyUrl: process.env.TEST_TARGET_PROXY_URL || 'http://127.0.0.1:8666',
  logLevel: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  maxConcurrentRuns: 1, // Strict single-experiment concurrency per proxy
  corsOrigins: process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map((s) => s.trim())
    : ['http://localhost:5173', 'http://127.0.0.1:5173'],
  requestBodyLimit: integer('REQUEST_BODY_LIMIT_BYTES', 1048576, 1048576), // 1MB
  connectionTimeoutMs: integer('CONNECTION_TIMEOUT_MS', 30000, 120000), // 30s
};


const local = ['127.0.0.1', 'localhost', '[::1]'];
if (!['production', 'development', 'test'].includes(config.env)) invalid('NODE_ENV', 'development, test or production');
if (config.env === 'production' && !process.env.DATABASE_URL) invalid('DATABASE_URL', 'an explicit file: SQLite path in production');
if (!/^file:\S+/.test(config.databaseUrl)) invalid('DATABASE_URL', 'a file: SQLite path');
if (!['127.0.0.1', 'localhost', '::1', '0.0.0.0'].includes(config.host)) invalid('API_HOST', 'loopback or the container bind address');
if (!['fatal','error','warn','info','debug','trace','silent'].includes(config.logLevel)) invalid('LOG_LEVEL', 'a Pino log level');
if (!/^[\w-]{1,80}$/.test(config.toxiproxyProxyName)) invalid('TOXIPROXY_PROXY_NAME', 'a short proxy identifier');
origin('TOXIPROXY_CONTROL_URL', config.toxiproxyControlUrl, [...local, 'toxiproxy']);
origin('TEST_TARGET_DIRECT_URL', config.testTargetDirectUrl, [...local, 'test-target']);
origin('TEST_TARGET_PROXY_URL', config.testTargetProxyUrl, [...local, 'toxiproxy']);
for (const value of config.corsOrigins) origin('CORS_ORIGINS', value, local);
if (!['true','false'].includes(process.env.NETREPLAY_ENABLE_TC_NETEM ?? 'false')) invalid('NETREPLAY_ENABLE_TC_NETEM', 'true or false');

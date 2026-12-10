import { describe, expect, it } from 'vitest';
import { DEFAULT_SERVER_HOST, DEFAULT_SERVER_PORT, loadServerConfig } from '../src/config/env.js';

describe('loadServerConfig', () => {
  it('applies documented defaults when environment variables are omitted', () => {
    expect(loadServerConfig({})).toEqual({
      port: DEFAULT_SERVER_PORT,
      host: DEFAULT_SERVER_HOST,
      nodeEnv: 'development',
      logLevel: 'info',
    });
  });

  it('accepts valid environment overrides', () => {
    expect(
      loadServerConfig({
        PORT: '8080',
        HOST: '127.0.0.1',
        NODE_ENV: 'production',
        LOG_LEVEL: 'warn',
      }),
    ).toEqual({
      port: 8080,
      host: '127.0.0.1',
      nodeEnv: 'production',
      logLevel: 'warn',
    });
  });

  it.each(['0', '-1', '65536', '3001.5', 'not-a-port', ''])(
    'rejects invalid PORT value "%s"',
    (invalidPort) => {
      expect(() => loadServerConfig({ PORT: invalidPort })).toThrow();
    },
  );

  it('rejects blank HOST values', () => {
    expect(() => loadServerConfig({ HOST: '   ' })).toThrow();
  });

  it('rejects unsupported NODE_ENV values', () => {
    expect(() => loadServerConfig({ NODE_ENV: 'staging' })).toThrow();
  });

  it('rejects unsupported LOG_LEVEL values', () => {
    expect(() => loadServerConfig({ LOG_LEVEL: 'verbose' })).toThrow();
  });
});

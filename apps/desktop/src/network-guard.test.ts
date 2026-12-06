import { describe, expect, it } from 'vitest';
import { isAllowedUrl, isLocalHost } from './network-guard';

describe('NF1.1 garde hors ligne', () => {
  it('autorise le poste et le réseau local', () => {
    for (const url of [
      'http://localhost:4310/pos',
      'ws://127.0.0.1:4310/ws',
      'http://192.168.1.20:4310/api/health',
      'http://10.0.0.5/',
      'http://172.16.3.4/',
      'http://caisse.local/',
      'http://[::1]:4310/',
      'devtools://devtools/bundled/inspector.html',
      'data:image/png;base64,AAAA',
    ]) {
      expect(isAllowedUrl(url), url).toBe(true);
    }
  });

  it('bloque Internet et les adresses illisibles', () => {
    for (const url of [
      'https://fonts.googleapis.com/css',
      'http://8.8.8.8/',
      'http://172.32.0.1/',
      'https://example.com/',
      'ftp://192.168.1.1/',
      'pas une url',
    ]) {
      expect(isAllowedUrl(url), url).toBe(false);
    }
    expect(isLocalHost('169.254.1.1')).toBe(true);
  });
});

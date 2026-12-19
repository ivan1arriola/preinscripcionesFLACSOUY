// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

async function load() {
  vi.resetModules();
  return (await import('./utm')).getUtm;
}

describe('getUtm', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('guarda la URL con TTL y la conserva sin UTM', async () => {
    window.history.replaceState({}, '', '/?utm_source=ig&fbclid=abc');
    expect((await load())()).toEqual({ utm_source: 'ig', fbclid: 'abc' });
    window.history.replaceState({}, '', '/');
    expect((await load())()).toEqual({ utm_source: 'ig', fbclid: 'abc' });
  });

  it('no recorta un fbclid de más de 200 caracteres', async () => {
    const fbclid = 'a'.repeat(212);
    window.history.replaceState({}, '', `/?utm_source=ig&fbclid=${fbclid}`);
    expect((await load())().fbclid).toBe(fbclid);
  });

  it('ignora lo vencido', async () => {
    localStorage.setItem('flacso:utm', JSON.stringify({ utm: { utm_source: 'old' }, exp: Date.now() - 1 }));
    expect((await load())()).toEqual({});
  });
});

describe('getEntry', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('guarda la página de entrada sin consulta y la conserva en la siguiente página', async () => {
    window.history.replaceState({}, '', '/diploma-davia?utm_source=ig&fbclid=abc');
    vi.resetModules();
    const first = await import('./utm');
    expect(first.getEntry().landing).toBe(`${window.location.origin}/diploma-davia`);
    window.history.replaceState({}, '', '/otra-pagina');
    vi.resetModules();
    const second = await import('./utm');
    expect(second.getEntry().landing).toBe(`${window.location.origin}/diploma-davia`);
    expect(second.getUtm()).toEqual({ utm_source: 'ig', fbclid: 'abc' });
  });

  it('sin UTM igual guarda la página de entrada', async () => {
    window.history.replaceState({}, '', '/maestria?x=1');
    vi.resetModules();
    const { getEntry, getUtm } = await import('./utm');
    expect(getEntry().landing).toBe(`${window.location.origin}/maestria`);
    expect(getUtm()).toEqual({});
  });
});

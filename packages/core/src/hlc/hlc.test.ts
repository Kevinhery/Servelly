import { describe, expect, it } from 'vitest';
import { compareHlc, HlcError, HybridLogicalClock, parseHlc, serializeHlc } from './hlc';

function clock(stationId: string, start: number) {
  let t = start;
  const hlc = new HybridLogicalClock(stationId, { now: () => t });
  return { hlc, set: (v: number) => (t = v) };
}

describe('HLC', () => {
  it('sérialise et relit un horodatage', () => {
    const s = serializeHlc({ ms: 1_764_340_800_000, counter: 3, stationId: 'P1' });
    expect(s).toBe('001764340800000-00003-P1');
    expect(parseHlc(s)).toEqual({ ms: 1_764_340_800_000, counter: 3, stationId: 'P1' });
  });

  it('accepte un identifiant de poste UUID (avec tirets)', () => {
    const id = '0193a0b2-0000-7000-8000-000000000001';
    const { hlc } = clock(id, 10);
    expect(parseHlc(hlc.tick()).stationId).toBe(id);
  });

  it('refuse une valeur illisible et un poste invalide', () => {
    expect(() => parseHlc('n’importe quoi')).toThrow(HlcError);
    expect(() => new HybridLogicalClock('P 1')).toThrow(HlcError);
  });

  it('tick() est strictement croissant, même horloge figée ou en recul', () => {
    const { hlc, set } = clock('P1', 1_000);
    const a = hlc.tick();
    const b = hlc.tick();
    set(500);
    const c = hlc.tick();
    set(2_000);
    const d = hlc.tick();
    expect([a, b, c, d]).toEqual([...[a, b, c, d]].sort());
    expect(new Set([a, b, c, d]).size).toBe(4);
    expect(parseHlc(d)).toEqual({ ms: 2_000, counter: 0, stationId: 'P1' });
  });

  it('receive() place l’horloge locale après un événement distant en avance', () => {
    const p1 = clock('P1', 1_000);
    const p2 = clock('P2', 1_500);
    const remote = p2.hlc.tick();
    const local = p1.hlc.receive(remote);
    expect(compareHlc(local, remote)).toBe(1);
    expect(compareHlc(p1.hlc.tick(), local)).toBe(1);
  });

  it('receive() : même milliseconde des deux côtés → compteur max + 1', () => {
    const p1 = clock('P1', 1_000);
    const p2 = clock('P2', 1_000);
    p1.hlc.tick();
    p2.hlc.tick();
    p2.hlc.tick();
    const r = p2.hlc.tick(); // compteur 2
    p1.set(900);
    expect(parseHlc(p1.hlc.receive(r)).counter).toBe(3);
  });

  it('receive() : horloge locale déjà en avance → simple incrément', () => {
    const p1 = clock('P1', 5_000);
    p1.hlc.tick();
    p1.set(4_000);
    const out = parseHlc(p1.hlc.receive('000000000001000-00000-P2'));
    expect(out).toEqual({ ms: 5_000, counter: 1, stationId: 'P1' });
  });

  it('receive() : horloge murale la plus récente → compteur à zéro', () => {
    const p1 = clock('P1', 1_000);
    p1.hlc.tick();
    p1.set(9_000);
    expect(parseHlc(p1.hlc.receive('000000000002000-00004-P2'))).toEqual({
      ms: 9_000,
      counter: 0,
      stationId: 'P1',
    });
  });

  it('refuse une horloge distante beaucoup trop en avance', () => {
    const p1 = clock('P1', 1_000);
    expect(() =>
      p1.hlc.receive(serializeHlc({ ms: 1_000 + 2 * 3_600_000, counter: 0, stationId: 'P2' })),
    ).toThrow('trop en avance');
  });

  it('déborde proprement quand le compteur est épuisé', () => {
    const p1 = clock('P1', 1_000);
    for (let i = 0; i < 100_000; i++) p1.hlc.tick();
    expect(parseHlc(p1.hlc.tick())).toEqual({ ms: 1_001, counter: 0, stationId: 'P1' });
  });

  it('compareHlc ordonne correctement', () => {
    expect(compareHlc('a', 'b')).toBe(-1);
    expect(compareHlc('b', 'a')).toBe(1);
    expect(compareHlc('a', 'a')).toBe(0);
  });
});

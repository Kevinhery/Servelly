import { describe, expect, it } from 'vitest';
import { money } from '../money/money';
import {
  activeWeekMinutes,
  findOverlappingRule,
  isRuleActiveAt,
  localMoment,
  PricingError,
  resolvePrice,
  rulesOverlap,
  taxIncluded,
  validatePriceRule,
  type PriceRule,
} from './pricing';

const h = (hours: number, minutes = 0) => hours * 60 + minutes;
const MON = 0;
const FRI = 4;
const SAT = 5;
const SUN = 6;

function rule(partial: Partial<PriceRule> & { id: string; price: number }): PriceRule {
  return {
    variantId: null,
    zoneId: null,
    startMinute: null,
    endMinute: null,
    daysMask: null,
    ...partial,
  };
}

// Bière : 3 000 F de base ; happy hour 17 h – 19 h à 2 000 F ; VIP 4 000 F ;
// VIP pendant le happy hour 3 000 F
const happyHour = rule({ id: 'hh', price: 2000, startMinute: h(17), endMinute: h(19) });
const vip = rule({ id: 'vip', price: 4000, zoneId: 'Z-VIP' });
const vipHappy = rule({
  id: 'vip-hh',
  price: 3000,
  zoneId: 'Z-VIP',
  startMinute: h(17),
  endMinute: h(19),
});
const beer = { basePrice: 3000, currency: 'CDF' as const, rules: [happyHour, vip, vipHappy] };

describe('F7.4 resolvePrice — zone et horaire', () => {
  it('prix de base hors happy hour, en salle', () => {
    const r = resolvePrice({
      ...beer,
      zoneId: 'Z-SALLE',
      at: { weekday: MON, minuteOfDay: h(12) },
    });
    expect(r).toEqual({ price: money(3000, 'CDF'), level: 'base', ruleId: null });
  });

  it('le prix de la bière change automatiquement en happy hour', () => {
    const r = resolvePrice({
      ...beer,
      zoneId: 'Z-SALLE',
      at: { weekday: MON, minuteOfDay: h(17) },
    });
    expect(r).toMatchObject({ price: money(2000, 'CDF'), level: 'time', ruleId: 'hh' });
  });

  it('la fin de plage est exclue', () => {
    const r = resolvePrice({
      ...beer,
      zoneId: 'Z-SALLE',
      at: { weekday: MON, minuteOfDay: h(19) },
    });
    expect(r.level).toBe('base');
  });

  it('le prix change automatiquement en zone VIP', () => {
    const r = resolvePrice({ ...beer, zoneId: 'Z-VIP', at: { weekday: MON, minuteOfDay: h(12) } });
    expect(r).toMatchObject({ price: money(4000, 'CDF'), level: 'zone' });
  });

  it('zone + horaire passe avant zone seule et horaire seul', () => {
    const r = resolvePrice({ ...beer, zoneId: 'Z-VIP', at: { weekday: MON, minuteOfDay: h(18) } });
    expect(r).toMatchObject({ price: money(3000, 'CDF'), level: 'zone_time', ruleId: 'vip-hh' });
  });

  it('la zone seule passe avant l’horaire seul', () => {
    const r = resolvePrice({
      basePrice: 3000,
      currency: 'CDF',
      rules: [happyHour, vip],
      zoneId: 'Z-VIP',
      at: { weekday: MON, minuteOfDay: h(18) },
    });
    expect(r.ruleId).toBe('vip');
  });

  it('sans zone (vente au comptoir), seules les règles sans zone comptent', () => {
    const r = resolvePrice({ ...beer, at: { weekday: MON, minuteOfDay: h(18) } });
    expect(r.ruleId).toBe('hh');
  });

  it('les règles d’une variante ne s’appliquent qu’à cette variante', () => {
    const bottle = rule({ id: 'b', price: 20000, variantId: 'V-BOUTEILLE', zoneId: 'Z-VIP' });
    const at = { weekday: MON, minuteOfDay: h(12) };
    const glass = resolvePrice({
      basePrice: 3000,
      currency: 'CDF',
      rules: [bottle],
      zoneId: 'Z-VIP',
      at,
    });
    expect(glass.level).toBe('base');
    const r = resolvePrice({
      basePrice: 25000,
      currency: 'CDF',
      rules: [bottle],
      variantId: 'V-BOUTEILLE',
      zoneId: 'Z-VIP',
      at,
    });
    expect(r.price).toEqual(money(20000, 'CDF'));
  });

  it('garde la devise du produit (USD en cents)', () => {
    const r = resolvePrice({
      basePrice: 500,
      currency: 'USD',
      rules: [rule({ id: 'u', price: 350, startMinute: h(17), endMinute: h(19) })],
      at: { weekday: MON, minuteOfDay: h(17, 30) },
    });
    expect(r.price).toEqual(money(350, 'USD'));
  });

  it('chevauchement importé : le prix le plus bas l’emporte, de façon déterministe', () => {
    const a = rule({ id: 'b', price: 2500, startMinute: h(17), endMinute: h(19) });
    const b = rule({ id: 'a', price: 2500, startMinute: h(18), endMinute: h(20) });
    const c = rule({ id: 'c', price: 2800, startMinute: h(17), endMinute: h(21) });
    const at = { weekday: MON, minuteOfDay: h(18) };
    expect(resolvePrice({ basePrice: 3000, currency: 'CDF', rules: [c, a, b], at }).ruleId).toBe(
      'a',
    );
    expect(resolvePrice({ basePrice: 3000, currency: 'CDF', rules: [b, a, c], at }).ruleId).toBe(
      'a',
    );
  });
});

describe('F7.4 plages horaires et jours', () => {
  it('jours de la semaine (week-end seulement)', () => {
    const weekend = rule({ id: 'we', price: 1, daysMask: (1 << SAT) | (1 << SUN) });
    expect(isRuleActiveAt(weekend, { weekday: SAT, minuteOfDay: h(10) })).toBe(true);
    expect(isRuleActiveAt(weekend, { weekday: FRI, minuteOfDay: h(23) })).toBe(false);
  });

  it('plage qui passe minuit (22 h – 2 h), commencée le vendredi seulement', () => {
    const night = rule({
      id: 'n',
      price: 1,
      startMinute: h(22),
      endMinute: h(2),
      daysMask: 1 << FRI,
    });
    expect(isRuleActiveAt(night, { weekday: FRI, minuteOfDay: h(23) })).toBe(true);
    expect(isRuleActiveAt(night, { weekday: SAT, minuteOfDay: h(1, 59) })).toBe(true);
    expect(isRuleActiveAt(night, { weekday: SAT, minuteOfDay: h(2) })).toBe(false);
    expect(isRuleActiveAt(night, { weekday: FRI, minuteOfDay: h(1) })).toBe(false);
    expect(isRuleActiveAt(night, { weekday: SAT, minuteOfDay: h(23) })).toBe(false);
    expect(isRuleActiveAt(night, { weekday: FRI, minuteOfDay: h(21) })).toBe(false);
  });

  it('dimanche soir déborde sur lundi matin', () => {
    const night = rule({
      id: 'n',
      price: 1,
      startMinute: h(22),
      endMinute: h(2),
      daysMask: 1 << SUN,
    });
    expect(isRuleActiveAt(night, { weekday: MON, minuteOfDay: h(1) })).toBe(true);
    const week = activeWeekMinutes(night);
    expect(week[h(1)]).toBe(1);
    expect(week[6 * 1440 + h(23)]).toBe(1);
    expect(week.reduce((n, v) => n + v, 0)).toBe(240);
  });

  it('règle de zone sans horaire : toujours active', () => {
    expect(isRuleActiveAt(vip, { weekday: SUN, minuteOfDay: 0 })).toBe(true);
    expect(activeWeekMinutes(vip).reduce((n, v) => n + v, 0)).toBe(7 * 1440);
  });

  it('localMoment : lundi = 0, dimanche = 6', () => {
    expect(localMoment(new Date(2026, 11, 7, 17, 45))).toEqual({
      weekday: MON,
      minuteOfDay: h(17, 45),
    });
    expect(localMoment(new Date(2026, 11, 6, 0, 5))).toEqual({ weekday: SUN, minuteOfDay: 5 });
  });
});

describe('F7.4 chevauchements refusés à l’enregistrement', () => {
  it('deux happy hours sur des plages communes se chevauchent', () => {
    const other = rule({ id: 'hh2', price: 1500, startMinute: h(18), endMinute: h(20) });
    expect(rulesOverlap(happyHour, other)).toBe(true);
    expect(findOverlappingRule(other, [happyHour, vip])?.id).toBe('hh');
  });

  it('plages contiguës : pas de chevauchement', () => {
    const later = rule({ id: 'l', price: 1, startMinute: h(19), endMinute: h(21) });
    expect(rulesOverlap(happyHour, later)).toBe(false);
  });

  it('même plage, jours différents : pas de chevauchement', () => {
    const fri = rule({
      id: 'f',
      price: 1,
      startMinute: h(22),
      endMinute: h(2),
      daysMask: 1 << FRI,
    });
    const sat = rule({ id: 's', price: 1, startMinute: h(2), endMinute: h(5), daysMask: 1 << SAT });
    expect(rulesOverlap(fri, sat)).toBe(false);
    const satEarly = rule({
      id: 's2',
      price: 1,
      startMinute: h(1),
      endMinute: h(5),
      daysMask: 1 << SAT,
    });
    expect(rulesOverlap(fri, satEarly)).toBe(true);
  });

  it('niveaux, zones ou variantes différents : pas de conflit', () => {
    expect(rulesOverlap(happyHour, vipHappy)).toBe(false);
    expect(rulesOverlap(vip, vipHappy)).toBe(false);
    expect(rulesOverlap(vip, { ...vip, id: 'x', zoneId: 'Z-TERRASSE' })).toBe(false);
    expect(rulesOverlap(vip, { ...vip, id: 'x', variantId: 'V1' })).toBe(false);
  });

  it('deux prix pour la même zone sans horaire : conflit', () => {
    expect(rulesOverlap(vip, { ...vip, id: 'vip2', price: 4500 })).toBe(true);
  });

  it('une règle ne se compare pas à elle-même (modification)', () => {
    expect(findOverlappingRule({ ...happyHour, price: 1800 }, [happyHour])).toBeNull();
  });
});

describe('validatePriceRule', () => {
  it('accepte les règles valides', () => {
    for (const r of [happyHour, vip, vipHappy]) expect(() => validatePriceRule(r)).not.toThrow();
  });

  it.each([
    ['prix décimal', rule({ id: 'x', price: 1.5, zoneId: 'Z' })],
    ['prix négatif', rule({ id: 'x', price: -1, zoneId: 'Z' })],
    ['plage incomplète', rule({ id: 'x', price: 1, startMinute: h(17) })],
    ['heure hors limites', rule({ id: 'x', price: 1, startMinute: h(17), endMinute: 1440 })],
    ['heure décimale', rule({ id: 'x', price: 1, startMinute: 1.5, endMinute: 60 })],
    ['plage vide', rule({ id: 'x', price: 1, startMinute: h(17), endMinute: h(17) })],
    ['aucun jour', rule({ id: 'x', price: 1, daysMask: 0 })],
    ['jours hors limites', rule({ id: 'x', price: 1, daysMask: 128 })],
    ['ni zone ni horaire', rule({ id: 'x', price: 1 })],
  ])('refuse : %s', (_label, r) => {
    expect(() => validatePriceRule(r)).toThrow(PricingError);
  });
});

describe('F7.5 TVA incluse dans le prix TTC', () => {
  it('16 % : 11 600 F TTC contiennent 1 600 F de TVA', () => {
    expect(taxIncluded(money(11600, 'CDF'), 1600)).toEqual(money(1600, 'CDF'));
  });

  it('arrondi à l’unité la plus proche', () => {
    // 3 000 × 16 / 116 = 413,79… → 414
    expect(taxIncluded(money(3000, 'CDF'), 1600)).toEqual(money(414, 'CDF'));
    // 5,00 USD → 0,6896… → 69 cents
    expect(taxIncluded(money(500, 'USD'), 1600)).toEqual(money(69, 'USD'));
  });

  it('taux nul et avoir négatif', () => {
    expect(taxIncluded(money(3000, 'CDF'), 0)).toEqual(money(0, 'CDF'));
    expect(taxIncluded(money(-11600, 'CDF'), 1600)).toEqual(money(-1600, 'CDF'));
  });

  it('refuse un taux invalide', () => {
    expect(() => taxIncluded(money(1, 'CDF'), -1)).toThrow(PricingError);
    expect(() => taxIncluded(money(1, 'CDF'), 0.5)).toThrow(PricingError);
  });
});

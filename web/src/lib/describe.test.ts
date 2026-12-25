import { describe, expect, it } from 'vitest';
import fixture from '../test/fixtures/live.json';
import { cleanEvent, toObservation, type LiveEvent, type LiveResponse } from '../data/live';
import { subject } from './describe';

const template = (fixture as LiveResponse).events[1]!;
const record = (extra: Partial<LiveEvent>) => toObservation({ ...template, ...extra });
const indicator = (attrs: LiveEvent['attrs']) =>
  record({ src_ip: undefined, geo_method: 'none', attrs });

describe('what a record is about', () => {
  it('names an IP with its malware and place', () => {
    expect(subject(record({}))).toMatchObject({ title: '192.0.2.4', kind: 'IP address' });
    expect(subject(record({})).detail).toContain('VShell · São Paulo, Brazil');
  });
  it('names domains, URLs and hashes, which have no IP', () => {
    expect(subject(indicator({ domain: 'bad[.]example' }))).toMatchObject({
      title: 'bad[.]example',
      kind: 'Domain',
    });
    expect(subject(indicator({ url: 'hxxp://bad.example/x' }))).toMatchObject({
      title: 'hxxp://bad.example/x',
      kind: 'URL',
    });
    expect(subject(indicator({ hash: 'd41d8cd98f00b204e9800998ecf8427e' }))).toMatchObject({
      title: 'd41d8cd98f00b204e9800998ecf8427e',
      kind: 'File hash',
    });
  });
  it('keeps verified and unverified breaches apart', () => {
    const breach = (extra: Partial<LiveEvent>) =>
      subject(
        record({
          data_class: 'breach_report',
          src_ip: undefined,
          geo_method: 'none',
          confidence: undefined,
          ...extra,
        }),
      );
    const attrs = { organisation: 'Example Org', records: 4571203 };
    expect(breach({ attrs, confidence: 100 })).toMatchObject({
      title: 'Example Org',
      detail: '4,571,203 accounts',
    });
    expect(breach({ attrs, confidence: 50 }).detail).toBe('4,571,203 accounts · unverified');
    expect(breach({ attrs }).detail).toBe('4,571,203 accounts · unverified');
  });
  it('names a CVE with its product and known ransomware use', () => {
    const kev = (fixture as LiveResponse).events.find((e) => e.data_class === 'vulnerability')!;
    expect(subject(toObservation(kev))).toMatchObject({
      title: 'CVE-2026-10000',
      detail: 'Example vendor · Example appliance · used by ransomware',
    });
  });
});

describe('cleanEvent', () => {
  it('keeps a good record and drops one the console could not show', () => {
    expect(cleanEvent(template)).toEqual(template);
    for (const bad of [
      null,
      'text',
      {},
      { ...template, event_uid: '' },
      { ...template, data_class: 'toString' },
      { ...template, severity: 9 },
      { ...template, ingested_at: 'yesterday' },
    ])
      expect(cleanEvent(bad)).toBeNull();
  });
  it('drops a bad optional date but keeps the record', () => {
    const clean = cleanEvent({ ...template, observed_at: 'not a date' });
    expect(clean?.event_uid).toBe(template.event_uid);
    expect(clean).not.toHaveProperty('observed_at');
  });
});

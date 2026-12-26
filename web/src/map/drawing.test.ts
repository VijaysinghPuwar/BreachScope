import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureCollection } from 'geojson';
import type { Map } from 'maplibre-gl';
import { Drawing } from './drawing';

const data = (...kinds: string[]): FeatureCollection => ({
  type: 'FeatureCollection',
  features: kinds.map((kind) => ({
    type: 'Feature',
    properties: { kind },
    geometry: { type: 'Point', coordinates: [0, 0] },
  })),
});

describe('Drawing', () => {
  const shown: Record<string, string> = {};
  const setData = vi.fn();
  let styled = true;
  let drawing: Drawing;
  beforeEach(() => {
    for (const id of Object.keys(shown)) delete shown[id];
    setData.mockClear();
    styled = true;
    drawing = new Drawing({
      getSource: () => (styled ? { setData } : undefined),
      getLayer: () => (styled ? {} : undefined),
      setLayoutProperty: (id: string, _name: string, value: string) => (shown[id] = value),
    } as unknown as Map);
  });

  it('hides a line layer while its source is empty', () => {
    drawing.show({ arcs: true, points: true, borders: true });
    expect(shown).toEqual({ arcs: 'none', points: 'visible', borders: 'visible' });
    drawing.setData('arc-lines', data('arc'));
    expect(shown.arcs).toBe('visible');
    drawing.setData('arc-lines', data());
    expect(shown.arcs).toBe('none');
    expect(setData).toHaveBeenCalledTimes(2);
  });
  it('keeps a layer hidden that the visitor switched off, whatever arrives', () => {
    drawing.show({ 'arrival-ripple': false, points: false });
    drawing.setData('arrivals', data('ripple'));
    drawing.setData('observations', data('dot'));
    expect(shown).toEqual({ 'arrival-ripple': 'none', points: 'none' });
    drawing.show({ 'arrival-ripple': true });
    expect(shown['arrival-ripple']).toBe('visible');
  });
  it('draws the accuracy ring only for a record that has one', () => {
    drawing.setData('focus', data('ring', 'label'));
    expect(shown.accuracy).toBe('none');
    drawing.setData('focus', data('ring', 'accuracy'));
    expect(shown.accuracy).toBe('visible');
  });
  it('waits for the style', () => {
    styled = false;
    drawing.setData('arc-lines', data('arc'));
    drawing.show({ arcs: true });
    expect(shown).toEqual({});
    styled = true;
    drawing.show({ arcs: true });
    expect(shown.arcs).toBe('visible');
  });
});

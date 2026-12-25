import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fixture from '../test/fixtures/live.json';
import { toObservation, type LiveResponse } from '../data/live';
import { ArrivalToast } from './ArrivalToast';

const events = (fixture as LiveResponse).events.map(toObservation);
const toast = (newIds: string[], enabled = true) => (
  <ArrivalToast
    events={events}
    newIds={new Set(newIds)}
    now={Date.parse(fixture.generated_at)}
    enabled={enabled}
    onSelect={() => {}}
  />
);
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('names the most severe arrival, stays while it is read, then leaves', () => {
  const { container, rerender } = render(toast([]));
  expect(container).toBeEmptyDOMElement();
  rerender(toast(['fixture-00', 'fixture-12']));
  expect(container).toHaveTextContent('CVE-2026-10000');
  expect(container).toHaveTextContent('1 more');
  fireEvent.mouseEnter(container.firstElementChild!);
  wait(60_000);
  expect(container).not.toBeEmptyDOMElement();
  fireEvent.mouseLeave(container.firstElementChild!);
  wait(7_000);
  expect(container).toBeEmptyDOMElement();
});

it('still leaves by itself after an earlier one was dismissed with the pointer on it', () => {
  const { container, rerender } = render(toast([]));
  rerender(toast(['fixture-00']));
  fireEvent.mouseEnter(container.firstElementChild!);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(container).toBeEmptyDOMElement();
  rerender(toast(['fixture-01']));
  expect(container).not.toBeEmptyDOMElement();
  wait(7_000);
  expect(container).toBeEmptyDOMElement();
});

it('says nothing about records that arrived while it was off', () => {
  const { container, rerender } = render(toast([]));
  const later = ['fixture-00'];
  rerender(toast(later, false));
  expect(container).toBeEmptyDOMElement();
});

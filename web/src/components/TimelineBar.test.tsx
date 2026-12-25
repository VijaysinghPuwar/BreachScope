import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from '../test/fixtures/live.json';
import type { Observation } from '../data/events';
import { toObservation, type LiveResponse } from '../data/live';
import { day, minute } from '../lib/live';
import { TimelineBar } from './TimelineBar';

const now = Date.parse(fixture.generated_at);
const events = (fixture as LiveResponse).events.map(toObservation);
const onPlayhead = vi.fn<(time: number) => void>();
const onPick = vi.fn();

function Harness({ clock = now, list = events }: { clock?: number; list?: Observation[] }) {
  const [replay, setReplay] = useState(false);
  return (
    <TimelineBar
      events={list}
      now={clock}
      sample={false}
      open
      onOpen={() => {}}
      replay={replay}
      mobile={false}
      onReplay={setReplay}
      onPlayhead={onPlayhead}
      onPick={onPick}
    />
  );
}
const seconds = (n: number) => act(() => void vi.advanceTimersByTime(n * 1000));
const at = () => onPlayhead.mock.lastCall![0];
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('replay', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    onPlayhead.mockClear();
    onPick.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('starts 24 hours ago, plays, and stops at the end', () => {
    render(<Harness />);
    click('Replay');
    expect(onPlayhead.mock.calls[0]![0]).toBe(now - day);
    seconds(60);
    expect(at()).toBe(now);
    expect(screen.getByRole('button', { name: 'Play replay' })).toBeInTheDocument();
    const calls = onPlayhead.mock.calls.length;
    seconds(5);
    expect(onPlayhead).toHaveBeenCalledTimes(calls);
    // Play at the end starts over.
    click('Play replay');
    expect(at()).toBeLessThan(now - day + 60 * minute);
  });
  it('moves as fast as each speed label says', () => {
    render(<Harness />);
    click('Replay');
    const select = screen.getByRole('combobox', { name: 'Replay speed' });
    for (const [label, perSecond] of [
      ['1 min per second', 1],
      ['10 min per second', 10],
      ['30 min per second', 30],
      ['1 hour per second', 60],
    ] as const) {
      const option = screen.getByRole<HTMLOptionElement>('option', { name: label });
      fireEvent.change(select, { target: { value: option.value } });
      seconds(0.2);
      const start = at();
      seconds(5);
      expect((at() - start) / minute / 5).toBeCloseTo(perSecond, 0);
    }
  });
  it('keeps its 24 hours while live polls move the clock on', () => {
    const { rerender } = render(<Harness />);
    click('Replay');
    click('Pause replay');
    const paused = at();
    rerender(<Harness clock={now + 30 * minute} list={[...events]} />);
    seconds(10);
    expect(at()).toBe(paused);
    fireEvent.change(screen.getByRole('slider'), { target: { value: String(day / minute) } });
    expect(at()).toBe(now);
    // Leaving and entering again starts from the new now.
    click('Back to live');
    click('Replay');
    expect(at()).toBe(now + 30 * minute - day);
  });
  it('steps by 15 minutes, by an hour with Shift, and stays inside the day', () => {
    render(<Harness />);
    click('Replay');
    click('Forward 15 minutes');
    const start = at();
    seconds(3);
    expect(at()).toBe(start); // stepping pauses
    const slider = screen.getByRole('slider', { name: 'Replay position' });
    fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: true });
    expect(at() - start).toBe(60 * minute);
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(at() - start).toBe(45 * minute);
    for (let i = 0; i < 10; i++) click('Back 15 minutes');
    expect(at()).toBe(now - day);
  });
});

it('opens the CVEs and breaches of one bar together', () => {
  render(<Harness />);
  // Two of the fixture's three CVEs are from today, eight minutes apart.
  const marks = screen.getAllByRole('button', { name: /UTC$/ });
  marks.forEach((mark) => fireEvent.click(mark));
  const picked = onPick.mock.calls.flatMap(([pick]) => pick.events as Observation[]);
  expect(picked.map((event) => event.src).sort()).toEqual(['CVE-2026-10000', 'CVE-2026-10001']);
});

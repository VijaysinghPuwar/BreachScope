import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { followLink, goBack, navigate, useLocation } from './router';

const at = () => window.location.pathname + window.location.search + window.location.hash;

describe('router', () => {
  beforeEach(() => act(() => navigate('/start')));

  it('reads the page and the open record from the address', () => {
    const { result } = renderHook(useLocation);
    act(() => navigate('/?event=a%20b'));
    expect(result.current).toEqual({ path: '/', event: 'a b' });
    act(() => navigate('/reports/'));
    expect(result.current).toEqual({ path: '/reports', event: null });
  });
  it('pushes one entry per page and none for the same address', () => {
    const before = window.history.length;
    act(() => navigate('/reports'));
    act(() => navigate('/reports'));
    act(() => navigate('/status', { replace: true }));
    expect(window.history.length).toBe(before + 1);
    expect(at()).toBe('/status');
  });
  it('follows the back button', async () => {
    const { result } = renderHook(useLocation);
    act(() => navigate('/reports'));
    act(() => navigate('/status'));
    act(() => window.history.back());
    await vi.waitFor(() => expect(result.current.path).toBe('/reports'));
  });
  it('goes back when it came from inside the app, and to the fallback otherwise', async () => {
    const { result } = renderHook(useLocation);
    act(() => navigate('/?event=x'));
    act(() => navigate('/space'));
    act(() => goBack('/'));
    await vi.waitFor(() => expect(result.current).toEqual({ path: '/', event: 'x' }));

    // Opened directly: there is no entry of ours to go back to.
    window.history.replaceState(null, '', '/space');
    act(() => void window.dispatchEvent(new PopStateEvent('popstate')));
    act(() => goBack('/'));
    expect(result.current).toEqual({ path: '/', event: null });
  });
  it('keeps working when the browser refuses another address change', () => {
    const { result } = renderHook(useLocation);
    const push = vi.spyOn(window.history, 'pushState').mockImplementation(() => {
      throw new DOMException('', 'SecurityError');
    });
    act(() => navigate('/about'));
    expect(result.current.path).toBe('/about');
    push.mockRestore();
  });
  it('takes over plain clicks on its own pages only', () => {
    render(
      <div onClick={followLink}>
        <a href="/status">inside</a>
        <a href="/about#sources">section</a>
        <a href="/start#main">same page</a>
        <a href="/status" target="_blank" rel="noreferrer">
          new tab
        </a>
        <a href="https://example.org/">outside</a>
      </div>,
    );
    // True when the browser is left to handle the click itself.
    const native = (name: string, init = {}) => fireEvent.click(screen.getByText(name), init);
    vi.spyOn(console, 'error').mockImplementation(() => {}); // jsdom cannot open pages
    expect(native('same page')).toBe(true);
    expect(native('new tab')).toBe(true);
    expect(native('outside')).toBe(true);
    expect(native('inside', { metaKey: true })).toBe(true);
    expect(native('inside')).toBe(false);
    expect(at()).toBe('/status');
    expect(native('section')).toBe(false);
    expect(at()).toBe('/about#sources');
  });
});

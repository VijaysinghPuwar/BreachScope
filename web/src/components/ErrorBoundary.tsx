import { Component, type ReactNode } from 'react';

/**
 * Keeps one failed part from taking the page down: a map that throws, or a
 * lazy chunk that could not be downloaded.
 */
export class ErrorBoundary extends Component<
  { fallback: (error: unknown) => ReactNode; children: ReactNode },
  { failed: { error: unknown } | null }
> {
  state: { failed: { error: unknown } | null } = { failed: null };

  static getDerivedStateFromError(error: unknown) {
    return { failed: { error } };
  }

  componentDidCatch(error: unknown) {
    console.warn('Part of the page stopped after an error', error);
  }

  render() {
    const { failed } = this.state;
    return failed ? this.props.fallback(failed.error) : this.props.children;
  }
}

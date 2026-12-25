import {
  forwardRef,
  useRef,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from 'react';
import * as Popover from '@radix-ui/react-popover';
import * as Dialog from '@radix-ui/react-dialog';
import { Inbox, Info, X } from 'lucide-react';
import { useReturnFocus } from '../lib/useReturnFocus';
import { classNames, severityLabels, type DataClass, type Severity } from '../data/events';

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'primary' | 'secondary' | 'ghost';
    iconOnly?: boolean;
  }
>(function Button({ variant = 'secondary', iconOnly, className = '', children, ...props }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      className={`button button-${variant} ${iconOnly ? 'icon-button' : ''} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
});

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange(value: T): void;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((option, i) => (
        <button
          key={option}
          ref={(element) => {
            buttons.current[i] = element;
          }}
          type="button"
          role="radio"
          aria-checked={value === option}
          tabIndex={value === option ? 0 : -1}
          onClick={() => onChange(option)}
          onKeyDown={(event) => {
            const delta = ['ArrowRight', 'ArrowDown'].includes(event.key)
              ? 1
              : ['ArrowLeft', 'ArrowUp'].includes(event.key)
                ? -1
                : 0;
            if (!delta && !['Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? options.length - 1
                  : (i + delta + options.length) % options.length;
            onChange(options[next]!);
            buttons.current[next]?.focus();
          }}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

export function Chip({
  code,
  children,
  onRemove,
}: {
  code?: DataClass;
  children?: ReactNode;
  onRemove?(): void;
}) {
  return (
    <span
      className={`chip ${code ? 'class-badge' : ''}`}
      title={code ? classNames[code] : undefined}
    >
      {code ?? children}
      {onRemove && (
        <button type="button" aria-label="Remove filter" onClick={onRemove}>
          <X />
        </button>
      )}
    </span>
  );
}
export function SeverityGlyph({ level, compact = false }: { level: Severity; compact?: boolean }) {
  return (
    <span className="severity" style={{ '--severity': `var(--sev-${level})` } as CSSProperties}>
      <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
        {
          [
            <circle
              key="info"
              cx="8"
              cy="8"
              r="5.25"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />,
            <circle key="low" cx="8" cy="8" r="5.5" />,
            <path key="medium" d="M8 2.25 14.25 13.5H1.75Z" />,
            <path key="high" d="M8 1.25 14.75 8 8 14.75 1.25 8Z" />,
            <rect key="critical" x="2.5" y="2.5" width="11" height="11" />,
          ][level]
        }
      </svg>
      <span className={compact ? 'sr-only' : ''}>{severityLabels[level]}</span>
    </span>
  );
}
export function PopoverPanel({
  trigger,
  label,
  children,
  className = '',
}: {
  trigger: ReactNode;
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          sideOffset={8}
          collisionPadding={12}
          align="end"
          aria-label={label}
          className={`popover ${className}`}
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
export function Modal({
  title,
  description,
  open,
  onOpenChange,
  children,
  className = '',
}: {
  title: string;
  description?: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
  className?: string;
}) {
  const returnFocus = useReturnFocus();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content
          {...returnFocus}
          // Without a description Radix asks for an explicit undefined.
          {...(!description && { 'aria-describedby': undefined })}
          className={`modal ${className}`}
        >
          <div className="modal-heading">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" iconOnly aria-label="Close dialog">
                <X />
              </Button>
            </Dialog.Close>
          </div>
          {description && <Dialog.Description>{description}</Dialog.Description>}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function Banner({ children }: { children: ReactNode }) {
  return (
    <div className="banner">
      <Info aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}
export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <Inbox aria-hidden="true" />
      <p>{children}</p>
      {action}
    </div>
  );
}
export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`skeleton ${className}`} />;
}
export function Drawer({
  side,
  label,
  children,
}: {
  side: 'left' | 'right';
  label: string;
  children: ReactNode;
}) {
  return (
    <aside className={`drawer drawer-${side}`} aria-label={label}>
      {children}
    </aside>
  );
}
export type SnapPoint = 'peek' | 'half' | 'full';
export function BottomSheet({
  snap,
  onSnap,
  children,
  label,
  tour,
}: {
  tour?: string;
  snap: SnapPoint;
  onSnap(value: SnapPoint): void;
  children: ReactNode;
  label: string;
}) {
  const start = useRef(0);
  const dragging = useRef(false);
  const snaps: SnapPoint[] = ['peek', 'half', 'full'];
  return (
    <section className={`bottom-sheet snap-${snap}`} aria-label={label} data-tour={tour}>
      <button
        className="sheet-handle"
        type="button"
        aria-label={`Resize sheet, ${snap}`}
        aria-expanded={snap !== 'peek'}
        onClick={() => {
          if (!dragging.current) onSnap(snaps[(snaps.indexOf(snap) + 1) % 3]!);
          dragging.current = false;
        }}
        onPointerDown={(event) => {
          start.current = event.clientY;
          dragging.current = false;
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerUp={(event) => {
          const change = start.current - event.clientY;
          if (Math.abs(change) > 30) {
            dragging.current = true;
            onSnap(snaps[Math.max(0, Math.min(2, snaps.indexOf(snap) + (change > 0 ? 1 : -1)))]!);
          }
        }}
      >
        <span />
      </button>
      <div className="sheet-content">{children}</div>
    </section>
  );
}

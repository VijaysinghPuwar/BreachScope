import { ArrowLeft } from 'lucide-react';
import { Button } from './ui';

function Back({ onBack }: { onBack(): void }) {
  return (
    <Button onClick={onBack} autoFocus>
      <ArrowLeft aria-hidden="true" />
      Back to map
    </Button>
  );
}
/** Shown while the 3D code downloads, so leaving Earth never opens a blank screen. */
export function SpaceLoading({ onBack }: { onBack(): void }) {
  return (
    <div className="space-message" role="status">
      <p>Loading the space view…</p>
      <Back onBack={onBack} />
    </div>
  );
}
export function SpaceFallback({
  onBack,
  message,
}: {
  onBack(): void;
  /** What went wrong, when it was not the download. */
  message?: string;
}) {
  return (
    <div className="space-message" role="alert">
      <p>{message ?? 'The space view could not be loaded. Check your connection, then reload.'}</p>
      <div className="row-actions">
        <Back onBack={onBack} />
        {/* A failed download is not tried again until the page reloads. */}
        {!message && <Button onClick={() => window.location.reload()}>Reload</Button>}
      </div>
    </div>
  );
}

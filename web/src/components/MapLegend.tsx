import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { severityLabels, type Severity } from '../data/events';
import { pointRadius } from '../map/types';
import { Button } from './ui';

export function LegendContent({ honeypot }: { honeypot: boolean }) {
  return (
    <div className="legend-content">
      <ul className="legend-severities" aria-label="Severity, by colour and size">
        {severityLabels.map((name, level) => (
          <li key={name}>
            <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden="true">
              <circle r={pointRadius[level as Severity]} fill={`var(--sev-${level})`} />
            </svg>
            {name}
          </li>
        ))}
      </ul>
      <dl>
        <div>
          <dt>Dot</dt>
          <dd>A reported address, at its approximate city</dd>
        </div>
        <div>
          <dt>Glow and beam</dt>
          <dd>Larger and taller where more records share a city</dd>
        </div>
        <div>
          <dt>Shaded country</dt>
          <dd>Only the country is known</dd>
        </div>
        {honeypot && (
          <div>
            <dt>Line</dt>
            <dd>An attack on our own sensor</dd>
          </div>
        )}
        <div>
          <dt>Day and night</dt>
          <dd>Where the Sun is up at the shown time. City lights are from 2016</dd>
        </div>
        <div>
          <dt>Not on the map</dt>
          <dd>Exploited CVEs, breaches and country pairs</dd>
        </div>
      </dl>
    </div>
  );
}

export function MapLegend({ honeypot }: { honeypot: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`map-legend ${open ? 'open' : ''}`}>
      <Button variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
        Legend
        {open ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
      </Button>
      {open && <LegendContent honeypot={honeypot} />}
    </div>
  );
}

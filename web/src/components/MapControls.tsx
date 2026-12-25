import { Layers as LayersIcon, Minus, Orbit, Plus, RotateCcw } from 'lucide-react';
import { classShortNames, type DataClass } from '../data/events';
import { useSample } from '../lib/api';
import { layerDefinitions, type Layers, type MapActions, type Projection } from '../map/types';
import { LegendContent } from './MapLegend';
import { Button, PopoverPanel, SegmentedControl } from './ui';

export function ClassFilters({
  codes,
  classes,
  counts,
  onToggle,
}: {
  codes: readonly DataClass[];
  classes: DataClass[];
  counts?: Partial<Record<DataClass, number>>;
  onToggle(code: DataClass): void;
}) {
  return (
    <div className="check-list">
      {codes.map((code) => (
        <label key={code}>
          <input type="checkbox" checked={classes.includes(code)} onChange={() => onToggle(code)} />
          <span>{classShortNames[code]}</span>
          {counts && (
            <span className="mono text-tertiary">
              {(counts[code] ?? 0).toLocaleString('en-US')}
            </span>
          )}
        </label>
      ))}
    </div>
  );
}

export function MapControls({
  projection,
  onProjection,
  layers,
  onLayers,
  actions,
  mobile,
  classes,
  onToggleClass,
  onSpace,
  honeypot,
  offered,
}: {
  projection: Projection;
  onProjection(value: Projection): void;
  layers: Layers;
  onLayers(value: Layers): void;
  actions: MapActions | null;
  mobile: boolean;
  classes: DataClass[];
  onToggleClass(code: DataClass): void;
  onSpace(): void;
  honeypot: boolean;
  offered: DataClass[];
}) {
  // Fetches the 3D code only when someone is about to use it.
  const prepareSpace = () => {
    void import('../space/SpaceView').catch(() => {});
    import('../space/stage').then(
      (stage) => stage.warm(),
      () => {},
    );
  };
  return (
    <div className="map-controls" role="group" aria-label="Map controls">
      <div className="map-controls-top">
        <SegmentedControl
          label="Projection"
          options={['Flat', 'Globe']}
          value={projection}
          onChange={onProjection}
        />
        <PopoverPanel
          label="Map layers"
          trigger={
            <Button
              aria-label={mobile ? 'Filters and layers' : 'Layers'}
              iconOnly={mobile}
              data-tour={mobile ? 'filters' : undefined}
            >
              <LayersIcon aria-hidden="true" />
              {!mobile && 'Layers'}
            </Button>
          }
        >
          {mobile && (
            <>
              <h2 className="label">Data types</h2>
              <ClassFilters codes={offered} classes={classes} onToggle={onToggleClass} />
            </>
          )}
          <h2 className="label">Map layers</h2>
          <div className="check-list">
            {layerDefinitions
              .filter(([key]) => useSample || honeypot || !['arcs', 'sensors'].includes(key))
              .map(([key, name, hint]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={layers[key]}
                    disabled={key === 'graticule' && projection === 'Flat'}
                    onChange={() => onLayers({ ...layers, [key]: !layers[key] })}
                  />
                  <span>
                    {name}
                    <small>{hint}</small>
                  </span>
                </label>
              ))}
          </div>
          {mobile && (
            <>
              <h2 className="label">Legend</h2>
              <LegendContent honeypot={honeypot} />
            </>
          )}
        </PopoverPanel>
      </div>
      <div className="map-zoom">
        <Button iconOnly aria-label="Zoom in" disabled={!actions} onClick={() => actions?.zoom(1)}>
          <Plus aria-hidden="true" />
        </Button>
        <Button
          iconOnly
          aria-label="Zoom out"
          disabled={!actions}
          onClick={() => actions?.zoom(-1)}
        >
          <Minus aria-hidden="true" />
        </Button>
        <Button
          iconOnly
          aria-label="Reset view"
          title="Reset view"
          disabled={!actions}
          onClick={() => actions?.reset()}
        >
          <RotateCcw aria-hidden="true" />
        </Button>
        <Button
          iconOnly
          aria-label="Zoom out to space"
          title="Zoom out to space"
          onPointerEnter={prepareSpace}
          onFocus={prepareSpace}
          onClick={onSpace}
        >
          <Orbit aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

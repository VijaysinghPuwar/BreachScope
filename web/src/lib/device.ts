/** True where a large download nobody asked for would be unwelcome. */
export function sparing(): boolean {
  const { connection } = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  return !!connection?.saveData || /2g|3g/.test(connection?.effectiveType ?? '');
}

let drawsInSoftware: boolean | undefined;
/**
 * True where the browser has no graphics card to draw with. Every frame is then
 * worked out by the processor, and work done ahead of time only gets in the way.
 */
export function softwareGraphics(): boolean {
  if (drawsInSoftware === undefined) {
    const context = document
      .createElement('canvas')
      .getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    drawsInSoftware = !context;
  }
  return drawsInSoftware;
}

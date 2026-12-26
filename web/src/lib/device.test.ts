import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A browser whose WebGL says it draws with `renderer`, or has none to offer. */
function browser(renderer: string | null, { masked = false } = {}) {
  const context = {
    RENDERER: 1,
    getExtension: (name: string) =>
      name === 'WEBGL_debug_renderer_info' && !masked ? { UNMASKED_RENDERER_WEBGL: 2 } : null,
    getParameter: (name: number) => (name === 2 || masked ? renderer : 'WebKit WebGL'),
  };
  return vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue((renderer === null ? null : context) as never);
}

describe('softwareGraphics', () => {
  beforeEach(() => vi.resetModules());
  const ask = async () => (await import('./device')).softwareGraphics();

  it.each([
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    'ANGLE (Mesa, llvmpipe (LLVM 17.0.6, 256 bits), OpenGL 4.5)',
    'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)',
  ])('knows %s', async (renderer) => {
    browser(renderer);
    expect(await ask()).toBe(true);
  });
  it.each([
    'ANGLE (Apple, ANGLE Metal Renderer: Apple M5, Unspecified Version)',
    'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'Mali-G78',
  ])('takes %s for a graphics card', async (renderer) => {
    browser(renderer);
    expect(await ask()).toBe(false);
  });
  it('believes a browser that refuses, and one that only has the plain name', async () => {
    browser(null);
    expect(await ask()).toBe(true);
    vi.resetModules();
    browser('llvmpipe', { masked: true });
    expect(await ask()).toBe(true);
  });
  it('asks once', async () => {
    const getContext = browser('Mali-G78');
    const { softwareGraphics } = await import('./device');
    softwareGraphics();
    const calls = getContext.mock.calls.length;
    softwareGraphics();
    expect(getContext.mock.calls.length).toBe(calls);
  });
});

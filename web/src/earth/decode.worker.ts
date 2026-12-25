import { decode } from './decode';

self.onmessage = async (event: MessageEvent<{ id: number; url: string; colour: boolean }>) => {
  const { id, url, colour } = event.data;
  try {
    const picture = await decode(url, colour);
    const buffers = [picture.luma.data.buffer, picture.chroma?.data.buffer].filter((b) => !!b);
    self.postMessage({ id, picture }, { transfer: buffers });
  } catch (error) {
    self.postMessage({ id, error: String(error) });
  }
};

import { h } from '@stencil/core';
import { newSpecPage } from '@stencil/core/testing';
import { EventEmitter } from 'events';
import Hls from 'hls.js';
import { Meeting } from '../../types/rtk-client';
import { RtkLivestreamPlayer } from './rtk-livestream-player';

let attachMedia: jest.SpyInstance;
let mountedPlayer: HTMLElement | undefined;

beforeEach(() => {
  jest.spyOn(Hls, 'isSupported').mockReturnValue(true);
  jest.spyOn(Hls.prototype, 'loadSource').mockImplementation(() => {});
  attachMedia = jest.spyOn(Hls.prototype, 'attachMedia').mockImplementation(() => {});
});

afterEach(() => {
  // Unmount so the player clears its stats interval
  mountedPlayer?.remove();
  mountedPlayer = undefined;
  jest.restoreAllMocks();
});

async function createPlayer({ pipAvailable = true }: { pipAvailable?: boolean } = {}) {
  const pip = {
    addLivestreamPlaybackSource: jest.fn(),
    removeLivestreamPlaybackSource: jest.fn(),
  };
  const livestream = Object.assign(new EventEmitter(), {
    state: 'LIVESTREAMING',
    playbackUrl: 'https://livestream.example.com/stream-1/manifest/video.m3u8',
  });
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const meeting = {
    livestream,
    participants: { pip: pipAvailable ? pip : undefined },
    __internals__: { logger },
  };
  const page = await newSpecPage({
    components: [RtkLivestreamPlayer],
    template: () => h('rtk-livestream-player', { meeting: meeting as unknown as Meeting }),
  });
  const root = page.root;
  if (root?.shadowRoot == null) throw new Error('Livestream player did not render');
  mountedPlayer = root;
  const video = root.shadowRoot.querySelector('video');
  if (video == null) throw new Error('Livestream video did not render');

  return { page, root, video, pip, livestream };
}

describe('<rtk-livestream-player> Picture-in-Picture source', () => {
  it('does not add the livestream to Picture-in-Picture before the video plays', async () => {
    const { video, pip } = await createPlayer();

    expect(attachMedia).toHaveBeenCalledWith(video);
    expect(pip.addLivestreamPlaybackSource).not.toHaveBeenCalled();
  });

  it('adds its video element to Picture-in-Picture when the video plays', async () => {
    const { video, pip } = await createPlayer();

    video.dispatchEvent(new Event('play'));

    expect(pip.addLivestreamPlaybackSource).toHaveBeenCalledTimes(1);
    expect(pip.addLivestreamPlaybackSource).toHaveBeenCalledWith(video);
    expect(pip.removeLivestreamPlaybackSource).not.toHaveBeenCalled();
  });

  it('removes the livestream from Picture-in-Picture when the livestream stops', async () => {
    const { page, video, pip, livestream } = await createPlayer();
    video.dispatchEvent(new Event('play'));

    livestream.state = 'IDLE';
    livestream.playbackUrl = undefined;
    livestream.emit('livestreamUpdate', 'IDLE');
    await page.waitForChanges();

    expect(pip.removeLivestreamPlaybackSource).toHaveBeenCalledTimes(1);
  });

  it('removes the livestream from Picture-in-Picture when the player is removed', async () => {
    const { root, video, pip, livestream } = await createPlayer();
    video.dispatchEvent(new Event('play'));

    root.remove();

    expect(pip.removeLivestreamPlaybackSource).toHaveBeenCalledTimes(1);
    expect(livestream.listenerCount('livestreamUpdate')).toBe(0);
  });

  it('still stops listening to the livestream on removal when the SDK has no Picture-in-Picture', async () => {
    const { root, video, livestream } = await createPlayer({ pipAvailable: false });
    video.dispatchEvent(new Event('play'));

    root.remove();

    expect(livestream.listenerCount('livestreamUpdate')).toBe(0);
  });
});
